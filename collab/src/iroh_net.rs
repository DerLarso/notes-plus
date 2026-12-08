use std::{
    str::FromStr,
    sync::{Arc, RwLock},
    time::Duration,
};

use bytes::Bytes;
use iroh::{
    Endpoint, EndpointAddr, EndpointId, RelayMap, RelayMode, RelayUrl,
    address_lookup::memory::MemoryLookup, endpoint::presets, protocol::Router,
};
use iroh_blobs::{
    BlobsProtocol, Hash, HashAndFormat,
    api::TempTag,
    api::blobs::BlobStatus,
    get::request::get_verified_size,
    store::{
        GcConfig,
        mem::{MemStore, Options as MemStoreOptions},
    },
};
use iroh_gossip::{Gossip, GossipSender};
pub use iroh_gossip::{Event as GossipEvent, GossipReceiver};
use tokio::sync::Semaphore;

use crate::{
    protocol::{AssetInfo, CollabError, ShareTicket, validate_relay_url},
    room::{
        ASSET_ALPN, MAX_CONCURRENT_ASSET_SERVES, ROOM_SYNC_ALPN, RoomAssetProtocol, RoomRegistry,
        RoomSyncProtocol,
    },
    transport::CollabTransport,
    wire::CollabMessage,
};

const MAX_NOTEBOOK_BYTES: u64 = 128 * 1024 * 1024;
const MAX_GOSSIP_MESSAGE_BYTES: usize = 512 * 1024;
const BLOB_TIMEOUT: Duration = Duration::from_secs(60);

/// Live `iroh` P2P node: the endpoint, gossip for live rooms, the room protocols
/// (`room.rs`: sync and attachments), and the blob store behind `.rnpf` sharing.
pub struct IrohCollabNode {
    // The room protocol (`room.rs`) is a sibling module and reaches these.
    pub(crate) endpoint: Endpoint,
    router: Router,
    pub(crate) gossip: Gossip,
    blobs: MemStore,
    pub(crate) lookup: MemoryLookup,
    relay_url: Option<String>,
    pub(crate) parsed_relay: Option<RelayUrl>,
    /// Rooms this node hosts or has joined, served over `ROOM_SYNC_ALPN` and `ASSET_ALPN`.
    pub(crate) rooms: Arc<RoomRegistry>,
    /// The slots `ASSET_ALPN` serves from, kept for the test that fills them.
    #[cfg(test)]
    pub(crate) asset_permits: Arc<Semaphore>,
    /// Holds the `TempTag` of the most recently shared notebook so GC retains
    /// it while reclaiming prior shares and finished downloads.
    last_share: RwLock<Option<TempTag>>,
}

impl IrohCollabNode {
    /// Starts an `iroh` endpoint. `relay_url = None` uses n0's public relays;
    /// `Some(url)` connects exclusively to a self-hosted `iroh-relay` without
    /// contacting n0 DNS. The URL must be `https://` (see `validate_relay_url`).
    pub async fn start(relay_url: Option<String>) -> Result<Self, CollabError> {
        let normalized_relay = relay_url
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        if let Some(url) = &normalized_relay {
            validate_relay_url(url)?;
        }

        let lookup = MemoryLookup::new();
        let (endpoint, parsed_relay) = if let Some(ref url_str) = normalized_relay {
            let url = RelayUrl::from_str(url_str)
                .map_err(|e| CollabError::Transport(format!("Invalid relay URL: {e}")))?;
            let ep = Endpoint::builder(presets::Minimal)
                .relay_mode(RelayMode::Custom(RelayMap::from(url.clone())))
                .address_lookup(lookup.clone())
                .bind()
                .await
                .map_err(|e| CollabError::Transport(format!("Failed to bind iroh endpoint: {e}")))?;
            (ep, Some(url))
        } else {
            let ep = Endpoint::builder(presets::N0)
                .address_lookup(lookup.clone())
                .bind()
                .await
                .map_err(|e| CollabError::Transport(format!("Failed to bind iroh endpoint: {e}")))?;
            (ep, None)
        };

        let blobs = MemStore::new_with_opts(MemStoreOptions {
            gc_config: Some(GcConfig {
                interval: Duration::from_secs(30),
                add_protected: None,
            }),
        });
        let blobs_proto = BlobsProtocol::new(&blobs, None);
        let gossip = Gossip::builder()
            .max_message_size(MAX_GOSSIP_MESSAGE_BYTES)
            .spawn(endpoint.clone());
        let rooms = Arc::new(RoomRegistry::default());
        let room_sync = RoomSyncProtocol::new(endpoint.secret_key().clone(), Arc::clone(&rooms));
        let asset_permits = Arc::new(Semaphore::new(MAX_CONCURRENT_ASSET_SERVES));
        let room_assets = RoomAssetProtocol::new(Arc::clone(&rooms), Arc::clone(&asset_permits));

        let router = Router::builder(endpoint.clone())
            .accept(iroh_gossip::ALPN, gossip.clone())
            .accept(iroh_blobs::ALPN, blobs_proto)
            .accept(ROOM_SYNC_ALPN, room_sync)
            .accept(ASSET_ALPN, room_assets)
            .spawn();

        Ok(Self {
            endpoint,
            router,
            gossip,
            blobs,
            lookup,
            relay_url: normalized_relay,
            parsed_relay,
            rooms,
            #[cfg(test)]
            asset_permits,
            last_share: RwLock::new(None),
        })
    }

    pub fn endpoint_id(&self) -> String {
        self.endpoint.id().to_string()
    }

    pub fn relay_url(&self) -> Option<&str> {
        self.relay_url.as_deref()
    }

    pub(crate) fn register_peer_relay(&self, peer_id: EndpointId) {
        if let Some(ref relay) = self.parsed_relay {
            self.lookup.add_endpoint_info(
                EndpointAddr::new(peer_id).with_relay_url(relay.clone()),
            );
        }
    }

    /// The address to dial a peer at: through this node's relay, if it has one.
    pub(crate) fn peer_addr(&self, peer_id: EndpointId) -> EndpointAddr {
        match &self.parsed_relay {
            Some(relay) => EndpointAddr::new(peer_id).with_relay_url(relay.clone()),
            None => EndpointAddr::from(peer_id),
        }
    }

    /// Creates a standalone P2P `.rnpf` share ticket backed by `iroh-blobs`,
    /// evicting any previously shared notebook blob so RAM stays bounded.
    pub async fn share_notebook(
        &self,
        rnpf_bytes: Vec<u8>,
        file_name: String,
    ) -> Result<ShareTicket, CollabError> {
        check_blob_size(rnpf_bytes.len() as u64)?;
        let tag = self
            .blobs
            .add_bytes(rnpf_bytes)
            .temp_tag()
            .await
            .map_err(|e| CollabError::Transport(format!("Failed to store blob: {e}")))?;
        let hash = tag.hash();
        *self.last_share.write().unwrap_or_else(|e| e.into_inner()) = Some(tag);
        Ok(ShareTicket {
            hash: hash.to_string(),
            peer: self.endpoint.id().to_string(),
            relay_url: self.relay_url.clone(),
            file_name,
        })
    }

    /// Fetches a blob (attachment or shared `.rnpf`) by hash from `peer`.
    ///
    /// The peer's claimed size is checked against the hash before anything is
    /// downloaded, and the size of the complete blob is checked again after.
    /// The blob is pinned for the download and the read, then unpinned; the
    /// store's GC (every 30 s) removes it at its next pass.
    pub async fn fetch_blob(&self, hash_str: &str, peer_str: &str) -> Result<Vec<u8>, CollabError> {
        let hash = Hash::from_str(hash_str).map_err(|_| CollabError::InvalidTicket)?;
        let peer_id = EndpointId::from_str(peer_str).map_err(|_| CollabError::InvalidTicket)?;
        self.register_peer_relay(peer_id);

        let size = tokio::time::timeout(BLOB_TIMEOUT, self.probe_blob_size(peer_id, hash))
            .await
            .map_err(|_| CollabError::Transport("Blob size check timed out".into()))??;
        check_blob_size(size)?;

        let pin = self
            .blobs
            .tags()
            .temp_tag(HashAndFormat::raw(hash))
            .await
            .map_err(|e| CollabError::Transport(format!("Failed to pin blob: {e}")))?;

        let downloader = self.blobs.downloader(&self.endpoint);
        tokio::time::timeout(BLOB_TIMEOUT, downloader.download(hash, [peer_id]))
            .await
            .map_err(|_| CollabError::Transport("Blob download timed out".into()))?
            .map_err(|e| CollabError::Transport(format!("Blob download failed: {e}")))?;

        let status = self
            .blobs
            .blobs()
            .status(hash)
            .await
            .map_err(|e| CollabError::Transport(format!("Blob status failed: {e}")))?;
        let BlobStatus::Complete { size } = status else {
            return Err(CollabError::Transport("Blob download is incomplete.".into()));
        };
        check_blob_size(size)?;

        let bytes = self
            .blobs
            .get_bytes(hash)
            .await
            .map_err(|e| CollabError::Transport(format!("Blob read failed: {e}")))?;
        drop(pin);
        Ok(bytes.to_vec())
    }

    /// Reads the size a peer reports for a blob, verified against the hash, without
    /// downloading the blob.
    async fn probe_blob_size(&self, peer_id: EndpointId, hash: Hash) -> Result<u64, CollabError> {
        let conn = self
            .endpoint
            .connect(self.peer_addr(peer_id), iroh_blobs::ALPN)
            .await
            .map_err(|e| CollabError::Transport(format!("Blob connect failed: {e}")))?;
        let (size, _stats) = get_verified_size(&conn, &hash)
            .await
            .map_err(|e| CollabError::Transport(format!("Blob size check failed: {e}")))?;
        conn.close(0u32.into(), b"done");
        Ok(size)
    }

    /// Downloads a standalone P2P `.rnpf` notebook from a `ShareTicket`.
    pub async fn receive_notebook(&self, ticket: &ShareTicket) -> Result<Vec<u8>, CollabError> {
        self.fetch_blob(&ticket.hash, &ticket.peer).await
    }

    /// Stops the node: serving stops, pins are released, and the router shuts
    /// down with its endpoint. Takes `&self`, so it works while other `Arc`
    /// clones of the node are still held.
    pub async fn shutdown(&self) {
        self.rooms.clear();
        *self.last_share.write().unwrap_or_else(|e| e.into_inner()) = None;
        let _ = self.router.shutdown().await;
    }
}

/// The BLAKE3 hash of attachment bytes, as 64 lowercase hex digits. It is the
/// `hash` of an `AssetInfo`, which peers check fetched bytes against.
pub fn asset_hash(bytes: &[u8]) -> String {
    Hash::new(bytes).to_hex()
}

/// The room manifest entry for attachment bytes this node holds. `origin` is the
/// node's endpoint id, the peer that peers try after the host when they fetch it.
pub fn asset_info(mime: &str, bytes: &[u8], origin: &str) -> AssetInfo {
    AssetInfo {
        mime: mime.to_string(),
        size: bytes.len() as u64,
        hash: asset_hash(bytes),
        origin: origin.to_string(),
    }
}

/// Refuses a notebook or blob larger than the transfer limit.
fn check_blob_size(size: u64) -> Result<(), CollabError> {
    if size > MAX_NOTEBOOK_BYTES {
        return Err(CollabError::Transport(
            "The notebook is larger than the 128 MB transfer limit.".into(),
        ));
    }
    Ok(())
}

/// Adapts an `iroh-gossip` `GossipSender` to the transport-agnostic `CollabTransport` trait.
#[derive(Clone)]
pub struct GossipTransport {
    sender: GossipSender,
    #[cfg(not(target_arch = "wasm32"))]
    rt: tokio::runtime::Handle,
}

impl GossipTransport {
    #[cfg(not(target_arch = "wasm32"))]
    pub fn new(sender: GossipSender, rt: tokio::runtime::Handle) -> Self {
        Self { sender, rt }
    }

    /// The largest message this topic carries, in bytes. Larger ones are refused
    /// by `broadcast`, so a sender checks this first (`driver::send_update`).
    pub fn max_content_size(&self) -> usize {
        self.sender.max_content_size()
    }

    pub async fn broadcast_async(&self, msg: &CollabMessage) -> Result<(), CollabError> {
        self.broadcast_bytes(serde_json::to_vec(msg)?).await
    }

    /// Sends already encoded message bytes, so a caller that measured them does
    /// not encode twice.
    pub async fn broadcast_bytes(&self, bytes: Vec<u8>) -> Result<(), CollabError> {
        self.sender
            .broadcast(Bytes::from(bytes))
            .await
            .map_err(|e| CollabError::Transport(format!("Gossip broadcast failed: {e}")))
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl CollabTransport for GossipTransport {
    fn broadcast(&self, msg: CollabMessage) -> Result<(), CollabError> {
        let bytes = serde_json::to_vec(&msg)?;
        let sender = self.sender.clone();
        self.rt.spawn(async move {
            let _ = sender.broadcast(Bytes::from(bytes)).await;
        });
        Ok(())
    }

    fn close(&self) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn check_blob_size_enforces_the_transfer_limit() {
        assert!(check_blob_size(MAX_NOTEBOOK_BYTES).is_ok());
        assert!(check_blob_size(MAX_NOTEBOOK_BYTES + 1).is_err());
    }

    /// `.rnpf` sharing (`rnp-share:`) still moves a notebook over `iroh-blobs`.
    #[tokio::test]
    async fn a_shared_notebook_is_fetched_from_its_sharer() {
        let host = IrohCollabNode::start(None).await.unwrap();
        let guest = IrohCollabNode::start(None).await.unwrap();
        guest.lookup.add_endpoint_info(host.endpoint.addr());
        host.lookup.add_endpoint_info(guest.endpoint.addr());

        let bytes = b"notebook bytes".to_vec();
        let ticket = tokio::time::timeout(
            Duration::from_secs(10),
            host.share_notebook(bytes.clone(), "Notebook.rnpf".into()),
        )
        .await
        .unwrap()
        .unwrap();
        let fetched = tokio::time::timeout(Duration::from_secs(60), guest.receive_notebook(&ticket))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(fetched, bytes);

        guest.shutdown().await;
        host.shutdown().await;
    }

    #[test]
    fn asset_info_describes_the_bytes_it_was_made_from() {
        let info = asset_info("image/png", b"hi", "origin-id");
        assert_eq!(info.size, 2);
        assert_eq!(info.mime, "image/png");
        assert_eq!(info.origin, "origin-id");
        assert_eq!(info.hash, asset_hash(b"hi"));
        assert!(info.is_valid());
        assert_ne!(asset_hash(b"hi"), asset_hash(b"ho"));
        // The BLAKE3 digest of the empty input, a published test vector: the hash is BLAKE3.
        assert_eq!(
            asset_hash(b""),
            "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262"
        );
    }

    #[tokio::test]
    async fn start_rejects_a_plaintext_relay_before_binding() {
        assert!(IrohCollabNode::start(Some("http://relay.example.com".into())).await.is_err());
    }
}
