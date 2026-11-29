//! #163: Remember and restore the main window's size, position, maximize, and
//! fullscreen state across launches.
//!
//! Uses Tauri's official `tauri-plugin-window-state` for persistence in the app
//! data/config directory (`.window-state.json`), restricted strictly to the
//! `"main"` window so auxiliary or PDF export windows are never affected.
//!
//! Before restoring, the saved geometry is validated against the currently
//! connected monitors (`available_monitors`). If the saved window is no longer
//! meaningfully visible on any screen (for example after unplugging an external
//! display), the window is clamped to fit and centered on the primary monitor's
//! work area instead of opening off-screen.

use std::collections::HashMap;
use std::path::Path;

use serde::Deserialize;
use tauri::plugin::TauriPlugin;
use tauri::{AppHandle, Manager, Monitor, PhysicalPosition, PhysicalSize, Runtime};
use tauri_plugin_window_state::{AppHandleExt, StateFlags, WindowExt};

/// Label of the sole window tracked by window-state persistence.
pub const MAIN_WINDOW_LABEL: &str = "main";

/// Persist size, position, maximized, and fullscreen state.
///
/// `VISIBLE` is intentionally omitted so quitting while hidden (e.g. macOS
/// `Cmd+H`) never causes the next launch to open an invisible window.
/// `DECORATIONS` is omitted because Kalamos does not toggle native chrome.
pub const WINDOW_STATE_FLAGS: StateFlags = StateFlags::SIZE
    .union(StateFlags::POSITION)
    .union(StateFlags::MAXIMIZED)
    .union(StateFlags::FULLSCREEN);

/// Minimum visible overlap (in logical px) required horizontally on a monitor's
/// work area to consider a restored window reachable.
const MIN_VISIBLE_WIDTH_LOGICAL: f64 = 64.0;
/// Minimum visible overlap (in logical px) required vertically in the top
/// title-bar band so the user can still grab and move the window.
const MIN_VISIBLE_TOP_HEIGHT_LOGICAL: f64 = 16.0;
/// Height (in logical px) of the top band checked for title-bar reachability.
const TOP_BAND_HEIGHT_LOGICAL: f64 = 64.0;
/// Conservative outer title-bar allowance (in logical px) when clamping an
/// oversized saved window to fit completely inside the primary work area.
const CHROME_HEIGHT_ALLOWANCE_LOGICAL: f64 = 32.0;

/// Returns `true` only for the main editor window.
///
/// PDF export uses a native off-screen `NSWindow` on macOS and headless
/// Edge/Chrome on Windows (neither is a Tauri window), and this whitelist
/// guarantees any future auxiliary Tauri windows stay untouched as well.
pub fn is_tracked_window(label: &str) -> bool {
    label == MAIN_WINDOW_LABEL
}

/// Builds the configured `tauri-plugin-window-state` instance.
///
/// Initial restore for `"main"` is deferred via `skip_initial_state` so
/// [`restore_main_window`] can run the off-screen safety check in `.setup()`.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    tauri_plugin_window_state::Builder::default()
        .with_state_flags(WINDOW_STATE_FLAGS)
        .with_filter(is_tracked_window)
        .skip_initial_state(MAIN_WINDOW_LABEL)
        .build()
}

/// Subset of `tauri-plugin-window-state`'s on-disk JSON schema needed for
/// off-screen bounds validation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub struct SavedWindowState {
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
    #[serde(default)]
    pub prev_x: i32,
    #[serde(default)]
    pub prev_y: i32,
    #[serde(default)]
    pub maximized: bool,
    #[serde(default)]
    pub fullscreen: bool,
}

/// Rectangle in physical screen coordinates.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

impl Rect {
    fn intersection(self, other: Rect) -> Option<(u32, u32)> {
        let left = (self.x as i64).max(other.x as i64);
        let right = (self.x as i64 + self.width as i64).min(other.x as i64 + other.width as i64);
        let top = (self.y as i64).max(other.y as i64);
        let bottom =
            (self.y as i64 + self.height as i64).min(other.y as i64 + other.height as i64);
        if right > left && bottom > top {
            Some(((right - left) as u32, (bottom - top) as u32))
        } else {
            None
        }
    }

    /// Mirrors `tauri-plugin-window-state`'s `MonitorExt::intersects` corner
    /// check using overflow-safe `i64` arithmetic so we never delegate to the
    /// plugin when it would silently skip `set_position`.
    fn contains_any_corner(self, rect: Rect) -> bool {
        let left = self.x as i64;
        let right = left + self.width as i64;
        let top = self.y as i64;
        let bottom = top + self.height as i64;
        let rx = rect.x as i64;
        let ry = rect.y as i64;
        let rw = rect.width as i64;
        let rh = rect.height as i64;

        [(rx, ry), (rx + rw, ry), (rx, ry + rh), (rx + rw, ry + rh)]
            .into_iter()
            .any(|(cx, cy)| cx >= left && cx < right && cy >= top && cy < bottom)
    }
}

/// Physical geometry of a display, extracted from [`tauri::Monitor`] so the
/// placement rules can be unit-tested without an OS window server.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MonitorBounds {
    pub bounds: Rect,
    pub work_area: Rect,
    pub scale_factor: f64,
}

impl MonitorBounds {
    pub fn from_tauri(monitor: &Monitor) -> Self {
        let pos = monitor.position();
        let size = monitor.size();
        let work = monitor.work_area();
        let bounds = Rect {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
        };
        let work_area = if work.size.width > 0 && work.size.height > 0 {
            Rect {
                x: work.position.x,
                y: work.position.y,
                width: work.size.width,
                height: work.size.height,
            }
        } else {
            bounds
        };
        Self {
            bounds,
            work_area,
            scale_factor: monitor.scale_factor(),
        }
    }

    fn effective_scale(&self) -> f64 {
        if self.scale_factor.is_finite() && self.scale_factor > 0.0 {
            self.scale_factor
        } else {
            1.0
        }
    }

    fn effective_work_area(&self) -> Rect {
        if self.work_area.width > 0 && self.work_area.height > 0 {
            self.work_area
        } else {
            self.bounds
        }
    }
}

/// Decision produced by [`plan_restore`] for the main window on startup.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RestorePlan {
    /// No valid saved state exists: keep the `tauri.conf.json` default
    /// (960×720, centered).
    FirstLaunch,
    /// Saved state is reachable on an available monitor: restore via the
    /// plugin.
    RestoreSaved,
    /// Saved position is off-screen (e.g. unplugged monitor): move and clamp to
    /// the primary monitor's work area, centered.
    FallbackToPrimary {
        rect: Rect,
        maximized: bool,
        fullscreen: bool,
    },
    /// Saved position is off-screen and no monitor list was reported: fall back
    /// to centering the default window.
    KeepDefaultCentered { maximized: bool, fullscreen: bool },
}

/// Loads the saved state for `label` from `path`, returning `None` if the file
/// is absent, unreadable, malformed, or records a zero dimension.
pub fn load_saved_state(path: &Path, label: &str) -> Option<SavedWindowState> {
    let bytes = std::fs::read(path).ok()?;
    let mut map: HashMap<String, SavedWindowState> = serde_json::from_slice(&bytes).ok()?;
    let state = map.remove(label)?;
    (state.width > 0 && state.height > 0).then_some(state)
}

fn scaled_px(logical: f64, scale: f64) -> u32 {
    (logical * scale).round().max(1.0) as u32
}

fn is_rect_visible_on_monitor(rect: Rect, monitor: &MonitorBounds, fullscreen: bool) -> bool {
    if rect.width == 0 || rect.height == 0 {
        return false;
    }
    let scale = monitor.effective_scale();
    let min_w = rect
        .width
        .min(scaled_px(MIN_VISIBLE_WIDTH_LOGICAL, scale))
        .max(1);
    let min_h = rect
        .height
        .min(scaled_px(MIN_VISIBLE_TOP_HEIGHT_LOGICAL, scale))
        .max(1);

    if fullscreen {
        return monitor.bounds.contains_any_corner(rect)
            && rect
                .intersection(monitor.bounds)
                .is_some_and(|(w, h)| w >= min_w && h >= min_h);
    }

    let top_band = Rect {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect
            .height
            .min(scaled_px(TOP_BAND_HEIGHT_LOGICAL, scale))
            .max(1),
    };
    monitor.bounds.contains_any_corner(rect)
        && top_band
            .intersection(monitor.effective_work_area())
            .is_some_and(|(w, h)| w >= min_w && h >= min_h)
}

/// Returns `true` when restoring `saved` via `tauri-plugin-window-state` will
/// place the window visibly on one of `monitors`.
pub fn is_saved_state_on_screen(saved: &SavedWindowState, monitors: &[MonitorBounds]) -> bool {
    if saved.width == 0 || saved.height == 0 || monitors.is_empty() {
        return false;
    }
    let rect = Rect {
        x: saved.x,
        y: saved.y,
        width: saved.width,
        height: saved.height,
    };
    if saved.fullscreen {
        return monitors
            .iter()
            .any(|m| is_rect_visible_on_monitor(rect, m, true));
    }
    let main_visible = monitors
        .iter()
        .any(|m| is_rect_visible_on_monitor(rect, m, false));
    if !main_visible {
        return false;
    }
    if saved.maximized {
        // `tauri-plugin-window-state` moves a maximized window to `(prev_x, prev_y)`
        // before calling `maximize()`, so that coordinate must also be on-screen.
        let prev_rect = Rect {
            x: saved.prev_x,
            y: saved.prev_y,
            width: saved.width,
            height: saved.height,
        };
        return monitors
            .iter()
            .any(|m| is_rect_visible_on_monitor(prev_rect, m, false));
    }
    true
}

/// Computes a centered rectangle inside `target`'s work area, clamping width
/// and height so the restored window fits completely on screen.
pub fn centered_on_monitor(saved: &SavedWindowState, target: &MonitorBounds) -> Rect {
    let area = target.effective_work_area();
    let scale = target.effective_scale();
    let chrome_h = scaled_px(CHROME_HEIGHT_ALLOWANCE_LOGICAL, scale);
    let max_w = area.width.max(1);
    let max_h = if area.height > chrome_h {
        area.height - chrome_h
    } else {
        area.height.max(1)
    };
    let width = saved.width.min(max_w).max(1);
    let height = saved.height.min(max_h).max(1);
    let outer_h = height.saturating_add(chrome_h).min(area.height);
    let x = area
        .x
        .saturating_add((area.width.saturating_sub(width) / 2) as i32);
    let y = area
        .y
        .saturating_add((area.height.saturating_sub(outer_h) / 2) as i32);
    Rect {
        x,
        y,
        width,
        height,
    }
}

/// Decides how to restore the main window given optional saved state and the
/// currently connected monitors.
pub fn plan_restore(
    saved: Option<&SavedWindowState>,
    monitors: &[MonitorBounds],
    primary: Option<MonitorBounds>,
) -> RestorePlan {
    let Some(saved) = saved else {
        return RestorePlan::FirstLaunch;
    };
    if saved.width == 0 || saved.height == 0 {
        return RestorePlan::FirstLaunch;
    }
    if is_saved_state_on_screen(saved, monitors) {
        return RestorePlan::RestoreSaved;
    }
    let fallback_monitor = primary.or_else(|| monitors.first().copied());
    match fallback_monitor {
        Some(target) => RestorePlan::FallbackToPrimary {
            rect: centered_on_monitor(saved, &target),
            maximized: saved.maximized,
            fullscreen: saved.fullscreen,
        },
        None => RestorePlan::KeepDefaultCentered {
            maximized: saved.maximized,
            fullscreen: saved.fullscreen,
        },
    }
}

/// Restores the main window state during app setup, falling back to the primary
/// monitor centered if the saved position is no longer on any connected screen.
pub fn restore_main_window<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        return;
    };
    let state_path = app
        .path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join(app.filename()));
    let file_exists = state_path.as_deref().is_some_and(Path::exists);
    let saved = state_path
        .as_deref()
        .and_then(|path| load_saved_state(path, MAIN_WINDOW_LABEL));

    let monitors: Vec<MonitorBounds> = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(MonitorBounds::from_tauri)
        .collect();
    let primary = window
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| MonitorBounds::from_tauri(&m));

    match plan_restore(saved.as_ref(), &monitors, primary) {
        RestorePlan::FirstLaunch => {
            if !file_exists {
                // Clean first launch: let the plugin snapshot the initial 960×720 centered frame.
                let _ = window.restore_state(WINDOW_STATE_FLAGS);
            } else {
                // Corrupt or zero-sized state file: keep the 960×720 centered config window.
                let _ = window.center();
            }
        }
        RestorePlan::RestoreSaved => {
            let _ = window.restore_state(WINDOW_STATE_FLAGS);
        }
        RestorePlan::FallbackToPrimary {
            rect,
            maximized,
            fullscreen,
        } => {
            let _ = window.set_size(PhysicalSize::new(rect.width, rect.height));
            let _ = window.set_position(PhysicalPosition::new(rect.x, rect.y));
            if fullscreen {
                let _ = window.set_fullscreen(true);
            } else if maximized {
                let _ = window.maximize();
            }
        }
        RestorePlan::KeepDefaultCentered {
            maximized,
            fullscreen,
        } => {
            let _ = window.center();
            if fullscreen {
                let _ = window.set_fullscreen(true);
            } else if maximized {
                let _ = window.maximize();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn test_temp_dir(name: &str) -> PathBuf {
        let base = PathBuf::from("/tmp/kalamos-test/window-state");
        fs::create_dir_all(&base).unwrap();
        let dir = base.join(format!("{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn monitor(x: i32, y: i32, width: u32, height: u32) -> MonitorBounds {
        let rect = Rect {
            x,
            y,
            width,
            height,
        };
        MonitorBounds {
            bounds: rect,
            work_area: rect,
            scale_factor: 1.0,
        }
    }

    fn mac_laptop_primary() -> MonitorBounds {
        MonitorBounds {
            bounds: Rect {
                x: 0,
                y: 0,
                width: 1440,
                height: 900,
            },
            work_area: Rect {
                x: 0,
                y: 25,
                width: 1440,
                height: 825,
            },
            scale_factor: 1.0,
        }
    }

    fn saved(x: i32, y: i32, width: u32, height: u32) -> SavedWindowState {
        SavedWindowState {
            width,
            height,
            x,
            y,
            prev_x: x,
            prev_y: y,
            maximized: false,
            fullscreen: false,
        }
    }

    #[test]
    fn only_main_window_is_tracked() {
        assert!(is_tracked_window("main"));
        assert!(!is_tracked_window("pdf-export"));
        assert!(!is_tracked_window("export"));
        assert!(!is_tracked_window("preferences"));
        assert!(!is_tracked_window(""));
    }

    #[test]
    fn state_flags_cover_geometry_without_visibility_or_decorations() {
        assert!(WINDOW_STATE_FLAGS.contains(StateFlags::SIZE));
        assert!(WINDOW_STATE_FLAGS.contains(StateFlags::POSITION));
        assert!(WINDOW_STATE_FLAGS.contains(StateFlags::MAXIMIZED));
        assert!(WINDOW_STATE_FLAGS.contains(StateFlags::FULLSCREEN));
        assert!(!WINDOW_STATE_FLAGS.contains(StateFlags::VISIBLE));
        assert!(!WINDOW_STATE_FLAGS.contains(StateFlags::DECORATIONS));
    }

    #[test]
    fn first_launch_keeps_default_window() {
        let primary = mac_laptop_primary();
        assert_eq!(
            plan_restore(None, &[primary], Some(primary)),
            RestorePlan::FirstLaunch
        );
    }

    #[test]
    fn load_saved_state_handles_missing_invalid_zero_and_valid_files() {
        let dir = test_temp_dir("load-state");

        // Missing file -> None
        assert_eq!(load_saved_state(&dir.join("missing.json"), "main"), None);

        // Malformed JSON -> None
        let bad = dir.join("bad.json");
        fs::write(&bad, "{not json").unwrap();
        assert_eq!(load_saved_state(&bad, "main"), None);

        // Zero size -> None
        let zero = dir.join("zero.json");
        fs::write(
            &zero,
            r#"{"main":{"width":0,"height":720,"x":100,"y":100,"prev_x":0,"prev_y":0,"maximized":false,"visible":true,"decorated":true,"fullscreen":false}}"#,
        )
        .unwrap();
        assert_eq!(load_saved_state(&zero, "main"), None);

        // Valid state for main, ignores other labels
        let valid = dir.join("valid.json");
        fs::write(
            &valid,
            r#"{"main":{"width":1200,"height":800,"x":200,"y":120,"prev_x":150,"prev_y":90,"maximized":true,"visible":true,"decorated":true,"fullscreen":false}}"#,
        )
        .unwrap();
        assert_eq!(
            load_saved_state(&valid, "main"),
            Some(SavedWindowState {
                width: 1200,
                height: 800,
                x: 200,
                y: 120,
                prev_x: 150,
                prev_y: 90,
                maximized: true,
                fullscreen: false,
            })
        );
        assert_eq!(load_saved_state(&valid, "other"), None);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn visible_window_on_primary_or_secondary_monitor_restores_saved() {
        let primary = monitor(0, 0, 1920, 1080);
        let right = monitor(1920, 0, 2560, 1440);
        let left = monitor(-1920, 0, 1920, 1080);
        let monitors = [primary, right, left];

        assert_eq!(
            plan_restore(Some(&saved(100, 80, 1100, 760)), &monitors, Some(primary)),
            RestorePlan::RestoreSaved
        );
        assert_eq!(
            plan_restore(Some(&saved(2100, 120, 1200, 800)), &monitors, Some(primary)),
            RestorePlan::RestoreSaved
        );
        assert_eq!(
            plan_restore(Some(&saved(-1500, 100, 1000, 700)), &monitors, Some(primary)),
            RestorePlan::RestoreSaved
        );
    }

    #[test]
    fn windows_maximized_with_negative_dwm_border_is_visible() {
        let win_primary = MonitorBounds {
            bounds: Rect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
            },
            work_area: Rect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1040,
            },
            scale_factor: 1.0,
        };
        let state = SavedWindowState {
            width: 960,
            height: 720,
            x: -8,
            y: -8,
            prev_x: 240,
            prev_y: 140,
            maximized: true,
            fullscreen: false,
        };
        assert_eq!(
            plan_restore(Some(&state), &[win_primary], Some(win_primary)),
            RestorePlan::RestoreSaved
        );
    }

    #[test]
    fn macos_retina_notch_fullscreen_is_visible() {
        let notch_display = MonitorBounds {
            bounds: Rect {
                x: 0,
                y: 0,
                width: 3024,
                height: 1964,
            },
            work_area: Rect {
                x: 0,
                y: 74,
                width: 3024,
                height: 1800,
            },
            scale_factor: 2.0,
        };
        let state = SavedWindowState {
            width: 3024,
            height: 1964,
            x: 0,
            y: 0,
            prev_x: 200,
            prev_y: 120,
            maximized: false,
            fullscreen: true,
        };
        assert_eq!(
            plan_restore(Some(&state), &[notch_display], Some(notch_display)),
            RestorePlan::RestoreSaved
        );
    }

    #[test]
    fn unplugged_external_monitor_falls_back_to_primary_centered() {
        let primary = mac_laptop_primary();

        // Previously on a right-side external display at x = 2000
        let from_right = saved(2000, 100, 1000, 700);
        let plan = plan_restore(Some(&from_right), &[primary], Some(primary));
        assert_eq!(
            plan,
            RestorePlan::FallbackToPrimary {
                rect: Rect {
                    x: 220, // (1440 - 1000) / 2
                    y: 71,  // 25 + (825 - (700 + 32)) / 2
                    width: 1000,
                    height: 700,
                },
                maximized: false,
                fullscreen: false,
            }
        );

        // Previously on a left-side external display at x = -1600
        let from_left = saved(-1600, 80, 960, 720);
        let plan_left = plan_restore(Some(&from_left), &[primary], Some(primary));
        match plan_left {
            RestorePlan::FallbackToPrimary { rect, .. } => {
                assert_eq!(rect.width, 960);
                assert_eq!(rect.height, 720);
                assert!(rect.x >= primary.work_area.x);
                assert!(rect.y >= primary.work_area.y);
                assert!(rect.x + rect.width as i32 <= primary.work_area.x + primary.work_area.width as i32);
                assert!(rect.y + rect.height as i32 <= primary.work_area.y + primary.work_area.height as i32);
            }
            other => panic!("expected FallbackToPrimary, got {other:?}"),
        }
    }

    #[test]
    fn oversized_window_from_unplugged_4k_monitor_clamps_to_primary_work_area() {
        let primary = mac_laptop_primary(); // work_area: 0, 25, 1440 × 825
        let from_4k = saved(2560, 100, 2400, 1600);
        let plan = plan_restore(Some(&from_4k), &[primary], Some(primary));
        match plan {
            RestorePlan::FallbackToPrimary {
                rect,
                maximized,
                fullscreen,
            } => {
                assert!(!maximized && !fullscreen);
                assert_eq!(rect.width, 1440);
                assert_eq!(rect.height, 793); // 825 - 32px chrome allowance
                assert_eq!(rect.x, 0);
                assert_eq!(rect.y, 25);
            }
            other => panic!("expected FallbackToPrimary, got {other:?}"),
        }
    }

    #[test]
    fn unreachable_titlebar_or_tiny_edge_overlap_falls_back_to_primary() {
        let primary = monitor(0, 0, 1920, 1040);

        // Only 10px visible on the right edge
        assert!(matches!(
            plan_restore(Some(&saved(1910, 100, 960, 720)), &[primary], Some(primary)),
            RestorePlan::FallbackToPrimary { .. }
        ));
        // Titlebar pushed completely above the top of the screen
        assert!(matches!(
            plan_restore(Some(&saved(200, -200, 960, 720)), &[primary], Some(primary)),
            RestorePlan::FallbackToPrimary { .. }
        ));
        // Window pushed below the bottom of the screen
        assert!(matches!(
            plan_restore(Some(&saved(200, 1040, 960, 720)), &[primary], Some(primary)),
            RestorePlan::FallbackToPrimary { .. }
        ));
    }

    #[test]
    fn unplugged_monitor_preserves_maximized_and_fullscreen_on_primary() {
        let primary = mac_laptop_primary();

        let maximized_external = SavedWindowState {
            width: 1200,
            height: 800,
            x: 1920,
            y: 0,
            prev_x: 2000,
            prev_y: 100,
            maximized: true,
            fullscreen: false,
        };
        assert!(matches!(
            plan_restore(Some(&maximized_external), &[primary], Some(primary)),
            RestorePlan::FallbackToPrimary {
                maximized: true,
                fullscreen: false,
                ..
            }
        ));

        let fullscreen_external = SavedWindowState {
            width: 2560,
            height: 1440,
            x: 1920,
            y: 0,
            prev_x: 2000,
            prev_y: 100,
            maximized: false,
            fullscreen: true,
        };
        assert!(matches!(
            plan_restore(Some(&fullscreen_external), &[primary], Some(primary)),
            RestorePlan::FallbackToPrimary {
                maximized: false,
                fullscreen: true,
                ..
            }
        ));
    }

    #[test]
    fn maximized_window_with_offscreen_prev_position_falls_back_to_primary() {
        let primary = monitor(0, 0, 1920, 1040);
        let state = SavedWindowState {
            width: 1000,
            height: 700,
            x: 0,
            y: 0,
            prev_x: 2200, // old external monitor that is now unplugged
            prev_y: 100,
            maximized: true,
            fullscreen: false,
        };
        assert!(matches!(
            plan_restore(Some(&state), &[primary], Some(primary)),
            RestorePlan::FallbackToPrimary {
                maximized: true,
                fullscreen: false,
                ..
            }
        ));
    }

    #[test]
    fn fallback_handles_missing_primary_and_empty_monitors() {
        let m = monitor(0, 0, 1920, 1080);
        let offscreen = saved(4000, 100, 960, 720);

        // No explicit primary -> falls back to first available monitor
        assert!(matches!(
            plan_restore(Some(&offscreen), &[m], None),
            RestorePlan::FallbackToPrimary { .. }
        ));

        // No monitors reported -> KeepDefaultCentered
        assert_eq!(
            plan_restore(Some(&offscreen), &[], None),
            RestorePlan::KeepDefaultCentered {
                maximized: false,
                fullscreen: false,
            }
        );
    }

    #[test]
    fn tauri_conf_main_window_defaults_to_960x720_centered() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let main_win = &conf["app"]["windows"][0];
        assert_eq!(main_win["width"].as_u64(), Some(960));
        assert_eq!(main_win["height"].as_u64(), Some(720));
        assert_eq!(main_win["center"].as_bool(), Some(true));
    }
}
