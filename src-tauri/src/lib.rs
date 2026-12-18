pub mod error;
pub mod export;
pub mod files;
pub mod fsops;
pub mod history;
pub mod images;
pub mod menu;
pub mod open_with;
pub mod pandoc;
pub mod platform;
pub mod recovery;
pub mod search;
pub mod settings;
pub mod snippet;
#[cfg(feature = "smoke-test")]
pub mod smoke;
#[cfg(feature = "smoke-test")]
pub mod smoke_snapshot;
pub mod templates;
pub mod themes;
pub mod tree;
pub mod upload;
pub mod watch;
pub mod window_state;

macro_rules! register_handlers {
    ($($extra:path),* $(,)?) => {
        tauri::generate_handler![
            files::open_file,
            files::open_file_snapshot,
            files::stat_file_snapshot,
            files::check_files_readable,
            files::save_file,
            files::save_file_checked,
            tree::read_tree,
            tree::list_files,
            tree::list_markdown_paths,
            snippet::read_source_file,
            snippet::list_source_paths,
            watch::watch_folder,
            watch::watch_open_files,
            fsops::create_file,
            fsops::create_file_with_content,
            fsops::rename_path,
            fsops::trash_path,
            recovery::write_recovery,
            recovery::list_recovery,
            recovery::clear_recovery,
            history::list_history,
            history::read_history_version,
            history::get_history_stats,
            history::clear_all_history,
            settings::get_settings,
            settings::set_settings,
            settings::get_active_ui_locale,
            settings::set_ui_locale,
            themes::list_themes,
            themes::read_theme_css,
            themes::open_themes_dir,
            templates::list_templates,
            templates::read_template,
            templates::open_templates_dir,
            images::import_image,
            images::import_image_bytes,
            images::allow_asset_dir,
            images::allow_asset_file,
            images::read_image_data_uri,
            export::export_pdf,
            export::reveal_exported_file,
            pandoc::pandoc_status,
            pandoc::export_pandoc,
            pandoc::import_pandoc,
            upload::upload_images,
            open_with::take_pending_open_files,
            search::search_in_folder,
            menu::sync_menu_state,
            menu::quit_app,
            menu::restart_app,
            $($extra,)*
        ]
    };
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .manage(watch::WatcherManager::new())
        .manage(watch::FileWatcherManager::new())
        .manage(open_with::PendingOpenFiles::new())
        .manage(settings::ActiveUiLocale::new())
        .manage(export::RevealAllowlist::new());

    #[cfg(feature = "smoke-test")]
    let builder = builder
        .manage(smoke::SmokeDialogState::new())
        .manage(smoke::SmokeActivityState::new())
        .manage(smoke::SmokeCtlState::new())
        .plugin(smoke::init());

    // Windows / Linux: a second instance launched by Explorer ("Open with")
    // forwards its argv to the running instance and exits.
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
        open_with::focus_main_window(app);
        open_with::handle_cli_args(app, &argv, Some(std::path::Path::new(&cwd)));
    }));

    // #74 / #89: native menu bar (macOS app menu bar; Windows / Linux window menu bar).
    // Custom items emit `menu-action` to the frontend.
    let builder = builder
        .menu(menu::build_app_menu)
        .on_menu_event(menu::handle_menu_event);

    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(window_state::init());

    #[cfg(not(feature = "smoke-test"))]
    let builder = builder.plugin(tauri_plugin_dialog::init());
    #[cfg(feature = "smoke-test")]
    let builder = if smoke::is_smoke_mode() {
        builder.plugin(smoke::dialog_plugin())
    } else {
        builder.plugin(tauri_plugin_dialog::init())
    };

    let builder = builder
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            #[cfg(feature = "smoke-test")]
            smoke::log_setup(app.handle());
            // Ensure startup UI locale is initialized even if menu building is deferred.
            settings::active_ui_locale(app.handle());
            #[cfg(desktop)]
            window_state::restore_main_window(app.handle());
            #[cfg(any(target_os = "windows", target_os = "linux"))]
            {
                let args: Vec<String> = std::env::args().collect();
                if args.len() > 1 {
                    let cwd = std::env::current_dir().ok();
                    open_with::handle_cli_args(app.handle(), &args, cwd.as_deref());
                }
            }
            Ok(())
        });

    #[cfg(not(feature = "smoke-test"))]
    let builder = builder.invoke_handler(register_handlers![]);
    #[cfg(feature = "smoke-test")]
    let builder = builder.invoke_handler(register_handlers![
        smoke::smoke_get_config,
        smoke::smoke_is_frontend_ready,
        smoke::smoke_open_files,
        smoke::smoke_emit_menu_action,
        smoke::smoke_set_next_save_path,
        smoke::smoke_get_window_rect,
        smoke::smoke_set_window_rect,
        smoke::smoke_request_close,
        smoke::smoke_exit,
        smoke::smoke_read_file_text,
        smoke::smoke_write_report,
        smoke::smoke_ctl_poll,
        smoke::smoke_ctl_sleep,
        smoke::smoke_ctl_reply,
        smoke_snapshot::smoke_capture_webview,
    ]);

    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    #[cfg(feature = "smoke-test")]
    smoke::configure_context(&mut context);

    builder
        .build(context)
        .expect("error while building tauri application")
        .run(|_app, _event| {
            // #67: Finder / Dock / `open -a Kalamos x.md` (macOS only event).
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let tauri::RunEvent::Opened { urls } = &_event {
                open_with::handle_opened_urls(_app, urls);
            }
        });
}
