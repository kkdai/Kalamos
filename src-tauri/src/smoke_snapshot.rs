//! App-only screenshots for the smoke harness (#219).
//!
//! `smoke_capture_webview` asks the app's own WebView to render itself to a
//! PNG (macOS: `WKWebView takeSnapshotWithConfiguration:`). The pixels come
//! from WebKit, not from the screen, so other windows that overlap Kalamos
//! can never end up in the image and no Screen Recording permission is
//! needed. Nothing here shells out to `screencapture`.
//!
//! Compiled only with the `smoke-test` feature (see `lib.rs`); the release
//! binary check (`scripts/check-no-smoke-in-binary.mjs`) looks for the command
//! name and the WebKit selector below.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::error::{AppError, ErrorKind};
use crate::smoke::{require_smoke_mode, smoke_output_dirs};
use crate::window_state::MAIN_WINDOW_LABEL;

const SNAPSHOT_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SmokeSnapshot {
    pub path: String,
    pub width: u32,
    pub height: u32,
}

/// Only write PNGs next to the smoke evidence / report / work files, never to
/// an arbitrary path the page asks for.
fn verified_png_path(raw: &str) -> Result<PathBuf, AppError> {
    let path = Path::new(raw);
    if path.extension().and_then(|e| e.to_str()) != Some("png") {
        return Err(AppError::invalid_path("smoke snapshot path must end in .png"));
    }
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| AppError::invalid_path("smoke snapshot path needs a directory"))?;
    let canon_parent = crate::platform::canonicalize(parent)?;
    let allowed = smoke_output_dirs()
        .iter()
        .filter_map(|d| crate::platform::canonicalize(d).ok())
        .any(|d| canon_parent.starts_with(&d));
    if !allowed {
        return Err(AppError::new(
            ErrorKind::PermissionDenied,
            format!("smoke snapshot refused path outside the smoke directories: {raw}"),
        ));
    }
    let name = path
        .file_name()
        .ok_or_else(|| AppError::invalid_path("smoke snapshot path has no file name"))?;
    Ok(canon_parent.join(name))
}

#[tauri::command]
pub async fn smoke_capture_webview(
    app: AppHandle,
    path: String,
) -> Result<SmokeSnapshot, AppError> {
    require_smoke_mode()?;
    let out = verified_png_path(&path)?;
    let window = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| AppError::not_found("main window not found"))?;
    let (tx, rx) = std::sync::mpsc::channel();
    imp::start(&window, out.clone(), tx)?;
    // Never block the main thread here: WebKit completes the snapshot on it.
    let result = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(SNAPSHOT_TIMEOUT))
        .await
        .map_err(|e| AppError::new(ErrorKind::Io, format!("snapshot task failed: {e}")))?
        .map_err(|_| AppError::new(ErrorKind::Io, "WebView snapshot timed out"))??;
    Ok(SmokeSnapshot {
        path: out.to_string_lossy().into_owned(),
        width: result.0,
        height: result.1,
    })
}

#[cfg(target_os = "macos")]
mod imp {
    use super::*;

    use std::sync::mpsc::Sender;

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};

    type Done = Sender<Result<(u32, u32), AppError>>;

    fn io_err(message: impl Into<String>) -> AppError {
        AppError::new(ErrorKind::Io, message.into())
    }

    fn write_png(image: &NSImage, out: &Path) -> Result<(u32, u32), AppError> {
        let tiff = image
            .TIFFRepresentation()
            .ok_or_else(|| io_err("snapshot image has no TIFF data"))?;
        let rep = NSBitmapImageRep::imageRepWithData(&tiff)
            .ok_or_else(|| io_err("snapshot image is not a bitmap"))?;
        let png = unsafe {
            rep.representationUsingType_properties(
                NSBitmapImageFileType::PNG,
                &NSDictionary::new(),
            )
        }
        .ok_or_else(|| io_err("PNG encoding failed"))?;
        std::fs::write(out, png.to_vec())?;
        Ok((rep.pixelsWide() as u32, rep.pixelsHigh() as u32))
    }

    pub fn start(
        window: &tauri::WebviewWindow,
        out: PathBuf,
        tx: Done,
    ) -> Result<(), AppError> {
        window
            .with_webview(move |platform| {
                // SAFETY: `inner()` is the window's WKWebView; this closure
                // runs on the main thread, which WebKit requires.
                let webview: &WKWebView = unsafe { &*platform.inner().cast::<WKWebView>() };
                let mtm = objc2::MainThreadMarker::new()
                    .expect("with_webview runs on the main thread");
                let config = unsafe { WKSnapshotConfiguration::new(mtm) };
                let handler = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
                    // SAFETY: WebKit passes either a valid image or a valid error.
                    let image: Option<Retained<NSImage>> = unsafe { Retained::retain(image) };
                    let result = match image {
                        Some(image) => write_png(&image, &out),
                        None => {
                            let reason = unsafe { error.as_ref() }
                                .map(|e| e.localizedDescription().to_string())
                                .unwrap_or_else(|| "unknown error".to_string());
                            Err(io_err(format!("takeSnapshot failed: {reason}")))
                        }
                    };
                    let _ = tx.send(result);
                });
                unsafe {
                    webview.takeSnapshotWithConfiguration_completionHandler(
                        Some(&config),
                        &handler,
                    );
                }
            })
            .map_err(|e| io_err(format!("with_webview failed: {e}")))
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use super::*;

    pub fn start(
        _window: &tauri::WebviewWindow,
        _out: PathBuf,
        _tx: std::sync::mpsc::Sender<Result<(u32, u32), AppError>>,
    ) -> Result<(), AppError> {
        Err(AppError::new(
            ErrorKind::Io,
            "smoke_capture_webview is macOS only; Windows uses WebDriver takeScreenshot",
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_path_must_be_a_png() {
        assert!(verified_png_path("/tmp/kalamos-test/a.txt").is_err());
        assert!(verified_png_path("a.png").is_err());
    }
}
