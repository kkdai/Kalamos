//! EX-01 manual smoke test: render an exported HTML page to PDF for real
//! (hidden WKWebView + NSPrintOperation + PDFKit bookmarks) and read it back.
//!
//! cargo run --manifest-path src-tauri/Cargo.toml --example export_pdf_smoke -- \
//!     [--verify-headings] <page.html> <headings.json> <out.pdf> [runs]
//!
//! `headings.json` is the `headings` array that `buildExportHtml` returns.
//! With `--verify-headings`, asserts that every heading appears exactly once in
//! its bookmarked page's extracted PDF text layer (catching WebKit 4x synthetic
//! bold duplication regressions).

#[cfg(target_os = "macos")]
fn main() {
    use std::time::Instant;

    use kalamos_lib::export::{
        count_folded_occurrences, export_pdf_blocking, inspect_pdf, live_export_windows,
        ExportHeading, EXPORT_TIMEOUT,
    };
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy};

    let raw_args: Vec<String> = std::env::args().skip(1).collect();
    let verify_headings = raw_args.iter().any(|a| a == "--verify-headings");
    let args: Vec<String> = raw_args
        .into_iter()
        .filter(|a| a != "--verify-headings")
        .collect();
    if args.len() < 3 {
        eprintln!(
            "usage: export_pdf_smoke [--verify-headings] <page.html> <headings.json> <out.pdf> [runs]"
        );
        std::process::exit(2);
    }
    let html = std::fs::read_to_string(&args[0]).expect("read html");
    let headings: Vec<ExportHeading> =
        serde_json::from_str(&std::fs::read_to_string(&args[1]).expect("read headings"))
            .expect("parse headings");
    let out = args[2].clone();
    let runs: usize = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(2);

    let mtm = MainThreadMarker::new().expect("main thread");
    let app = NSApplication::sharedApplication(mtm);
    app.setActivationPolicy(NSApplicationActivationPolicy::Accessory);

    std::thread::spawn(move || {
        let mut ok = true;
        for run in 1..=runs {
            let started = Instant::now();
            match export_pdf_blocking(&html, &out, &headings, EXPORT_TIMEOUT) {
                Ok(meta) => {
                    let summary = inspect_pdf(std::path::Path::new(&meta.path)).expect("inspect");
                    println!(
                        "run {run}: {} bytes in {:?}; pages={} size={}x{}pt bookmarks={}",
                        meta.size,
                        started.elapsed(),
                        summary.page_count,
                        summary.page_width_pt,
                        summary.page_height_pt,
                        summary.outline.len()
                    );
                    if run == runs {
                        for e in &summary.outline {
                            println!("  {}{} → p.{}", "  ".repeat(e.depth), e.label, e.page + 1);
                        }
                        if verify_headings {
                            if summary.outline.len() != headings.len() {
                                eprintln!(
                                    "VERIFY FAILED: outline count {} != headings count {}",
                                    summary.outline.len(),
                                    headings.len()
                                );
                                ok = false;
                            }
                            for entry in &summary.outline {
                                let page_text = summary
                                    .page_texts
                                    .get(entry.page)
                                    .map(String::as_str)
                                    .unwrap_or("");
                                let count = count_folded_occurrences(page_text, &entry.label);
                                if count != 1 {
                                    eprintln!(
                                        "VERIFY FAILED: heading {:?} on p.{} occurred {} times in PDF text layer (expected 1)",
                                        entry.label,
                                        entry.page + 1,
                                        count
                                    );
                                    ok = false;
                                }
                            }
                            if ok {
                                println!(
                                    "verify-headings: OK ({} headings each appear cleanly 1x on their bookmarked page)",
                                    summary.outline.len()
                                );
                            }
                        }
                    }
                }
                Err(err) => {
                    ok = false;
                    println!("run {run}: FAILED {err}");
                }
            }
        }
        dispatch2::DispatchQueue::main().exec_async(move || {
            println!("hidden export windows left: {}", live_export_windows());
            std::process::exit(if ok { 0 } else { 1 });
        });
    });
    app.run();
}

#[cfg(target_os = "windows")]
fn main() {
    use std::time::Instant;

    use kalamos_lib::export::{export_pdf_blocking, ExportHeading, EXPORT_TIMEOUT};

    let args: Vec<String> = std::env::args().collect();
    if args.len() < 4 {
        eprintln!("usage: export_pdf_smoke <page.html> <headings.json> <out.pdf> [runs]");
        std::process::exit(2);
    }
    let html = std::fs::read_to_string(&args[1]).expect("read html");
    let headings: Vec<ExportHeading> =
        serde_json::from_str(&std::fs::read_to_string(&args[2]).expect("read headings"))
            .expect("parse headings");
    let out = args[3].clone();
    let runs: usize = args.get(4).and_then(|s| s.parse().ok()).unwrap_or(1);

    let mut ok = true;
    for run in 1..=runs {
        let started = Instant::now();
        match export_pdf_blocking(&html, &out, &headings, EXPORT_TIMEOUT) {
            Ok(meta) => println!("run {run}: {} bytes in {:?}", meta.size, started.elapsed()),
            Err(err) => {
                ok = false;
                println!("run {run}: FAILED {err}");
            }
        }
    }
    std::process::exit(if ok { 0 } else { 1 });
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn main() {
    eprintln!("export_pdf_smoke only runs on macOS and Windows");
}
