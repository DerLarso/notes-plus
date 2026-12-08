use base64::{Engine, engine::general_purpose::STANDARD as BASE64};
use collab::{CollabChange, CollabDoc, RoomRole, RoomTicket, ShareTicket};
use common::structs::data::{NoteData, State};
use wasm_bindgen::prelude::*;

fn to_js_err(err: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&err.to_string())
}

/// Handle to a live Yrs CRDT document inside the lazy `collab-wasm` module.
#[wasm_bindgen]
pub struct WasmCollabDoc {
    inner: CollabDoc,
    role: RoomRole,
}

#[wasm_bindgen]
impl WasmCollabDoc {
    #[wasm_bindgen(constructor)]
    pub fn new(role: &str) -> Result<WasmCollabDoc, JsValue> {
        let role = parse_role(role)?;
        Ok(Self {
            inner: CollabDoc::new(),
            role,
        })
    }

    pub fn from_note_json(note_json: &str, role: &str) -> Result<WasmCollabDoc, JsValue> {
        let note: NoteData = serde_json::from_str(note_json).map_err(to_js_err)?;
        let role = parse_role(role)?;
        let inner = CollabDoc::from_note(&note).map_err(to_js_err)?;
        Ok(Self { inner, role })
    }

    /// Changes the role this document enforces, when the room's role changes.
    pub fn set_role(&mut self, role: &str) -> Result<(), JsValue> {
        self.role = parse_role(role)?;
        Ok(())
    }

    pub fn apply_local_change(&self, change_json: &str) -> Result<Vec<u8>, JsValue> {
        ensure_writable(self.role).map_err(JsValue::from_str)?;
        let change: CollabChange = serde_json::from_str(change_json).map_err(to_js_err)?;
        self.inner.apply_local_change(&change).map_err(to_js_err)
    }

    /// Makes the document match `note_json` exactly, blocks included: blocks the
    /// note lacks are removed, so a peer's concurrent strokes can be lost. Use it
    /// only to replace the whole note (such as at session start). A structural
    /// edit such as a page setup goes through `apply_local_change`, which keeps
    /// the blocks that other peers added. Returns the update to send to peers.
    pub fn replace_note(&self, note_json: &str) -> Result<Vec<u8>, JsValue> {
        ensure_writable(self.role).map_err(JsValue::from_str)?;
        let note: NoteData = serde_json::from_str(note_json).map_err(to_js_err)?;
        self.inner.replace_note(&note).map_err(to_js_err)
    }

    pub fn apply_remote_update(
        &self,
        update: &[u8],
        base_state_json: &str,
    ) -> Result<String, JsValue> {
        let state: State = serde_json::from_str(base_state_json).map_err(to_js_err)?;
        let note = self
            .inner
            .apply_remote_update(update, &state)
            .map_err(to_js_err)?;
        serde_json::to_string(&note).map_err(to_js_err)
    }

    pub fn to_note_json(&self, base_state_json: &str) -> Result<String, JsValue> {
        let state: State = serde_json::from_str(base_state_json).map_err(to_js_err)?;
        let note = self.inner.to_note(&state).map_err(to_js_err)?;
        serde_json::to_string(&note).map_err(to_js_err)
    }

    pub fn encode_state_vector(&self) -> Vec<u8> {
        self.inner.encode_state_vector()
    }

    pub fn encode_diff(&self, remote_sv: &[u8]) -> Result<Vec<u8>, JsValue> {
        self.inner.encode_diff(remote_sv).map_err(to_js_err)
    }

    pub fn encode_full_state(&self) -> Vec<u8> {
        self.inner.encode_full_state()
    }

    pub fn encode_full_state_b64(&self) -> String {
        BASE64.encode(self.inner.encode_full_state())
    }
}

#[wasm_bindgen]
pub fn decode_room_ticket(raw: &str) -> Result<String, JsValue> {
    let ticket = RoomTicket::decode(raw).map_err(to_js_err)?;
    serde_json::to_string(&ticket).map_err(to_js_err)
}

#[wasm_bindgen]
pub fn encode_room_ticket(ticket_json: &str) -> Result<String, JsValue> {
    let ticket: RoomTicket = serde_json::from_str(ticket_json).map_err(to_js_err)?;
    ticket.encode().map_err(to_js_err)
}

#[wasm_bindgen]
pub fn decode_share_ticket(raw: &str) -> Result<String, JsValue> {
    let ticket = ShareTicket::decode(raw).map_err(to_js_err)?;
    serde_json::to_string(&ticket).map_err(to_js_err)
}

#[wasm_bindgen]
pub fn encode_share_ticket(ticket_json: &str) -> Result<String, JsValue> {
    let ticket: ShareTicket = serde_json::from_str(ticket_json).map_err(to_js_err)?;
    ticket.encode().map_err(to_js_err)
}

fn parse_role_name(role: &str) -> Option<RoomRole> {
    match role {
        "editor" => Some(RoomRole::Editor),
        "viewer" => Some(RoomRole::Viewer),
        _ => None,
    }
}

fn parse_role(role: &str) -> Result<RoomRole, JsValue> {
    parse_role_name(role).ok_or_else(|| JsValue::from_str("Unknown room role"))
}

/// Only an editor may change the document. Plain `&str` errors keep this testable off wasm.
fn ensure_writable(role: RoomRole) -> Result<(), &'static str> {
    match role {
        RoomRole::Editor => Ok(()),
        RoomRole::Viewer => Err("Read-only session cannot apply local edits"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note_json(title: &str) -> String {
        let mut note = NoteData::default();
        note.meta.title = title.into();
        serde_json::to_string(&note).unwrap()
    }

    fn state_json() -> String {
        serde_json::to_string(&State::default()).unwrap()
    }

    fn title_of(doc: &WasmCollabDoc) -> String {
        let json = doc.to_note_json(&state_json()).unwrap();
        serde_json::from_str::<NoteData>(&json).unwrap().meta.title
    }

    #[test]
    fn role_names_parse_and_unknown_ones_are_refused() {
        assert_eq!(parse_role_name("editor"), Some(RoomRole::Editor));
        assert_eq!(parse_role_name("viewer"), Some(RoomRole::Viewer));
        assert_eq!(parse_role_name("owner"), None);
        assert_eq!(parse_role_name("Editor"), None);
    }

    #[test]
    fn only_editors_may_change_the_document() {
        assert_eq!(ensure_writable(RoomRole::Editor), Ok(()));
        assert!(ensure_writable(RoomRole::Viewer).is_err());
    }

    #[test]
    fn replace_note_updates_the_document_for_an_editor() {
        let doc = WasmCollabDoc::from_note_json(&note_json("Before"), "editor").unwrap();
        let update = doc.replace_note(&note_json("After")).unwrap();
        assert!(!update.is_empty());
        assert_eq!(title_of(&doc), "After");
    }

    #[test]
    fn set_role_changes_what_the_document_enforces() {
        let mut doc = WasmCollabDoc::from_note_json(&note_json("Room"), "editor").unwrap();
        assert!(ensure_writable(doc.role).is_ok());
        doc.set_role("viewer").unwrap();
        assert!(ensure_writable(doc.role).is_err());
        doc.set_role("editor").unwrap();
        assert!(ensure_writable(doc.role).is_ok());
    }
}
