use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct State {
    pub zoom: f32,
    pub pan_x: f32,
    pub pan_y: f32,
    pub current_page: u32,
    /// The layer each page showed, by page id -> layer id. Kept here and not
    /// in the page: choosing a layer is view state, so it makes no undo step
    /// and no edit to share, and it is left out of every copy for someone
    /// else. Absent in files from before this field (see `normalize`).
    #[serde(default)]
    pub active_layers: BTreeMap<String, String>,
    /// The index of the active layer on the current page, kept for older
    /// versions of the app, which read only this. Newer ones use `active_layers`.
    pub current_layer: u32,
    /// Sections folded away in the page list and overview, by section id.
    /// Absent in files from before sections existed.
    #[serde(default)]
    pub collapsed_sections: Vec<String>,
    /// Scroll mode: the pages one below the other, scrolled through
    /// continuously, instead of one page at a time. Absent means off.
    #[serde(default)]
    pub scroll: bool,
}

impl Default for State {
    fn default() -> Self {
        Self {
            zoom: 1.0,
            pan_x: 0.0,
            pan_y: 0.0,
            current_page: 0,
            current_layer: 0,
            active_layers: BTreeMap::new(),
            collapsed_sections: Vec::new(),
            scroll: false,
        }
    }
}
