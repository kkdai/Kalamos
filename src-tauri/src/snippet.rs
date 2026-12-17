//! #225: reading local source files for code snippets (`file="…" lines="…"`).
//!
//! Read-only. A snippet keeps a copy of some lines of a source file inside the
//! Markdown document; these commands only let the editor look at the source
//! (to pick the lines, and to tell whether the copy is still the same).
//! Nothing here writes, and nothing leaves the machine.

use crate::error::{AppError, ErrorKind};
use crate::tree::{is_ignored_name, MarkdownPathsResult};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// A source file larger than this is refused (1 MB).
pub const MAX_SNIPPET_SOURCE_BYTES: u64 = 1024 * 1024;
const MAX_SOURCE_PATHS: usize = 20_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SourceStatus {
    Ok,
    Missing,
    TooLarge,
    Binary,
    Unreadable,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceFileResult {
    pub status: SourceStatus,
    /// The file text; only when `status` is `ok`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
    pub size: u64,
    pub mtime_ms: u64,
}

impl SourceFileResult {
    fn without_content(status: SourceStatus, size: u64) -> Self {
        Self {
            status,
            content: None,
            size,
            mtime_ms: 0,
        }
    }
}

pub fn read_source_file_impl(path: &str) -> Result<SourceFileResult, AppError> {
    if path.trim().is_empty() {
        return Err(AppError::invalid_path("Path must not be empty"));
    }
    let meta = match fs::metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(SourceFileResult::without_content(SourceStatus::Missing, 0));
        }
        Err(_) => {
            return Ok(SourceFileResult::without_content(
                SourceStatus::Unreadable,
                0,
            ));
        }
    };
    if !meta.is_file() {
        return Ok(SourceFileResult::without_content(SourceStatus::Missing, 0));
    }
    if meta.len() > MAX_SNIPPET_SOURCE_BYTES {
        return Ok(SourceFileResult::without_content(
            SourceStatus::TooLarge,
            meta.len(),
        ));
    }
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(_) => {
            return Ok(SourceFileResult::without_content(
                SourceStatus::Unreadable,
                meta.len(),
            ));
        }
    };
    let size = bytes.len() as u64;
    if size > MAX_SNIPPET_SOURCE_BYTES {
        return Ok(SourceFileResult::without_content(
            SourceStatus::TooLarge,
            size,
        ));
    }
    if bytes.contains(&0) {
        return Ok(SourceFileResult::without_content(SourceStatus::Binary, size));
    }
    let Ok(content) = String::from_utf8(bytes) else {
        return Ok(SourceFileResult::without_content(SourceStatus::Binary, size));
    };
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok(SourceFileResult {
        status: SourceStatus::Ok,
        content: Some(content),
        size,
        mtime_ms,
    })
}

const SKIPPED_DIRS: &[&str] = &["target", "dist", "build", "out", "__pycache__", "vendor"];

/// Extensions that are never text a snippet could quote.
const BINARY_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "icns", "tif", "tiff", "heic", "avif",
    "svgz", "pdf", "zip", "gz", "tgz", "bz2", "xz", "7z", "rar", "jar", "war", "dmg", "iso",
    "exe", "dll", "so", "dylib", "a", "o", "obj", "class", "pyc", "wasm", "bin", "mp3", "mp4",
    "mov", "avi", "mkv", "wav", "flac", "ogg", "ttf", "otf", "woff", "woff2", "eot", "docx",
    "xlsx", "pptx", "odt", "epub", "sqlite", "db", "lock",
];

fn is_snippet_candidate(path: &Path) -> bool {
    if crate::open_with::has_markdown_extension(path) {
        return false;
    }
    match path.extension().and_then(|e| e.to_str()) {
        Some(ext) => !BINARY_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()),
        None => true,
    }
}

struct SourceWalk<'a> {
    canonical_root: &'a Path,
    display_root: &'a Path,
    max_paths: usize,
    paths: Vec<String>,
    truncated: bool,
}

impl SourceWalk<'_> {
    fn display_path(&self, path: &Path) -> String {
        match path.strip_prefix(self.canonical_root) {
            Ok(rel) => self.display_root.join(rel),
            Err(_) => PathBuf::from(path),
        }
        .to_string_lossy()
        .into_owned()
    }

    fn walk_dir(&mut self, dir: &Path) {
        if self.truncated {
            return;
        }
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        let mut entries: Vec<_> = entries.filter_map(Result::ok).collect();
        entries.sort_by_key(|e| e.file_name());
        let mut files = Vec::new();
        let mut dirs = Vec::new();
        for entry in entries {
            let name = entry.file_name();
            let Some(name) = name.to_str() else {
                continue;
            };
            if is_ignored_name(name) {
                continue;
            }
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            // Never follow symlinks: the walk must stay inside the root.
            if file_type.is_symlink() {
                continue;
            }
            let path = entry.path();
            if file_type.is_dir() {
                if !SKIPPED_DIRS.contains(&name) {
                    dirs.push(path);
                }
            } else if file_type.is_file()
                && is_snippet_candidate(&path)
                && entry
                    .metadata()
                    .map(|m| m.len() <= MAX_SNIPPET_SOURCE_BYTES)
                    .unwrap_or(false)
            {
                files.push(path);
            }
        }
        for file in files {
            if self.paths.len() >= self.max_paths {
                self.truncated = true;
                return;
            }
            self.paths.push(self.display_path(&file));
        }
        for sub in dirs {
            if self.truncated {
                return;
            }
            self.walk_dir(&sub);
        }
    }
}

pub fn list_source_paths_impl(root: &str) -> Result<MarkdownPathsResult, AppError> {
    if root.trim().is_empty() {
        return Err(AppError::invalid_path("Path must not be empty"));
    }
    let canonical_root = crate::platform::canonicalize(root)
        .map_err(|_| AppError::not_found(format!("Directory does not exist: {root}")))?;
    if !canonical_root.is_dir() {
        return Err(AppError::invalid_path(format!(
            "Path is not a directory: {root}"
        )));
    }
    let mut walk = SourceWalk {
        canonical_root: &canonical_root,
        display_root: Path::new(root),
        max_paths: MAX_SOURCE_PATHS,
        paths: Vec::new(),
        truncated: false,
    };
    walk.walk_dir(&canonical_root);
    Ok(MarkdownPathsResult {
        paths: walk.paths,
        truncated: walk.truncated,
    })
}

/// #225: read one source file for a snippet (text only, at most 1 MB).
#[tauri::command]
pub async fn read_source_file(path: String) -> Result<SourceFileResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || read_source_file_impl(&path))
        .await
        .map_err(|e| AppError::new(ErrorKind::Io, e.to_string()))?
}

/// #225: the files under `root` that can be quoted as a snippet (any text file but Markdown).
#[tauri::command]
pub async fn list_source_paths(root: String) -> Result<MarkdownPathsResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || list_source_paths_impl(&root))
        .await
        .map_err(|e| AppError::new(ErrorKind::Io, e.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn reads_text_and_reports_missing() {
        let dir = tempdir().unwrap();
        let file = dir.path().join("a.rs");
        fs::write(&file, "fn main() {}\n").unwrap();
        let ok = read_source_file_impl(file.to_str().unwrap()).unwrap();
        assert_eq!(ok.status, SourceStatus::Ok);
        assert_eq!(ok.content.as_deref(), Some("fn main() {}\n"));
        let missing = read_source_file_impl(dir.path().join("nope.rs").to_str().unwrap()).unwrap();
        assert_eq!(missing.status, SourceStatus::Missing);
        assert!(missing.content.is_none());
        // A directory is not a source file.
        let as_dir = read_source_file_impl(dir.path().to_str().unwrap()).unwrap();
        assert_eq!(as_dir.status, SourceStatus::Missing);
    }

    #[test]
    fn refuses_binary_and_large_files() {
        let dir = tempdir().unwrap();
        let nul = dir.path().join("nul.dat");
        fs::write(&nul, b"abc\0def").unwrap();
        assert_eq!(
            read_source_file_impl(nul.to_str().unwrap()).unwrap().status,
            SourceStatus::Binary
        );
        let bad = dir.path().join("bad.txt");
        fs::write(&bad, [0xff, 0xfe, 0x41]).unwrap();
        assert_eq!(
            read_source_file_impl(bad.to_str().unwrap()).unwrap().status,
            SourceStatus::Binary
        );
        let big = dir.path().join("big.txt");
        fs::write(&big, vec![b'a'; (MAX_SNIPPET_SOURCE_BYTES + 1) as usize]).unwrap();
        let res = read_source_file_impl(big.to_str().unwrap()).unwrap();
        assert_eq!(res.status, SourceStatus::TooLarge);
        assert!(res.content.is_none());
        // Exactly 1 MB is still accepted.
        let edge = dir.path().join("edge.txt");
        fs::write(&edge, vec![b'a'; MAX_SNIPPET_SOURCE_BYTES as usize]).unwrap();
        assert_eq!(
            read_source_file_impl(edge.to_str().unwrap()).unwrap().status,
            SourceStatus::Ok
        );
    }

    #[test]
    fn lists_text_files_but_not_markdown_binaries_or_hidden() {
        let dir = tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("src")).unwrap();
        fs::create_dir_all(root.join("node_modules/x")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::create_dir_all(root.join("target")).unwrap();
        fs::write(root.join("src/main.go"), "package main").unwrap();
        fs::write(root.join("Makefile"), "all:").unwrap();
        fs::write(root.join("notes.md"), "# n").unwrap();
        fs::write(root.join("logo.png"), [1, 2, 3]).unwrap();
        fs::write(root.join("node_modules/x/a.js"), "1").unwrap();
        fs::write(root.join(".git/config"), "1").unwrap();
        fs::write(root.join("target/out.rs"), "1").unwrap();
        fs::write(root.join(".env"), "SECRET=1").unwrap();
        fs::write(
            root.join("huge.txt"),
            vec![b'a'; (MAX_SNIPPET_SOURCE_BYTES + 1) as usize],
        )
        .unwrap();
        let listed = list_source_paths_impl(root.to_str().unwrap()).unwrap();
        let mut names: Vec<String> = listed
            .paths
            .iter()
            .map(|p| {
                Path::new(p)
                    .strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/")
            })
            .collect();
        names.sort();
        assert_eq!(names, vec!["Makefile", "src/main.go"]);
        assert!(!listed.truncated);
    }
}
