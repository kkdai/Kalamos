//! Image import (IM-02) and asset protocol scope management (IM-01).
//!
//! Images dropped or pasted into a document are saved into the configured
//! `imageSaveDir` (defaulting to `<doc dir>/assets/`) and the editor inserts a
//! Markdown link relative to the document (falling back to an absolute path
//! only when no relative path exists, such as across Windows drives).

use std::fs::{self, OpenOptions};
use std::io::{ErrorKind as IoErrorKind, Write};
use std::path::{Path, PathBuf};

use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::error::AppError;

pub const ASSETS_DIR: &str = "assets";
pub const ALLOWED_IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "svg"];
const MAX_NAME_ATTEMPTS: u32 = 10_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedImage {
    pub relative_path: String,
}

/// Lowercased extension if it is one of the accepted image types.
pub fn normalize_image_ext(ext: &str) -> Result<String, AppError> {
    let lower = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    if ALLOWED_IMAGE_EXTS.contains(&lower.as_str()) {
        Ok(lower)
    } else {
        Err(AppError::invalid_path(format!(
            "Unsupported image type: .{lower} (allowed: png, jpg, jpeg, gif, webp, svg)"
        )))
    }
}

/// Checks the file header matches the extension. SVG only checks that the text starts like XML/SVG.
pub fn matches_magic_bytes(ext: &str, bytes: &[u8]) -> bool {
    match ext {
        "png" => bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]),
        "jpg" | "jpeg" => bytes.starts_with(&[0xFF, 0xD8, 0xFF]),
        "gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
        "webp" => bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP",
        "svg" => {
            let head = &bytes[..bytes.len().min(512)];
            let text = String::from_utf8_lossy(head);
            let trimmed = text.trim_start_matches('\u{feff}').trim_start().to_ascii_lowercase();
            trimmed.starts_with("<svg")
                || trimmed.starts_with("<?xml")
                || trimmed.starts_with("<!--")
                || trimmed.starts_with("<!doctype svg")
        }
        _ => false,
    }
}

fn validate_image(ext: &str, bytes: &[u8]) -> Result<String, AppError> {
    let ext = normalize_image_ext(ext)?;
    if !matches_magic_bytes(&ext, bytes) {
        return Err(AppError::parse(format!(
            "File content does not look like a .{ext} image"
        )));
    }
    Ok(ext)
}

fn doc_dir(doc_path: &str) -> Result<PathBuf, AppError> {
    if doc_path.trim().is_empty() {
        return Err(AppError::invalid_path(
            "Document must be saved before importing images",
        ));
    }
    match Path::new(doc_path).parent() {
        Some(p) if !p.as_os_str().is_empty() => Ok(p.to_path_buf()),
        _ => Err(AppError::invalid_path(format!(
            "Cannot resolve document folder: {doc_path}"
        ))),
    }
}

/// Percent-encodes characters that would break a Markdown link destination.
pub fn encode_markdown_path(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    for ch in path.chars() {
        match ch {
            '%' => out.push_str("%25"),
            ' ' => out.push_str("%20"),
            '(' => out.push_str("%28"),
            ')' => out.push_str("%29"),
            '<' => out.push_str("%3C"),
            '>' => out.push_str("%3E"),
            _ => out.push(ch),
        }
    }
    out
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum PathRoot {
    None,
    PosixRoot,
    WindowsDrive(char),
    WindowsUnc(String, String),
}

impl PathRoot {
    fn is_windows(&self) -> bool {
        matches!(self, Self::WindowsDrive(_) | Self::WindowsUnc(_, _))
    }

    fn is_absolute(&self) -> bool {
        !matches!(self, Self::None)
    }

    fn matches(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::PosixRoot, Self::PosixRoot) => true,
            (Self::WindowsDrive(a), Self::WindowsDrive(b)) => a.eq_ignore_ascii_case(b),
            (Self::WindowsUnc(s1, sh1), Self::WindowsUnc(s2, sh2)) => {
                s1.eq_ignore_ascii_case(s2) && sh1.eq_ignore_ascii_case(sh2)
            }
            (Self::None, Self::None) => true,
            _ => false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct NormalizedPath {
    root: PathRoot,
    segments: Vec<String>,
}

impl NormalizedPath {
    fn to_slash_string(&self) -> String {
        let joined = self.segments.join("/");
        match &self.root {
            PathRoot::None => {
                if joined.is_empty() {
                    ".".to_string()
                } else {
                    joined
                }
            }
            PathRoot::PosixRoot => format!("/{joined}"),
            PathRoot::WindowsDrive(letter) => {
                let upper = letter.to_ascii_uppercase();
                if joined.is_empty() {
                    format!("{upper}:/")
                } else {
                    format!("{upper}:/{joined}")
                }
            }
            PathRoot::WindowsUnc(server, share) => {
                if joined.is_empty() {
                    format!("//{server}/{share}")
                } else {
                    format!("//{server}/{share}/{joined}")
                }
            }
        }
    }

    fn to_os_path_buf(&self) -> PathBuf {
        #[cfg(target_os = "windows")]
        {
            let joined = self.segments.join("\\");
            match &self.root {
                PathRoot::None => PathBuf::from(if joined.is_empty() { "." } else { &joined }),
                PathRoot::PosixRoot => PathBuf::from(format!("\\{joined}")),
                PathRoot::WindowsDrive(letter) => {
                    let upper = letter.to_ascii_uppercase();
                    if joined.is_empty() {
                        PathBuf::from(format!("{upper}:\\"))
                    } else {
                        PathBuf::from(format!("{upper}:\\{joined}"))
                    }
                }
                PathRoot::WindowsUnc(server, share) => {
                    if joined.is_empty() {
                        PathBuf::from(format!("\\\\{server}\\{share}"))
                    } else {
                        PathBuf::from(format!("\\\\{server}\\{share}\\{joined}"))
                    }
                }
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            PathBuf::from(self.to_slash_string())
        }
    }
}

fn split_root(raw: &str, windows_hint: bool) -> (PathRoot, &str, bool) {
    // Strip Windows verbatim prefixes (`\\?\UNC\...` and `\\?\C:\...`).
    let stripped = if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        return split_unc(rest);
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        rest
    } else {
        raw
    };

    if let Some(rest) = stripped.strip_prefix(r"\\") {
        if !rest.is_empty() {
            return split_unc(rest);
        }
    }
    if let Some(rest) = stripped.strip_prefix("//") {
        if !rest.is_empty() {
            return split_unc(rest);
        }
    }

    let bytes = stripped.as_bytes();
    if bytes.len() >= 2
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes.len() == 2 || bytes[2] == b'/' || bytes[2] == b'\\')
    {
        let drive = bytes[0] as char;
        let tail = &stripped[2..];
        return (PathRoot::WindowsDrive(drive), tail, true);
    }

    if let Some(rest) = stripped.strip_prefix('/') {
        return (PathRoot::PosixRoot, rest, windows_hint);
    }

    (PathRoot::None, stripped, windows_hint)
}

fn split_unc(after_prefix: &str) -> (PathRoot, &str, bool) {
    let mut parts = after_prefix.splitn(3, ['/', '\\']);
    let server = parts.next().unwrap_or_default();
    let share = parts.next().unwrap_or_default();
    let tail = parts.next().unwrap_or_default();
    if !server.is_empty() && !share.is_empty() {
        (
            PathRoot::WindowsUnc(server.to_string(), share.to_string()),
            tail,
            true,
        )
    } else {
        (PathRoot::PosixRoot, after_prefix, true)
    }
}

fn push_normalized_segments(
    root: &PathRoot,
    segments: &mut Vec<String>,
    tail: &str,
    split_backslash: bool,
) {
    let iter: Box<dyn Iterator<Item = &str> + '_> = if split_backslash {
        Box::new(tail.split(['/', '\\']))
    } else {
        Box::new(tail.split('/'))
    };
    for seg in iter {
        match seg {
            "" | "." => continue,
            ".." => {
                if let Some(last) = segments.last() {
                    if last != ".." {
                        segments.pop();
                        continue;
                    }
                }
                if !root.is_absolute() {
                    segments.push("..".to_string());
                }
            }
            other => segments.push(other.to_string()),
        }
    }
}

fn parse_normalized_path(raw: &str, windows_hint: bool) -> NormalizedPath {
    let (root, tail, is_win) = split_root(raw, windows_hint || cfg!(windows));
    let mut segments = Vec::new();
    push_normalized_segments(&root, &mut segments, tail, is_win);
    NormalizedPath { root, segments }
}

/// Pure function: expands a leading `~`, `~/`, or `~\` using `home`.
/// Paths like `~foo/bar` (without a separator after `~`) are left untouched.
pub fn expand_tilde_path(raw: &str, home: Option<&str>) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed == "~" {
        let h = home
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| AppError::invalid_path("Cannot resolve home directory for '~'"))?;
        return Ok(h.to_string());
    }
    if let Some(rest) = trimmed
        .strip_prefix("~/")
        .or_else(|| trimmed.strip_prefix(r"~\"))
    {
        let h = home
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| AppError::invalid_path("Cannot resolve home directory for '~'"))?;
        let base = h.trim_end_matches(['/', '\\']);
        if rest.is_empty() {
            return Ok(h.to_string());
        }
        return Ok(format!("{base}/{rest}"));
    }
    Ok(trimmed.to_string())
}

/// Validates an `imageSaveDir` setting value (without requiring the folder to exist).
/// Rejects NUL bytes, unresolvable `~`, and absolute paths pointing to (or under) an existing file.
pub fn validate_image_save_dir(raw: &str, home: Option<&Path>) -> Result<(), AppError> {
    if raw.contains('\0') {
        return Err(AppError::invalid_path(
            "Image save folder path must not contain a NUL character",
        ));
    }
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    let home_str = home.and_then(|p| p.to_str());
    let expanded = expand_tilde_path(trimmed, home_str)?;
    let parsed = parse_normalized_path(&expanded, trimmed.starts_with(r"~\"));
    let os_path = parsed.to_os_path_buf();
    if os_path.is_absolute() {
        if let Ok(meta) = fs::metadata(&os_path) {
            if !meta.is_dir() {
                return Err(AppError::invalid_path(format!(
                    "Image save folder points to a file: {trimmed}"
                )));
            }
        } else if fs::symlink_metadata(&os_path).is_ok() {
            return Err(AppError::invalid_path(format!(
                "Image save folder points to a non-directory entry: {trimmed}"
            )));
        } else {
            for ancestor in os_path.ancestors().skip(1) {
                if let Ok(meta) = fs::metadata(ancestor) {
                    if !meta.is_dir() {
                        return Err(AppError::invalid_path(format!(
                            "Image save folder path is blocked by a file: {trimmed}"
                        )));
                    }
                    break;
                }
            }
        }
    }
    Ok(())
}

/// Pure function: resolves the configured `image_save_dir` (empty => `ASSETS_DIR`)
/// against `doc_dir` and optional `home`. Returns `(resolved_path, is_explicit_abs_or_tilde)`.
fn resolve_image_save_dir_parsed(
    doc_dir: &str,
    image_save_dir: &str,
    home: Option<&str>,
) -> Result<(NormalizedPath, bool), AppError> {
    if image_save_dir.contains('\0') {
        return Err(AppError::invalid_path(
            "Image save folder path must not contain a NUL character",
        ));
    }
    let trimmed = image_save_dir.trim();
    let doc_parsed = parse_normalized_path(doc_dir, false);
    let win_hint = doc_parsed.root.is_windows() || cfg!(windows);

    if trimmed.is_empty() {
        let mut combined = doc_parsed;
        push_normalized_segments(&combined.root, &mut combined.segments, ASSETS_DIR, win_hint);
        return Ok((combined, false));
    }

    let is_tilde = trimmed == "~" || trimmed.starts_with("~/") || trimmed.starts_with(r"~\");
    let expanded = expand_tilde_path(trimmed, home)?;
    let (exp_root, exp_tail, exp_win) = split_root(&expanded, win_hint || trimmed.starts_with(r"~\"));
    if exp_root.is_absolute() {
        let mut segments = Vec::new();
        push_normalized_segments(&exp_root, &mut segments, exp_tail, exp_win);
        return Ok((
            NormalizedPath {
                root: exp_root,
                segments,
            },
            true,
        ));
    }

    let mut combined = doc_parsed;
    push_normalized_segments(
        &combined.root,
        &mut combined.segments,
        exp_tail,
        win_hint || is_tilde || trimmed.starts_with(r"~\"),
    );
    Ok((combined, is_tilde))
}

/// Pure function: resolves `image_save_dir` (empty => `<doc_dir>/assets`) to a
/// normalized slash-separated path string.
pub fn resolve_image_save_dir_str(
    doc_dir: &str,
    image_save_dir: &str,
    home: Option<&str>,
) -> Result<String, AppError> {
    let (parsed, _) = resolve_image_save_dir_parsed(doc_dir, image_save_dir, home)?;
    Ok(parsed.to_slash_string())
}

/// Pure function: computes the Markdown link destination from `doc_dir` to `target_file`.
/// Always returns a relative path with `/` separators when both share the same root;
/// falls back to an absolute path with `/` separators only when no relative path exists
/// (e.g. different Windows drives or UNC shares). Applies `encode_markdown_path`.
pub fn markdown_image_link(doc_dir: &str, target_file: &str) -> String {
    let from = parse_normalized_path(doc_dir, false);
    let to = parse_normalized_path(target_file, from.root.is_windows());
    let raw = if from.root.matches(&to.root) {
        let ignore_case = from.root.is_windows();
        let common = from
            .segments
            .iter()
            .zip(to.segments.iter())
            .take_while(|(a, b)| {
                if ignore_case {
                    a.eq_ignore_ascii_case(b)
                } else {
                    a == b
                }
            })
            .count();
        let up_count = from.segments.len() - common;
        let mut rel: Vec<&str> = vec![".."; up_count];
        rel.reserve(to.segments.len() - common);
        for seg in &to.segments[common..] {
            rel.push(seg.as_str());
        }
        if rel.is_empty() {
            ".".to_string()
        } else {
            rel.join("/")
        }
    } else {
        to.to_slash_string()
    };
    encode_markdown_path(&raw)
}

fn ensure_target_is_not_file(dir: &Path, display_hint: &str) -> Result<(), AppError> {
    if let Ok(meta) = fs::metadata(dir) {
        if !meta.is_dir() {
            return Err(AppError::invalid_path(format!(
                "Image save folder points to a file: {display_hint}"
            )));
        }
    }
    Ok(())
}

fn compute_imported_link(
    doc_dir_str: &str,
    doc_dir_path: &Path,
    save_dir_parsed: &NormalizedPath,
    save_dir_path: &Path,
    file_name: &str,
    is_explicit_abs_or_tilde: bool,
) -> String {
    if is_explicit_abs_or_tilde {
        if let (Ok(canon_doc), Ok(canon_save)) = (
            crate::platform::canonicalize(doc_dir_path),
            crate::platform::canonicalize(save_dir_path),
        ) {
            if let (Some(doc_s), Some(save_s)) = (canon_doc.to_str(), canon_save.to_str()) {
                let target = format!("{}/{file_name}", save_s.trim_end_matches(['/', '\\']));
                return markdown_image_link(doc_s, &target);
            }
        }
    }
    let save_base = save_dir_parsed.to_slash_string();
    let target = if save_base.ends_with('/') {
        format!("{save_base}{file_name}")
    } else {
        format!("{save_base}/{file_name}")
    };
    markdown_image_link(doc_dir_str, &target)
}

/// Writes `bytes` to `<dir>/<stem>.<ext>`, or `<stem>-1.<ext>`, `<stem>-2.<ext>`… if taken.
/// Uses `create_new` so concurrent imports never overwrite each other.
fn write_unique(dir: &Path, stem: &str, ext: &str, bytes: &[u8]) -> Result<String, AppError> {
    fs::create_dir_all(dir)?;
    for n in 0..MAX_NAME_ATTEMPTS {
        let name = if n == 0 {
            format!("{stem}.{ext}")
        } else {
            format!("{stem}-{n}.{ext}")
        };
        let target = dir.join(&name);
        match OpenOptions::new().write(true).create_new(true).open(&target) {
            Ok(mut file) => {
                if let Err(err) = file.write_all(bytes).and_then(|_| file.sync_all()) {
                    let _ = fs::remove_file(&target);
                    return Err(err.into());
                }
                return Ok(name);
            }
            Err(err) if err.kind() == IoErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err.into()),
        }
    }
    Err(AppError::new(
        crate::error::ErrorKind::AlreadyExists,
        format!("Too many files named {stem}.{ext}"),
    ))
}

fn sanitize_stem(stem: &str) -> String {
    let cleaned: String = stem
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '\0' => '-',
            c if c.is_control() => '-',
            c => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_start_matches('.');
    if trimmed.is_empty() {
        "image".to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn import_image_in(
    doc_path: &str,
    source_path: &str,
    image_save_dir: &str,
    home: Option<&Path>,
) -> Result<(ImportedImage, PathBuf), AppError> {
    let dir = doc_dir(doc_path)?;
    let dir_str = dir
        .to_str()
        .ok_or_else(|| AppError::invalid_path("Non-UTF-8 document folder"))?;
    if source_path.trim().is_empty() {
        return Err(AppError::invalid_path("Source path must not be empty"));
    }
    let source = Path::new(source_path);
    let raw_ext = source
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default();
    let ext = normalize_image_ext(raw_ext)?;
    if !source.is_file() {
        return Err(AppError::not_found(format!("Image not found: {source_path}")));
    }
    let bytes = fs::read(source)?;
    validate_image(&ext, &bytes)?;

    let home_str = home.and_then(|p| p.to_str());
    let (save_dir_parsed, is_abs_or_tilde) =
        resolve_image_save_dir_parsed(dir_str, image_save_dir, home_str)?;
    let save_dir = save_dir_parsed.to_os_path_buf();
    let hint = if image_save_dir.trim().is_empty() {
        ASSETS_DIR
    } else {
        image_save_dir.trim()
    };
    ensure_target_is_not_file(&save_dir, hint)?;

    // Already inside the target folder: reference it instead of copying again.
    if let (Some(src_parent), Some(file_name)) = (source.parent(), source.file_name()) {
        if let (Ok(a), Ok(b)) = (
            crate::platform::canonicalize(src_parent),
            crate::platform::canonicalize(&save_dir),
        ) {
            if a == b {
                let name_str = file_name.to_string_lossy();
                let relative_path = compute_imported_link(
                    dir_str,
                    &dir,
                    &save_dir_parsed,
                    &save_dir,
                    &name_str,
                    is_abs_or_tilde,
                );
                return Ok((ImportedImage { relative_path }, source.to_path_buf()));
            }
        }
    }

    let stem = sanitize_stem(
        &source
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default(),
    );
    // Keep the original extension spelling (lowercased) so `.jpeg` stays `.jpeg`.
    let name = write_unique(&save_dir, &stem, &ext, &bytes)?;
    let saved_path = save_dir.join(&name);
    let relative_path = compute_imported_link(
        dir_str,
        &dir,
        &save_dir_parsed,
        &save_dir,
        &name,
        is_abs_or_tilde,
    );
    Ok((ImportedImage { relative_path }, saved_path))
}

pub fn import_image_impl(doc_path: &str, source_path: &str) -> Result<ImportedImage, AppError> {
    import_image_in(doc_path, source_path, "", None).map(|(img, _)| img)
}

pub fn pasted_stem(now: chrono::NaiveDateTime) -> String {
    format!("pasted-{}", now.format("%Y%m%d-%H%M%S"))
}

pub fn import_image_bytes_in(
    doc_path: &str,
    bytes_b64: &str,
    ext: &str,
    now: chrono::NaiveDateTime,
    image_save_dir: &str,
    home: Option<&Path>,
) -> Result<(ImportedImage, PathBuf), AppError> {
    let dir = doc_dir(doc_path)?;
    let dir_str = dir
        .to_str()
        .ok_or_else(|| AppError::invalid_path("Non-UTF-8 document folder"))?;
    let ext = normalize_image_ext(ext)?;
    let payload = bytes_b64
        .split_once(";base64,")
        .map(|(_, data)| data)
        .unwrap_or(bytes_b64)
        .trim();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|e| AppError::parse(format!("Invalid base64 image data: {e}")))?;
    validate_image(&ext, &bytes)?;

    let home_str = home.and_then(|p| p.to_str());
    let (save_dir_parsed, is_abs_or_tilde) =
        resolve_image_save_dir_parsed(dir_str, image_save_dir, home_str)?;
    let save_dir = save_dir_parsed.to_os_path_buf();
    let hint = if image_save_dir.trim().is_empty() {
        ASSETS_DIR
    } else {
        image_save_dir.trim()
    };
    ensure_target_is_not_file(&save_dir, hint)?;

    let name = write_unique(&save_dir, &pasted_stem(now), &ext, &bytes)?;
    let saved_path = save_dir.join(&name);
    let relative_path = compute_imported_link(
        dir_str,
        &dir,
        &save_dir_parsed,
        &save_dir,
        &name,
        is_abs_or_tilde,
    );
    Ok((ImportedImage { relative_path }, saved_path))
}

pub fn import_image_bytes_impl(
    doc_path: &str,
    bytes_b64: &str,
    ext: &str,
    now: chrono::NaiveDateTime,
) -> Result<ImportedImage, AppError> {
    import_image_bytes_in(doc_path, bytes_b64, ext, now, "", None).map(|(img, _)| img)
}

/// Adds a folder (recursively) to the asset protocol scope so `convertFileSrc` URLs load.
pub fn allow_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>, dir: &Path) -> Result<(), AppError> {
    use tauri::Manager;
    if dir.as_os_str().is_empty() || !dir.is_dir() {
        return Err(AppError::invalid_path(format!(
            "Not a folder: {}",
            dir.display()
        )));
    }
    app.asset_protocol_scope()
        .allow_directory(dir, true)
        .map_err(|e| AppError::new(crate::error::ErrorKind::Io, e.to_string()))
}

/// Allows the folder containing `file_path`; errors are ignored (best effort).
pub fn allow_parent_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>, file_path: &str) {
    if let Some(parent) = Path::new(file_path).parent() {
        let _ = allow_dir(app, parent);
    }
}

/// Allows one saved image file (and its canonical path) in the asset protocol scope (best effort).
fn allow_saved_file<R: tauri::Runtime>(app: &tauri::AppHandle<R>, saved_path: &Path) {
    use tauri::Manager;
    let scope = app.asset_protocol_scope();
    let _ = scope.allow_file(saved_path);
    if let Ok(canonical) = crate::platform::canonicalize(saved_path) {
        if canonical != saved_path {
            let _ = scope.allow_file(&canonical);
        }
    }
}

fn load_image_save_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> String {
    use tauri::Manager;
    app.path()
        .app_data_dir()
        .ok()
        .and_then(|dir| crate::settings::get_settings_in(&dir).ok())
        .map(|s| s.image_save_dir)
        .unwrap_or_default()
}

pub(crate) fn home_dir_of<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Option<PathBuf> {
    use tauri::Manager;
    app.path()
        .home_dir()
        .ok()
        .or_else(|| std::env::var_os("HOME").map(PathBuf::from))
        .or_else(|| std::env::var_os("USERPROFILE").map(PathBuf::from))
}

#[tauri::command]
pub fn import_image(
    app: tauri::AppHandle,
    doc_path: String,
    source_path: String,
) -> Result<ImportedImage, AppError> {
    let save_dir_setting = load_image_save_dir(&app);
    let home = home_dir_of(&app);
    let (result, saved_path) =
        import_image_in(&doc_path, &source_path, &save_dir_setting, home.as_deref())?;
    allow_parent_dir(&app, &doc_path);
    allow_saved_file(&app, &saved_path);
    Ok(result)
}

#[tauri::command]
pub fn import_image_bytes(
    app: tauri::AppHandle,
    doc_path: String,
    bytes: String,
    ext: String,
) -> Result<ImportedImage, AppError> {
    let now = chrono::Local::now().naive_local();
    let save_dir_setting = load_image_save_dir(&app);
    let home = home_dir_of(&app);
    let (result, saved_path) =
        import_image_bytes_in(&doc_path, &bytes, &ext, now, &save_dir_setting, home.as_deref())?;
    allow_parent_dir(&app, &doc_path);
    allow_saved_file(&app, &saved_path);
    Ok(result)
}

/// Prefix of the error message returned when a folder is too broad to expose.
pub const TOO_BROAD_MESSAGE: &str = "Image root folder is too broad";

/// True when exposing `path` (recursively) would open too much of the disk:
/// the filesystem root, or the home folder itself or any of its ancestors
/// (`/`, `/Users`, `/Users/<me>`). Both paths should already be canonical.
pub fn is_too_broad(path: &Path, home: Option<&Path>) -> bool {
    if path.parent().is_none() {
        return true;
    }
    home.is_some_and(|h| h.starts_with(path))
}

fn canonical_home<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Option<PathBuf> {
    use tauri::Manager;
    let home = app
        .path()
        .home_dir()
        .ok()
        .or_else(|| std::env::var_os("HOME").map(PathBuf::from))
        .or_else(|| std::env::var_os("USERPROFILE").map(PathBuf::from))?;
    Some(crate::platform::canonicalize(&home).unwrap_or(home))
}

/// Checks a requested asset folder (e.g. an image root that may come from a
/// downloaded document's front matter) before it is allowed recursively.
pub fn check_asset_dir(path: &Path, home: Option<&Path>) -> Result<PathBuf, AppError> {
    if path.as_os_str().is_empty() || !path.is_absolute() {
        return Err(AppError::invalid_path(format!(
            "Image root folder must be absolute: {}",
            path.display()
        )));
    }
    let canonical = crate::platform::canonicalize(path)
        .map_err(|_| AppError::invalid_path(format!("Not a folder: {}", path.display())))?;
    if is_too_broad(&canonical, home) {
        return Err(AppError::invalid_path(format!(
            "{TOO_BROAD_MESSAGE}: {}",
            path.display()
        )));
    }
    Ok(canonical)
}

#[tauri::command]
pub fn allow_asset_dir(app: tauri::AppHandle, path: String) -> Result<(), AppError> {
    let p = Path::new(&path);
    if p.is_file() {
        // The document's own folder: unchanged behaviour.
        allow_parent_dir(&app, &path);
        return Ok(());
    }
    let home = canonical_home(&app);
    let canonical = check_asset_dir(p, home.as_deref())?;
    allow_dir(&app, &canonical)
}

/// Image types the editor may *display* (WebKit decodes all of these). Wider
/// than `ALLOWED_IMAGE_EXTS`, which limits what gets imported into `assets/`.
pub const DISPLAY_IMAGE_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif", "tiff", "tif", "heic",
];

/// Checks a single image the editor wants to show from outside the folders
/// already in scope (e.g. `../images/pic.png`, #69). Symlinks are resolved
/// first, so the real target must be a regular file with an image extension.
/// Returns the canonical path.
pub fn check_asset_file(path: &Path) -> Result<PathBuf, AppError> {
    if path.as_os_str().is_empty() || !path.is_absolute() {
        return Err(AppError::invalid_path(format!(
            "Image path must be absolute: {}",
            path.display()
        )));
    }
    let canonical = crate::platform::canonicalize(path)
        .map_err(|_| AppError::not_found(format!("Image not found: {}", path.display())))?;
    if !canonical.is_file() {
        return Err(AppError::invalid_path(format!(
            "Not a file: {}",
            path.display()
        )));
    }
    let ext = canonical
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    if !DISPLAY_IMAGE_EXTS.contains(&ext.as_str()) {
        return Err(AppError::invalid_path(format!(
            "Not an image file: {}",
            path.display()
        )));
    }
    Ok(canonical)
}

/// Allows exactly one image file (not its folder) in the asset protocol scope.
#[tauri::command]
pub fn allow_asset_file(app: tauri::AppHandle, path: String) -> Result<(), AppError> {
    use tauri::Manager;
    let requested = Path::new(&path);
    let canonical = check_asset_file(requested)?;
    let scope = app.asset_protocol_scope();
    let to_err = |e: tauri::Error| AppError::new(crate::error::ErrorKind::Io, e.to_string());
    scope.allow_file(&canonical).map_err(to_err)?;
    // The WebView requests the path as written (it may go through a symlink or `..`).
    if requested != canonical {
        scope.allow_file(requested).map_err(to_err)?;
    }
    Ok(())
}

/// Maximum byte size allowed when embedding a local image as a `data:` URI (#144).
pub const MAX_IMAGE_DATA_URI_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageDataUriResult {
    /// `"ok"` when `data_uri` is present, or `"tooLarge"` when the file exceeds the limit.
    pub status: String,
    pub data_uri: Option<String>,
    pub size: u64,
}

fn mime_for_image_ext(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "svg" => Some("image/svg+xml"),
        _ => None,
    }
}

/// Reads a single local image as a `data:<mime>;base64,...` URI if it is a valid
/// web image within `max_bytes` (capped at `MAX_IMAGE_DATA_URI_BYTES`).
pub fn read_image_data_uri_impl(
    path: &Path,
    max_bytes: u64,
) -> Result<ImageDataUriResult, AppError> {
    let canonical = check_asset_file(path)?;
    let ext = canonical
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    let mime = mime_for_image_ext(&ext).ok_or_else(|| {
        AppError::invalid_path(format!(
            "Unsupported image type for data URI: .{} (allowed: png, jpg, jpeg, gif, webp, svg)",
            ext
        ))
    })?;
    let effective_limit = if max_bytes == 0 {
        MAX_IMAGE_DATA_URI_BYTES
    } else {
        max_bytes.min(MAX_IMAGE_DATA_URI_BYTES)
    };
    let size = fs::metadata(&canonical)?.len();
    if size > effective_limit {
        return Ok(ImageDataUriResult {
            status: "tooLarge".to_string(),
            data_uri: None,
            size,
        });
    }
    let bytes = fs::read(&canonical)?;
    let actual_size = bytes.len() as u64;
    if actual_size > effective_limit {
        return Ok(ImageDataUriResult {
            status: "tooLarge".to_string(),
            data_uri: None,
            size: actual_size,
        });
    }
    validate_image(&ext, &bytes)?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(ImageDataUriResult {
        status: "ok".to_string(),
        data_uri: Some(format!("data:{mime};base64,{b64}")),
        size: actual_size,
    })
}

#[tauri::command]
pub fn read_image_data_uri(
    path: String,
    max_bytes: Option<u64>,
) -> Result<ImageDataUriResult, AppError> {
    read_image_data_uri_impl(Path::new(&path), max_bytes.unwrap_or(MAX_IMAGE_DATA_URI_BYTES))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::ErrorKind;
    use tempfile::tempdir;

    #[test]
    fn too_broad_folders_are_rejected() {
        let home = Path::new("/tmp/kalamos-test/homedir");
        assert!(is_too_broad(Path::new("/"), Some(home)));
        assert!(is_too_broad(Path::new("/tmp/kalamos-test"), Some(home)));
        assert!(is_too_broad(Path::new("/tmp/kalamos-test/homedir"), Some(home)));
        assert!(!is_too_broad(
            Path::new("/tmp/kalamos-test/homedir/blog"),
            Some(home)
        ));
        assert!(!is_too_broad(Path::new("/tmp/x"), Some(home)));
        assert!(!is_too_broad(
            Path::new("/tmp/kalamos-test/other"),
            Some(home)
        ));
        // Without a known home only the filesystem root is refused.
        assert!(is_too_broad(Path::new("/"), None));
        assert!(!is_too_broad(Path::new("/tmp/kalamos-test"), None));
    }

    #[test]
    fn check_asset_dir_canonicalizes_before_judging() {
        let dir = tempdir().expect("tempdir");
        let home = crate::platform::canonicalize(dir.path()).unwrap();
        let blog = home.join("blog");
        fs::create_dir(&blog).unwrap();

        assert_eq!(check_asset_dir(&blog, Some(&home)).unwrap(), blog);
        // `blog/..` is the home folder itself once canonicalized.
        let err = check_asset_dir(&blog.join(".."), Some(&home)).unwrap_err();
        assert_eq!(err.kind, ErrorKind::InvalidPath);
        assert!(err.message.starts_with(TOO_BROAD_MESSAGE));
        // The filesystem root (`/` on Unix, `C:\` on Windows) is always too broad.
        let fs_root = home.ancestors().last().expect("filesystem root");
        let err = check_asset_dir(fs_root, Some(&home)).unwrap_err();
        assert!(err.message.starts_with(TOO_BROAD_MESSAGE));
        // Missing folders are an InvalidPath error, not "too broad".
        let err = check_asset_dir(&home.join("missing"), Some(&home)).unwrap_err();
        assert_eq!(err.kind, ErrorKind::InvalidPath);
        assert!(!err.message.starts_with(TOO_BROAD_MESSAGE));
        // Relative or empty folders are rejected without consulting cwd.
        let err = check_asset_dir(Path::new("relative/root"), Some(&home)).unwrap_err();
        assert_eq!(err.kind, ErrorKind::InvalidPath);
        let err = check_asset_dir(Path::new(""), Some(&home)).unwrap_err();
        assert_eq!(err.kind, ErrorKind::InvalidPath);
    }

    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13];
    const JPG: &[u8] = &[0xFF, 0xD8, 0xFF, 0xE0, 0, 16];
    const GIF: &[u8] = b"GIF89a\x01\x00\x01\x00";
    const WEBP: &[u8] = b"RIFF\x24\x00\x00\x00WEBPVP8 ";
    const SVG: &[u8] = b"\n  <svg xmlns=\"http://www.w3.org/2000/svg\"></svg>";

    fn setup() -> (tempfile::TempDir, String) {
        let dir = tempdir().expect("tempdir");
        let doc = dir.path().join("note.md");
        fs::write(&doc, "# note\n").unwrap();
        let doc_str = doc.to_str().unwrap().to_string();
        (dir, doc_str)
    }

    fn write_source(dir: &Path, name: &str, bytes: &[u8]) -> String {
        let src_dir = dir.join("incoming");
        fs::create_dir_all(&src_dir).unwrap();
        let p = src_dir.join(name);
        fs::write(&p, bytes).unwrap();
        p.to_str().unwrap().to_string()
    }

    #[test]
    fn copies_into_assets_and_returns_slash_relative_path() {
        let (dir, doc) = setup();
        let src = write_source(dir.path(), "cat.png", PNG);
        let out = import_image_impl(&doc, &src).expect("import");
        assert_eq!(out.relative_path, "assets/cat.png");
        assert_eq!(fs::read(dir.path().join("assets/cat.png")).unwrap(), PNG);
        // Source is untouched.
        assert!(Path::new(&src).exists());
    }

    #[test]
    fn name_collisions_get_numeric_suffixes() {
        let (dir, doc) = setup();
        let src = write_source(dir.path(), "cat.png", PNG);
        let a = import_image_impl(&doc, &src).unwrap();
        let b = import_image_impl(&doc, &src).unwrap();
        let c = import_image_impl(&doc, &src).unwrap();
        assert_eq!(a.relative_path, "assets/cat.png");
        assert_eq!(b.relative_path, "assets/cat-1.png");
        assert_eq!(c.relative_path, "assets/cat-2.png");
        for name in ["cat.png", "cat-1.png", "cat-2.png"] {
            assert!(dir.path().join("assets").join(name).is_file(), "{name}");
        }
    }

    #[test]
    fn spaces_are_percent_encoded_in_returned_path() {
        let (dir, doc) = setup();
        let src = write_source(dir.path(), "my photo (1).JPG", JPG);
        let out = import_image_impl(&doc, &src).unwrap();
        assert_eq!(out.relative_path, "assets/my%20photo%20%281%29.jpg");
        assert!(dir.path().join("assets/my photo (1).jpg").is_file());
    }

    #[test]
    fn accepts_all_supported_types() {
        let (dir, doc) = setup();
        for (name, bytes) in [
            ("a.png", PNG),
            ("b.jpg", JPG),
            ("c.jpeg", JPG),
            ("d.gif", GIF),
            ("e.webp", WEBP),
            ("f.svg", SVG),
        ] {
            let src = write_source(dir.path(), name, bytes);
            let out = import_image_impl(&doc, &src).unwrap_or_else(|e| panic!("{name}: {e}"));
            assert_eq!(out.relative_path, format!("assets/{name}"));
        }
    }

    #[test]
    fn rejects_unsupported_extension() {
        let (dir, doc) = setup();
        let src = write_source(dir.path(), "notes.txt", b"hello");
        let err = import_image_impl(&doc, &src).unwrap_err();
        assert_eq!(err.kind, ErrorKind::InvalidPath);
        let src = write_source(dir.path(), "noext", PNG);
        assert!(import_image_impl(&doc, &src).is_err());
        assert!(!dir.path().join("assets").exists());
    }

    #[test]
    fn rejects_mismatched_magic_bytes() {
        let (dir, doc) = setup();
        let fake = write_source(dir.path(), "fake.png", b"not really a png");
        let err = import_image_impl(&doc, &fake).unwrap_err();
        assert_eq!(err.kind, ErrorKind::Parse);
        let jpg_as_png = write_source(dir.path(), "x.png", JPG);
        assert!(import_image_impl(&doc, &jpg_as_png).is_err());
        let bad_svg = write_source(dir.path(), "x.svg", b"#!/bin/sh\necho hi");
        assert!(import_image_impl(&doc, &bad_svg).is_err());
        assert!(!dir.path().join("assets").exists());
    }

    #[test]
    fn magic_bytes_table() {
        assert!(matches_magic_bytes("png", PNG));
        assert!(!matches_magic_bytes("png", GIF));
        assert!(matches_magic_bytes("jpeg", JPG));
        assert!(matches_magic_bytes("gif", GIF));
        assert!(matches_magic_bytes("webp", WEBP));
        assert!(!matches_magic_bytes("webp", b"RIFF\0\0\0\0WAVE"));
        assert!(matches_magic_bytes("svg", "\u{feff}<?xml version=\"1.0\"?><svg/>".as_bytes()));
        assert!(matches_magic_bytes("svg", b"<!-- c --><svg/>"));
        assert!(!matches_magic_bytes("svg", b"<html></html>"));
    }

    #[test]
    fn requires_saved_document() {
        let dir = tempdir().unwrap();
        let src = write_source(dir.path(), "a.png", PNG);
        let err = import_image_impl("", &src).unwrap_err();
        assert_eq!(err.kind, ErrorKind::InvalidPath);
    }

    #[test]
    fn source_already_in_assets_is_not_copied_again() {
        let (dir, doc) = setup();
        let assets = dir.path().join("assets");
        fs::create_dir_all(&assets).unwrap();
        fs::write(assets.join("in place.png"), PNG).unwrap();
        let out = import_image_impl(&doc, assets.join("in place.png").to_str().unwrap()).unwrap();
        assert_eq!(out.relative_path, "assets/in%20place.png");
        assert_eq!(fs::read_dir(&assets).unwrap().count(), 1);
    }

    #[test]
    fn imports_pasted_bytes_with_timestamp_name() {
        let (dir, doc) = setup();
        let now = chrono::NaiveDate::from_ymd_opt(2026, 11, 19)
            .unwrap()
            .and_hms_opt(8, 5, 9)
            .unwrap();
        let b64 = base64::engine::general_purpose::STANDARD.encode(PNG);
        let a = import_image_bytes_impl(&doc, &b64, "png", now).unwrap();
        assert_eq!(a.relative_path, "assets/pasted-20261119-080509.png");
        let with_prefix = format!("data:image/png;base64,{b64}");
        let b = import_image_bytes_impl(&doc, &with_prefix, ".PNG", now).unwrap();
        assert_eq!(b.relative_path, "assets/pasted-20261119-080509-1.png");
        assert_eq!(
            fs::read(dir.path().join("assets/pasted-20261119-080509.png")).unwrap(),
            PNG
        );
    }

    #[test]
    fn pasted_bytes_are_validated() {
        let (_dir, doc) = setup();
        let now = chrono::NaiveDateTime::default();
        let b64 = base64::engine::general_purpose::STANDARD.encode(b"plain text");
        assert_eq!(
            import_image_bytes_impl(&doc, &b64, "png", now).unwrap_err().kind,
            ErrorKind::Parse
        );
        assert_eq!(
            import_image_bytes_impl(&doc, &b64, "bmp", now).unwrap_err().kind,
            ErrorKind::InvalidPath
        );
        assert_eq!(
            import_image_bytes_impl(&doc, "***", "png", now).unwrap_err().kind,
            ErrorKind::Parse
        );
    }

    fn asset_test_dir() -> tempfile::TempDir {
        let base = Path::new("/tmp/kalamos-test");
        fs::create_dir_all(base).unwrap();
        tempfile::Builder::new()
            .prefix("asset-file-")
            .tempdir_in(base)
            .unwrap()
    }

    #[test]
    fn asset_file_in_parent_folder_is_allowed() {
        let dir = asset_test_dir();
        let posts = dir.path().join("blog/_posts");
        let images = dir.path().join("blog/images");
        fs::create_dir_all(&posts).unwrap();
        fs::create_dir_all(&images).unwrap();
        fs::write(images.join("pic.png"), PNG).unwrap();
        fs::write(images.join("UPPER.JPG"), JPG).unwrap();
        let via_parent = posts.join("../images/pic.png");
        let got = check_asset_file(&via_parent).unwrap();
        assert_eq!(got, crate::platform::canonicalize(images.join("pic.png")).unwrap());
        assert!(check_asset_file(&posts.join("../images/UPPER.JPG")).is_ok());
    }

    #[test]
    fn asset_file_rejects_non_images_folders_and_missing() {
        let dir = asset_test_dir();
        let root = dir.path();
        fs::write(root.join("secret.txt"), b"nope").unwrap();
        fs::write(root.join("noext"), PNG).unwrap();
        fs::create_dir_all(root.join("folder.png")).unwrap();
        let kind = |p: &Path| check_asset_file(p).unwrap_err().kind;
        assert_eq!(kind(&root.join("secret.txt")), ErrorKind::InvalidPath);
        assert_eq!(kind(&root.join("noext")), ErrorKind::InvalidPath);
        assert_eq!(kind(&root.join("folder.png")), ErrorKind::InvalidPath);
        assert_eq!(kind(&root.join("missing.png")), ErrorKind::NotFound);
        assert_eq!(kind(Path::new("relative/pic.png")), ErrorKind::InvalidPath);
        assert_eq!(kind(Path::new("")), ErrorKind::InvalidPath);
    }

    #[cfg(unix)]
    #[test]
    fn asset_file_resolves_symlinks_before_checking() {
        let dir = asset_test_dir();
        let root = dir.path();
        fs::write(root.join("secret.txt"), b"nope").unwrap();
        fs::write(root.join("real.png"), PNG).unwrap();
        std::os::unix::fs::symlink(root.join("secret.txt"), root.join("disguised.png")).unwrap();
        std::os::unix::fs::symlink(root.join("real.png"), root.join("link.png")).unwrap();
        assert_eq!(
            check_asset_file(&root.join("disguised.png")).unwrap_err().kind,
            ErrorKind::InvalidPath
        );
        assert_eq!(
            check_asset_file(&root.join("link.png")).unwrap(),
            crate::platform::canonicalize(root.join("real.png")).unwrap()
        );
    }

    #[test]
    fn read_image_data_uri_encodes_valid_images_and_enforces_size_limit() {
        let dir = asset_test_dir();
        let root = dir.path();
        let png_path = root.join("pic.png");
        fs::write(&png_path, PNG).unwrap();
        let res = read_image_data_uri_impl(&png_path, 1024).unwrap();
        assert_eq!(res.status, "ok");
        assert_eq!(res.size, PNG.len() as u64);
        let expected_b64 = base64::engine::general_purpose::STANDARD.encode(PNG);
        assert_eq!(
            res.data_uri.as_deref(),
            Some(format!("data:image/png;base64,{expected_b64}").as_str())
        );

        let too_big = read_image_data_uri_impl(&png_path, 4).unwrap();
        assert_eq!(too_big.status, "tooLarge");
        assert!(too_big.data_uri.is_none());
        assert_eq!(too_big.size, PNG.len() as u64);

        let fake_png = root.join("fake.png");
        fs::write(&fake_png, b"not a png at all").unwrap();
        assert_eq!(
            read_image_data_uri_impl(&fake_png, 1024).unwrap_err().kind,
            ErrorKind::Parse
        );

        let bmp_path = root.join("pic.bmp");
        fs::write(&bmp_path, b"BM123456").unwrap();
        assert_eq!(
            read_image_data_uri_impl(&bmp_path, 1024).unwrap_err().kind,
            ErrorKind::InvalidPath
        );
    }

    #[test]
    fn expand_tilde_handles_posix_windows_and_missing_home() {
        assert_eq!(
            expand_tilde_path("~", Some("/tmp/kalamos-test/homedir")).unwrap(),
            "/tmp/kalamos-test/homedir"
        );
        assert_eq!(
            expand_tilde_path("~/blog/images", Some("/tmp/kalamos-test/homedir/")).unwrap(),
            "/tmp/kalamos-test/homedir/blog/images"
        );
        assert_eq!(
            expand_tilde_path(r"~\blog\images", Some(r"C:\Temp\Kalamos-Test\homedir")).unwrap(),
            r"C:\Temp\Kalamos-Test\homedir/blog\images"
        );
        // `~other` is not a home prefix; leave as literal relative folder.
        assert_eq!(
            expand_tilde_path("~other/images", Some("/tmp/kalamos-test/homedir")).unwrap(),
            "~other/images"
        );
        assert_eq!(
            expand_tilde_path("~/images", None).unwrap_err().kind,
            ErrorKind::InvalidPath
        );
        assert_eq!(
            expand_tilde_path("~", None).unwrap_err().kind,
            ErrorKind::InvalidPath
        );
    }

    #[test]
    fn resolve_image_save_dir_handles_default_relative_tilde_absolute_and_unicode() {
        let home = Some("/tmp/kalamos-test/homedir");
        // Empty / whitespace keeps <doc_dir>/assets.
        assert_eq!(
            resolve_image_save_dir_str("/tmp/kalamos-test/site/_posts", "", home).unwrap(),
            "/tmp/kalamos-test/site/_posts/assets"
        );
        assert_eq!(
            resolve_image_save_dir_str("/tmp/kalamos-test/site/_posts", "   ", home).unwrap(),
            "/tmp/kalamos-test/site/_posts/assets"
        );
        // Relative paths with `..`, `.`, trailing slash, spaces, and Chinese.
        assert_eq!(
            resolve_image_save_dir_str("/tmp/kalamos-test/site/_posts", "../images", home).unwrap(),
            "/tmp/kalamos-test/site/images"
        );
        assert_eq!(
            resolve_image_save_dir_str("/tmp/kalamos-test/site/_posts", "./assets/posts/", home)
                .unwrap(),
            "/tmp/kalamos-test/site/_posts/assets/posts"
        );
        assert_eq!(
            resolve_image_save_dir_str("/tmp/kalamos-test/site/_posts", ".", home).unwrap(),
            "/tmp/kalamos-test/site/_posts"
        );
        assert_eq!(
            resolve_image_save_dir_str(
                "/tmp/kalamos-test/我的部落格/_posts",
                "../圖片 資料夾 (1)",
                home
            )
            .unwrap(),
            "/tmp/kalamos-test/我的部落格/圖片 資料夾 (1)"
        );
        // Tilde and absolute POSIX paths.
        assert_eq!(
            resolve_image_save_dir_str("/tmp/kalamos-test/site/_posts", "~/blog/images", home)
                .unwrap(),
            "/tmp/kalamos-test/homedir/blog/images"
        );
        assert_eq!(
            resolve_image_save_dir_str(
                "/tmp/kalamos-test/site/_posts",
                "/tmp/kalamos-test/shared/img",
                home
            )
            .unwrap(),
            "/tmp/kalamos-test/shared/img"
        );
        // Windows paths (drive, backslash relative, tilde with Windows home).
        assert_eq!(
            resolve_image_save_dir_str(
                r"C:\Temp\Kalamos-Test\site\_posts",
                r"..\images",
                Some(r"C:\Temp\Kalamos-Test\homedir")
            )
            .unwrap(),
            "C:/Temp/Kalamos-Test/site/images"
        );
        assert_eq!(
            resolve_image_save_dir_str(
                r"C:\Temp\Kalamos-Test\site\_posts",
                r"D:\blog\images",
                Some(r"C:\Temp\Kalamos-Test\homedir")
            )
            .unwrap(),
            "D:/blog/images"
        );
        assert_eq!(
            resolve_image_save_dir_str(
                r"C:\Temp\Kalamos-Test\site\_posts",
                r"~\Pictures\blog",
                Some(r"C:\Temp\Kalamos-Test\homedir")
            )
            .unwrap(),
            "C:/Temp/Kalamos-Test/homedir/Pictures/blog"
        );
        // NUL byte is rejected.
        assert_eq!(
            resolve_image_save_dir_str("/tmp/kalamos-test/site/_posts", "../img\0bad", home)
                .unwrap_err()
                .kind,
            ErrorKind::InvalidPath
        );
    }

    #[test]
    fn markdown_image_link_computes_relative_cross_drive_and_encoded_paths() {
        // Basic POSIX relative cases.
        assert_eq!(
            markdown_image_link(
                "/tmp/kalamos-test/site/_posts",
                "/tmp/kalamos-test/site/_posts/assets/cat.png"
            ),
            "assets/cat.png"
        );
        assert_eq!(
            markdown_image_link(
                "/tmp/kalamos-test/site/_posts",
                "/tmp/kalamos-test/site/images/pasted-20261219-142236.png"
            ),
            "../images/pasted-20261219-142236.png"
        );
        assert_eq!(
            markdown_image_link(
                "/tmp/kalamos-test/site/_posts",
                "/tmp/kalamos-test/site/_posts/same.png"
            ),
            "same.png"
        );
        assert_eq!(
            markdown_image_link("/a/b/c/d", "/a/x/y/pic.png"),
            "../../../x/y/pic.png"
        );
        // Spaces, parentheses, percent, and Chinese characters.
        assert_eq!(
            markdown_image_link(
                "/tmp/kalamos-test/我的部落格/_posts",
                "/tmp/kalamos-test/我的部落格/圖片 資料夾 (1)/截圖 100% (2).png"
            ),
            "../圖片%20資料夾%20%281%29/截圖%20100%25%20%282%29.png"
        );
        // Windows same drive (case-insensitive drive & segments, mixed separators) => relative with `/`.
        assert_eq!(
            markdown_image_link(
                r"C:\Temp\Kalamos-Test\site\_posts",
                r"c:\temp\kalamos-test\site\images\pic.png"
            ),
            "../images/pic.png"
        );
        // Windows cross-drive => cannot compute relative path, falls back to absolute with `/`.
        assert_eq!(
            markdown_image_link(
                r"C:\Temp\Kalamos-Test\site\_posts",
                r"D:\blog images\圖片 (1).png"
            ),
            "D:/blog%20images/圖片%20%281%29.png"
        );
        // Windows UNC: same share => relative; different share or drive => absolute.
        assert_eq!(
            markdown_image_link(
                r"\\srv\share\site\_posts",
                r"\\SRV\SHARE\site\images\a.png"
            ),
            "../images/a.png"
        );
        assert_eq!(
            markdown_image_link(
                r"\\srv1\shareA\posts",
                r"\\srv2\shareB\images\a.png"
            ),
            "//srv2/shareB/images/a.png"
        );
        assert_eq!(
            markdown_image_link(
                r"C:\Temp\Kalamos-Test\posts",
                r"\\srv\share\images\a.png"
            ),
            "//srv/share/images/a.png"
        );
    }

    #[test]
    fn validate_image_save_dir_rejects_nul_and_existing_files() {
        let dir = asset_test_dir();
        let file = dir.path().join("not-a-dir.txt");
        fs::write(&file, b"hello").unwrap();
        let subdir = dir.path().join("images");
        fs::create_dir(&subdir).unwrap();

        assert!(validate_image_save_dir("", Some(dir.path())).is_ok());
        assert!(validate_image_save_dir("   ", Some(dir.path())).is_ok());
        assert!(validate_image_save_dir("../images", Some(dir.path())).is_ok());
        assert!(validate_image_save_dir(subdir.to_str().unwrap(), Some(dir.path())).is_ok());
        assert!(validate_image_save_dir(
            dir.path().join("does-not-exist-yet").to_str().unwrap(),
            Some(dir.path())
        )
        .is_ok());
        assert!(validate_image_save_dir("~/new-images", Some(dir.path())).is_ok());

        // NUL byte rejected.
        assert_eq!(
            validate_image_save_dir("bad\0dir", Some(dir.path()))
                .unwrap_err()
                .kind,
            ErrorKind::InvalidPath
        );
        // Existing file rejected directly, via tilde, and as an ancestor.
        assert_eq!(
            validate_image_save_dir(file.to_str().unwrap(), Some(dir.path()))
                .unwrap_err()
                .kind,
            ErrorKind::InvalidPath
        );
        assert_eq!(
            validate_image_save_dir("~/not-a-dir.txt", Some(dir.path()))
                .unwrap_err()
                .kind,
            ErrorKind::InvalidPath
        );
        assert_eq!(
            validate_image_save_dir(file.join("nested").to_str().unwrap(), Some(dir.path()))
                .unwrap_err()
                .kind,
            ErrorKind::InvalidPath
        );
        // Unresolvable tilde rejected.
        assert_eq!(
            validate_image_save_dir("~/images", None).unwrap_err().kind,
            ErrorKind::InvalidPath
        );
    }

    #[test]
    fn import_into_custom_relative_absolute_and_tilde_dirs() {
        let dir = asset_test_dir();
        let site = dir.path().join("site");
        let posts = site.join("_posts");
        fs::create_dir_all(&posts).unwrap();
        let doc = posts.join("x.md");
        fs::write(&doc, "# post\n").unwrap();
        let doc_str = doc.to_str().unwrap();

        let now = chrono::NaiveDate::from_ymd_opt(2026, 12, 19)
            .unwrap()
            .and_hms_opt(14, 22, 36)
            .unwrap();
        let b64 = base64::engine::general_purpose::STANDARD.encode(PNG);

        // 1. Relative `../images` creates `site/images/` and avoids overwriting.
        let (first, first_path) =
            import_image_bytes_in(doc_str, &b64, "png", now, "../images", None).unwrap();
        assert_eq!(first.relative_path, "../images/pasted-20261219-142236.png");
        assert!(site.join("images/pasted-20261219-142236.png").is_file());
        assert_eq!(
            crate::platform::canonicalize(&first_path).unwrap(),
            crate::platform::canonicalize(site.join("images/pasted-20261219-142236.png")).unwrap()
        );
        let (second, _) =
            import_image_bytes_in(doc_str, &b64, "png", now, "../images", None).unwrap();
        assert_eq!(second.relative_path, "../images/pasted-20261219-142236-1.png");
        assert!(site.join("images/pasted-20261219-142236-1.png").is_file());

        // 2. Absolute save dir still produces a relative Markdown link.
        let abs_images = site.join("abs images");
        let (abs_out, _) = import_image_bytes_in(
            doc_str,
            &b64,
            "png",
            now,
            abs_images.to_str().unwrap(),
            None,
        )
        .unwrap();
        assert_eq!(
            abs_out.relative_path,
            "../abs%20images/pasted-20261219-142236.png"
        );
        assert!(abs_images.join("pasted-20261219-142236.png").is_file());

        // 3. Tilde save dir expands against home and produces a relative Markdown link.
        let (tilde_out, _) = import_image_bytes_in(
            doc_str,
            &b64,
            "png",
            now,
            "~/圖片庫",
            Some(&site),
        )
        .unwrap();
        assert_eq!(
            tilde_out.relative_path,
            "../圖片庫/pasted-20261219-142236.png"
        );
        assert!(site.join("圖片庫/pasted-20261219-142236.png").is_file());

        // 4. Dropped image already inside target dir is referenced without copying.
        let existing = site.join("images/existing photo.png");
        fs::write(&existing, PNG).unwrap();
        let (reused, _) =
            import_image_in(doc_str, existing.to_str().unwrap(), "../images", None).unwrap();
        assert_eq!(reused.relative_path, "../images/existing%20photo.png");
        assert!(!site.join("images/existing photo-1.png").exists());

        // 5. Target blocked by a regular file errors explicitly and never falls back to assets/.
        let blocker = site.join("blocker");
        fs::write(&blocker, b"not a dir").unwrap();
        let err = import_image_bytes_in(doc_str, &b64, "png", now, "../blocker", None).unwrap_err();
        assert_eq!(err.kind, ErrorKind::InvalidPath);
        assert!(!posts.join("assets").exists());
    }
}
