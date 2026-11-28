//! Search across the notebooks folder (`common::io::search`). Each note's
//! searchable text is read once and kept in memory with the file's
//! modification time; a later search only re-reads files that changed (a
//! save, or a note copied in), and forgets files that are gone.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Mutex,
    time::SystemTime,
};

use common::{
    io::{
        archive::Rnpf,
        search::{NoteText, SearchHit, Searchable, search},
    },
    structs::data::Meta,
    util::is_rnpf,
};

struct Entry {
    modified: SystemTime,
    path: String,
    meta: Meta,
    text: NoteText,
}

#[derive(Default)]
pub struct SearchCache {
    notes: Mutex<HashMap<PathBuf, Entry>>,
}

impl SearchCache {
    /// Searches every note in `dir` (not in subfolders: folders are metadata,
    /// as in the notebook index). Unreadable files are skipped; the notebook
    /// list reports them.
    pub fn search(&self, dir: &Path, query: &str, limit: usize) -> Vec<SearchHit> {
        let Ok(read) = dir.read_dir() else {
            return Vec::new();
        };
        let mut notes = self.notes.lock().unwrap();
        let mut seen = Vec::new();

        for entry in read.flatten() {
            let path = entry.path();
            if !is_rnpf(&path) {
                continue;
            }
            let Some(modified) = entry.metadata().ok().and_then(|m| m.modified().ok()) else {
                continue;
            };
            seen.push(path.clone());
            if notes.get(&path).is_some_and(|e| e.modified == modified) {
                continue;
            }
            let read = Rnpf::new(&path).and_then(|r| Ok((r.get_meta()?, r.get_text()?)));
            match read {
                Ok((meta, text)) => {
                    let shown = path.to_string_lossy().into_owned();
                    notes.insert(path, Entry { modified, path: shown, meta, text });
                }
                Err(_) => {
                    notes.remove(&path);
                }
            }
        }
        notes.retain(|p, _| seen.contains(p));

        // Most recently edited first, like the dashboard.
        let mut list: Vec<&Entry> = notes.values().collect();
        list.sort_by_key(|e| std::cmp::Reverse(e.meta.edited_at));
        let searchable: Vec<Searchable> = list
            .iter()
            .map(|e| Searchable { path: &e.path, meta: &e.meta, text: &e.text })
            .collect();
        search(&searchable, query, limit)
    }
}
