use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::Manager;

use crate::error::AppError;
use crate::settings::{active_ui_locale, get_settings_in, UiLocale};
use crate::tree::{is_ignored_name, is_markdown_name};

pub const MAX_TEMPLATES: usize = 1_000;

pub const SAMPLE_ZH_TW_FILENAME: &str = "部落格文章.md";
pub const SAMPLE_ZH_TW_CONTENT: &str = include_str!("../../src/templates/samples/zh-TW.md");
pub const SAMPLE_EN_FILENAME: &str = "blog-post.md";
pub const SAMPLE_EN_CONTENT: &str = include_str!("../../src/templates/samples/en.md");

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateInfo {
    /// Relative path inside the templates directory using `/` separators.
    pub id: String,
    /// Display name (file stem without extension).
    pub name: String,
    /// Relative parent directory inside the templates directory (empty at top level).
    pub rel_dir: String,
    /// Absolute path on disk.
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplatesListing {
    pub dir: String,
    pub is_custom: bool,
    pub templates: Vec<TemplateInfo>,
}

pub fn sample_template_for_locale(locale: UiLocale) -> (&'static str, &'static str) {
    match locale {
        UiLocale::ZhTw => (SAMPLE_ZH_TW_FILENAME, SAMPLE_ZH_TW_CONTENT),
        UiLocale::En => (SAMPLE_EN_FILENAME, SAMPLE_EN_CONTENT),
    }
}

pub fn default_templates_dir_in(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("templates")
}

/// Ensures the default `templates/` directory exists under `app_data_dir`.
/// On first creation (when `templates/` did not exist yet), seeds one localized
/// sample template using `create_new(true)` so existing files are never overwritten.
pub fn ensure_default_templates_dir_in(
    app_data_dir: &Path,
    locale: UiLocale,
) -> Result<PathBuf, AppError> {
    let dir = default_templates_dir_in(app_data_dir);
    let existed = dir.exists();
    fs::create_dir_all(&dir)?;
    if !existed {
        let (filename, content) = sample_template_for_locale(locale);
        let sample_path = dir.join(filename);
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&sample_path)
        {
            Ok(mut file) => {
                file.write_all(content.as_bytes())?;
                file.sync_all()?;
            }
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {
                // Never overwrite an existing file (e.g. concurrent first-use call).
            }
            Err(err) => return Err(AppError::from(err)),
        }
    }
    Ok(dir)
}

/// Resolves the active templates directory: either the user-configured custom
/// folder (must exist and be a directory; never seeded) or the default
/// `app_data_dir/templates/` (auto-created & seeded on first use).
pub fn resolve_templates_dir_in(
    app_data_dir: &Path,
    custom_dir: Option<&str>,
    locale: UiLocale,
) -> Result<(PathBuf, bool), AppError> {
    if let Some(raw) = custom_dir.map(str::trim).filter(|s| !s.is_empty()) {
        let path = PathBuf::from(raw);
        if !path.exists() {
            return Err(AppError::not_found(format!(
                "Templates folder does not exist: {raw}"
            )));
        }
        if !path.is_dir() {
            return Err(AppError::invalid_path(format!(
                "Templates path is not a directory: {raw}"
            )));
        }
        Ok((path, true))
    } else {
        Ok((ensure_default_templates_dir_in(app_data_dir, locale)?, false))
    }
}

fn path_to_slash_string(path: &Path) -> Option<String> {
    path.to_str().map(|s| s.replace('\\', "/"))
}

fn collect_templates(
    root: &Path,
    current: &Path,
    out: &mut Vec<TemplateInfo>,
) -> Result<(), AppError> {
    if out.len() >= MAX_TEMPLATES {
        return Ok(());
    }
    let Ok(entries) = fs::read_dir(current) else {
        return Ok(());
    };
    let mut subdirs = Vec::new();
    for entry_res in entries {
        if out.len() >= MAX_TEMPLATES {
            break;
        }
        let Ok(entry) = entry_res else {
            continue;
        };
        let file_name = entry.file_name();
        let Some(name_str) = file_name.to_str() else {
            continue;
        };
        if is_ignored_name(name_str) {
            continue;
        }
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        let entry_path = entry.path();
        if file_type.is_dir() {
            subdirs.push(entry_path);
            continue;
        }
        if !file_type.is_file() || !is_markdown_name(name_str) {
            continue;
        }
        let Ok(rel) = entry_path.strip_prefix(root) else {
            continue;
        };
        let Some(id) = path_to_slash_string(rel) else {
            continue;
        };
        let Some(stem) = entry_path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let rel_dir = rel
            .parent()
            .and_then(path_to_slash_string)
            .unwrap_or_default();
        let Some(abs_path) = entry_path.to_str().map(ToOwned::to_owned) else {
            continue;
        };
        out.push(TemplateInfo {
            id,
            name: stem.to_string(),
            rel_dir,
            path: abs_path,
        });
    }
    subdirs.sort();
    for sub in subdirs {
        if out.len() >= MAX_TEMPLATES {
            break;
        }
        collect_templates(root, &sub, out)?;
    }
    Ok(())
}

pub fn list_templates_in(
    app_data_dir: &Path,
    custom_dir: Option<&str>,
    locale: UiLocale,
) -> Result<TemplatesListing, AppError> {
    let (dir, is_custom) = resolve_templates_dir_in(app_data_dir, custom_dir, locale)?;
    let mut templates = Vec::new();
    collect_templates(&dir, &dir, &mut templates)?;
    templates.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then_with(|| a.id.cmp(&b.id))
    });
    let dir_str = dir
        .to_str()
        .ok_or_else(|| AppError::invalid_path("Non-UTF-8 templates path"))?
        .to_string();
    Ok(TemplatesListing {
        dir: dir_str,
        is_custom,
        templates,
    })
}

fn is_safe_relative_template_id(id: &str) -> bool {
    if id.is_empty()
        || id != id.trim()
        || id.contains('\0')
        || id.contains('\\')
        || id.starts_with('/')
        || id.contains(':')
    {
        return false;
    }
    let path = Path::new(id);
    let mut has_normal = false;
    for comp in path.components() {
        match comp {
            Component::Normal(part) => {
                let Some(s) = part.to_str() else {
                    return false;
                };
                if is_ignored_name(s) {
                    return false;
                }
                has_normal = true;
            }
            _ => return false,
        }
    }
    has_normal && is_markdown_name(id)
}

pub fn read_template_in(
    app_data_dir: &Path,
    custom_dir: Option<&str>,
    locale: UiLocale,
    id: &str,
) -> Result<String, AppError> {
    if !is_safe_relative_template_id(id) {
        return Err(AppError::invalid_path(format!("Invalid template id: {id}")));
    }
    let (dir, _) = resolve_templates_dir_in(app_data_dir, custom_dir, locale)?;
    let canonical_root = fs::canonicalize(&dir)?;
    let target = dir.join(id);
    if !target.exists() {
        return Err(AppError::not_found(format!("Template not found: {id}")));
    }
    let canonical_target = fs::canonicalize(&target)?;
    if !canonical_target.starts_with(&canonical_root) || !canonical_target.is_file() {
        return Err(AppError::invalid_path(format!(
            "Template path escapes templates directory: {id}"
        )));
    }
    let bytes = fs::read(&canonical_target)?;
    String::from_utf8(bytes).map_err(|e| AppError::parse(e.to_string()))
}

#[tauri::command]
pub fn list_templates(app: tauri::AppHandle) -> Result<TemplatesListing, AppError> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::invalid_path(e.to_string()))?;
    let settings = get_settings_in(&app_data_dir)?;
    let locale = active_ui_locale(&app);
    list_templates_in(&app_data_dir, settings.templates_dir.as_deref(), locale)
}

#[tauri::command]
pub fn read_template(app: tauri::AppHandle, id: String) -> Result<String, AppError> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::invalid_path(e.to_string()))?;
    let settings = get_settings_in(&app_data_dir)?;
    let locale = active_ui_locale(&app);
    read_template_in(
        &app_data_dir,
        settings.templates_dir.as_deref(),
        locale,
        &id,
    )
}

/// #187: show the active templates folder in Finder / Explorer; returns its path.
#[tauri::command]
pub fn open_templates_dir(app: tauri::AppHandle) -> Result<String, AppError> {
    use tauri_plugin_opener::OpenerExt;
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::invalid_path(e.to_string()))?;
    let settings = get_settings_in(&app_data_dir)?;
    let locale = active_ui_locale(&app);
    let (templates_dir, _) =
        resolve_templates_dir_in(&app_data_dir, settings.templates_dir.as_deref(), locale)?;
    let path = templates_dir
        .to_str()
        .ok_or_else(|| AppError::invalid_path("Non-UTF-8 templates path"))?
        .to_string();
    app.opener()
        .open_path(path.clone(), None::<&str>)
        .map_err(|e| AppError::new(crate::error::ErrorKind::Io, e.to_string()))?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::ErrorKind;
    use tempfile::tempdir;

    #[test]
    fn first_use_creates_default_dir_and_seeds_localized_sample_once() {
        let zh_dir = tempdir().expect("tempdir");
        let zh_listing = list_templates_in(zh_dir.path(), None, UiLocale::ZhTw).expect("list zh");
        assert!(!zh_listing.is_custom);
        assert_eq!(zh_listing.templates.len(), 1);
        assert_eq!(zh_listing.templates[0].id, SAMPLE_ZH_TW_FILENAME);
        assert_eq!(zh_listing.templates[0].name, "部落格文章");
        let content =
            read_template_in(zh_dir.path(), None, UiLocale::ZhTw, SAMPLE_ZH_TW_FILENAME)
                .expect("read zh sample");
        assert_eq!(content, SAMPLE_ZH_TW_CONTENT);

        // User edits or deletes the sample: subsequent calls must not overwrite or re-seed it.
        let sample_path = zh_dir.path().join("templates").join(SAMPLE_ZH_TW_FILENAME);
        fs::write(&sample_path, "# custom edited").unwrap();
        let after_edit =
            read_template_in(zh_dir.path(), None, UiLocale::ZhTw, SAMPLE_ZH_TW_FILENAME).unwrap();
        assert_eq!(after_edit, "# custom edited");

        fs::remove_file(&sample_path).unwrap();
        let after_delete = list_templates_in(zh_dir.path(), None, UiLocale::ZhTw).unwrap();
        assert!(after_delete.templates.is_empty());

        // English locale seeds the English sample.
        let en_dir = tempdir().expect("tempdir");
        let en_listing = list_templates_in(en_dir.path(), None, UiLocale::En).expect("list en");
        assert_eq!(en_listing.templates.len(), 1);
        assert_eq!(en_listing.templates[0].id, SAMPLE_EN_FILENAME);
        assert_eq!(en_listing.templates[0].name, "blog-post");
    }

    #[test]
    fn custom_templates_dir_lists_nested_markdown_and_never_auto_seeds() {
        let app_dir = tempdir().expect("app tempdir");
        let custom_dir = tempdir().expect("custom tempdir");
        let custom_str = custom_dir.path().to_str().unwrap();

        // Empty custom dir stays empty (never seeded).
        let empty = list_templates_in(app_dir.path(), Some(custom_str), UiLocale::En).unwrap();
        assert!(empty.is_custom);
        assert!(empty.templates.is_empty());

        // Add markdown, nested markdown, hidden, and non-markdown files.
        fs::write(custom_dir.path().join("zebra.md"), "# Zebra").unwrap();
        fs::create_dir_all(custom_dir.path().join("blog")).unwrap();
        fs::write(custom_dir.path().join("blog/Article.md"), "# Article").unwrap();
        fs::write(custom_dir.path().join(".hidden.md"), "ignored").unwrap();
        fs::write(custom_dir.path().join("notes.txt"), "ignored").unwrap();

        let listed = list_templates_in(app_dir.path(), Some(custom_str), UiLocale::En).unwrap();
        assert_eq!(listed.templates.len(), 2);
        assert_eq!(listed.templates[0].id, "blog/Article.md");
        assert_eq!(listed.templates[0].name, "Article");
        assert_eq!(listed.templates[0].rel_dir, "blog");
        assert_eq!(listed.templates[1].id, "zebra.md");
        assert_eq!(listed.templates[1].name, "zebra");
        assert_eq!(listed.templates[1].rel_dir, "");

        let body =
            read_template_in(app_dir.path(), Some(custom_str), UiLocale::En, "blog/Article.md")
                .unwrap();
        assert_eq!(body, "# Article");

        // Non-existent custom dir returns NotFound.
        let missing = custom_dir.path().join("does-not-exist");
        let err =
            list_templates_in(app_dir.path(), Some(missing.to_str().unwrap()), UiLocale::En)
                .unwrap_err();
        assert_eq!(err.kind, ErrorKind::NotFound);
    }

    #[test]
    fn read_template_rejects_traversal_and_invalid_ids() {
        let dir = tempdir().expect("tempdir");
        list_templates_in(dir.path(), None, UiLocale::En).unwrap();
        fs::write(dir.path().join("secret.md"), "secret").unwrap();

        for invalid in [
            "",
            "../secret.md",
            "sub/../../secret.md",
            "/etc/passwd.md",
            "a\\b.md",
            ".hidden.md",
            "notes.txt",
            "C:evil.md",
        ] {
            let err = read_template_in(dir.path(), None, UiLocale::En, invalid).unwrap_err();
            assert_eq!(
                err.kind,
                ErrorKind::InvalidPath,
                "expected InvalidPath for {invalid:?}"
            );
        }

        let missing = read_template_in(dir.path(), None, UiLocale::En, "nope.md").unwrap_err();
        assert_eq!(missing.kind, ErrorKind::NotFound);
    }
}
