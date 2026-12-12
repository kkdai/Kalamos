//! Real-code checks for formal/save-safety (see .claude/skills/save-safety-formal/SKILL.md).
//! `known_gap_*` tests pin the CURRENT behavior of a known gap; when the gap is fixed, the
//! assertion flips and the test must be rewritten to assert the fix.

use std::fs;

use kalamos_lib::files::{save_file_checked_impl, sha256_hex, SaveFileResult};
use kalamos_lib::history::{
    list_history_in, read_history_version_in, snapshot_before_save_in, HistoryPolicy,
};
use tempfile::tempdir;

fn policy() -> HistoryPolicy {
    HistoryPolicy {
        enabled: true,
        max_versions: 50,
        max_total_bytes: 200 * 1024 * 1024,
        throttle_ms: 300_000,
    }
}

/// Finding `finding-rust-check-then-write-race`: save_file_checked_impl compares expected_hash,
/// then runs `before_write` (history snapshot), then renames over the file.  Nothing holds the
/// file between those steps, so another program's write in that window is overwritten and is
/// in neither the history nor Conflict.
#[test]
fn known_gap_external_write_after_hash_check_is_overwritten_without_history() {
    let app_data = tempdir().unwrap();
    let work = tempdir().unwrap();
    let file = work.path().join("race.md");
    let path = file.to_str().unwrap();
    fs::write(&file, "# Base\n").unwrap();
    let base_hash = sha256_hex(b"# Base\n");

    let result = save_file_checked_impl(path, "# Mine\n", Some(&base_hash), |_| {
        // Same order as files.rs::save_file_checked: the snapshot runs first ...
        snapshot_before_save_in(app_data.path(), path, "# Mine\n", false, &policy(), 1_000)
            .unwrap();
        // ... and another program saves the file after the hash matched and the snapshot ran.
        fs::write(&file, "# External edit\n").unwrap();
    })
    .unwrap();

    assert!(matches!(result, SaveFileResult::Saved { .. }), "no Conflict is reported");
    assert_eq!(fs::read_to_string(&file).unwrap(), "# Mine\n");
    let versions = list_history_in(app_data.path(), path).unwrap();
    let kept: Vec<String> = versions
        .iter()
        .map(|v| read_history_version_in(app_data.path(), path, &v.id).unwrap())
        .collect();
    assert!(
        !kept.iter().any(|c| c == "# External edit\n"),
        "the external edit is lost; if this now fails, the gap is fixed: assert that instead"
    );
}

/// #200 (formal case `recovered-tab-checked-save`): a restored recovery copy sends the hash it
/// was based on, so an autosave inside the history throttle window is refused with Conflict and
/// the external edit stays on disk.
#[test]
fn recovered_autosave_with_baseline_hash_conflicts_and_keeps_external_content() {
    let app_data = tempdir().unwrap();
    let work = tempdir().unwrap();
    let file = work.path().join("throttled.md");
    let path = file.to_str().unwrap();
    let run = |content: &str, expected: Option<&str>, is_autosave: bool, now: u64| {
        save_file_checked_impl(path, content, expected, |_| {
            snapshot_before_save_in(app_data.path(), path, content, is_autosave, &policy(), now)
                .unwrap();
        })
        .unwrap()
    };
    run("# V1\n", None, false, 1_000);
    let v2 = run("# V2\n", None, false, 2_000); // snapshots V1
    let SaveFileResult::Saved { hash: baseline, .. } = v2 else {
        panic!("V2 must save");
    };
    fs::write(&file, "# External edit\n").unwrap();
    let result = run("# Recovered draft\n", Some(&baseline), true, 10_000);

    assert!(matches!(result, SaveFileResult::Conflict { .. }));
    assert_eq!(fs::read_to_string(&file).unwrap(), "# External edit\n");
}
