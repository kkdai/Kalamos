//! Real-app smoke test harness (#175).
//!
//! Compiled ONLY when the `smoke-test` Cargo feature is explicitly enabled, and
//! forbidden in release builds via `compile_error!`. Provides:
//! - Isolated app data / config / WebView storage (`KALAMOS_SMOKE_DATA_DIR`) so
//!   smoke tests never touch real user settings or a running Kalamos instance.
//! - A non-blocking `"dialog"` plugin replacement (active ONLY when
//!   `KALAMOS_SMOKE_MODE` is set) so `file.exportPdf` runs the real export
//!   pipeline without blocking on an OS Save File dialog.
//! - Early JS error capture (`window.__kalamosSmokeErrors`) and, on macOS
//!   (`KALAMOS_SMOKE_MODE=macos`), the self-driving smoke driver.
//! - `KALAMOS_SMOKE_MODE=interactive` (#199): the in-page `smoke_interactive_driver.js`
//!   polls a file queue under `KALAMOS_SMOKE_CTL_DIR` so an agent can drive the
//!   real app one step at a time (see `.claude/skills/verify/`).
//! - Narrow test-only IPC commands (`smoke_*`) used by both the macOS
//!   self-driving runner and the Windows `tauri-driver` WebDriver runner.

#[cfg(not(debug_assertions))]
compile_error!(
    "The `smoke-test` Cargo feature must never be enabled in release builds."
);

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::plugin::{Builder as PluginBuilder, TauriPlugin};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Runtime, Url};
use tauri::utils::config::AppDirectoriesOverride;

use crate::error::{AppError, ErrorKind};
use crate::menu::{MenuActionPayload, MENU_ACTION_EVENT};
use crate::open_with::{handle_opened_urls, PendingOpenFiles};
use crate::window_state::{MonitorBounds, MAIN_WINDOW_LABEL};

/// Distinctive marker embedded ONLY in `smoke-test` builds so CI and release
/// verification (`scripts/check-no-smoke-in-binary.mjs`) can confirm release
/// binaries contain zero smoke-test code.
#[used]
static SMOKE_BINARY_MARKER: &[u8] = b"KALAMOS_SMOKE_TEST_HARNESS_ENABLED";

const ENV_SMOKE_MODE: &str = "KALAMOS_SMOKE_MODE";
const ENV_SMOKE_DATA_DIR: &str = "KALAMOS_SMOKE_DATA_DIR";
const ENV_SMOKE_WORK_DIR: &str = "KALAMOS_SMOKE_WORK_DIR";
const ENV_SMOKE_APP_LOG: &str = "KALAMOS_SMOKE_APP_LOG";
const ENV_SMOKE_PHASE: &str = "KALAMOS_SMOKE_PHASE";
const ENV_SMOKE_PRIMARY_FILE: &str = "KALAMOS_SMOKE_PRIMARY_FILE";
const ENV_SMOKE_SECONDARY_FILE: &str = "KALAMOS_SMOKE_SECONDARY_FILE";
const ENV_SMOKE_PDF_OUT: &str = "KALAMOS_SMOKE_PDF_OUT";
const ENV_SMOKE_REPORT_PATH: &str = "KALAMOS_SMOKE_REPORT_PATH";
const ENV_SMOKE_EDIT_MARKER: &str = "KALAMOS_SMOKE_EDIT_MARKER";
const ENV_SMOKE_PRIMARY_EXPECTED: &str = "KALAMOS_SMOKE_PRIMARY_EXPECTED";
const ENV_SMOKE_SECONDARY_EXPECTED: &str = "KALAMOS_SMOKE_SECONDARY_EXPECTED";
const ENV_SMOKE_PASTE_HTML: &str = "KALAMOS_SMOKE_PASTE_HTML";
const ENV_SMOKE_PASTE_PLAIN: &str = "KALAMOS_SMOKE_PASTE_PLAIN";
const ENV_SMOKE_CTL_DIR: &str = "KALAMOS_SMOKE_CTL_DIR";
const ENV_SMOKE_RUN_ID: &str = "KALAMOS_SMOKE_RUN_ID";

const EARLY_ERROR_COLLECTOR_JS: &str = r#"
(() => {
  if (!Array.isArray(window.__kalamosSmokeErrors)) {
    window.__kalamosSmokeErrors = [];
  }
  window.addEventListener("error", (event) => {
    window.__kalamosSmokeErrors.push({
      kind: "error",
      message: event.message || String(event.error || "Unknown error"),
      source: event.filename || "",
      line: event.lineno || 0,
      col: event.colno || 0,
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    window.__kalamosSmokeErrors.push({
      kind: "unhandledrejection",
      message:
        reason instanceof Error
          ? reason.stack || reason.message
          : String(reason),
    });
  });
})();
"#;

const MACOS_DRIVER_JS: &str = include_str!("smoke_macos_driver.js");
const INTERACTIVE_DRIVER_JS: &str = include_str!("smoke_interactive_driver.js");

const CTL_POLL_INTERVAL: Duration = Duration::from_millis(30);
const CTL_LONG_POLL_TIMEOUT: Duration = Duration::from_secs(25);
const CTL_SLEEP_MAX_MS: u64 = 5_000;

static APP_NAP_ASSERTION_ACTIVE: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "macos")]
mod app_nap {
    use objc2::rc::Retained;
    use objc2::runtime::ProtocolObject;
    use objc2_foundation::{NSActivityOptions, NSObjectProtocol, NSProcessInfo, NSString};

    const SMOKE_ACTIVITY_REASON: &str =
        "KALAMOS_SMOKE_ACTIVITY_ASSERTION: keep smoke-test harness responsive while idle or occluded";

    pub struct Guard {
        token: Retained<ProtocolObject<dyn NSObjectProtocol>>,
    }

    // SAFETY: Apple documents `NSProcessInfo`'s `beginActivityWithOptions:reason:`
    // and `endActivity:` as thread-safe; the opaque token is only passed back to
    // `endActivity:` on drop.
    unsafe impl Send for Guard {}
    unsafe impl Sync for Guard {}

    impl Guard {
        pub fn acquire() -> Self {
            let options = NSActivityOptions::UserInitiatedAllowingIdleSystemSleep
                | NSActivityOptions::LatencyCritical;
            let reason = NSString::from_str(SMOKE_ACTIVITY_REASON);
            let token =
                NSProcessInfo::processInfo().beginActivityWithOptions_reason(options, &reason);
            Self { token }
        }
    }

    impl Drop for Guard {
        fn drop(&mut self) {
            // SAFETY: `self.token` was returned by `beginActivityWithOptions:reason:`.
            unsafe {
                NSProcessInfo::processInfo().endActivity(&self.token);
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod app_nap {
    pub struct Guard;

    impl Guard {
        pub fn acquire() -> Self {
            Self
        }
    }
}

/// Managed state holding the macOS `NSProcessInfo` activity assertion that keeps
/// the smoke-test host process out of App Nap (#228).
#[derive(Default)]
pub struct SmokeActivityState {
    guard: Mutex<Option<app_nap::Guard>>,
}

impl SmokeActivityState {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn acquire_if_needed(&self) -> bool {
        let mut slot = self.guard.lock().unwrap_or_else(|e| e.into_inner());
        if slot.is_none() {
            *slot = Some(app_nap::Guard::acquire());
            APP_NAP_ASSERTION_ACTIVE.store(cfg!(target_os = "macos"), Ordering::SeqCst);
            return true;
        }
        false
    }
}

/// Tracks the active `smoke_ctl_poll` generation so a WebView reload supersedes
/// any older long-polling task instead of two tasks racing on `cmd.json` (#228).
#[derive(Default)]
pub struct SmokeCtlState {
    generation: Arc<AtomicU64>,
}

impl SmokeCtlState {
    pub fn new() -> Self {
        Self::default()
    }

    fn next_generation(&self) -> u64 {
        self.generation.fetch_add(1, Ordering::SeqCst) + 1
    }

    fn generation_handle(&self) -> Arc<AtomicU64> {
        Arc::clone(&self.generation)
    }
}

/// Managed state holding the next path returned by the smoke dialog `save` command.
#[derive(Default)]
pub struct SmokeDialogState {
    next_save_path: Mutex<Option<String>>,
}

impl SmokeDialogState {
    pub fn new() -> Self {
        let initial = std::env::var(ENV_SMOKE_PDF_OUT)
            .ok()
            .filter(|v| !v.trim().is_empty());
        Self {
            next_save_path: Mutex::new(initial),
        }
    }

    pub fn set_next_save_path(&self, path: Option<String>) {
        let mut guard = self
            .next_save_path
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        *guard = path.filter(|v| !v.trim().is_empty());
    }

    pub fn take_next_save_path(&self) -> Option<String> {
        let mut guard = self
            .next_save_path
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        guard.take()
    }
}

/// Returns the active smoke mode (`"macos"`, `"webdriver"` or `"interactive"`), if enabled via env.
pub fn smoke_mode() -> Option<String> {
    std::env::var(ENV_SMOKE_MODE)
        .ok()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| s == "macos" || s == "webdriver" || s == "interactive")
}

/// Returns `true` when running inside an automated smoke session.
pub fn is_smoke_mode() -> bool {
    smoke_mode().is_some()
}

/// Appends a timestamped diagnostic line to `KALAMOS_SMOKE_APP_LOG` (if set)
/// and stderr so CI failure logs always capture real app lifecycle events.
pub fn log_event(message: &str) {
    let line = format!("[smoke-app pid={}] {message}", std::process::id());
    eprintln!("{line}");
    let Some(log_path) = std::env::var_os(ENV_SMOKE_APP_LOG).filter(|v| !v.is_empty()) else {
        return;
    };
    let path = PathBuf::from(log_path);
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(file, "{line}");
        let _ = file.flush();
    }
}

/// Overrides the Tauri context so smoke runs use an isolated app data directory,
/// isolated bundle identifier (avoiding Windows single-instance mutex collisions),
/// and ephemeral WebKit storage on macOS.
pub fn configure_context(context: &mut tauri::Context<tauri::Wry>) {
    // Keep the static marker reachable so the linker cannot dead-strip it.
    let _ = std::hint::black_box(SMOKE_BINARY_MARKER);

    if is_smoke_mode() {
        let default_hook = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            log_event(&format!("PANIC: {info}"));
            default_hook(info);
        }));
        let args: Vec<String> = std::env::args().collect();
        let wv2_args = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS")
            .unwrap_or_else(|_| "<unset>".to_string());
        let wv2_udf = std::env::var("WEBVIEW2_USER_DATA_FOLDER")
            .unwrap_or_else(|_| "<unset>".to_string());
        log_event(&format!(
            "configure_context start: mode={:?} args={args:?} WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS={wv2_args:?} WEBVIEW2_USER_DATA_FOLDER={wv2_udf:?}",
            smoke_mode()
        ));
    }

    let Some(raw_dir) = std::env::var_os(ENV_SMOKE_DATA_DIR).filter(|v| !v.is_empty()) else {
        return;
    };
    let dir = PathBuf::from(raw_dir);
    if let Err(err) = fs::create_dir_all(&dir) {
        log_event(&format!(
            "Failed to create KALAMOS_SMOKE_DATA_DIR ({}): {err}",
            dir.display()
        ));
        return;
    }
    let resolved = crate::platform::canonicalize(&dir).unwrap_or(dir);
    let config = context.config_mut();
    config.identifier = "io.kalamos.app.smoke".to_string();
    config.app.app_directories_override = Some(AppDirectoriesOverride::Root(resolved.clone()));
    log_event(&format!(
        "configured isolated app data dir={} identifier={}",
        resolved.display(),
        config.identifier
    ));

    #[cfg(target_os = "macos")]
    for window in &mut config.app.windows {
        window.incognito = true;
    }
}

/// Logs resolved Tauri paths and acquires the smoke App Nap assertion once
/// the app enters `.setup()`.
pub fn log_setup<R: Runtime>(app: &AppHandle<R>) {
    if !is_smoke_mode() {
        return;
    }
    if let Some(activity) = app.try_state::<SmokeActivityState>() {
        if activity.acquire_if_needed() {
            log_event(&format!(
                "acquired smoke activity assertion (app_nap_disabled={})",
                APP_NAP_ASSERTION_ACTIVE.load(Ordering::SeqCst)
            ));
        }
    }
    log_event(&format!(
        "setup: app_data_dir={:?} app_config_dir={:?} app_local_data_dir={:?}",
        app.path().app_data_dir(),
        app.path().app_config_dir(),
        app.path().app_local_data_dir()
    ));
}

/// Builds the smoke init-script plugin (injects early JS error capture and, on
/// macOS self-driving mode, the automated smoke driver).
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    let mut builder = PluginBuilder::new("smoke-test");
    if let Some(mode) = smoke_mode() {
        let script = match mode.as_str() {
            "macos" => format!("{EARLY_ERROR_COLLECTOR_JS}\n{MACOS_DRIVER_JS}"),
            "interactive" => format!("{EARLY_ERROR_COLLECTOR_JS}\n{INTERACTIVE_DRIVER_JS}"),
            _ => EARLY_ERROR_COLLECTOR_JS.to_string(),
        };
        builder = builder.js_init_script(script);
    }
    builder.build()
}

mod dialog_commands {
    use super::SmokeDialogState;

    #[tauri::command]
    pub fn save(state: tauri::State<'_, SmokeDialogState>) -> Option<String> {
        state.take_next_save_path()
    }

    #[tauri::command]
    pub fn open() -> Option<String> {
        None
    }

    #[tauri::command]
    pub fn message() -> String {
        "Ok".to_string()
    }

    #[tauri::command]
    pub fn ask() -> bool {
        false
    }

    #[tauri::command]
    pub fn confirm() -> bool {
        false
    }
}

/// Non-blocking replacement for `tauri-plugin-dialog` active ONLY during smoke
/// runs so `file.exportPdf` never hangs on an OS Save File dialog.
pub fn dialog_plugin<R: Runtime>() -> TauriPlugin<R> {
    PluginBuilder::new("dialog")
        .invoke_handler(tauri::generate_handler![
            dialog_commands::save,
            dialog_commands::open,
            dialog_commands::message,
            dialog_commands::ask,
            dialog_commands::confirm,
        ])
        .build()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SmokeConfig {
    pub mode: String,
    pub phase: u32,
    pub pid: u32,
    pub run_id: String,
    pub primary_file: String,
    pub secondary_file: String,
    pub pdf_out: String,
    pub edit_marker: String,
    pub primary_expected_text: String,
    pub secondary_expected_text: String,
    pub paste_html: String,
    pub paste_plain: String,
    /// Directory of the report file; failure screenshots (WebView only) go here.
    pub artifacts_dir: String,
    /// True when the smoke process holds an active macOS App Nap assertion (#228).
    pub app_nap_disabled: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SmokeRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SmokeMonitorInfo {
    pub bounds: SmokeRect,
    pub work_area: SmokeRect,
    pub scale_factor: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SmokeWindowRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub title: String,
    pub pid: u32,
    pub monitor: Option<SmokeMonitorInfo>,
}

pub(crate) fn require_smoke_mode() -> Result<String, AppError> {
    smoke_mode().ok_or_else(|| {
        AppError::new(
            ErrorKind::PermissionDenied,
            "smoke commands require KALAMOS_SMOKE_MODE to be set",
        )
    })
}

#[tauri::command]
pub fn smoke_get_config() -> Result<SmokeConfig, AppError> {
    let mode = require_smoke_mode()?;
    let phase = std::env::var(ENV_SMOKE_PHASE)
        .ok()
        .and_then(|v| v.trim().parse::<u32>().ok())
        .unwrap_or(1);
    Ok(SmokeConfig {
        mode,
        phase,
        pid: std::process::id(),
        run_id: std::env::var(ENV_SMOKE_RUN_ID).unwrap_or_default(),
        primary_file: std::env::var(ENV_SMOKE_PRIMARY_FILE).unwrap_or_default(),
        secondary_file: std::env::var(ENV_SMOKE_SECONDARY_FILE).unwrap_or_default(),
        pdf_out: std::env::var(ENV_SMOKE_PDF_OUT).unwrap_or_default(),
        edit_marker: std::env::var(ENV_SMOKE_EDIT_MARKER)
            .unwrap_or_else(|_| "SMOKE_EDIT_MARKER_175".to_string()),
        primary_expected_text: std::env::var(ENV_SMOKE_PRIMARY_EXPECTED)
            .unwrap_or_else(|_| "Kalamos 煙霧測試文件".to_string()),
        secondary_expected_text: std::env::var(ENV_SMOKE_SECONDARY_EXPECTED)
            .unwrap_or_else(|_| "第二個分頁".to_string()),
        paste_html: std::env::var(ENV_SMOKE_PASTE_HTML).unwrap_or_else(|_| {
            "<table><thead><tr><th colspan=\"2\">合併欄</th><th>數值</th></tr></thead><tbody><tr><td>第一行<br>第二行</td><td>項目甲</td><td>100</td></tr></tbody></table><p>・煙霧清單一</p><p>・煙霧清單二</p>".to_string()
        }),
        paste_plain: std::env::var(ENV_SMOKE_PASTE_PLAIN).unwrap_or_else(|_| {
            "合併欄 數值\n第一行 第二行 項目甲 100\n・煙霧清單一\n・煙霧清單二".to_string()
        }),
        artifacts_dir: std::env::var_os(ENV_SMOKE_REPORT_PATH)
            .map(PathBuf::from)
            .and_then(|p| p.parent().map(|d| d.to_string_lossy().into_owned()))
            .unwrap_or_default(),
        app_nap_disabled: APP_NAP_ASSERTION_ACTIVE.load(Ordering::SeqCst),
    })
}

#[tauri::command]
pub fn smoke_is_frontend_ready(
    pending: tauri::State<'_, PendingOpenFiles>,
) -> Result<bool, AppError> {
    require_smoke_mode()?;
    Ok(pending.is_frontend_ready())
}

#[tauri::command]
pub fn smoke_open_files(app: AppHandle, paths: Vec<String>) -> Result<(), AppError> {
    require_smoke_mode()?;
    let mut urls = Vec::with_capacity(paths.len());
    for raw in paths {
        let url = Url::from_file_path(Path::new(&raw)).map_err(|()| {
            AppError::invalid_path(format!("Cannot convert path to file URL: {raw}"))
        })?;
        urls.push(url);
    }
    handle_opened_urls(&app, &urls);
    Ok(())
}

#[tauri::command]
pub fn smoke_emit_menu_action(
    app: AppHandle,
    action: String,
    arg: Option<String>,
) -> Result<(), AppError> {
    require_smoke_mode()?;
    app.emit(MENU_ACTION_EVENT, MenuActionPayload { action, arg })
        .map_err(|e| AppError::new(ErrorKind::Io, format!("emit menu-action failed: {e}")))
}

#[tauri::command]
pub fn smoke_set_next_save_path(
    state: tauri::State<'_, SmokeDialogState>,
    path: String,
) -> Result<(), AppError> {
    require_smoke_mode()?;
    state.set_next_save_path(Some(path));
    Ok(())
}

#[tauri::command]
pub fn smoke_get_window_rect(app: AppHandle) -> Result<SmokeWindowRect, AppError> {
    require_smoke_mode()?;
    let window = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| AppError::not_found("main window not found"))?;
    let pos = window
        .outer_position()
        .map_err(|e| AppError::new(ErrorKind::Io, format!("outer_position failed: {e}")))?;
    let size = window
        .inner_size()
        .map_err(|e| AppError::new(ErrorKind::Io, format!("inner_size failed: {e}")))?;
    let scale_factor = window.scale_factor().unwrap_or(1.0);
    let title = window.title().unwrap_or_default();
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())
        .map(|m| {
            let mb = MonitorBounds::from_tauri(&m);
            SmokeMonitorInfo {
                bounds: SmokeRect {
                    x: mb.bounds.x,
                    y: mb.bounds.y,
                    width: mb.bounds.width,
                    height: mb.bounds.height,
                },
                work_area: SmokeRect {
                    x: mb.work_area.x,
                    y: mb.work_area.y,
                    width: mb.work_area.width,
                    height: mb.work_area.height,
                },
                scale_factor: mb.scale_factor,
            }
        });
    Ok(SmokeWindowRect {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
        scale_factor,
        title,
        pid: std::process::id(),
        monitor,
    })
}

#[tauri::command]
pub fn smoke_set_window_rect(
    app: AppHandle,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> Result<(), AppError> {
    require_smoke_mode()?;
    let window = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| AppError::not_found("main window not found"))?;
    window
        .set_size(PhysicalSize::new(width, height))
        .map_err(|e| AppError::new(ErrorKind::Io, format!("set_size failed: {e}")))?;
    window
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|e| AppError::new(ErrorKind::Io, format!("set_position failed: {e}")))?;
    Ok(())
}

#[tauri::command]
pub fn smoke_request_close(app: AppHandle) -> Result<(), AppError> {
    require_smoke_mode()?;
    let window = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| AppError::not_found("main window not found"))?;
    window
        .close()
        .map_err(|e| AppError::new(ErrorKind::Io, format!("window.close failed: {e}")))
}

#[tauri::command]
pub fn smoke_exit(app: AppHandle, code: i32) -> Result<(), AppError> {
    require_smoke_mode()?;
    app.exit(code);
    Ok(())
}

fn ensure_within_work_dir(path: &Path) -> Result<PathBuf, AppError> {
    let work_dir = std::env::var_os(ENV_SMOKE_WORK_DIR)
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| {
            AppError::new(
                ErrorKind::PermissionDenied,
                "KALAMOS_SMOKE_WORK_DIR is not set",
            )
        })?;
    let canon_work = crate::platform::canonicalize(&work_dir)?;
    let canon_path = crate::platform::canonicalize(path)?;
    if !canon_path.starts_with(&canon_work) {
        return Err(AppError::new(
            ErrorKind::PermissionDenied,
            format!(
                "smoke_read_file_text refused path outside KALAMOS_SMOKE_WORK_DIR: {}",
                path.display()
            ),
        ));
    }
    Ok(canon_path)
}

#[tauri::command]
pub fn smoke_read_file_text(path: String) -> Result<String, AppError> {
    require_smoke_mode()?;
    let verified = ensure_within_work_dir(Path::new(&path))?;
    fs::read_to_string(verified).map_err(AppError::from)
}

#[tauri::command]
pub fn smoke_write_report(report_json: String) -> Result<(), AppError> {
    require_smoke_mode()?;
    let report_path = std::env::var_os(ENV_SMOKE_REPORT_PATH)
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| {
            AppError::new(
                ErrorKind::InvalidPath,
                "KALAMOS_SMOKE_REPORT_PATH is not set",
            )
        })?;
    if let Some(parent) = report_path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = report_path.with_extension("json.tmp");
    fs::write(&tmp, report_json.as_bytes())?;
    fs::rename(&tmp, &report_path)?;
    Ok(())
}

/// Directories a smoke snapshot may be written to: the work dir, the report
/// dir (macOS smoke artifacts) and the app-log dir (verify evidence).
pub(crate) fn smoke_output_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    for key in [ENV_SMOKE_WORK_DIR, ENV_SMOKE_REPORT_PATH, ENV_SMOKE_APP_LOG] {
        let Some(raw) = std::env::var_os(key).filter(|v| !v.is_empty()) else {
            continue;
        };
        let path = PathBuf::from(raw);
        // Work dir is a directory; the other two name files inside one.
        dirs.push(if key == ENV_SMOKE_WORK_DIR {
            path
        } else {
            path.parent().map(Path::to_path_buf).unwrap_or(path)
        });
    }
    dirs
}

fn ctl_dir() -> Result<PathBuf, AppError> {
    std::env::var_os(ENV_SMOKE_CTL_DIR)
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| {
            AppError::new(ErrorKind::InvalidPath, "KALAMOS_SMOKE_CTL_DIR is not set")
        })
}

fn require_run_id() -> Result<String, AppError> {
    std::env::var(ENV_SMOKE_RUN_ID)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            AppError::new(
                ErrorKind::PermissionDenied,
                "KALAMOS_SMOKE_RUN_ID is not set",
            )
        })
}

fn write_ctl_reply_raw(ctl_dir: &Path, reply_json: &str) -> Result<(), AppError> {
    fs::create_dir_all(ctl_dir)?;
    let tmp = ctl_dir.join("reply.json.tmp");
    fs::write(&tmp, reply_json.as_bytes())?;
    fs::rename(&tmp, ctl_dir.join("reply.json"))?;
    Ok(())
}

fn poll_ctl_command(ctl_dir: &Path, expected_run_id: &str) -> Result<Option<String>, AppError> {
    let path = ctl_dir.join("cmd.json");
    let text = match fs::read_to_string(&path) {
        Ok(text) => {
            match fs::remove_file(&path) {
                Ok(()) => {}
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
                Err(err) => return Err(AppError::from(err)),
            }
            text
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(AppError::from(err)),
    };

    let parsed: serde_json::Value = match serde_json::from_str(&text) {
        Ok(value) => value,
        Err(err) => {
            log_event(&format!(
                "smoke_ctl_poll rejected malformed JSON command: {err}"
            ));
            return Ok(None);
        }
    };

    let cmd_run_id = parsed.get("runId").and_then(|v| v.as_str());
    if cmd_run_id != Some(expected_run_id) {
        let actual = cmd_run_id.unwrap_or("<missing>");
        let msg = format!(
            "runId mismatch: app expects '{expected_run_id}', command carried '{actual}'"
        );
        log_event(&format!("smoke_ctl_poll rejected command: {msg}"));
        if let Some(cmd_id) = parsed.get("id").and_then(|v| v.as_str()) {
            let reject = serde_json::json!({
                "id": cmd_id,
                "runId": expected_run_id,
                "ok": false,
                "error": msg,
            });
            let _ = write_ctl_reply_raw(ctl_dir, &reject.to_string());
        }
        return Ok(None);
    }

    Ok(Some(text))
}

fn wait_for_cmd(
    ctl_dir: &Path,
    expected_run_id: &str,
    generation: &AtomicU64,
    my_gen: u64,
    timeout: Duration,
    poll_interval: Duration,
) -> Result<Option<String>, AppError> {
    let deadline = Instant::now() + timeout;
    loop {
        if generation.load(Ordering::SeqCst) != my_gen {
            return Ok(None);
        }
        if let Some(cmd) = poll_ctl_command(ctl_dir, expected_run_id)? {
            return Ok(Some(cmd));
        }
        let now = Instant::now();
        if now >= deadline {
            return Ok(None);
        }
        let remaining = deadline.saturating_duration_since(now);
        std::thread::sleep(poll_interval.min(remaining));
    }
}

fn write_ctl_reply(
    ctl_dir: &Path,
    expected_run_id: &str,
    reply_json: &str,
) -> Result<(), AppError> {
    let parsed: serde_json::Value = serde_json::from_str(reply_json).map_err(|err| {
        AppError::new(
            ErrorKind::InvalidPath,
            format!("smoke_ctl_reply received malformed JSON: {err}"),
        )
    })?;
    let reply_run_id = parsed.get("runId").and_then(|v| v.as_str());
    if reply_run_id != Some(expected_run_id) {
        let actual = reply_run_id.unwrap_or("<missing>");
        return Err(AppError::new(
            ErrorKind::PermissionDenied,
            format!(
                "smoke_ctl_reply refused reply with mismatched runId: expected '{expected_run_id}', got '{actual}'"
            ),
        ));
    }
    write_ctl_reply_raw(ctl_dir, reply_json)
}

/// Interactive mode: long-polls on a native Rust thread for the next command
/// written by the verify CLI to `<ctl>/cmd.json`, rejecting any command whose
/// `runId` does not match `KALAMOS_SMOKE_RUN_ID` (#228, #230).
///
/// Waiting in the host process instead of a JS `setTimeout` loop keeps command
/// delivery working when WKWebView throttles or suspends `DOMTimer` while the
/// window is occluded, on another Space, or when the display is off: resolving
/// the async IPC call invokes `WKWebView evaluateJavaScript:`, waking WebContent
/// directly from the host.
#[tauri::command]
pub async fn smoke_ctl_poll(
    state: tauri::State<'_, SmokeCtlState>,
) -> Result<Option<String>, AppError> {
    require_smoke_mode()?;
    let dir = ctl_dir()?;
    let expected = require_run_id()?;
    let my_gen = state.next_generation();
    let generation = state.generation_handle();
    tauri::async_runtime::spawn_blocking(move || {
        wait_for_cmd(
            &dir,
            &expected,
            &generation,
            my_gen,
            CTL_LONG_POLL_TIMEOUT,
            CTL_POLL_INTERVAL,
        )
    })
    .await
    .map_err(|e| AppError::new(ErrorKind::Io, format!("smoke_ctl_poll task failed: {e}")))?
}

/// Interactive mode: host-side timer replacement for `setTimeout` inside the
/// interactive driver so `waitFor` and backoff are unaffected by WKWebView
/// background timer throttling (#228).
#[tauri::command]
pub async fn smoke_ctl_sleep(ms: u64) -> Result<(), AppError> {
    require_smoke_mode()?;
    let clamped = ms.clamp(1, CTL_SLEEP_MAX_MS);
    tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(Duration::from_millis(clamped));
    })
    .await
    .map_err(|e| AppError::new(ErrorKind::Io, format!("smoke_ctl_sleep task failed: {e}")))?;
    Ok(())
}

/// Interactive mode: publishes the result of the last command to `<ctl>/reply.json`,
/// verifying its `runId` matches `KALAMOS_SMOKE_RUN_ID`.
#[tauri::command]
pub fn smoke_ctl_reply(reply_json: String) -> Result<(), AppError> {
    require_smoke_mode()?;
    let dir = ctl_dir()?;
    let expected = require_run_id()?;
    write_ctl_reply(&dir, &expected, &reply_json)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smoke_dialog_state_consumes_save_path_once() {
        let state = SmokeDialogState {
            next_save_path: Mutex::new(None),
        };
        assert_eq!(state.take_next_save_path(), None);
        state.set_next_save_path(Some("/tmp/kalamos-test/out.pdf".to_string()));
        assert_eq!(
            state.take_next_save_path().as_deref(),
            Some("/tmp/kalamos-test/out.pdf")
        );
        assert_eq!(state.take_next_save_path(), None);
    }

    #[test]
    fn smoke_marker_is_non_empty_ascii() {
        assert!(SMOKE_BINARY_MARKER.is_ascii());
        assert!(!SMOKE_BINARY_MARKER.is_empty());
    }

    #[test]
    fn wait_for_cmd_consumes_matching_run_id_written_while_waiting() {
        let dir = tempfile::tempdir().expect("tempdir");
        let cmd_path = dir.path().join("cmd.json");
        let state = SmokeCtlState::new();
        let my_gen = state.next_generation();
        let gen_handle = state.generation_handle();

        let writer_path = cmd_path.clone();
        let writer = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(25));
            fs::write(
                &writer_path,
                r#"{"id":"1","runId":"run-alpha","op":"doctor"}"#,
            )
            .expect("write cmd");
        });

        let got = wait_for_cmd(
            dir.path(),
            "run-alpha",
            &gen_handle,
            my_gen,
            Duration::from_secs(2),
            Duration::from_millis(10),
        )
        .expect("wait_for_cmd");
        writer.join().expect("writer join");

        assert_eq!(
            got.as_deref(),
            Some(r#"{"id":"1","runId":"run-alpha","op":"doctor"}"#)
        );
        assert!(!cmd_path.exists(), "cmd.json should be removed once consumed");
    }

    #[test]
    fn wait_for_cmd_rejects_mismatched_run_id_and_keeps_waiting_for_valid_cmd() {
        let dir = tempfile::tempdir().expect("tempdir");
        let ctl_dir = dir.path().to_path_buf();
        let state = SmokeCtlState::new();
        let my_gen = state.next_generation();
        let gen_handle = state.generation_handle();

        let writer_dir = ctl_dir.clone();
        let writer = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(20));
            fs::write(
                writer_dir.join("cmd.json"),
                r#"{"id":"bad-1","runId":"run-beta","op":"type","args":{"text":"intruder"}}"#,
            )
            .expect("write bad cmd");
            // Wait until the rejected command is consumed and a rejection reply is written.
            let wait_deadline = Instant::now() + Duration::from_secs(1);
            while !writer_dir.join("reply.json").exists() && Instant::now() < wait_deadline {
                std::thread::sleep(Duration::from_millis(10));
            }
            let reject_raw =
                fs::read_to_string(writer_dir.join("reply.json")).expect("rejection reply");
            let reject: serde_json::Value = serde_json::from_str(&reject_raw).expect("reply json");
            assert_eq!(reject["id"], "bad-1");
            assert_eq!(reject["runId"], "run-alpha");
            assert_eq!(reject["ok"], false);
            assert!(reject["error"].as_str().unwrap().contains("runId mismatch"));

            fs::write(
                writer_dir.join("cmd.json"),
                r#"{"id":"good-1","runId":"run-alpha","op":"state"}"#,
            )
            .expect("write good cmd");
        });

        let got = wait_for_cmd(
            &ctl_dir,
            "run-alpha",
            &gen_handle,
            my_gen,
            Duration::from_secs(2),
            Duration::from_millis(10),
        )
        .expect("wait_for_cmd");
        writer.join().expect("writer join");

        assert_eq!(
            got.as_deref(),
            Some(r#"{"id":"good-1","runId":"run-alpha","op":"state"}"#)
        );
    }

    #[test]
    fn wait_for_cmd_exits_when_superseded_by_newer_generation() {
        let dir = tempfile::tempdir().expect("tempdir");
        let state = SmokeCtlState::new();
        let old_gen = state.next_generation();
        let gen_handle = state.generation_handle();

        let bumper = state.generation_handle();
        let t = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(20));
            bumper.fetch_add(1, Ordering::SeqCst);
        });

        let start = Instant::now();
        let got = wait_for_cmd(
            dir.path(),
            "run-alpha",
            &gen_handle,
            old_gen,
            Duration::from_secs(5),
            Duration::from_millis(10),
        )
        .expect("wait_for_cmd");
        t.join().expect("bumper join");

        assert_eq!(got, None);
        assert!(start.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn ctl_poll_accepts_matching_run_id_and_consumes_file() {
        let dir = tempfile::tempdir().unwrap();
        let cmd = serde_json::json!({
            "id": "cmd-1",
            "runId": "run-alpha",
            "op": "state",
            "args": {}
        });
        fs::write(dir.path().join("cmd.json"), cmd.to_string()).unwrap();

        let polled = poll_ctl_command(dir.path(), "run-alpha").unwrap();
        assert!(polled.is_some());
        assert!(!dir.path().join("cmd.json").exists());
        assert_eq!(poll_ctl_command(dir.path(), "run-alpha").unwrap(), None);
    }

    #[test]
    fn ctl_poll_rejects_mismatched_or_missing_run_id_without_delivering() {
        let dir = tempfile::tempdir().unwrap();
        let wrong = serde_json::json!({
            "id": "cmd-2",
            "runId": "run-beta",
            "op": "type",
            "args": { "text": "intruder" }
        });
        fs::write(dir.path().join("cmd.json"), wrong.to_string()).unwrap();

        // Must NOT return the command to the JS driver.
        assert_eq!(poll_ctl_command(dir.path(), "run-alpha").unwrap(), None);
        assert!(!dir.path().join("cmd.json").exists());

        // Must write a rejection reply stamped with the app's own runId so the caller fails fast.
        let reply_raw = fs::read_to_string(dir.path().join("reply.json")).unwrap();
        let reply: serde_json::Value = serde_json::from_str(&reply_raw).unwrap();
        assert_eq!(reply["id"], "cmd-2");
        assert_eq!(reply["runId"], "run-alpha");
        assert_eq!(reply["ok"], false);
        assert!(reply["error"].as_str().unwrap().contains("runId mismatch"));

        // Missing runId is also rejected.
        fs::remove_file(dir.path().join("reply.json")).unwrap();
        let missing = serde_json::json!({
            "id": "cmd-3",
            "op": "key",
            "args": { "key": "Escape" }
        });
        fs::write(dir.path().join("cmd.json"), missing.to_string()).unwrap();
        assert_eq!(poll_ctl_command(dir.path(), "run-alpha").unwrap(), None);
        let reply2: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.path().join("reply.json")).unwrap())
                .unwrap();
        assert_eq!(reply2["ok"], false);
        assert_eq!(reply2["runId"], "run-alpha");
    }

    #[test]
    fn ctl_reply_enforces_matching_run_id() {
        let dir = tempfile::tempdir().unwrap();

        let bad = serde_json::json!({
            "id": "cmd-1",
            "runId": "run-beta",
            "ok": true,
            "result": {}
        });
        assert!(write_ctl_reply(dir.path(), "run-alpha", &bad.to_string()).is_err());
        assert!(!dir.path().join("reply.json").exists());

        let missing = serde_json::json!({ "id": "cmd-1", "ok": true, "result": {} });
        assert!(write_ctl_reply(dir.path(), "run-alpha", &missing.to_string()).is_err());
        assert!(!dir.path().join("reply.json").exists());

        let good = serde_json::json!({
            "id": "cmd-1",
            "runId": "run-alpha",
            "ok": true,
            "result": {}
        });
        write_ctl_reply(dir.path(), "run-alpha", &good.to_string()).unwrap();
        assert!(dir.path().join("reply.json").exists());
    }
}
