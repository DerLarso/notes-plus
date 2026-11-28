use tauri::Manager;

#[tauri::command]
#[specta::specta]
pub fn quit(app: tauri::AppHandle) {
    app.exit(0);
}

#[tauri::command]
#[specta::specta]
pub fn ready(app: tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
    }

    #[cfg(desktop)]
    {
        use std::sync::atomic::{AtomicBool, Ordering};
        use crate::{structs::ResultExt, util::handle_args};

        static HANDLED_INITIAL_ARGS: AtomicBool = AtomicBool::new(false);
        if !HANDLED_INITIAL_ARGS.swap(true, Ordering::SeqCst) {
            handle_args(&app, None, None).unwrap_or_display(());
        }
    }
}
