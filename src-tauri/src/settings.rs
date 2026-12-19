use std::fs;
use std::path::Path;
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use tauri::Manager;

use crate::error::{AppError, ErrorKind};
use crate::files::save_file_impl;

static SETTINGS_WRITE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum SidebarTab {
    #[default]
    Tree,
    List,
    Outline,
    /// #73 B: folder search.
    Search,
}

/// #74: what the app shows when it starts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum StartupBehavior {
    /// Reopen the last folder in the sidebar (behaviour before #74).
    #[default]
    RestoreFolder,
    /// Start with an empty document and no folder.
    Blank,
}

/// #137: which built-in dark theme "system" uses when the OS is in dark mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum DarkTheme {
    #[default]
    Melan,
    Nyx,
}

impl<'de> Deserialize<'de> for DarkTheme {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        // An unsupported or malformed dark theme falls back to Melan without
        // resetting unrelated settings.
        let raw = serde_json::Value::deserialize(deserializer)?;
        Ok(match raw.as_str() {
            Some("nyx") => Self::Nyx,
            _ => Self::Melan,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Default)]
pub enum UiLocale {
    #[default]
    #[serde(rename = "zh-TW")]
    ZhTw,
    #[serde(rename = "en")]
    En,
}

impl UiLocale {
    pub fn from_setting_str(raw: &str) -> Option<Self> {
        match raw {
            "zh-TW" => Some(Self::ZhTw),
            "en" => Some(Self::En),
            _ => None,
        }
    }
}

impl<'de> Deserialize<'de> for UiLocale {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        // An unsupported or malformed locale must not reset unrelated settings.
        let raw = serde_json::Value::deserialize(deserializer)?;
        Ok(raw.as_str().and_then(Self::from_setting_str).unwrap_or_default())
    }
}

fn deserialize_optional_ui_locale<'de, D>(deserializer: D) -> Result<Option<UiLocale>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    // An unsupported or malformed locale falls back to system locale without
    // resetting unrelated settings.
    let raw = serde_json::Value::deserialize(deserializer)?;
    Ok(raw.as_str().and_then(UiLocale::from_setting_str))
}

/// Maps a BCP-47 / POSIX system locale tag to the default UI locale:
/// any `zh` locale uses Traditional Chinese (`zh-TW`); all others use English (`en`).
pub fn default_ui_locale_for_tag(tag: Option<&str>) -> UiLocale {
    let Some(raw) = tag else {
        return UiLocale::En;
    };
    let lower = raw.trim().to_ascii_lowercase();
    if lower == "zh"
        || lower.starts_with("zh-")
        || lower.starts_with("zh_")
        || lower.starts_with("zh.")
    {
        UiLocale::ZhTw
    } else {
        UiLocale::En
    }
}

pub fn resolve_ui_locale(stored: Option<UiLocale>, system_locale: Option<&str>) -> UiLocale {
    stored.unwrap_or_else(|| default_ui_locale_for_tag(system_locale))
}

pub fn current_system_locale() -> Option<String> {
    sys_locale::get_locale()
}

fn default_welcome_shown_on_disk() -> bool {
    true
}

fn default_smart_paste() -> bool {
    true
}

fn default_slash_menu() -> bool {
    true
}

/// #169: one named tab remembered across launches.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedTab {
    pub path: String,
    #[serde(default)]
    pub cursor: usize,
    #[serde(default)]
    pub scroll_top: u32,
}

fn deserialize_open_tabs<'de, D>(deserializer: D) -> Result<Vec<SavedTab>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    // A malformed openTabs entry must not reset unrelated settings.
    let raw = serde_json::Value::deserialize(deserializer)?;
    let Some(items) = raw.as_array() else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for item in items {
        if let Ok(tab) = serde_json::from_value::<SavedTab>(item.clone()) {
            if !tab.path.trim().is_empty() {
                out.push(tab);
            }
        }
    }
    Ok(out)
}

fn deserialize_optional_string<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let raw = serde_json::Value::deserialize(deserializer)?;
    Ok(raw
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .map(ToOwned::to_owned))
}

fn deserialize_image_save_dir<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: serde::Deserializer<'de>,
{
    // A missing, null, or malformed imageSaveDir falls back to "" without
    // resetting unrelated settings.
    let raw = serde_json::Value::deserialize(deserializer)?;
    Ok(raw
        .as_str()
        .map(|s| s.trim().to_string())
        .unwrap_or_default())
}

fn deserialize_seen_notices<'de, D>(deserializer: D) -> Result<Vec<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    // A malformed seenNotices entry must not reset unrelated settings.
    let raw = serde_json::Value::deserialize(deserializer)?;
    let Some(items) = raw.as_array() else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for item in items {
        if let Some(s) = item.as_str() {
            let trimmed = s.trim();
            if !trimmed.is_empty() && !out.iter().any(|existing| existing == trimmed) {
                out.push(trimmed.to_string());
            }
        }
    }
    Ok(out)
}

pub const DEFAULT_FONT_SIZE: u32 = 17;
pub const DEFAULT_CONTENT_WIDTH: u32 = 720;
pub const DEFAULT_HISTORY_MAX_VERSIONS: u32 = 50;
pub const DEFAULT_HISTORY_MAX_TOTAL_MB: u32 = 200;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub theme: String,
    /// #137: built-in dark theme used when `theme == "system"` and the OS is dark.
    pub system_dark_theme: DarkTheme,
    /// The UI language to use the next time the app starts (`None` = follow system language).
    #[serde(
        default,
        deserialize_with = "deserialize_optional_ui_locale",
        skip_serializing_if = "Option::is_none"
    )]
    pub ui_locale: Option<UiLocale>,
    pub last_folder: Option<String>,
    pub sidebar_visible: bool,
    pub sidebar_tab: SidebarTab,
    pub source_mode: bool,
    pub code_line_numbers: bool,
    pub math_auto_number: bool,
    /// IM-04: folder that `/`-rooted image paths resolve against.
    pub image_root_dir: Option<String>,
    /// #248: folder where pasted/dropped images are saved (`""` = `<doc dir>/assets/`).
    #[serde(default, deserialize_with = "deserialize_image_save_dir")]
    pub image_save_dir: String,
    /// WM-01 Ataraxia focus mode (F8).
    pub focus_mode: bool,
    /// WM-02 Stichos typewriter mode (F9).
    pub typewriter_mode: bool,
    /// IM-05: image upload program (absolute path or a name found in PATH).
    pub upload_command: Option<String>,
    /// IM-05: fixed arguments before the image paths.
    pub upload_args: Vec<String>,
    /// IM-05: upload pasted / dropped images right after importing them.
    pub upload_on_insert: bool,
    /// ED-09: auto-close ( [ { " ' and full-width pairs (Cmd+Opt+P).
    pub auto_pair_brackets: bool,
    /// ED-09: auto-close Markdown * _ ` ~ (Cmd+Opt+Shift+P).
    pub auto_pair_markdown: bool,
    /// #174: convert pasted HTML (web pages, Google Docs, Word) to Markdown (default on).
    #[serde(default = "default_smart_paste")]
    pub smart_paste: bool,
    /// #226: show the `/` insert menu when typing `/` at the start of an empty line (default on).
    #[serde(default = "default_slash_menu")]
    pub slash_menu: bool,
    /// #74 preferences: startup behaviour.
    pub startup_behavior: StartupBehavior,
    /// #74 preferences: autosave named documents after typing stops.
    pub auto_save: bool,
    /// #91 preferences: check for updates in the background on startup.
    pub auto_check_updates: bool,
    /// #74 preferences: editor font size in px (`--k-font-size`).
    pub font_size: u32,
    /// #74 preferences: content column width in px (`--k-max-width`).
    pub content_width: u32,
    /// #104: recently opened / saved file paths (newest first, up to 20).
    pub recent_files: Vec<String>,
    /// #148: keep local version history snapshots on save (default on).
    pub history_enabled: bool,
    /// #148: maximum snapshots kept per file (default 50).
    pub history_max_versions: u32,
    /// #148: maximum total local history size in MB across all files (default 200).
    pub history_max_total_mb: u32,
    /// #147: whether the first-launch welcome document has already been shown.
    /// Absent in older settings files on disk, where it defaults to `true` so
    /// existing users are unaffected; `Settings::default()` (no file yet) is `false`.
    #[serde(default = "default_welcome_shown_on_disk")]
    pub welcome_shown: bool,
    /// #169: named tabs open in the previous session (order, cursor, scrollTop).
    #[serde(default, deserialize_with = "deserialize_open_tabs")]
    pub open_tabs: Vec<SavedTab>,
    /// #169: path of the active named tab in the previous session.
    #[serde(default, deserialize_with = "deserialize_optional_string")]
    pub active_tab: Option<String>,
    /// #187: custom folder for document templates (`None` = default `templates/` under app data dir).
    #[serde(default, deserialize_with = "deserialize_optional_string")]
    pub templates_dir: Option<String>,
    /// #213: feature notice IDs already shown (or skipped on fresh install).
    /// Absent in older settings files on disk, where it defaults to empty.
    #[serde(default, deserialize_with = "deserialize_seen_notices")]
    pub seen_notices: Vec<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "system".to_string(),
            system_dark_theme: DarkTheme::Melan,
            ui_locale: None,
            last_folder: None,
            sidebar_visible: false,
            sidebar_tab: SidebarTab::Tree,
            source_mode: false,
            code_line_numbers: false,
            math_auto_number: false,
            image_root_dir: None,
            image_save_dir: String::new(),
            focus_mode: false,
            typewriter_mode: false,
            upload_command: None,
            upload_args: Vec::new(),
            upload_on_insert: false,
            auto_pair_brackets: true,
            auto_pair_markdown: true,
            smart_paste: true,
            slash_menu: true,
            startup_behavior: StartupBehavior::RestoreFolder,
            auto_save: true,
            auto_check_updates: true,
            font_size: DEFAULT_FONT_SIZE,
            content_width: DEFAULT_CONTENT_WIDTH,
            recent_files: Vec::new(),
            history_enabled: true,
            history_max_versions: DEFAULT_HISTORY_MAX_VERSIONS,
            history_max_total_mb: DEFAULT_HISTORY_MAX_TOTAL_MB,
            welcome_shown: false,
            open_tabs: Vec::new(),
            active_tab: None,
            templates_dir: None,
            seen_notices: Vec::new(),
        }
    }
}

pub fn get_settings_in(app_data_dir: &Path) -> Result<Settings, AppError> {
    let settings_path = app_data_dir.join("settings.json");
    if !settings_path.exists() {
        return Ok(Settings::default());
    }
    let raw = match fs::read_to_string(&settings_path) {
        Ok(s) => s,
        Err(err) => {
            eprintln!("Failed to read settings.json, falling back to defaults: {err}");
            return Ok(Settings { welcome_shown: true, ..Settings::default() });
        }
    };
    match serde_json::from_str::<Settings>(&raw) {
        Ok(settings) => Ok(settings),
        Err(err) => {
            eprintln!("Corrupted settings.json, falling back to defaults: {err}");
            Ok(Settings { welcome_shown: true, ..Settings::default() })
        }
    }
}

/// Startup locale shared by the native menu and the WebView until the app quits.
pub struct ActiveUiLocale(OnceLock<UiLocale>);

impl Default for ActiveUiLocale {
    fn default() -> Self {
        Self::new()
    }
}

impl ActiveUiLocale {
    pub fn new() -> Self {
        Self(OnceLock::new())
    }

    fn load_for(app_data_dir: Option<&Path>, system_locale: Option<&str>) -> UiLocale {
        let stored = app_data_dir
            .and_then(|dir| get_settings_in(dir).ok())
            .and_then(|settings| settings.ui_locale);
        resolve_ui_locale(stored, system_locale)
    }

    /// Resolves and caches the active startup locale once.
    pub fn resolve<R: tauri::Runtime>(&self, app: &tauri::AppHandle<R>) -> UiLocale {
        *self.0.get_or_init(|| {
            let app_data_dir = app.path().app_data_dir().ok();
            let system_locale = current_system_locale();
            Self::load_for(app_data_dir.as_deref(), system_locale.as_deref())
        })
    }
}

/// Reads (initializing on first call) the managed `ActiveUiLocale` state.
pub(crate) fn active_ui_locale<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> UiLocale {
    app.state::<ActiveUiLocale>().resolve(app)
}

#[tauri::command]
pub fn get_active_ui_locale(
    app: tauri::AppHandle,
    active: tauri::State<'_, ActiveUiLocale>,
) -> UiLocale {
    active.resolve(&app)
}

/// Keep the on-disk uploader (which runs a local program) and the locale
/// (written only by `set_ui_locale`, so a stale settings copy cannot reset it).
pub fn keep_protected_from_disk(incoming: &Settings, on_disk: &Settings) -> Settings {
    Settings {
        upload_command: on_disk.upload_command.clone(),
        upload_args: on_disk.upload_args.clone(),
        ui_locale: on_disk.ui_locale,
        ..incoming.clone()
    }
}

fn try_update_settings_in(
    app_data_dir: &Path,
    update: impl FnOnce(Settings) -> Result<Settings, AppError>,
) -> Result<(), AppError> {
    // A general settings save and a locale save must not overwrite each other.
    let _guard = SETTINGS_WRITE_LOCK
        .lock()
        .map_err(|_| AppError::new(ErrorKind::Io, "settings write lock poisoned"))?;
    fs::create_dir_all(app_data_dir)?;
    let settings_path = app_data_dir.join("settings.json");
    let settings_path_str = settings_path
        .to_str()
        .ok_or_else(|| AppError::invalid_path("Non-UTF-8 settings path"))?;
    let updated = update(get_settings_in(app_data_dir)?)?;
    let json = serde_json::to_string_pretty(&updated)?;
    save_file_impl(settings_path_str, &json)?;
    Ok(())
}

fn update_settings_in(
    app_data_dir: &Path,
    update: impl FnOnce(Settings) -> Settings,
) -> Result<(), AppError> {
    try_update_settings_in(app_data_dir, |s| Ok(update(s)))
}

fn default_home_dir() -> Option<std::path::PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(std::path::PathBuf::from)
}

/// Write settings, validating any changed `imageSaveDir` and preserving the
/// stored `uploadCommand`, `uploadArgs` and `uiLocale`.
pub fn set_settings_in_with_home(
    app_data_dir: &Path,
    settings: &Settings,
    home: Option<&Path>,
) -> Result<(), AppError> {
    try_update_settings_in(app_data_dir, |on_disk| {
        let trimmed = settings.image_save_dir.trim();
        if trimmed != on_disk.image_save_dir {
            crate::images::validate_image_save_dir(&settings.image_save_dir, home)?;
        }
        let mut merged = keep_protected_from_disk(settings, &on_disk);
        merged.image_save_dir = trimmed.to_string();
        Ok(merged)
    })
}

/// Write settings, preserving the stored `uploadCommand`, `uploadArgs` and `uiLocale`.
pub fn set_settings_in(app_data_dir: &Path, settings: &Settings) -> Result<(), AppError> {
    let home = default_home_dir();
    set_settings_in_with_home(app_data_dir, settings, home.as_deref())
}

fn set_ui_locale_in(app_data_dir: &Path, locale: UiLocale) -> Result<(), AppError> {
    update_settings_in(app_data_dir, |settings| Settings {
        ui_locale: Some(locale),
        ..settings
    })
}

#[tauri::command]
pub fn get_settings(app: tauri::AppHandle) -> Result<Settings, AppError> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::invalid_path(e.to_string()))?;
    get_settings_in(&app_data_dir)
}

#[tauri::command]
pub fn set_settings(app: tauri::AppHandle, settings: Settings) -> Result<(), AppError> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::invalid_path(e.to_string()))?;
    let home = crate::images::home_dir_of(&app);
    set_settings_in_with_home(&app_data_dir, &settings, home.as_deref())
}

/// Save the language for the next launch without changing the active locale.
#[tauri::command]
pub fn set_ui_locale(app: tauri::AppHandle, locale: UiLocale) -> Result<(), AppError> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::invalid_path(e.to_string()))?;
    set_ui_locale_in(&app_data_dir, locale)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn get_settings_returns_defaults_when_missing() {
        let dir = tempdir().expect("tempdir");
        let s = get_settings_in(dir.path()).expect("default settings");
        assert_eq!(s, Settings::default());

        let v = serde_json::to_value(&s).unwrap();
        assert_eq!(v["theme"], "system");
        assert_eq!(v["systemDarkTheme"], "melan");
        assert!(v.get("uiLocale").is_none());
        assert!(v["lastFolder"].is_null());
        assert_eq!(v["sidebarVisible"], false);
        assert_eq!(v["sidebarTab"], "tree");
        assert_eq!(v["sourceMode"], false);
        assert_eq!(v["codeLineNumbers"], false);
        assert_eq!(v["mathAutoNumber"], false);
        assert!(v["imageRootDir"].is_null());
        assert_eq!(v["imageSaveDir"], "");
        assert_eq!(v["focusMode"], false);
        assert_eq!(v["typewriterMode"], false);
        assert!(v["uploadCommand"].is_null());
        assert_eq!(v["uploadArgs"], serde_json::json!([]));
        assert_eq!(v["uploadOnInsert"], false);
        assert_eq!(v["autoPairBrackets"], true);
        assert_eq!(v["autoPairMarkdown"], true);
        assert_eq!(v["smartPaste"], true);
        assert_eq!(v["slashMenu"], true);
        assert_eq!(v["startupBehavior"], "restoreFolder");
        assert_eq!(v["autoSave"], true);
        assert_eq!(v["autoCheckUpdates"], true);
        assert_eq!(v["fontSize"], 17);
        assert_eq!(v["contentWidth"], 720);
        assert_eq!(v["recentFiles"], serde_json::json!([]));
        assert_eq!(v["historyEnabled"], true);
        assert_eq!(v["historyMaxVersions"], 50);
        assert_eq!(v["historyMaxTotalMb"], 200);
        assert_eq!(v["welcomeShown"], false);
        assert_eq!(v["openTabs"], serde_json::json!([]));
        assert!(v["activeTab"].is_null());
        assert!(v["templatesDir"].is_null());
        assert_eq!(v["seenNotices"], serde_json::json!([]));
    }

    #[test]
    fn set_and_get_settings_roundtrip() {
        let dir = tempdir().expect("tempdir");
        let updated = Settings {
            theme: "melan".to_string(),
            system_dark_theme: DarkTheme::Nyx,
            ui_locale: None,
            last_folder: Some("/tmp/kalamos-test/Notes".to_string()),
            sidebar_visible: true,
            sidebar_tab: SidebarTab::Outline,
            source_mode: true,
            code_line_numbers: true,
            math_auto_number: true,
            image_root_dir: Some("/tmp/kalamos-test/blog".to_string()),
            image_save_dir: "../images".to_string(),
            focus_mode: true,
            typewriter_mode: true,
            // Protected keys: cannot be written through set_settings (see below).
            upload_command: None,
            upload_args: Vec::new(),
            upload_on_insert: true,
            auto_pair_brackets: false,
            auto_pair_markdown: false,
            smart_paste: false,
            slash_menu: false,
            startup_behavior: StartupBehavior::Blank,
            auto_save: false,
            auto_check_updates: false,
            font_size: 20,
            content_width: 960,
            recent_files: vec![
                "/tmp/kalamos-test/Notes/a.md".to_string(),
                "/tmp/kalamos-test/Notes/b.md".to_string(),
            ],
            history_enabled: false,
            history_max_versions: 25,
            history_max_total_mb: 100,
            welcome_shown: true,
            open_tabs: vec![
                SavedTab {
                    path: "/tmp/kalamos-test/Notes/a.md".to_string(),
                    cursor: 12,
                    scroll_top: 240,
                },
                SavedTab {
                    path: "/tmp/kalamos-test/Notes/b.md".to_string(),
                    cursor: 0,
                    scroll_top: 0,
                },
            ],
            active_tab: Some("/tmp/kalamos-test/Notes/a.md".to_string()),
            templates_dir: Some("/tmp/kalamos-test/templates".to_string()),
            seen_notices: vec!["auto-pair-markdown".to_string()],
        };
        set_settings_in(dir.path(), &updated).expect("set_settings");
        let loaded = get_settings_in(dir.path()).expect("get_settings");
        assert_eq!(loaded, updated);
    }

    #[test]
    fn locale_save_preserves_other_settings_and_survives_stale_saves() {
        let dir = tempdir().unwrap();
        let previous = Settings {
            theme: "papyros".into(),
            auto_save: false,
            ..Settings::default()
        };
        set_settings_in(dir.path(), &previous).unwrap();
        // General settings writes must not lock in a uiLocale when unset.
        let raw_before: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.path().join("settings.json")).unwrap())
                .unwrap();
        assert!(raw_before.get("uiLocale").is_none());

        set_ui_locale_in(dir.path(), UiLocale::En).unwrap();
        let stored = get_settings_in(dir.path()).unwrap();
        assert_eq!(stored, Settings { ui_locale: Some(UiLocale::En), ..previous.clone() });
        assert_eq!(serde_json::to_value(stored).unwrap()["uiLocale"], "en");

        let stale = Settings { font_size: 22, ..previous };
        set_settings_in(dir.path(), &stale).unwrap();
        assert_eq!(
            get_settings_in(dir.path()).unwrap(),
            Settings { ui_locale: Some(UiLocale::En), ..stale }
        );
    }

    #[test]
    fn unknown_ui_locale_does_not_reset_other_settings() {
        let dir = tempdir().unwrap();
        for invalid in [r#""ja""#, "null", "42", "{}"] {
            fs::write(
                dir.path().join("settings.json"),
                format!(r#"{{"uiLocale":{invalid},"theme":"papyros","uploadArgs":["upload"]}}"#),
            )
            .unwrap();
            let settings = get_settings_in(dir.path()).unwrap();
            assert_eq!(settings.ui_locale, None);
            assert_eq!(settings.theme, "papyros");
            assert_eq!(settings.upload_args, ["upload"]);
            assert_eq!(
                ActiveUiLocale::load_for(Some(dir.path()), Some("zh-Hant-TW")),
                UiLocale::ZhTw
            );
            assert_eq!(
                ActiveUiLocale::load_for(Some(dir.path()), Some("en-US")),
                UiLocale::En
            );
        }
    }

    #[test]
    fn default_ui_locale_follows_system_language_tags() {
        for zh_tag in [
            "zh",
            "zh-TW",
            "zh-Hant",
            "zh-Hant-TW",
            "zh-CN",
            "zh-Hans-CN",
            "zh-HK",
            "ZH_tw",
            "zh_TW.UTF-8",
            "zh.UTF-8",
            "  zh-TW  ",
        ] {
            assert_eq!(
                default_ui_locale_for_tag(Some(zh_tag)),
                UiLocale::ZhTw,
                "expected zh-TW for {zh_tag:?}"
            );
        }
        for other_tag in [
            Some("en"),
            Some("en-US"),
            Some("en-GB"),
            Some("ja"),
            Some("ja-JP"),
            Some("ko-KR"),
            Some("fr-FR"),
            Some("de-DE"),
            Some(""),
            None,
        ] {
            assert_eq!(
                default_ui_locale_for_tag(other_tag),
                UiLocale::En,
                "expected en for {other_tag:?}"
            );
        }
    }

    #[test]
    fn active_ui_locale_follows_system_when_unset_and_respects_saved_locale() {
        let dir = tempdir().unwrap();
        // Fresh install (no settings.json): follows system locale.
        assert_eq!(
            ActiveUiLocale::load_for(Some(dir.path()), Some("zh-Hant-TW")),
            UiLocale::ZhTw
        );
        assert_eq!(
            ActiveUiLocale::load_for(Some(dir.path()), Some("en-US")),
            UiLocale::En
        );
        assert_eq!(
            ActiveUiLocale::load_for(Some(dir.path()), Some("ja-JP")),
            UiLocale::En
        );

        // Existing settings.json without uiLocale: still follows system locale.
        fs::write(dir.path().join("settings.json"), r#"{"theme":"melan"}"#).unwrap();
        assert_eq!(
            ActiveUiLocale::load_for(Some(dir.path()), Some("zh-CN")),
            UiLocale::ZhTw
        );
        assert_eq!(
            ActiveUiLocale::load_for(Some(dir.path()), Some("en-GB")),
            UiLocale::En
        );

        // Explicit saved zh-TW overrides an English system locale.
        set_ui_locale_in(dir.path(), UiLocale::ZhTw).unwrap();
        assert_eq!(
            ActiveUiLocale::load_for(Some(dir.path()), Some("en-US")),
            UiLocale::ZhTw
        );

        // Explicit saved en overrides a Chinese system locale.
        set_ui_locale_in(dir.path(), UiLocale::En).unwrap();
        assert_eq!(
            ActiveUiLocale::load_for(Some(dir.path()), Some("zh-Hant-TW")),
            UiLocale::En
        );
    }

    #[test]
    fn active_ui_locale_stays_fixed_until_the_next_launch() {
        let dir = tempdir().unwrap();
        let startup = ActiveUiLocale::new();
        let first = *startup
            .0
            .get_or_init(|| ActiveUiLocale::load_for(Some(dir.path()), Some("zh-TW")));
        assert_eq!(serde_json::to_value(first).unwrap(), "zh-TW");

        set_ui_locale_in(dir.path(), UiLocale::En).unwrap();
        assert_eq!(*startup.0.get().unwrap(), UiLocale::ZhTw);
        let next_launch = ActiveUiLocale::load_for(Some(dir.path()), Some("zh-TW"));
        assert_eq!(serde_json::to_value(next_launch).unwrap(), "en");
    }

    #[test]
    fn set_settings_never_changes_the_upload_command_or_args() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");

        // No file yet: whatever the frontend sends, the keys stay null / [].
        let attempt = Settings {
            upload_command: Some("/bin/sh".to_string()),
            upload_args: vec!["-c".to_string(), "touch /tmp/kalamos-test/pwned".to_string()],
            upload_on_insert: true,
            theme: "melan".to_string(),
            ..Settings::default()
        };
        set_settings_in(dir.path(), &attempt).expect("set_settings");
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert!(raw["uploadCommand"].is_null());
        assert_eq!(raw["uploadArgs"], serde_json::json!([]));
        // Other fields, including uploadOnInsert, are written normally.
        assert_eq!(raw["theme"], "melan");
        assert_eq!(raw["uploadOnInsert"], true);

        // A user-edited file: its uploader survives any set_settings call.
        fs::write(
            &settings_path,
            r#"{ "theme": "papyros", "uploadCommand": "/tmp/kalamos-test/bin/picgo", "uploadArgs": ["upload"] }"#,
        )
        .unwrap();
        set_settings_in(dir.path(), &Settings { focus_mode: true, ..attempt.clone() }).expect("set_settings");
        let loaded = get_settings_in(dir.path()).expect("load");
        assert_eq!(loaded.upload_command.as_deref(), Some("/tmp/kalamos-test/bin/picgo"));
        assert_eq!(loaded.upload_args, vec!["upload".to_string()]);
        assert_eq!(loaded.theme, "melan");
        assert!(loaded.focus_mode);
        assert!(loaded.upload_on_insert);

        // Clearing them from the frontend does not work either.
        set_settings_in(
            dir.path(),
            &Settings { upload_command: None, upload_args: Vec::new(), ..loaded.clone() },
        )
        .expect("set_settings");
        assert_eq!(get_settings_in(dir.path()).unwrap(), loaded);
    }

    #[test]
    fn reads_legacy_settings_json_without_new_fields() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");
        let legacy_json = r#"{
            "theme": "papyros",
            "lastFolder": "/demo",
            "sidebarVisible": true,
            "sidebarTab": "list",
            "sourceMode": false
        }"#;
        fs::write(&settings_path, legacy_json).expect("write legacy settings.json");

        let loaded = get_settings_in(dir.path()).expect("load legacy settings");
        assert_eq!(loaded.theme, "papyros");
        assert_eq!(loaded.ui_locale, None);
        assert_eq!(loaded.last_folder.as_deref(), Some("/demo"));
        assert!(loaded.sidebar_visible);
        assert_eq!(loaded.sidebar_tab, SidebarTab::List);
        assert!(!loaded.source_mode);
        assert!(!loaded.code_line_numbers);
        assert!(!loaded.math_auto_number);
        assert_eq!(loaded.image_root_dir, None);
        assert!(!loaded.focus_mode);
        assert!(!loaded.typewriter_mode);
        assert_eq!(loaded.upload_command, None);
        assert!(loaded.upload_args.is_empty());
        assert!(!loaded.upload_on_insert);
        // Existing settings.json without welcomeShown must not trigger first-launch welcome.
        assert!(loaded.welcome_shown);
        assert!(loaded.smart_paste);
        assert!(loaded.slash_menu);
        assert!(loaded.open_tabs.is_empty());
        assert_eq!(loaded.active_tab, None);
        assert_eq!(loaded.templates_dir, None);
        assert!(loaded.seen_notices.is_empty());
    }

    #[test]
    fn upload_settings_are_optional_and_camel_case() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");
        // Written before IM-05: no upload keys.
        fs::write(&settings_path, r#"{ "theme": "papyros", "focusMode": true }"#).unwrap();
        let loaded = get_settings_in(dir.path()).expect("load settings");
        assert!(loaded.focus_mode);
        assert_eq!(loaded.upload_command, None);
        assert!(loaded.upload_args.is_empty());
        assert!(!loaded.upload_on_insert);

        fs::write(
            &settings_path,
            r#"{ "uploadCommand": "/tmp/kalamos-test/bin/picgo", "uploadArgs": ["upload"], "uploadOnInsert": true }"#,
        )
        .unwrap();
        let loaded = get_settings_in(dir.path()).expect("load settings");
        assert_eq!(loaded.upload_command.as_deref(), Some("/tmp/kalamos-test/bin/picgo"));
        assert_eq!(loaded.upload_args, vec!["upload".to_string()]);
        assert!(loaded.upload_on_insert);
        // Writing back what was read keeps everything.
        set_settings_in(dir.path(), &loaded).unwrap();
        assert_eq!(get_settings_in(dir.path()).unwrap(), loaded);
    }

    #[test]
    fn image_root_dir_is_camel_case_and_optional() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");
        // A settings file written before IM-04 (has mathAutoNumber, no imageRootDir).
        fs::write(
            &settings_path,
            r#"{ "theme": "melan", "codeLineNumbers": true, "mathAutoNumber": true }"#,
        )
        .expect("write settings.json");
        let loaded = get_settings_in(dir.path()).expect("load settings");
        assert_eq!(loaded.image_root_dir, None);
        assert!(loaded.math_auto_number);

        fs::write(
            &settings_path,
            r#"{ "imageRootDir": "/tmp/kalamos-test/blog" }"#,
        )
        .expect("write settings.json");
        let loaded = get_settings_in(dir.path()).expect("load settings");
        assert_eq!(
            loaded.image_root_dir.as_deref(),
            Some("/tmp/kalamos-test/blog")
        );
        assert_eq!(loaded.theme, "system");

        let v = serde_json::to_value(&loaded).unwrap();
        assert_eq!(v["imageRootDir"], "/tmp/kalamos-test/blog");
    }

    #[test]
    fn reads_settings_without_writing_mode_keys_and_round_trips_them() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");
        // A settings file written before WM-01 / WM-02 existed.
        let previous_json = r#"{
            "theme": "melan",
            "lastFolder": "/tmp/kalamos-test/notes",
            "sidebarVisible": false,
            "sidebarTab": "outline",
            "sourceMode": true,
            "codeLineNumbers": true,
            "mathAutoNumber": true
        }"#;
        fs::write(&settings_path, previous_json).expect("write settings.json");
        let mut loaded = get_settings_in(dir.path()).expect("load settings");
        assert!(loaded.source_mode && loaded.code_line_numbers && loaded.math_auto_number);
        assert!(!loaded.focus_mode);
        assert!(!loaded.typewriter_mode);

        loaded.focus_mode = true;
        set_settings_in(dir.path(), &loaded).expect("save settings");
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(raw["focusMode"], true);
        assert_eq!(raw["typewriterMode"], false);
        assert_eq!(get_settings_in(dir.path()).unwrap(), loaded);
    }

    #[test]
    fn reads_settings_without_auto_pair_keys_with_pairing_defaults() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");
        // A settings file written before ED-09 existed.
        fs::write(
            &settings_path,
            r#"{ "theme": "papyros", "focusMode": true, "typewriterMode": false }"#,
        )
        .expect("write settings.json");
        let mut loaded = get_settings_in(dir.path()).expect("load settings");
        assert!(loaded.focus_mode);
        assert!(loaded.auto_pair_brackets, "brackets default on");
        assert!(loaded.auto_pair_markdown, "markdown pairs default on");

        loaded.auto_pair_brackets = false;
        loaded.auto_pair_markdown = false;
        set_settings_in(dir.path(), &loaded).expect("save settings");
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(raw["autoPairBrackets"], false);
        assert_eq!(raw["autoPairMarkdown"], false);
        assert_eq!(get_settings_in(dir.path()).unwrap(), loaded);
    }

    #[test]
    fn preserves_explicit_false_auto_pair_markdown_from_settings_file() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");
        fs::write(
            &settings_path,
            r#"{ "theme": "papyros", "autoPairMarkdown": false }"#,
        )
        .expect("write settings.json");
        let mut loaded = get_settings_in(dir.path()).expect("load settings");
        assert!(
            !loaded.auto_pair_markdown,
            "explicit false must not be overwritten by the new default"
        );
        assert!(loaded.auto_pair_brackets);

        // Updating another unrelated setting keeps autoPairMarkdown false.
        loaded.focus_mode = true;
        set_settings_in(dir.path(), &loaded).expect("save settings");
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(raw["autoPairMarkdown"], false);
        assert_eq!(get_settings_in(dir.path()).unwrap(), loaded);
    }

    #[test]
    fn reads_settings_written_before_the_preferences_window() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");
        // A settings file written before #74 (v0.1.1).
        fs::write(
            &settings_path,
            r#"{ "theme": "melan", "lastFolder": "/tmp/kalamos-test/notes", "autoPairBrackets": false,
                 "uploadCommand": "/tmp/kalamos-test/bin/picgo", "uploadArgs": ["upload"] }"#,
        )
        .expect("write settings.json");
        let mut loaded = get_settings_in(dir.path()).expect("load settings");
        assert_eq!(loaded.theme, "melan");
        assert!(!loaded.auto_pair_brackets);
        assert_eq!(loaded.startup_behavior, StartupBehavior::RestoreFolder);
        assert!(loaded.auto_save);
        assert_eq!(loaded.font_size, DEFAULT_FONT_SIZE);
        assert_eq!(loaded.content_width, DEFAULT_CONTENT_WIDTH);

        loaded.startup_behavior = StartupBehavior::Blank;
        loaded.auto_save = false;
        loaded.font_size = 19;
        loaded.content_width = 880;
        set_settings_in(dir.path(), &loaded).expect("save settings");
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(raw["startupBehavior"], "blank");
        assert_eq!(raw["autoSave"], false);
        assert_eq!(raw["fontSize"], 19);
        assert_eq!(raw["contentWidth"], 880);
        assert_eq!(raw["uploadCommand"], "/tmp/kalamos-test/bin/picgo");
        assert_eq!(get_settings_in(dir.path()).unwrap(), loaded);
    }

    #[test]
    fn returns_defaults_when_settings_json_is_corrupted() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");
        fs::write(&settings_path, "{ invalid json !!!").expect("write corrupted settings");

        let loaded = get_settings_in(dir.path()).expect("fallback to defaults");
        assert_eq!(loaded, Settings { welcome_shown: true, ..Settings::default() });
    }

    #[test]
    fn welcome_shown_is_false_only_without_settings_file_or_when_explicitly_false() {
        let dir = tempdir().expect("tempdir");
        // Brand-new install: no settings.json -> welcome_shown is false.
        assert!(!get_settings_in(dir.path()).unwrap().welcome_shown);

        // Existing settings.json from older version without welcomeShown -> true.
        let settings_path = dir.path().join("settings.json");
        fs::write(&settings_path, r#"{ "theme": "melan" }"#).unwrap();
        assert!(get_settings_in(dir.path()).unwrap().welcome_shown);

        // Explicit false / true round-trips cleanly.
        fs::write(&settings_path, r#"{ "welcomeShown": false }"#).unwrap();
        assert!(!get_settings_in(dir.path()).unwrap().welcome_shown);
        let mut s = get_settings_in(dir.path()).unwrap();
        s.welcome_shown = true;
        set_settings_in(dir.path(), &s).unwrap();
        assert!(get_settings_in(dir.path()).unwrap().welcome_shown);
    }

    #[test]
    fn reads_settings_without_recent_files_and_roundtrips_them() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");
        fs::write(
            &settings_path,
            r#"{ "theme": "papyros", "fontSize": 18, "contentWidth": 800 }"#,
        )
        .expect("write settings without recentFiles");

        let mut loaded = get_settings_in(dir.path()).expect("load settings");
        assert!(loaded.recent_files.is_empty());

        loaded.recent_files = vec![
            "/tmp/kalamos-test/a.md".to_string(),
            "/tmp/kalamos-test/sub/b.md".to_string(),
        ];
        set_settings_in(dir.path(), &loaded).expect("save settings");
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(
            raw["recentFiles"],
            serde_json::json!(["/tmp/kalamos-test/a.md", "/tmp/kalamos-test/sub/b.md"])
        );
        assert_eq!(get_settings_in(dir.path()).unwrap(), loaded);
    }

    #[test]
    fn reads_settings_without_auto_check_updates_and_roundtrips_it() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");
        // Settings written before #91 (v0.7.0) have no autoCheckUpdates key.
        fs::write(
            &settings_path,
            r#"{ "theme": "melan", "autoSave": false, "fontSize": 19 }"#,
        )
        .expect("write legacy settings without autoCheckUpdates");

        let mut loaded = get_settings_in(dir.path()).expect("load settings");
        assert!(loaded.auto_check_updates, "autoCheckUpdates defaults on");
        assert!(!loaded.auto_save);
        assert_eq!(loaded.theme, "melan");
        assert_eq!(loaded.font_size, 19);

        loaded.auto_check_updates = false;
        set_settings_in(dir.path(), &loaded).expect("save settings");
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(raw["autoCheckUpdates"], false);
        assert_eq!(get_settings_in(dir.path()).unwrap(), loaded);
    }

    #[test]
    fn reads_settings_without_system_dark_theme_and_handles_invalid_values() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");
        // Legacy settings file written before #137 has no systemDarkTheme key.
        fs::write(&settings_path, r#"{ "theme": "system", "fontSize": 18 }"#)
            .expect("write legacy settings without systemDarkTheme");

        let mut loaded = get_settings_in(dir.path()).expect("load legacy settings");
        assert_eq!(loaded.system_dark_theme, DarkTheme::Melan);
        assert_eq!(loaded.font_size, 18);

        loaded.system_dark_theme = DarkTheme::Nyx;
        set_settings_in(dir.path(), &loaded).expect("save settings");
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(raw["systemDarkTheme"], "nyx");
        assert_eq!(get_settings_in(dir.path()).unwrap(), loaded);

        // Invalid or malformed systemDarkTheme values fall back to Melan without
        // discarding unrelated settings.
        for invalid in [r#""obsidian""#, "null", "42", "{}"] {
            fs::write(
                &settings_path,
                format!(r#"{{"systemDarkTheme":{invalid},"theme":"nyx","fontSize":21}}"#),
            )
            .unwrap();
            let fallback = get_settings_in(dir.path()).expect("load with invalid dark theme");
            assert_eq!(fallback.system_dark_theme, DarkTheme::Melan);
            assert_eq!(fallback.theme, "nyx");
            assert_eq!(fallback.font_size, 21);
        }
    }

    #[test]
    fn reads_settings_without_history_keys_and_roundtrips_them() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");
        fs::write(&settings_path, r#"{ "theme": "papyros", "autoSave": true }"#)
            .expect("write legacy settings without history keys");

        let mut loaded = get_settings_in(dir.path()).expect("load legacy settings");
        assert!(loaded.history_enabled);
        assert_eq!(loaded.history_max_versions, DEFAULT_HISTORY_MAX_VERSIONS);
        assert_eq!(loaded.history_max_total_mb, DEFAULT_HISTORY_MAX_TOTAL_MB);

        loaded.history_enabled = false;
        loaded.history_max_versions = 30;
        loaded.history_max_total_mb = 512;
        set_settings_in(dir.path(), &loaded).expect("save settings");
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(raw["historyEnabled"], false);
        assert_eq!(raw["historyMaxVersions"], 30);
        assert_eq!(raw["historyMaxTotalMb"], 512);
        assert_eq!(get_settings_in(dir.path()).unwrap(), loaded);
    }

    #[test]
    fn reads_settings_without_open_tabs_and_handles_legacy_or_malformed_values() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");
        // Legacy settings file written before #169 has no openTabs / activeTab keys.
        fs::write(&settings_path, r#"{ "theme": "melan", "fontSize": 18 }"#)
            .expect("write legacy settings without openTabs");

        let mut loaded = get_settings_in(dir.path()).expect("load legacy settings");
        assert!(loaded.open_tabs.is_empty());
        assert_eq!(loaded.active_tab, None);
        assert_eq!(loaded.theme, "melan");
        assert_eq!(loaded.font_size, 18);

        // Partial tab entries without cursor / scrollTop default to 0.
        fs::write(
            &settings_path,
            r#"{
                "theme": "papyros",
                "openTabs": [
                    { "path": "/tmp/kalamos-test/a.md" },
                    { "path": "/tmp/kalamos-test/b.md", "cursor": 42, "scrollTop": 180 }
                ],
                "activeTab": "/tmp/kalamos-test/b.md"
            }"#,
        )
        .unwrap();
        loaded = get_settings_in(dir.path()).expect("load partial openTabs");
        assert_eq!(
            loaded.open_tabs,
            vec![
                SavedTab { path: "/tmp/kalamos-test/a.md".into(), cursor: 0, scroll_top: 0 },
                SavedTab { path: "/tmp/kalamos-test/b.md".into(), cursor: 42, scroll_top: 180 },
            ]
        );
        assert_eq!(loaded.active_tab.as_deref(), Some("/tmp/kalamos-test/b.md"));

        set_settings_in(dir.path(), &loaded).expect("save settings");
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(raw["openTabs"][1]["cursor"], 42);
        assert_eq!(raw["openTabs"][1]["scrollTop"], 180);
        assert_eq!(raw["activeTab"], "/tmp/kalamos-test/b.md");
        assert_eq!(get_settings_in(dir.path()).unwrap(), loaded);

        // Malformed openTabs / activeTab values must not reset unrelated settings.
        fs::write(
            &settings_path,
            r#"{ "theme": "nyx", "fontSize": 21, "openTabs": "bad", "activeTab": 123 }"#,
        )
        .unwrap();
        let recovered = get_settings_in(dir.path()).expect("load with malformed openTabs");
        assert_eq!(recovered.theme, "nyx");
        assert_eq!(recovered.font_size, 21);
        assert!(recovered.open_tabs.is_empty());
        assert_eq!(recovered.active_tab, None);
    }

    #[test]
    fn reads_settings_without_smart_paste_and_roundtrips_it() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");
        // Legacy settings file written before #174 has no smartPaste key.
        fs::write(&settings_path, r#"{ "theme": "papyros", "autoPairBrackets": true }"#)
            .expect("write legacy settings without smartPaste");

        let mut loaded = get_settings_in(dir.path()).expect("load legacy settings");
        assert!(loaded.smart_paste);
        assert!(loaded.slash_menu);

        loaded.smart_paste = false;
        set_settings_in(dir.path(), &loaded).expect("save settings");
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(raw["smartPaste"], false);
        assert_eq!(get_settings_in(dir.path()).unwrap(), loaded);
    }

    #[test]
    fn reads_settings_without_slash_menu_and_roundtrips_it() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");
        // Legacy settings file written before #226 has no slashMenu key.
        fs::write(&settings_path, r#"{ "theme": "papyros", "smartPaste": true }"#)
            .expect("write legacy settings without slashMenu");

        let mut loaded = get_settings_in(dir.path()).expect("load legacy settings");
        assert!(loaded.slash_menu);

        loaded.slash_menu = false;
        set_settings_in(dir.path(), &loaded).expect("save settings");
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(raw["slashMenu"], false);
        assert_eq!(get_settings_in(dir.path()).unwrap(), loaded);
    }

    #[test]
    fn templates_dir_is_camel_case_and_optional() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");

        // Legacy settings.json without templatesDir loads cleanly as None.
        fs::write(&settings_path, r#"{ "theme": "melan" }"#).unwrap();
        let loaded = get_settings_in(dir.path()).expect("load legacy settings");
        assert_eq!(loaded.templates_dir, None);
        assert_eq!(loaded.theme, "melan");

        // Blank / malformed templatesDir falls back to None without resetting other fields.
        for raw_val in [r#""""#, r#""   ""#, "null", "123"] {
            fs::write(
                &settings_path,
                format!(r#"{{ "theme": "nyx", "templatesDir": {raw_val} }}"#),
            )
            .unwrap();
            let recovered = get_settings_in(dir.path()).expect("load malformed templatesDir");
            assert_eq!(recovered.theme, "nyx");
            assert_eq!(recovered.templates_dir, None);
        }

        // Valid custom templatesDir round-trips in camelCase.
        let mut custom = loaded;
        custom.templates_dir = Some("/tmp/kalamos-test/_templates".to_string());
        set_settings_in(dir.path(), &custom).expect("save templatesDir");
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(raw["templatesDir"], "/tmp/kalamos-test/_templates");
        assert_eq!(get_settings_in(dir.path()).unwrap(), custom);
    }

    #[test]
    fn seen_notices_defaults_empty_roundtrips_and_handles_malformed_values() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");

        // Legacy settings.json with autoPairMarkdown=false and no seenNotices loads cleanly.
        fs::write(
            &settings_path,
            r#"{ "theme": "melan", "autoPairMarkdown": false }"#,
        )
        .unwrap();
        let mut loaded = get_settings_in(dir.path()).expect("load legacy settings");
        assert!(loaded.seen_notices.is_empty());
        assert!(!loaded.auto_pair_markdown);
        assert!(loaded.welcome_shown);

        // Valid seenNotices round-trips in camelCase.
        loaded.auto_pair_markdown = true;
        loaded.seen_notices = vec!["auto-pair-markdown".to_string()];
        set_settings_in(dir.path(), &loaded).expect("save seenNotices");
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(raw["seenNotices"], serde_json::json!(["auto-pair-markdown"]));
        assert_eq!(raw["autoPairMarkdown"], true);
        assert_eq!(get_settings_in(dir.path()).unwrap(), loaded);

        // Malformed seenNotices values fall back cleanly without discarding other settings.
        for invalid in [r#""bad""#, "123", "null", "{}"] {
            fs::write(
                &settings_path,
                format!(r#"{{ "theme": "nyx", "fontSize": 20, "seenNotices": {invalid} }}"#),
            )
            .unwrap();
            let recovered = get_settings_in(dir.path()).expect("load malformed seenNotices");
            assert_eq!(recovered.theme, "nyx");
            assert_eq!(recovered.font_size, 20);
            assert!(recovered.seen_notices.is_empty());
        }

        // Mixed-type / duplicate entries keep only deduplicated non-empty strings.
        fs::write(
            &settings_path,
            r#"{
                "theme": "papyros",
                "seenNotices": [123, null, "", "   ", "auto-pair-markdown", "auto-pair-markdown", " future-notice "]
            }"#,
        )
        .unwrap();
        let sanitized = get_settings_in(dir.path()).expect("load mixed seenNotices");
        assert_eq!(sanitized.theme, "papyros");
        assert_eq!(
            sanitized.seen_notices,
            vec!["auto-pair-markdown".to_string(), "future-notice".to_string()]
        );

        // Corrupted type on another field still falls back to defaults without failing startup.
        fs::write(
            &settings_path,
            r#"{ "theme": "melan", "autoPairMarkdown": "not-a-bool" }"#,
        )
        .unwrap();
        let fallback = get_settings_in(dir.path()).expect("fallback on bad field type");
        assert_eq!(
            fallback,
            Settings { welcome_shown: true, ..Settings::default() }
        );
    }

    #[test]
    fn image_save_dir_migration_roundtrip_and_validation() {
        let dir = tempdir().expect("tempdir");
        let settings_path = dir.path().join("settings.json");

        // Legacy settings.json without imageSaveDir loads cleanly as empty string.
        fs::write(&settings_path, r#"{ "theme": "melan" }"#).unwrap();
        let loaded = get_settings_in(dir.path()).expect("load legacy settings");
        assert_eq!(loaded.image_save_dir, "");
        assert_eq!(loaded.theme, "melan");

        // Null / blank / malformed imageSaveDir falls back to "" without resetting other fields.
        for raw_val in [r#""""#, r#""   ""#, "null", "123", "{}"] {
            fs::write(
                &settings_path,
                format!(r#"{{ "theme": "nyx", "imageSaveDir": {raw_val} }}"#),
            )
            .unwrap();
            let recovered = get_settings_in(dir.path()).expect("load malformed imageSaveDir");
            assert_eq!(recovered.theme, "nyx");
            assert_eq!(recovered.image_save_dir, "");
        }

        // Valid relative imageSaveDir round-trips in camelCase.
        let mut custom = loaded;
        custom.image_save_dir = "../images".to_string();
        set_settings_in_with_home(dir.path(), &custom, Some(dir.path()))
            .expect("save valid imageSaveDir");
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&settings_path).unwrap()).unwrap();
        assert_eq!(raw["imageSaveDir"], "../images");
        assert_eq!(get_settings_in(dir.path()).unwrap(), custom);

        // Invalid values (NUL byte, existing file) are rejected and do NOT overwrite settings.json.
        let mut bad_nul = custom.clone();
        bad_nul.image_save_dir = "../img\0bad".to_string();
        assert_eq!(
            set_settings_in_with_home(dir.path(), &bad_nul, Some(dir.path()))
                .unwrap_err()
                .kind,
            ErrorKind::InvalidPath
        );
        assert_eq!(get_settings_in(dir.path()).unwrap().image_save_dir, "../images");

        let regular_file = dir.path().join("plain.txt");
        fs::write(&regular_file, "hi").unwrap();
        let mut bad_file = custom.clone();
        bad_file.image_save_dir = regular_file.to_str().unwrap().to_string();
        assert_eq!(
            set_settings_in_with_home(dir.path(), &bad_file, Some(dir.path()))
                .unwrap_err()
                .kind,
            ErrorKind::InvalidPath
        );
        assert_eq!(get_settings_in(dir.path()).unwrap().image_save_dir, "../images");
    }
}
