use std::collections::{BTreeMap, BTreeSet};
#[cfg(feature = "iroh-net")]
use std::str::FromStr;

use serde::{Deserialize, Serialize};

use crate::protocol::{CollabError, RoomRole};

/// Most peers one snapshot admits. Keeps the signed JSON under
/// `wire::MAX_POLICY_JSON_BYTES` at the longest canonical ids.
pub const MAX_ADMITTED_PEERS: usize = 128;
/// Most kicked peers one snapshot remembers. A kick past this cap still removes
/// the peer and rotates the topic; it is just not remembered as banned.
pub const MAX_BANNED: usize = 256;
/// How many changes ahead of its own view a peer's write may be and still be
/// worth a pull (`WriteCheck::Behind`). Further ahead is refused outright.
pub const BEHIND_WINDOW: u64 = 64;
/// Length of a canonical peer id: 32 bytes as lowercase hex (`iroh`'s
/// `PublicKey` `Display`).
pub const PEER_ID_LEN: usize = 64;

/// The room's access policy as one signed, numbered snapshot (design §2.2). The
/// host signs it and every peer keeps the newest one it has seen. It travels
/// with the room (late joiners get it in the SYNC reply, and every change is
/// sent over gossip), and every change to it gets a higher `seq`. Every peer
/// checks writes against it (`write_check`). A kick also resets the invite and
/// moves the room to a new gossip topic (`RoomShared`), so a removed peer cannot
/// join again with an old ticket and hears nothing after the move. What it heard
/// before the move, it still has.
///
/// Peer ids are canonical endpoint-id strings (`canonical_peer_id`). This module
/// builds without `iroh`, so it cannot canonicalise: callers must pass the form
/// `PublicKey`'s `Display` gives, and `validate` refuses anything else in a received
/// snapshot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PolicySnapshot {
    /// Starts at 1 and rises by one with every change, except for an admission
    /// the snapshot already holds.
    pub seq: u64,
    pub room_role: RoomRole,
    /// Rises by one with every kick. A rise means the gossip topic changed.
    pub epoch: u32,
    /// Admitted peers and their role. The host is not listed. An admitted peer
    /// always has an entry, so an absent peer is not admitted.
    pub peers: BTreeMap<String, RoomRole>,
    pub banned: BTreeSet<String>,
}

/// Why a peer could not be admitted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AdmitError {
    Banned,
    Full,
}

/// Whether a write from one author may be applied under this snapshot.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WriteCheck {
    Allowed,
    Denied,
    /// Its author saw a newer snapshot than this one, a few changes ahead. Pull
    /// the policy from the host, then check again.
    Behind,
}

/// One difference between two snapshots, for the frontend to announce.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PolicyChange {
    RoomRole(RoomRole),
    PeerRole { peer_id: String, role: RoomRole },
    Removed { peer_id: String },
    /// The topic changed: a kick happened and this peer must join the new one.
    Moved { epoch: u32 },
}

impl PolicySnapshot {
    pub fn new(room_role: RoomRole) -> Self {
        Self {
            seq: 1,
            room_role,
            epoch: 0,
            peers: BTreeMap::new(),
            banned: BTreeSet::new(),
        }
    }

    /// Admits `peer` with `role` and returns the role it holds. A peer already
    /// admitted keeps the role it has, and nothing changes, so a demoted peer that
    /// rejoins with the same key stays a viewer. A new admission is a change: it
    /// raises `seq`.
    pub fn admit(&mut self, peer: &str, role: RoomRole) -> Result<RoomRole, AdmitError> {
        if self.banned.contains(peer) {
            return Err(AdmitError::Banned);
        }
        if let Some(held) = self.peers.get(peer) {
            return Ok(*held);
        }
        if self.peers.len() >= MAX_ADMITTED_PEERS {
            return Err(AdmitError::Full);
        }
        self.peers.insert(peer.to_string(), role);
        self.seq += 1;
        Ok(role)
    }

    /// Removes `peer`, bans it (up to `MAX_BANNED`), and rises the epoch and the
    /// seq. The epoch rise moves the room's topic (`RoomShared::change_policy`), and
    /// the caller replaces the invite. A peer that was not admitted is still banned
    /// and still counts as a change.
    pub fn kick(&mut self, peer: &str) {
        self.peers.remove(peer);
        if self.banned.len() < MAX_BANNED || self.banned.contains(peer) {
            self.banned.insert(peer.to_string());
        }
        self.epoch += 1;
        self.seq += 1;
    }

    /// Sets the role of an admitted peer. Returns false, and changes nothing, if
    /// the peer is not admitted. Setting the role it already has is not a change.
    pub fn set_peer_role(&mut self, peer: &str, role: RoomRole) -> bool {
        let Some(held) = self.peers.get_mut(peer) else {
            return false;
        };
        if *held != role {
            *held = role;
            self.seq += 1;
        }
        true
    }

    /// Whether giving `peer` `role` replaces the invite. The invite admits editors, so
    /// an editor demoted to viewer in an editor room still holds a ticket that would
    /// admit a new key as one. Nothing else does: a promotion, a peer that is already a
    /// viewer, a peer not admitted, and any demotion in a view-only room leave the invite
    /// as it is (the design replaces it only for the first case). Called before
    /// `set_peer_role`, on the snapshot the change is made on.
    pub fn demotion_replaces_invite(&self, peer: &str, role: RoomRole) -> bool {
        role == RoomRole::Viewer
            && self.room_role == RoomRole::Editor
            && self.peers.get(peer) == Some(&RoomRole::Editor)
    }

    /// Sets the room-wide role. Setting the role it already has is not a change.
    pub fn set_room_role(&mut self, role: RoomRole) {
        if self.room_role != role {
            self.room_role = role;
            self.seq += 1;
        }
    }

    /// Whether `peer` may receive the room's state: the host, or an admitted,
    /// unbanned peer.
    pub fn may_read(&self, host: &str, peer: &str) -> bool {
        peer == host || (!self.banned.contains(peer) && self.peers.contains_key(peer))
    }

    /// Whether `peer` may write now: the host, or an editor admitted to an editor
    /// room. It is `write_check` for this peer's own writes, which are not behind.
    pub fn may_write(&self, host: &str, peer: &str) -> bool {
        peer == host
            || (self.room_role == RoomRole::Editor
                && !self.banned.contains(peer)
                && self.peers.get(peer) == Some(&RoomRole::Editor))
    }

    /// Whether a write authored by `author` at its policy `author_seq` may be
    /// applied. Checked in this order:
    /// 1. the host: always allowed;
    /// 2. a banned author: denied, whatever its seq;
    /// 3. an editor room, and an author admitted as an editor: allowed;
    /// 4. a seq up to `BEHIND_WINDOW` ahead of ours: `Behind`;
    /// 5. anything else: denied, with no pull.
    pub fn write_check(&self, host: &str, author: &str, author_seq: u64) -> WriteCheck {
        if author == host {
            return WriteCheck::Allowed;
        }
        if self.banned.contains(author) {
            return WriteCheck::Denied;
        }
        if self.room_role == RoomRole::Editor && self.peers.get(author) == Some(&RoomRole::Editor)
        {
            return WriteCheck::Allowed;
        }
        if author_seq > self.seq && author_seq <= self.seq.saturating_add(BEHIND_WINDOW) {
            return WriteCheck::Behind;
        }
        WriteCheck::Denied
    }

    /// What changed from `old` to `new`, for the frontend. A peer absent from
    /// `old` counts as an editor, the frontend's default, so it only shows up
    /// when `new` gives it another role. The output is ordered: the room role,
    /// the epoch, then changed or added peers, then removed peers, each by id.
    pub fn changes(old: &Self, new: &Self) -> Vec<PolicyChange> {
        let mut out = Vec::new();
        if old.room_role != new.room_role {
            out.push(PolicyChange::RoomRole(new.room_role));
        }
        if old.epoch != new.epoch {
            out.push(PolicyChange::Moved { epoch: new.epoch });
        }
        for (peer, role) in &new.peers {
            let before = old.peers.get(peer).copied().unwrap_or(RoomRole::Editor);
            if before != *role {
                out.push(PolicyChange::PeerRole {
                    peer_id: peer.clone(),
                    role: *role,
                });
            }
        }
        for peer in old.peers.keys() {
            if !new.peers.contains_key(peer) {
                out.push(PolicyChange::Removed {
                    peer_id: peer.clone(),
                });
            }
        }
        out
    }

    /// Checks a snapshot received from the host, after its signature verified:
    /// `seq` starts at 1, the sizes are within the caps, every id is canonical, and
    /// no peer is both admitted and banned.
    pub fn validate(&self) -> Result<(), CollabError> {
        let invalid = |why: &str| CollabError::Unauthorized(format!("the room policy {why}"));
        if self.seq == 0 {
            return Err(invalid("has sequence number 0"));
        }
        if self.peers.len() > MAX_ADMITTED_PEERS {
            return Err(invalid("admits too many peers"));
        }
        if self.banned.len() > MAX_BANNED {
            return Err(invalid("bans too many peers"));
        }
        let ids = self.peers.keys().chain(self.banned.iter());
        if ids.clone().any(|id| !is_canonical_peer_id(id)) {
            return Err(invalid("names a peer id that is not canonical"));
        }
        if self.peers.keys().any(|id| self.banned.contains(id)) {
            return Err(invalid("both admits and bans a peer"));
        }
        Ok(())
    }

    /// `validate`, and the host is named nowhere: a snapshot that lists the host
    /// as a peer, or bans it, is not one the host made.
    pub fn validate_for_host(&self, host: &str) -> Result<(), CollabError> {
        self.validate()?;
        if self.peers.contains_key(host) || self.banned.contains(host) {
            return Err(CollabError::Unauthorized(
                "the room policy names the host as a peer".into(),
            ));
        }
        Ok(())
    }
}

/// Decides whether a snapshot received from the host replaces `current`. Only a
/// newer one is taken: an older or equal `seq` is a replay or a reordered
/// message. `host` is the room's host, which the snapshot must not name. Returns
/// the changes to announce. The caller then keeps `incoming`.
pub fn accept_policy_for_host(
    current: &PolicySnapshot,
    incoming: &PolicySnapshot,
    host: &str,
) -> Result<Vec<PolicyChange>, CollabError> {
    incoming.validate_for_host(host)?;
    if incoming.seq <= current.seq {
        return Err(CollabError::Unauthorized(
            "the room policy is not newer than the one held".into(),
        ));
    }
    Ok(PolicySnapshot::changes(current, incoming))
}

/// Whether `id` is in canonical form: 64 lowercase hex digits, which is what
/// `PublicKey`'s `Display` produces.
pub fn is_canonical_peer_id(id: &str) -> bool {
    id.len() == PEER_ID_LEN && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Canonical form of an endpoint id, whichever encoding `raw` came in. Returns
/// `None` for a string that is not an endpoint id. This is the form
/// `PolicySnapshot` compares, and the same one
/// `IrohCollabNode::endpoint_id` returns.
#[cfg(feature = "iroh-net")]
pub fn canonical_peer_id(raw: &str) -> Option<String> {
    iroh::EndpointId::from_str(raw)
        .ok()
        .map(|id| id.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `may_write` is the author's own answer, so it must agree with what every
    /// other peer decides about that author's writes at the same policy seq.
    #[test]
    fn may_write_agrees_with_write_check() {
        let (snap, editor, viewer, banned) = sample();
        let stranger = id(42);
        let host = "host";
        for room_role in [RoomRole::Editor, RoomRole::Viewer] {
            let mut snap = snap.clone();
            snap.set_room_role(room_role);
            for peer in [host, editor.as_str(), viewer.as_str(), banned.as_str(), stranger.as_str()] {
                let allowed = snap.write_check(host, peer, snap.seq) == WriteCheck::Allowed;
                assert_eq!(
                    snap.may_write(host, peer),
                    allowed,
                    "{peer} in a {room_role:?} room"
                );
            }
        }
        // Only the host writes in a view-only room; an editor writes in an editor room.
        assert!(snap.may_write(host, host));
        assert!(snap.may_write(host, &editor));
        assert!(!snap.may_write(host, &viewer));
        assert!(!snap.may_write(host, &banned));
    }

    /// Only an editor demoted in an editor room replaces the invite. A promotion, a peer
    /// already a viewer, an absent peer, and a demotion in a view-only room do not.
    #[test]
    fn only_an_editor_demoted_in_an_editor_room_replaces_the_invite() {
        let (mut snap, editor, viewer, _) = sample();
        let absent = id(7);
        assert!(snap.demotion_replaces_invite(&editor, RoomRole::Viewer));
        assert!(!snap.demotion_replaces_invite(&editor, RoomRole::Editor), "a promotion");
        assert!(!snap.demotion_replaces_invite(&viewer, RoomRole::Viewer), "already a viewer");
        assert!(!snap.demotion_replaces_invite(&absent, RoomRole::Viewer), "not admitted");

        snap.set_room_role(RoomRole::Viewer);
        assert!(
            !snap.demotion_replaces_invite(&editor, RoomRole::Viewer),
            "a view-only room"
        );
    }

    /// A canonical-looking id: 64 lowercase hex digits, distinct per `n`.
    fn id(n: usize) -> String {
        format!("{n:064x}")
    }

    /// Host `HOST`, an editor-room snapshot with one admitted editor, one
    /// admitted viewer and one banned peer.
    fn sample() -> (PolicySnapshot, String, String, String) {
        let (editor, viewer, banned) = (id(1), id(2), id(3));
        let mut snap = PolicySnapshot::new(RoomRole::Editor);
        snap.admit(&editor, RoomRole::Editor).unwrap();
        snap.admit(&viewer, RoomRole::Viewer).unwrap();
        snap.admit(&banned, RoomRole::Editor).unwrap();
        snap.kick(&banned);
        (snap, editor, viewer, banned)
    }

    #[test]
    fn a_new_snapshot_starts_at_seq_one_and_epoch_zero() {
        let snap = PolicySnapshot::new(RoomRole::Viewer);
        assert_eq!((snap.seq, snap.epoch), (1, 0));
        assert!(snap.peers.is_empty() && snap.banned.is_empty());
        assert!(snap.validate().is_ok());
    }

    #[test]
    fn admit_is_idempotent_and_only_a_new_admission_bumps_seq() {
        let mut snap = PolicySnapshot::new(RoomRole::Editor);
        let peer = id(9);
        assert_eq!(snap.admit(&peer, RoomRole::Viewer), Ok(RoomRole::Viewer));
        assert_eq!(snap.seq, 2, "a new admission is a change");
        // Rejoining with a different invite role keeps the role already held.
        assert_eq!(snap.admit(&peer, RoomRole::Editor), Ok(RoomRole::Viewer));
        assert_eq!(snap.seq, 2, "an already-admitted peer changes nothing");
    }

    #[test]
    fn admit_refuses_banned_peers_and_a_full_room() {
        let (mut snap, _, _, banned) = sample();
        assert_eq!(snap.admit(&banned, RoomRole::Editor), Err(AdmitError::Banned));

        let mut full = PolicySnapshot::new(RoomRole::Editor);
        for n in 0..MAX_ADMITTED_PEERS {
            full.admit(&id(1000 + n), RoomRole::Editor).unwrap();
        }
        assert_eq!(full.admit(&id(9999), RoomRole::Editor), Err(AdmitError::Full));
        // A peer already in the full room is still admitted, unchanged.
        assert_eq!(full.admit(&id(1000), RoomRole::Viewer), Ok(RoomRole::Editor));
    }

    #[test]
    fn kick_removes_bans_and_bumps_epoch_and_seq() {
        let mut snap = PolicySnapshot::new(RoomRole::Editor);
        let peer = id(4);
        snap.admit(&peer, RoomRole::Editor).unwrap();
        let (seq, epoch) = (snap.seq, snap.epoch);
        snap.kick(&peer);
        assert!(!snap.peers.contains_key(&peer));
        assert!(snap.banned.contains(&peer));
        assert_eq!((snap.seq, snap.epoch), (seq + 1, epoch + 1));
    }

    #[test]
    fn kick_at_the_ban_cap_still_removes_and_rotates() {
        let mut snap = PolicySnapshot::new(RoomRole::Editor);
        for n in 0..MAX_BANNED {
            snap.kick(&id(2000 + n));
        }
        assert_eq!(snap.banned.len(), MAX_BANNED);
        let (seq, epoch) = (snap.seq, snap.epoch);
        let peer = id(7777);
        snap.admit(&peer, RoomRole::Editor).unwrap();
        snap.kick(&peer);
        assert_eq!(snap.banned.len(), MAX_BANNED, "the cap holds");
        assert!(!snap.banned.contains(&peer));
        assert!(!snap.peers.contains_key(&peer));
        assert_eq!((snap.seq, snap.epoch), (seq + 2, epoch + 1));
    }

    #[test]
    fn set_peer_role_applies_only_to_admitted_peers() {
        let (mut snap, editor, _, banned) = sample();
        let seq = snap.seq;
        assert!(snap.set_peer_role(&editor, RoomRole::Viewer));
        assert_eq!(snap.seq, seq + 1);
        assert!(snap.set_peer_role(&editor, RoomRole::Viewer), "same role: still admitted");
        assert_eq!(snap.seq, seq + 1, "same role is not a change");
        assert!(!snap.set_peer_role(&banned, RoomRole::Editor));
        assert!(!snap.set_peer_role(&id(55), RoomRole::Editor));
    }

    #[test]
    fn write_check_matrix() {
        let (snap, editor, viewer, banned) = sample();
        let host = "host";
        let s = snap.seq;
        let stranger = id(42);
        let in_window = s + 1;
        let window_edge = s + BEHIND_WINDOW;
        let beyond = s + BEHIND_WINDOW + 1;

        // The host is always allowed, at any seq.
        assert_eq!(snap.write_check(host, host, 0), WriteCheck::Allowed);
        assert_eq!(snap.write_check(host, host, u64::MAX), WriteCheck::Allowed);

        // Banned is denied even with a high seq that would otherwise be Behind.
        assert_eq!(snap.write_check(host, &banned, in_window), WriteCheck::Denied);
        assert_eq!(snap.write_check(host, &banned, u64::MAX), WriteCheck::Denied);

        // An editor in an editor room is allowed; a viewer is denied.
        assert_eq!(snap.write_check(host, &editor, s), WriteCheck::Allowed);
        assert_eq!(snap.write_check(host, &viewer, s), WriteCheck::Denied);
        assert_eq!(snap.write_check(host, &viewer, in_window), WriteCheck::Behind);

        // A stranger who is not admitted: behind within the window, denied beyond it.
        assert_eq!(snap.write_check(host, &stranger, in_window), WriteCheck::Behind);
        assert_eq!(snap.write_check(host, &stranger, window_edge), WriteCheck::Behind);
        assert_eq!(snap.write_check(host, &stranger, beyond), WriteCheck::Denied);
        assert_eq!(snap.write_check(host, &stranger, s), WriteCheck::Denied);
        assert_eq!(snap.write_check(host, &stranger, 0), WriteCheck::Denied);
        // Near u64::MAX the window must not overflow.
        let near_max = PolicySnapshot { seq: u64::MAX - 1, ..snap.clone() };
        assert_eq!(near_max.write_check(host, &stranger, u64::MAX), WriteCheck::Behind);
        assert_eq!(near_max.write_check(host, &stranger, 0), WriteCheck::Denied);
    }

    #[test]
    fn viewer_room_denies_editors_too() {
        let (mut snap, editor, _, _) = sample();
        snap.set_room_role(RoomRole::Viewer);
        assert_eq!(snap.write_check("host", &editor, snap.seq), WriteCheck::Denied);
        assert_eq!(snap.write_check("host", "host", 0), WriteCheck::Allowed);
    }

    #[test]
    fn may_read_is_host_or_admitted_and_unbanned() {
        let (snap, editor, viewer, banned) = sample();
        assert!(snap.may_read("host", "host"));
        assert!(snap.may_read("host", &editor));
        assert!(snap.may_read("host", &viewer), "viewers may read too");
        assert!(!snap.may_read("host", &banned));
        assert!(!snap.may_read("host", &id(42)));
        // A snapshot that both admits and bans a peer (refused by `validate`)
        // still gives it no read.
        let mut both = snap.clone();
        both.peers.insert(banned.clone(), RoomRole::Editor);
        assert!(!both.may_read("host", &banned));
    }

    #[test]
    fn changes_report_room_role_moves_removals_and_role_changes() {
        let (old, editor, _, _) = sample();
        assert!(PolicySnapshot::changes(&old, &old).is_empty());

        let mut new = old.clone();
        new.set_room_role(RoomRole::Viewer);
        assert_eq!(
            PolicySnapshot::changes(&old, &new),
            vec![PolicyChange::RoomRole(RoomRole::Viewer)]
        );

        let mut kicked = old.clone();
        kicked.kick(&editor);
        assert_eq!(
            PolicySnapshot::changes(&old, &kicked),
            vec![
                PolicyChange::Moved { epoch: 2 },
                PolicyChange::Removed { peer_id: editor.clone() },
            ]
        );

        let mut demoted = old.clone();
        demoted.set_peer_role(&editor, RoomRole::Viewer);
        assert_eq!(
            PolicySnapshot::changes(&old, &demoted),
            vec![PolicyChange::PeerRole { peer_id: editor, role: RoomRole::Viewer }]
        );
    }

    #[test]
    fn an_absent_peer_counts_as_editor_in_diffs() {
        let (old, _, _, _) = sample();
        let (newcomer_viewer, newcomer_editor) = (id(60), id(61));

        let mut admitted_editor = old.clone();
        admitted_editor.admit(&newcomer_editor, RoomRole::Editor).unwrap();
        assert!(
            PolicySnapshot::changes(&old, &admitted_editor).is_empty(),
            "an admitted editor is no change from the default"
        );

        let mut admitted_viewer = old.clone();
        admitted_viewer.admit(&newcomer_viewer, RoomRole::Viewer).unwrap();
        assert_eq!(
            PolicySnapshot::changes(&old, &admitted_viewer),
            vec![PolicyChange::PeerRole {
                peer_id: newcomer_viewer,
                role: RoomRole::Viewer
            }]
        );
    }

    /// The host's id in these tests: canonical, and not one `sample` admits.
    fn host_id() -> String {
        id(999)
    }

    #[test]
    fn only_a_strictly_newer_valid_snapshot_is_accepted() {
        let host = host_id();
        let (current, editor, _, _) = sample();
        let mut newer = current.clone();
        newer.set_peer_role(&editor, RoomRole::Viewer);
        assert!(accept_policy_for_host(&current, &newer, &host).is_ok());

        let same = current.clone();
        assert!(
            accept_policy_for_host(&current, &same, &host).is_err(),
            "equal seq is refused"
        );

        let older = PolicySnapshot { seq: current.seq - 1, ..current.clone() };
        assert!(
            accept_policy_for_host(&current, &older, &host).is_err(),
            "older seq is refused"
        );

        let mut bad = newer.clone();
        bad.peers.insert("not-canonical".into(), RoomRole::Editor);
        assert!(
            accept_policy_for_host(&current, &bad, &host).is_err(),
            "an invalid snapshot is refused"
        );
    }

    #[test]
    fn a_snapshot_that_names_the_host_is_refused_whatever_its_seq() {
        let host = host_id();
        let (snap, _, _, _) = sample();
        assert!(snap.validate_for_host(&host).is_ok());

        // `validate` cannot tell the host from a peer; `validate_for_host` can.
        let mut admits_host = snap.clone();
        admits_host.peers.insert(host.clone(), RoomRole::Editor);
        assert!(admits_host.validate().is_ok());
        assert!(admits_host.validate_for_host(&host).is_err());

        let mut bans_host = snap.clone();
        bans_host.banned.insert(host.clone());
        assert!(bans_host.validate_for_host(&host).is_err());

        // A newer snapshot that names the host is still refused: the rule is not about seq.
        let newer = PolicySnapshot { seq: snap.seq + 1, ..admits_host };
        assert!(accept_policy_for_host(&snap, &newer, &host).is_err());
        // Judged against another host, the same snapshot is fine.
        assert!(accept_policy_for_host(&snap, &newer, &id(998)).is_ok());
    }

    #[test]
    fn adversarial_snapshots_fail_validation() {
        let (ok, _, _, _) = sample();
        assert!(ok.validate().is_ok());

        let zero_seq = PolicySnapshot { seq: 0, ..ok.clone() };
        assert!(zero_seq.validate().is_err());

        let mut too_many_peers = PolicySnapshot::new(RoomRole::Editor);
        for n in 0..=MAX_ADMITTED_PEERS {
            too_many_peers.peers.insert(id(n), RoomRole::Editor);
        }
        assert!(too_many_peers.validate().is_err());

        let mut too_many_banned = PolicySnapshot::new(RoomRole::Editor);
        for n in 0..=MAX_BANNED {
            too_many_banned.banned.insert(id(n));
        }
        assert!(too_many_banned.validate().is_err());

        // Uppercase, wrong length, and non-hex are not canonical.
        for bad in ["A".repeat(64), "a".repeat(63), format!("{}g", "a".repeat(63))] {
            let mut snap = PolicySnapshot::new(RoomRole::Editor);
            snap.banned.insert(bad);
            assert!(snap.validate().is_err());
        }

        let (snap, editor, _, _) = sample();
        let mut both = snap.clone();
        both.banned.insert(editor);
        assert!(both.validate().is_err(), "a peer cannot be admitted and banned");
    }

    #[test]
    fn canonical_peer_id_form() {
        assert!(is_canonical_peer_id(&id(0xabc)));
        assert!(!is_canonical_peer_id(&"A".repeat(64)));
        assert!(!is_canonical_peer_id(""));
    }

    #[cfg(feature = "iroh-net")]
    #[test]
    fn canonical_peer_id_gives_the_hex_form_of_a_valid_id() {
        let key = iroh::SecretKey::generate().public();
        let hex = key.to_string();
        assert_eq!(canonical_peer_id(&hex).as_deref(), Some(hex.as_str()));
        assert!(canonical_peer_id("not an endpoint id").is_none());
    }
}
