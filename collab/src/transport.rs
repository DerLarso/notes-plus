use crate::{
    protocol::{CollabError, PeerPresence, RoomRole},
    wire::CollabMessage,
};

/// Configuration for starting or joining a collaboration session.
#[derive(Debug, Clone)]
pub struct SessionConfig {
    pub display_name: String,
    pub peer_color: String,
    pub role: RoomRole,
    /// Optional self-hosted `iroh-relay` URL (`None` = n0 public relays).
    pub relay_url: Option<String>,
}

/// Events emitted by a `CollabTransport` back to the session coordinator / UI.
#[derive(Debug, Clone)]
pub enum CollabEvent {
    RemoteDelta {
        sender: String,
        update: Vec<u8>,
    },
    Presence(PeerPresence),
    PeerJoined(String),
    PeerLeft(String),
    Error(String),
}

/// Transport-agnostic seam so the CRDT/session logic stays decoupled from `iroh`.
pub trait CollabTransport: Send + Sync {
    fn broadcast(&self, msg: CollabMessage) -> Result<(), CollabError>;
    fn close(&self);
}
