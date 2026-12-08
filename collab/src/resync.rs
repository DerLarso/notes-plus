//! When a peer pulls the room's state from another peer, and when it gives up.
//!
//! Pure: the caller passes the time in milliseconds, runs the pull, and reports
//! its result. Nothing here reads a clock, sleeps or does I/O. The session
//! driver calls `request` on every trigger, `due` when its timer fires, and
//! `on_done` when a pull ends.

/// Least time between two pull starts. A `Moved` pull ignores it.
pub const MIN_PULL_INTERVAL_MS: u64 = 2_000;
/// Wait before retrying a failed pull, one per consecutive failure. When the last
/// one fails too, the pull gives up.
pub const RETRY_DELAYS_MS: [u64; 3] = [2_000, 4_000, 8_000];

/// Why a pull was asked for. Only `Moved` changes how the scheduler treats it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PullReason {
    /// Gossip dropped events.
    Lagged,
    /// A delta reported missing updates before it.
    MissingUpdates,
    /// A delta came from a peer whose policy is ahead of ours.
    Behind,
    /// A peer said its change is too big to send.
    Changed,
    /// The policy's topic changed. The pull must not wait.
    Moved,
    /// The guest's periodic check.
    Periodic,
}

/// What to do after a pull ends.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Next {
    /// Nothing is waiting.
    Idle,
    /// Something is waiting: call `due` at this time (ms; 0 means now).
    Retry(u64),
    /// The pull failed every retry. The caller decides: a guest leaves, the
    /// host warns.
    GiveUp,
}

/// Coalesces pull requests, so at most one pull runs at a time, and spaces them.
///
/// `T` is the peer to pull from, `EndpointId` in the driver. Requests made while
/// a pull runs are merged, and the next pull asks all of them at once.
#[derive(Debug)]
pub struct PullScheduler<T> {
    /// The targets of the pull running now.
    in_flight: Option<Vec<T>>,
    /// Targets waiting for the next pull, in request order, without repeats.
    pending: Vec<T>,
    /// A `Moved` request is waiting: skip the interval and the backoff.
    urgent: bool,
    last_started: Option<u64>,
    /// When a failed pull's retry is due.
    retry_at: Option<u64>,
    /// Consecutive failed pulls.
    failures: usize,
}

impl<T: Clone + PartialEq> PullScheduler<T> {
    pub fn new() -> Self {
        Self {
            in_flight: None,
            pending: Vec::new(),
            urgent: false,
            last_started: None,
            retry_at: None,
            failures: 0,
        }
    }

    /// Whether a pull is running.
    pub fn in_flight(&self) -> bool {
        self.in_flight.is_some()
    }

    /// Asks for a pull from `targets`. Returns the targets to start now, or `None`
    /// if the request is held: a pull is running, the minimum interval has not
    /// passed, or a retry is waiting. A held request starts on a later `due`.
    pub fn request(
        &mut self,
        targets: impl IntoIterator<Item = T>,
        reason: PullReason,
        now: u64,
    ) -> Option<Vec<T>> {
        self.merge(targets);
        if reason == PullReason::Moved {
            self.urgent = true;
        }
        self.start_if_due(now)
    }

    /// Starts the held pull if it is due. Returns its targets. Call it when the
    /// time from `due_at` has come.
    pub fn due(&mut self, now: u64) -> Option<Vec<T>> {
        self.start_if_due(now)
    }

    /// When the held pull may start, in ms. `Some(0)` means as soon as the
    /// driver can. `None` means there is nothing held, or a pull is running.
    pub fn due_at(&self) -> Option<u64> {
        if self.in_flight.is_some() || self.pending.is_empty() {
            return None;
        }
        if self.urgent {
            return Some(0);
        }
        let interval = self
            .last_started
            .map_or(0, |t| t.saturating_add(MIN_PULL_INTERVAL_MS));
        Some(interval.max(self.retry_at.unwrap_or(0)))
    }

    /// Reports how the running pull ended, at `now`. On success the targets are
    /// done. On failure they wait for a retry. Requests that arrived meanwhile stay
    /// pending too. When the last retry fails, the pull gives up: it returns
    /// `GiveUp` and drops every held request, so nothing is left due. A new
    /// `request` starts the schedule again.
    pub fn on_done(&mut self, ok: bool, now: u64) -> Next {
        let Some(targets) = self.in_flight.take() else {
            return Next::Idle;
        };
        if ok {
            self.failures = 0;
            return self.after_done();
        }
        self.failures += 1;
        if self.failures > RETRY_DELAYS_MS.len() {
            self.failures = 0;
            self.retry_at = None;
            self.pending.clear();
            self.urgent = false;
            return Next::GiveUp;
        }
        self.merge(targets);
        let delay = RETRY_DELAYS_MS[self.failures - 1];
        self.retry_at = Some(now.saturating_add(delay));
        self.after_done()
    }

    fn after_done(&self) -> Next {
        match self.due_at() {
            Some(at) => Next::Retry(at),
            None => Next::Idle,
        }
    }

    fn start_if_due(&mut self, now: u64) -> Option<Vec<T>> {
        let at = self.due_at()?;
        if now < at {
            return None;
        }
        let targets = std::mem::take(&mut self.pending);
        self.in_flight = Some(targets.clone());
        self.last_started = Some(now);
        self.retry_at = None;
        self.urgent = false;
        Some(targets)
    }

    fn merge(&mut self, targets: impl IntoIterator<Item = T>) {
        for target in targets {
            if !self.pending.contains(&target) {
                self.pending.push(target);
            }
        }
    }
}

impl<T: Clone + PartialEq> Default for PullScheduler<T> {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    type Sched = PullScheduler<&'static str>;

    #[test]
    fn one_request_starts_at_once_and_holds_the_next_while_running() {
        let mut s = Sched::new();
        assert_eq!(s.request(["host"], PullReason::Lagged, 0), Some(vec!["host"]));
        assert!(s.in_flight());
        assert_eq!(s.request(["host"], PullReason::Lagged, 10), None);
        assert_eq!(s.due_at(), None, "nothing is due while a pull runs");
    }

    #[test]
    fn requests_made_during_a_pull_coalesce_into_one_later_pull() {
        let mut s = Sched::new();
        assert_eq!(s.request(["a"], PullReason::Lagged, 0), Some(vec!["a"]));
        assert_eq!(s.request(["b"], PullReason::Lagged, 100), None);
        assert_eq!(s.request(["a", "c"], PullReason::Behind, 150), None);
        assert_eq!(s.on_done(true, 500), Next::Retry(2_000));
        assert_eq!(s.due(1_999), None);
        assert_eq!(s.due(2_000), Some(vec!["b", "a", "c"]), "one pull, targets deduplicated");
        assert_eq!(s.on_done(true, 2_100), Next::Idle);
    }

    #[test]
    fn the_minimum_interval_holds_a_new_request() {
        let mut s = Sched::new();
        assert_eq!(s.request(["host"], PullReason::Lagged, 0), Some(vec!["host"]));
        assert_eq!(s.on_done(true, 10), Next::Idle);
        assert_eq!(s.request(["host"], PullReason::Periodic, 1_000), None);
        assert_eq!(s.due_at(), Some(2_000));
        assert_eq!(s.due(1_999), None);
        assert_eq!(s.due(2_000), Some(vec!["host"]));
    }

    #[test]
    fn a_moved_request_skips_the_minimum_interval() {
        let mut s = Sched::new();
        assert_eq!(s.request(["host"], PullReason::Lagged, 0), Some(vec!["host"]));
        assert_eq!(s.on_done(true, 10), Next::Idle);
        assert_eq!(s.request(["host"], PullReason::Moved, 500), Some(vec!["host"]));
    }

    #[test]
    fn a_moved_request_during_a_pull_starts_right_after_it() {
        let mut s = Sched::new();
        assert_eq!(s.request(["old"], PullReason::Lagged, 0), Some(vec!["old"]));
        assert_eq!(s.request(["host"], PullReason::Moved, 5), None);
        assert_eq!(s.on_done(true, 10), Next::Retry(0));
        assert_eq!(s.due(10), Some(vec!["host"]));
    }

    #[test]
    fn failures_retry_after_2_4_and_8_seconds_then_give_up() {
        let mut s = Sched::new();
        assert_eq!(s.request(["host"], PullReason::Lagged, 0), Some(vec!["host"]));

        assert_eq!(s.on_done(false, 100), Next::Retry(2_100));
        assert_eq!(s.due(2_099), None);
        assert_eq!(s.due(2_100), Some(vec!["host"]));

        assert_eq!(s.on_done(false, 2_200), Next::Retry(6_200));
        assert_eq!(s.due(6_200), Some(vec!["host"]));

        assert_eq!(s.on_done(false, 6_300), Next::Retry(14_300));
        assert_eq!(s.due(14_300), Some(vec!["host"]));

        assert_eq!(s.on_done(false, 14_400), Next::GiveUp, "the fourth failure gives up");
        assert!(!s.in_flight());
        assert_eq!(s.due(100_000), None, "nothing is left to retry");
    }

    #[test]
    fn a_success_resets_the_backoff() {
        let mut s = Sched::new();
        assert_eq!(s.request(["host"], PullReason::Lagged, 0), Some(vec!["host"]));
        assert_eq!(s.on_done(false, 100), Next::Retry(2_100));
        assert_eq!(s.due(2_100), Some(vec!["host"]));
        assert_eq!(s.on_done(true, 2_200), Next::Idle);

        // The next failure starts the schedule again at 2 s.
        assert_eq!(s.request(["host"], PullReason::Lagged, 10_000), Some(vec!["host"]));
        assert_eq!(s.on_done(false, 10_100), Next::Retry(12_100));
    }

    #[test]
    fn a_moved_request_bypasses_a_waiting_retry() {
        let mut s = Sched::new();
        assert_eq!(s.request(["host"], PullReason::Lagged, 0), Some(vec!["host"]));
        assert_eq!(s.on_done(false, 100), Next::Retry(2_100));
        assert_eq!(s.request(["host"], PullReason::Moved, 300), Some(vec!["host"]));
    }

    #[test]
    fn a_failed_pull_keeps_requests_that_arrived_meanwhile() {
        let mut s = Sched::new();
        assert_eq!(s.request(["a"], PullReason::Lagged, 0), Some(vec!["a"]));
        assert_eq!(s.request(["b"], PullReason::Lagged, 50), None);
        assert_eq!(s.on_done(false, 100), Next::Retry(2_100));
        assert_eq!(s.due(2_100), Some(vec!["b", "a"]));
    }

    #[test]
    fn a_fresh_schedule_after_giving_up_starts_normally() {
        let mut s = Sched::new();
        s.request(["host"], PullReason::Lagged, 0);
        s.on_done(false, 100);
        s.due(2_100);
        s.on_done(false, 2_200);
        s.due(6_200);
        s.on_done(false, 6_300);
        s.due(14_300);
        assert_eq!(s.on_done(false, 14_400), Next::GiveUp);
        assert_eq!(s.request(["host"], PullReason::Periodic, 20_000), Some(vec!["host"]));
    }

    #[test]
    fn giving_up_drops_the_requests_held_during_the_last_pull() {
        let mut s = Sched::new();
        assert_eq!(s.request(["host"], PullReason::Lagged, 0), Some(vec!["host"]));
        assert_eq!(s.on_done(false, 100), Next::Retry(2_100));
        assert_eq!(s.due(2_100), Some(vec!["host"]));
        assert_eq!(s.on_done(false, 2_200), Next::Retry(6_200));
        assert_eq!(s.due(6_200), Some(vec!["host"]));
        assert_eq!(s.on_done(false, 6_300), Next::Retry(14_300));
        assert_eq!(s.due(14_300), Some(vec!["host"]));

        // A request arrives during the last retry, which then fails for good.
        assert_eq!(s.request(["other"], PullReason::Lagged, 14_350), None);
        assert_eq!(s.on_done(false, 14_400), Next::GiveUp);
        assert_eq!(s.due_at(), None, "a held request must not stay due after giving up");
        assert_eq!(s.due(1_000_000), None, "and nothing starts by itself");

        // A new request starts the schedule again, with only its own targets.
        assert_eq!(
            s.request(["other"], PullReason::Periodic, 20_000),
            Some(vec!["other"])
        );
    }

    #[test]
    fn on_done_without_a_pull_is_idle() {
        let mut s = Sched::new();
        assert_eq!(s.on_done(true, 0), Next::Idle);
        assert_eq!(s.on_done(false, 0), Next::Idle);
    }
}
