use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use common::structs::data::{Block, Page};
use serde::{Deserialize, Serialize};
use specta::Type;
use thiserror::Error;

/// Prefix for standalone P2P `.rnpf` notebook sharing tickets. Room tickets
/// are in `wire` (`rnp-room:`).
pub const SHARE_TICKET_PREFIX: &str = "rnp-share:";
/// Maximum accepted raw/decoded ticket size (prevents memory DoS on crafted strings).
const MAX_TICKET_BYTES: usize = 16 * 1024;
/// Longest relay URL accepted from a ticket or a setting.
const MAX_RELAY_URL_BYTES: usize = 2048;
/// Longest share-ticket file name kept, in characters.
const MAX_FILE_NAME_CHARS: usize = 120;
/// Longest hash or peer id accepted in a share ticket.
const MAX_SHARE_ID_BYTES: usize = 128;
/// Name used when a share ticket's file name is empty or unusable.
const FALLBACK_FILE_NAME: &str = "Notebook.rnpf";

#[derive(Error, Debug)]
pub enum CollabError {
    #[error("Invalid collaboration ticket")]
    InvalidTicket,
    #[error("Invalid CRDT update: {0}")]
    InvalidUpdate(String),
    /// The CRDT holds no usable note (missing metadata, no pages, or a page
    /// without layers). Refused rather than filled with invented IDs.
    #[error("Invalid CRDT state: {0}")]
    InvalidState(String),
    /// An attachment entry (id or `AssetInfo`) that a peer would not accept.
    #[error("Invalid attachment: {0}")]
    InvalidAsset(String),
    /// A signature or room-policy check rejected a message.
    #[error("Update not allowed: {0}")]
    Unauthorized(String),
    #[error("Invalid relay URL: {0}")]
    InvalidRelayUrl(String),
    #[error("Read-only session cannot apply local edits")]
    ReadOnly,
    #[error("Serialization error: {0}")]
    Serialization(#[from] serde_json::Error),
    /// A network or room failure. Its text is a sentence for the user, shown as it is.
    #[error("{0}")]
    Transport(String),
}

/// Access level carried in a room ticket and enforced by peers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum RoomRole {
    Editor,
    Viewer,
}

/// Standalone P2P `.rnpf` notebook transfer ticket (backed by `iroh-blobs`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ShareTicket {
    /// BLAKE3 blob hash (hex / iroh-blobs string).
    pub hash: String,
    /// Sender's `iroh::EndpointId` string.
    pub peer: String,
    /// Optional custom `iroh-relay` URL (`None` = n0 public relays).
    /// Must be `https://` without credentials (see `validate_relay_url`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relay_url: Option<String>,
    /// Original notebook file name (e.g. `"Lecture 4.rnpf"`). Sanitized by
    /// `sanitize_file_name` on encode and decode.
    pub file_name: String,
}

impl ShareTicket {
    pub fn encode(&self) -> Result<String, CollabError> {
        let ticket = self.checked()?;
        let json = serde_json::to_vec(&ticket)?;
        let encoded = format!("{SHARE_TICKET_PREFIX}{}", URL_SAFE_NO_PAD.encode(&json));
        check_ticket_len(&json, &encoded)?;
        Ok(encoded)
    }

    pub fn decode(raw: &str) -> Result<Self, CollabError> {
        let trimmed = raw.trim();
        if trimmed.len() > MAX_TICKET_BYTES {
            return Err(CollabError::InvalidTicket);
        }
        let payload = trimmed
            .strip_prefix(SHARE_TICKET_PREFIX)
            .ok_or(CollabError::InvalidTicket)?;
        let bytes = URL_SAFE_NO_PAD
            .decode(payload)
            .map_err(|_| CollabError::InvalidTicket)?;
        if bytes.len() > MAX_TICKET_BYTES {
            return Err(CollabError::InvalidTicket);
        }
        let ticket: Self =
            serde_json::from_slice(&bytes).map_err(|_| CollabError::InvalidTicket)?;
        ticket.checked()
    }

    /// Checks the fields and returns the ticket with its file name sanitized.
    fn checked(&self) -> Result<Self, CollabError> {
        if !is_share_id(&self.hash) || !is_share_id(&self.peer) {
            return Err(CollabError::InvalidTicket);
        }
        if let Some(url) = &self.relay_url {
            validate_relay_url(url).map_err(|_| CollabError::InvalidTicket)?;
        }
        Ok(Self {
            file_name: sanitize_file_name(&self.file_name),
            ..self.clone()
        })
    }
}

fn check_ticket_len(json: &[u8], encoded: &str) -> Result<(), CollabError> {
    if json.len() > MAX_TICKET_BYTES || encoded.len() > MAX_TICKET_BYTES {
        return Err(CollabError::InvalidTicket);
    }
    Ok(())
}

/// A hash or endpoint id as text: non-empty, bounded, printable ASCII. The
/// real parse happens where the value is used.
fn is_share_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= MAX_SHARE_ID_BYTES && s.bytes().all(|b| b.is_ascii_graphic())
}

/// Checks a relay URL from a ticket or a setting: it must be an `https://` URL
/// with a host and no embedded credentials, and no whitespace or control
/// characters. Returns the trimmed URL.
pub fn validate_relay_url(raw: &str) -> Result<String, CollabError> {
    let url = raw.trim();
    let invalid = |why: &str| CollabError::InvalidRelayUrl(why.to_string());
    if url.len() > MAX_RELAY_URL_BYTES {
        return Err(invalid("the URL is too long"));
    }
    let rest = url
        .get(..8)
        .filter(|scheme| scheme.eq_ignore_ascii_case("https://"))
        .map(|_| &url[8..])
        .ok_or_else(|| invalid("it must start with https://"))?;
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(invalid("it contains whitespace or control characters"));
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    if authority.is_empty() {
        return Err(invalid("it has no host"));
    }
    if authority.contains('@') {
        return Err(invalid("it must not contain credentials"));
    }
    Ok(url.to_string())
}

/// Makes a share-ticket file name safe to show and to suggest for saving: the
/// last path component only, no control or Windows-illegal characters, no
/// trailing dots or spaces, a length cap, and no reserved device name.
pub fn sanitize_file_name(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or_default();
    let cleaned: String = base
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*'))
        .take(MAX_FILE_NAME_CHARS)
        .collect();
    let name = cleaned.trim().trim_end_matches(['.', ' ']);
    if name.is_empty() {
        return FALLBACK_FILE_NAME.to_string();
    }
    let stem = name.split('.').next().unwrap_or(name);
    if is_reserved_device_name(stem) {
        format!("_{name}")
    } else {
        name.to_string()
    }
}

fn is_reserved_device_name(stem: &str) -> bool {
    let upper = stem.to_ascii_uppercase();
    match upper.as_str() {
        "CON" | "PRN" | "AUX" | "NUL" => true,
        _ => {
            let bytes = upper.as_bytes();
            bytes.len() == 4
                && (upper.starts_with("COM") || upper.starts_with("LPT"))
                && (b'1'..=b'9').contains(&bytes[3])
        }
    }
}

/// Mirrors frontend `LayerDiff` (`app/src/lib/state/layerDiff.ts`).
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LayerDiff {
    pub layer_id: String,
    pub removed: Vec<String>,
    pub added: Vec<Block>,
    pub order: Vec<String>,
    pub reordered: bool,
}

/// One committed gesture from `HistoryManager.onCommit`.
///
/// `pages`, when present, is the sender's whole page list. It sets which pages
/// and layers exist and their properties. It never adds or removes the blocks of
/// a layer that already exists: block changes travel as `layers` (LayerDiff).
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CollabChange {
    pub page_id: String,
    pub layers: Vec<LayerDiff>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pages: Option<Vec<Page>>,
}

/// Mime types an attachment may have in a room. The same set the web build
/// serves as itself (`app/src/lib/platform/webAssets.ts`).
const ASSET_MIMES: [&str; 5] = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"];

/// What a room's `assets` map says about one attachment, keyed by its id. The
/// bytes never enter the CRDT: peers fetch them over the asset protocol and
/// check them against `size` and `hash`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetInfo {
    pub mime: String,
    pub size: u64,
    /// BLAKE3 hash of the bytes, as 64 lowercase hex digits.
    pub hash: String,
    /// Endpoint id of the peer that registered the attachment first.
    pub origin: String,
}

impl AssetInfo {
    /// Whether the mime type and hash are ones a peer will act on. The asset id
    /// is checked where it is used as a key (`is_valid_asset_id`).
    pub fn is_valid(&self) -> bool {
        ASSET_MIMES.contains(&self.mime.as_str())
            && self.hash.len() == 64
            && self
                .hash
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    }

    /// Checks a peer's reply header for this attachment: its mime type and size must
    /// be the manifest's, so no body is read for an attachment the room did not list.
    /// The bytes themselves are checked against `hash` once they are in
    /// (`iroh_net::asset_hash`).
    pub fn check_offer(&self, mime: &str, size: u64) -> Result<(), CollabError> {
        if mime != self.mime || size != self.size {
            return Err(CollabError::InvalidAsset(format!(
                "the peer offered a {mime} of {size} bytes, not the {} of {} bytes the room lists",
                self.mime, self.size
            )));
        }
        Ok(())
    }
}

/// Ephemeral peer presence broadcast over `iroh-gossip` (never persisted in CRDT).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct PeerPresence {
    pub peer_id: String,
    pub name: String,
    pub color: String,
    pub page_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cursor: Option<[f32; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub laser: Option<Vec<[f32; 2]>>,
    /// The sender's sequence number, set by its node (`driver::presence_message`).
    /// Gossip drops a message whose bytes it has seen, so without it two heartbeats
    /// with the same content would be sent once and the peer would look gone.
    #[serde(default)]
    pub seq: u64,
}

/// What the window sends as its presence: a `PeerPresence` without the sequence
/// number, which the node stamps (`driver::presence_message`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct PresenceUpdate {
    pub peer_id: String,
    pub name: String,
    pub color: String,
    pub page_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cursor: Option<[f32; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub laser: Option<Vec<[f32; 2]>>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_share_tickets_and_refuses_other_prefixes() {
        let share = ShareTicket {
            hash: "h123".into(),
            peer: "peer-1".into(),
            relay_url: None,
            file_name: "Lecture 1.rnpf".into(),
        };
        let encoded = share.encode().unwrap();
        assert!(encoded.starts_with(SHARE_TICKET_PREFIX));
        assert_eq!(ShareTicket::decode(&encoded).unwrap(), share);
        assert!(ShareTicket::decode("rnp-room:abc").is_err());
        assert!(ShareTicket::decode("rnp-room2:abc").is_err());
    }

    #[test]
    fn share_tickets_cap_their_fields_and_their_raw_size() {
        let huge = format!("{SHARE_TICKET_PREFIX}{}", "A".repeat(MAX_TICKET_BYTES + 10));
        assert!(ShareTicket::decode(&huge).is_err());

        let base = ShareTicket {
            hash: "h123".into(),
            peer: "peer-1".into(),
            relay_url: None,
            file_name: "Lecture 1.rnpf".into(),
        };
        // The longest hash and peer id accepted; one character more is refused by `encode`.
        let longest = ShareTicket {
            hash: "h".repeat(MAX_SHARE_ID_BYTES),
            peer: "p".repeat(MAX_SHARE_ID_BYTES),
            ..base.clone()
        };
        assert!(longest.encode().is_ok());
        let hash_over = ShareTicket {
            hash: "h".repeat(MAX_SHARE_ID_BYTES + 1),
            ..base.clone()
        };
        assert!(hash_over.encode().is_err());
        let long_relay = ShareTicket {
            relay_url: Some(format!("https://relay.example.com/{}", "p".repeat(MAX_RELAY_URL_BYTES))),
            ..base
        };
        assert!(long_relay.encode().is_err());
    }

    #[test]
    fn validates_relay_urls() {
        for ok in [
            "https://relay.example.com",
            "HTTPS://relay.example.com:8443/path",
            "  https://relay.school.edu  ",
        ] {
            assert!(validate_relay_url(ok).is_ok(), "{ok} should be accepted");
        }
        for bad in [
            "",
            "http://relay.example.com",
            "https://",
            "https:///path",
            "relay.example.com",
            "https://user@relay.example.com",
            "https://user:pass@relay.example.com",
            "https://relay.example.com/\u{7}",
            "https://relay .example.com",
        ] {
            assert!(validate_relay_url(bad).is_err(), "{bad:?} should be rejected");
        }
        // An `@` after the host is part of the path, not credentials.
        assert!(validate_relay_url("https://relay.example.com/@path").is_ok());
    }

    #[test]
    fn share_ticket_rejects_empty_hash_or_peer() {
        let base = ShareTicket {
            hash: "h123".into(),
            peer: "peer-1".into(),
            relay_url: None,
            file_name: "Lecture 1.rnpf".into(),
        };
        assert!(ShareTicket { hash: String::new(), ..base.clone() }.encode().is_err());
        assert!(ShareTicket { peer: String::new(), ..base.clone() }.encode().is_err());
        let raw = |t: &ShareTicket| {
            let json = serde_json::to_vec(t).unwrap();
            format!("{SHARE_TICKET_PREFIX}{}", URL_SAFE_NO_PAD.encode(json))
        };
        assert!(ShareTicket::decode(&raw(&ShareTicket { hash: String::new(), ..base.clone() })).is_err());
        assert!(ShareTicket::decode(&raw(&ShareTicket { peer: " ".into(), ..base })).is_err());
    }

    #[test]
    fn sanitizes_share_file_names() {
        assert_eq!(sanitize_file_name("Lecture 4.rnpf"), "Lecture 4.rnpf");
        assert_eq!(sanitize_file_name("../../etc/evil.rnpf"), "evil.rnpf");
        assert_eq!(sanitize_file_name("C:\\Users\\x\\Lecture:1?.rnpf"), "Lecture1.rnpf");
        assert_eq!(sanitize_file_name("name\u{0}\u{7}.rnpf"), "name.rnpf");
        assert_eq!(sanitize_file_name("trailing. "), "trailing");
        assert_eq!(sanitize_file_name(""), FALLBACK_FILE_NAME);
        assert_eq!(sanitize_file_name(".."), FALLBACK_FILE_NAME);
        assert_eq!(sanitize_file_name("CON.rnpf"), "_CON.rnpf");
        assert_eq!(sanitize_file_name("lpt9"), "_lpt9");
        assert_eq!(sanitize_file_name("COM0.rnpf"), "COM0.rnpf");
        let long = "a".repeat(500);
        assert_eq!(sanitize_file_name(&long).chars().count(), MAX_FILE_NAME_CHARS);

        // Decoding a ticket returns the sanitized name, not the sender's.
        let hostile = ShareTicket {
            hash: "h123".into(),
            peer: "peer-1".into(),
            relay_url: None,
            file_name: "../../../evil:name.rnpf".into(),
        };
        let json = serde_json::to_vec(&hostile).unwrap();
        let raw = format!("{SHARE_TICKET_PREFIX}{}", URL_SAFE_NO_PAD.encode(json));
        assert_eq!(ShareTicket::decode(&raw).unwrap().file_name, "evilname.rnpf");
    }

    #[test]
    fn asset_info_accepts_only_known_mimes_and_lowercase_hashes() {
        let good = AssetInfo {
            mime: "image/webp".into(),
            size: 1,
            hash: "ab".repeat(32),
            origin: "peer".into(),
        };
        assert!(good.is_valid());
        assert!(!AssetInfo { mime: "image/svg+xml".into(), ..good.clone() }.is_valid());
        assert!(!AssetInfo { mime: "text/html".into(), ..good.clone() }.is_valid());
        assert!(!AssetInfo { hash: "AB".repeat(32), ..good.clone() }.is_valid());
        assert!(!AssetInfo { hash: "ab".repeat(31), ..good.clone() }.is_valid());
        assert!(!AssetInfo { hash: format!("{}g", "ab".repeat(31)), ..good }.is_valid());
    }

    #[test]
    fn a_reply_header_must_match_the_manifest_in_mime_and_size() {
        let listed = AssetInfo {
            mime: "image/png".into(),
            size: 10,
            hash: "ab".repeat(32),
            origin: "peer".into(),
        };
        assert!(listed.check_offer("image/png", 10).is_ok());
        assert!(listed.check_offer("image/jpeg", 10).is_err(), "another mime");
        assert!(listed.check_offer("image/png", 11).is_err(), "a bigger body");
        assert!(listed.check_offer("image/png", 9).is_err(), "a smaller body");
    }
}
