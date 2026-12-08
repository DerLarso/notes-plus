use serde::{Deserialize, Serialize};
use specta::Type;
use tauri_specta::Event;

use tauri::Manager;

use crate::{events::DialogEvent, util::app_handle, windows::WindowRegistry};

/// Shows a dialog in the editor window last used, not in every window.
fn emit_dialog(data: DialogData) {
    let app = app_handle::get();
    let target = app.state::<WindowRegistry>().target_window(app);
    emit_dialog_to(target.as_str(), data);
}

fn emit_dialog_to(label: &str, data: DialogData) {
    if let Err(e) = DialogEvent(data).emit_to(app_handle::get(), label) {
        eprintln!("Could not emit dialog event: {e}");
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, Type)]
pub enum DialogType {
    Success,
    Error,
    Warning,
    Info,
}

#[derive(Clone, Debug, Deserialize, Serialize, Type)]
pub struct DialogData {
    dialog_type: DialogType,
    message: String,
    title: Option<String>,
}

pub fn show_dialog(dialog_type: DialogType, message: String) {
    emit_dialog(DialogData {
        dialog_type,
        message,
        title: None,
    });
}

/// Shows a dialog in the window `label`, for a message about that window's own work.
pub fn show_dialog_to(label: &str, dialog_type: DialogType, message: String) {
    emit_dialog_to(
        label,
        DialogData {
            dialog_type,
            message,
            title: None,
        },
    );
}

pub fn show_dialog_with_title(dialog_type: DialogType, title: String, message: String) {
    emit_dialog(DialogData {
        dialog_type,
        message,
        title: Some(title),
    });
}

pub fn show_error(message: String) {
    eprintln!("{message}");
    show_dialog(DialogType::Error, message);
}
