//! Real-code checks for formal/save-safety (see .claude/skills/save-safety-formal/SKILL.md).
//! `known_gap_*` tests pin the CURRENT behavior of a known gap; when the gap is fixed, the
//! assertion flips and the test must be rewritten to assert the fix.

use std::fs;

use kalamos_lib::files::{save_file_checked_impl, sha256_hex, SaveFileResult};
use kalamos_lib::history::{snapshot_before_save_in, HistoryPolicy};
use tempfile::tempdir;

fn policy() -> HistoryPolicy {
    HistoryPolicy {
        enabled: true,
        max_versions: 50,
        max_total_bytes: 200 * 1024 * 1024,
        throttle_ms: 300_000,
    }
}

/// #201 (formal case `rust-check-then-write-rechecked`): `save_file_checked_impl` compares
/// `expected_hash`, writes/fsyncs the temp file, runs `before_write` (history snapshot), and
/// re-verifies the on-disk bytes immediately before `fs::rename`. Another program's write in
/// that window returns `Conflict`, preserves the external content, and deletes the temp file.
#[test]
fn external_write_after_hash_check_conflicts_keeps_external_content_and_cleans_temp_file() {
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

    match result {
        SaveFileResult::Conflict {
            disk_hash, size, ..
        } => {
            assert_eq!(disk_hash, sha256_hex(b"# External edit\n"));
            assert_eq!(size, "# External edit\n".len() as u64);
        }
        other => panic!("expected Conflict, got {other:?}"),
    }
    assert_eq!(fs::read_to_string(&file).unwrap(), "# External edit\n");

    let entries: Vec<_> = fs::read_dir(work.path())
        .unwrap()
        .filter_map(|e| e.ok())
        .collect();
    assert_eq!(entries.len(), 1, "temp file must be cleaned up on Conflict");
    assert_eq!(entries[0].file_name(), "race.md");
}

/// #201: even a same-size in-place external edit within the same OS mtime tick is detected by
/// the pre-rename byte comparison, returning `Conflict` and leaving no temp file behind.
#[test]
fn external_same_size_write_after_hash_check_conflicts_and_cleans_temp_file() {
    let work = tempdir().unwrap();
    let file = work.path().join("same-size.md");
    let path = file.to_str().unwrap();
    fs::write(&file, "# Base\n").unwrap();
    let base_hash = sha256_hex(b"# Base\n");

    let result = save_file_checked_impl(path, "# Mine\n", Some(&base_hash), |_| {
        fs::write(&file, "# Edit\n").unwrap();
    })
    .unwrap();

    match result {
        SaveFileResult::Conflict {
            disk_hash, size, ..
        } => {
            assert_eq!(disk_hash, sha256_hex(b"# Edit\n"));
            assert_eq!(size, "# Edit\n".len() as u64);
        }
        other => panic!("expected Conflict, got {other:?}"),
    }
    assert_eq!(fs::read_to_string(&file).unwrap(), "# Edit\n");

    let entries: Vec<_> = fs::read_dir(work.path())
        .unwrap()
        .filter_map(|e| e.ok())
        .collect();
    assert_eq!(entries.len(), 1, "temp file must be cleaned up on Conflict");
}

/// #201: if another program deletes the file after the initial hash check and before rename,
/// `save_file_checked_impl` returns `Missing`, does not recreate the file, and removes the temp file.
#[test]
fn external_delete_after_hash_check_reports_missing_and_cleans_temp_file() {
    let work = tempdir().unwrap();
    let file = work.path().join("deleted.md");
    let path = file.to_str().unwrap();
    fs::write(&file, "# Base\n").unwrap();
    let base_hash = sha256_hex(b"# Base\n");

    let result = save_file_checked_impl(path, "# Mine\n", Some(&base_hash), |_| {
        fs::remove_file(&file).unwrap();
    })
    .unwrap();

    assert!(
        matches!(result, SaveFileResult::Missing { .. }),
        "expected Missing, got {result:?}"
    );
    assert!(!file.exists(), "deleted file must not be recreated");
    let entries: Vec<_> = fs::read_dir(work.path())
        .unwrap()
        .filter_map(|e| e.ok())
        .collect();
    assert!(entries.is_empty(), "temp file must be cleaned up on Missing");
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
