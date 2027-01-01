//! Staged native voice authorization state model. No media, keys, cryptor,
//! clock, authority, or FFI adapter is provided. A successful model transition
//! is NOT evidence of encryption. Never wire this to a JS boolean or a room's
//! SDK encryption flag. A real native media owner must enforce each permission
//! at the actual pre-send/pre-playout boundary and close both before teardown.

use std::collections::{BTreeMap, BTreeSet};

const MAX_MEMBERS: usize = 20;
const MAX_ATTEMPTS: usize = 256;
const MAX_LEASE_MS: u64 = 60_000;

type Handle = u64;

fn identifier(value: &str) -> bool {
    (1..=128).contains(&value.len())
        && value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn uuid(value: &str) -> bool {
    value.len() == 36 && value.bytes().enumerate().all(|(i, b)| {
        if [8, 13, 18, 23].contains(&i) { b == b'-' }
        else { b.is_ascii_digit() || (b'a'..=b'f').contains(&b) }
    })
}

/// All identifiers are public, exact values from an independently verified
/// native authority. This model never constructs/validates signatures itself.
#[derive(Clone, PartialEq, Eq)]
pub struct VoiceMember {
    pub rider_id: String,
    pub device_id: String,
    pub participant_id: String,
}

#[derive(Clone, PartialEq, Eq)]
pub struct VoiceLease {
    /// Exact raw MLS group ID; canonical decoding occurs before this boundary.
    pub group_id: Vec<u8>,
    pub epoch: u64,
    pub application_revision: u64,
    pub context_digest: [u8;32],
    pub binding_digest: [u8;32],
    pub session_id: String,
    /// Common signed room generation; NOT the local attempt counter.
    pub room_generation: String,
    pub room_id: String,
    pub lease_id: String,
    pub rider_id: String,
    pub device_id: String,
    pub members: Vec<VoiceMember>,
    /// Native monotonic-clock deadline, derived by the authority from the
    /// authenticated lease. Clock regression is a security failure.
    pub expires_tick_ms: u64,
}

impl VoiceLease {
    fn valid(&self, now: u64) -> bool {
        if !(16..=64).contains(&self.group_id.len())
            || self.epoch > i64::MAX as u64 || self.application_revision > i64::MAX as u64
            || self.context_digest.iter().all(|b|*b==0) || self.binding_digest.iter().all(|b|*b==0)
            || !identifier(&self.session_id) || !uuid(&self.room_generation)
            || !identifier(&self.room_id) || !uuid(&self.lease_id)
            || !identifier(&self.rider_id) || !uuid(&self.device_id)
            || self.expires_tick_ms <= now || self.expires_tick_ms - now > MAX_LEASE_MS
            || !(2..=MAX_MEMBERS).contains(&self.members.len())
            || !self.members.windows(2).all(|pair|pair[0].device_id<pair[1].device_id) {
            return false;
        }
        let (mut riders, mut devices, mut participants) =
            (BTreeSet::new(), BTreeSet::new(), BTreeSet::new());
        let mut own = false;
        for m in &self.members {
            if !identifier(&m.rider_id) || !uuid(&m.device_id) || !identifier(&m.participant_id)
                || !riders.insert(&m.rider_id) || !devices.insert(&m.device_id)
                || !participants.insert(&m.participant_id) {
                return false;
            }
            if m.device_id == self.device_id || m.rider_id == self.rider_id {
                if m.device_id != self.device_id || m.rider_id != self.rider_id {
                    return false;
                }
                own = true;
            }
        }
        own
    }

    fn allows_receiver(&self, receiver: &ReceiverBinding) -> bool {
        receiver.receiver_id != 0 && receiver.device_id != self.device_id
            && self.members.iter().any(|m| m.device_id == receiver.device_id
                && m.participant_id == receiver.participant_id)
    }
}

/// Native owner assigns fresh non-secret opaque handles for the precise
/// transport/provider, sender and pre-send/pre-playout hooks. These must not
/// be JS-provided or resolve to general exported key-provider handles.
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Binding {
    pub transport: Handle,
    pub provider: Handle,
    pub sender: Handle,
    pub pre_send_hook: Handle,
    pub pre_playout_hook: Handle,
}
impl Binding {
    fn valid(self) -> bool {
        let ids = [self.transport, self.provider, self.sender, self.pre_send_hook, self.pre_playout_hook];
        !ids.contains(&0) && ids.into_iter().collect::<BTreeSet<_>>().len() == ids.len()
    }
}

/// A remote native receiver is individually attested; the global pre-playout
/// hook must be proved to hold ALL unbound/future receivers closed.
#[derive(Clone, PartialEq, Eq)]
pub struct ReceiverBinding {
    pub receiver_id: Handle,
    pub device_id: String,
    pub participant_id: String,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Attempt(u64);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum EvidenceKind {
    CryptorInstalled,
    PreSendHeldAndGuarded,
    PrePlayoutHeldAndGuarded,
    ReceiverCryptorInstalled,
}

/// Native-only extension points, intentionally with NO production
/// implementation. An adapter must independently verify signed fresh lease,
/// membership, exact native installed cryptor and gate capability/identity
/// on the same serialized worker. Evidence ID is opaque attestation reference,
/// not a boolean supplied by UI or server. All methods are synchronous local
/// checks; a real media callback cannot wait for a network lookup.
pub trait NativeVerifier {
    fn hooks_available(&self) -> bool;
    fn current_lease(&self, lease: &VoiceLease, now: u64) -> bool;
    fn evidence_valid(
        &self, lease: &VoiceLease, attempt: Attempt, binding: Binding,
        kind: EvidenceKind, evidence_id: Handle, receiver: Option<&ReceiverBinding>,
    ) -> bool;
    /// Check that the actual provider, both guards and sender/receiver still
    /// match this attempt and are protected: no stale/replaced/disabled
    /// cryptor, failure, unencrypted publication or unknown enum accepted.
    fn path_current(
        &self, lease: &VoiceLease, attempt: Attempt, binding: Binding,
        receiver: Option<&ReceiverBinding>,
    ) -> bool;
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum State {
    Unavailable,
    Preparing,
    Armed,
    /// Modeled permission only; no native media path is connected in this crate.
    Live,
    Closed,
    Failed,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum GateError { Unavailable, Invalid, Busy, Stale, Denied, Capacity }

struct Active {
    attempt: Attempt,
    lease: VoiceLease,
    binding: Binding,
    installed: bool,
    send_guarded: bool,
    playout_guarded: bool,
    evidence: BTreeSet<Handle>,
    receivers: BTreeMap<Handle, ReceiverBinding>,
}

/// Per-native-owner lifetime state, no persistent authorization. Used room
/// generations and lease IDs remain retired for the life of this gate; no
/// LRU eviction or reset-to-old-attempt. Authority must also ensure freshness
/// across process restarts. Bounded storage exhaustion refuses new attempts.
/// Deliberately unavailable default. The shipping app has no native adapter.
pub struct UnavailableVerifier;
impl NativeVerifier for UnavailableVerifier {
    fn hooks_available(&self) -> bool { false }
    fn current_lease(&self, _: &VoiceLease, _: u64) -> bool { false }
    fn evidence_valid(&self, _: &VoiceLease, _: Attempt, _: Binding,
        _: EvidenceKind, _: Handle, _: Option<&ReceiverBinding>) -> bool { false }
    fn path_current(&self, _: &VoiceLease, _: Attempt, _: Binding,
        _: Option<&ReceiverBinding>) -> bool { false }
}

pub struct VoiceGate<V: NativeVerifier = UnavailableVerifier> {
    verifier: V,
    state: State,
    active: Option<Active>,
    next_attempt: u64,
    last_tick: Option<u64>,
    used_generations: BTreeSet<String>,
    used_leases: BTreeSet<String>,
    latest_epochs: BTreeMap<Vec<u8>, u64>,
}

impl Default for VoiceGate<UnavailableVerifier> {
    fn default() -> Self { Self::new(UnavailableVerifier) }
}

impl<V: NativeVerifier> VoiceGate<V> {
    /// Own a single stable native verifier. A call cannot substitute a second
    /// verifier after one accepted the initial lease/evidence.
    pub fn new(verifier: V) -> Self {
        Self { verifier, state: State::Unavailable, active: None, next_attempt: 1,
            last_tick: None, used_generations: BTreeSet::new(),
            used_leases: BTreeSet::new(), latest_epochs: BTreeMap::new() }
    }

    /// Status for diagnostics only. Never cache this as a media permit.
    pub fn state(&self) -> State { self.state }

    fn close(&mut self, state: State) {
        // Synchronous model invalidation before the real owner stops tracks,
        // closes peer connection and destroys cryptors. No cleanup callback
        // can grant permission to this retired attempt.
        self.active = None;
        self.state = state;
    }

    fn tick(&mut self, now: u64) -> bool {
        if self.last_tick.is_some_and(|last| now < last) {
            self.close(State::Failed);
            return false;
        }
        self.last_tick = Some(now);
        true
    }

    fn matches(&self, attempt: Attempt) -> bool {
        self.active.as_ref().is_some_and(|a| a.attempt == attempt)
    }

    fn fresh(&mut self, attempt: Attempt, now: u64) -> bool {
        // Stale events do not move the active clock or close another attempt.
        if !self.matches(attempt) || !self.tick(now) { return false; }
        let valid = self.active.as_ref().is_some_and(|a| now < a.lease.expires_tick_ms
            && self.verifier.hooks_available() && self.verifier.current_lease(&a.lease, now));
        if !valid { self.close(State::Failed); }
        valid
    }

    pub fn begin(&mut self, lease: VoiceLease, binding: Binding, now: u64) -> Result<Attempt, GateError> {
        if self.active.is_some() { return Err(GateError::Busy); }
        if !self.tick(now) { return Err(GateError::Denied); }
        if !self.verifier.hooks_available() {
            self.close(State::Unavailable);
            return Err(GateError::Unavailable);
        }
        if !lease.valid(now) || !binding.valid()
            || self.used_generations.contains(&lease.room_generation)
            || self.used_leases.contains(&lease.lease_id)
            || self.latest_epochs.get(&lease.group_id).is_some_and(|old| *old > lease.epoch) {
            self.close(State::Failed);
            return Err(GateError::Invalid);
        }
        if self.used_generations.len() >= MAX_ATTEMPTS || self.next_attempt == u64::MAX {
            self.close(State::Failed);
            return Err(GateError::Capacity);
        }
        if !self.verifier.current_lease(&lease, now) {
            self.close(State::Failed);
            return Err(GateError::Denied);
        }
        let attempt = Attempt(self.next_attempt);
        self.next_attempt += 1;
        self.used_generations.insert(lease.room_generation.clone());
        self.used_leases.insert(lease.lease_id.clone());
        self.latest_epochs.insert(lease.group_id.clone(), lease.epoch);
        self.active = Some(Active { attempt, lease, binding,
            installed: false, send_guarded: false, playout_guarded: false,
            evidence: BTreeSet::new(), receivers: BTreeMap::new() });
        self.state = State::Preparing;
        Ok(attempt)
    }

    /// Each proof is one-use and bound to purpose, exact attempt, lease and
    /// native handles. Both hooks must attest actual held-and-guarded media,
    /// not only creation of a key provider. Duplicate/out-of-order current
    /// callback is a fail-closed invariant violation.
    pub fn attest_guard(&mut self, attempt: Attempt, binding: Binding,
        kind: EvidenceKind, evidence_id: Handle, now: u64) -> Result<(), GateError> {
        if !self.matches(attempt) { return Err(GateError::Stale); }
        if !self.fresh(attempt, now) { return Err(GateError::Denied); }
        let Some(a) = self.active.as_mut() else { return Err(GateError::Denied); };
        let order_valid = match kind {
            EvidenceKind::CryptorInstalled => !a.installed,
            EvidenceKind::PreSendHeldAndGuarded => a.installed && !a.send_guarded,
            EvidenceKind::PrePlayoutHeldAndGuarded => a.installed && !a.playout_guarded,
            EvidenceKind::ReceiverCryptorInstalled => false,
        };
        if self.state != State::Preparing || a.binding != binding || evidence_id == 0
            || a.evidence.contains(&evidence_id) || !order_valid
            || !self.verifier.evidence_valid(&a.lease, attempt, binding, kind, evidence_id, None) {
            self.close(State::Failed);
            return Err(GateError::Denied);
        }
        a.evidence.insert(evidence_id);
        match kind {
            EvidenceKind::CryptorInstalled => a.installed = true,
            EvidenceKind::PreSendHeldAndGuarded => a.send_guarded = true,
            EvidenceKind::PrePlayoutHeldAndGuarded => a.playout_guarded = true,
            EvidenceKind::ReceiverCryptorInstalled => return Err(GateError::Denied),
        }
        if a.installed && a.send_guarded && a.playout_guarded { self.state = State::Armed; }
        Ok(())
    }

    pub fn activate(&mut self, attempt: Attempt, binding: Binding, now: u64) -> Result<(), GateError> {
        if !self.matches(attempt) { return Err(GateError::Stale); }
        if !self.fresh(attempt, now) { return Err(GateError::Denied); }
        if self.state != State::Armed || !self.active.as_ref().is_some_and(|a|
            a.binding == binding && self.verifier.path_current(&a.lease, attempt, binding, None)) {
            self.close(State::Failed);
            return Err(GateError::Denied);
        }
        self.state = State::Live;
        Ok(())
    }

    /// Remote binding is permitted only behind the already-verified global
    /// pre-playout guard. Each authorized remote may bind at most one exact
    /// receiver in this attempt. Replacement requires a fresh generation.
    pub fn attest_receiver(&mut self, attempt: Attempt, binding: Binding,
        receiver: ReceiverBinding, evidence_id: Handle, now: u64) -> Result<(), GateError> {
        if !self.matches(attempt) { return Err(GateError::Stale); }
        if !self.fresh(attempt, now) { return Err(GateError::Denied); }
        let Some(a) = self.active.as_mut() else { return Err(GateError::Denied); };
        if !matches!(self.state, State::Armed | State::Live) || a.binding != binding
            || !a.lease.allows_receiver(&receiver) || a.receivers.len() >= MAX_MEMBERS - 1
            || a.receivers.contains_key(&receiver.receiver_id)
            || a.receivers.values().any(|r| r.device_id == receiver.device_id)
            || evidence_id == 0 || a.evidence.contains(&evidence_id)
            || !self.verifier.evidence_valid(&a.lease, attempt, binding,
                EvidenceKind::ReceiverCryptorInstalled, evidence_id, Some(&receiver))
            || !self.verifier.path_current(&a.lease, attempt, binding, Some(&receiver)) {
            self.close(State::Failed);
            return Err(GateError::Denied);
        }
        a.evidence.insert(evidence_id);
        a.receivers.insert(receiver.receiver_id, receiver);
        Ok(())
    }

    /// Query at the actual native send boundary, never cache or export the
    /// result as a transmittable capability. VAD/UI may request, not authorize.
    pub fn may_send(&mut self, attempt: Attempt, binding: Binding, now: u64) -> bool {
        if !self.fresh(attempt, now) || self.state != State::Live { return false; }
        let valid = self.active.as_ref().is_some_and(|a| a.binding == binding
            && self.verifier.path_current(&a.lease, attempt, binding, None));
        if !valid { self.close(State::Failed); }
        valid
    }

    /// Check exact remote native receiver and participant mapping before any
    /// playout. An unattested receiver is always denied (future remote tracks
    /// remain held); a false actual protection assertion closes the attempt.
    pub fn may_play(&mut self, attempt: Attempt, binding: Binding,
        receiver: &ReceiverBinding, now: u64) -> bool {
        if !self.fresh(attempt, now) || self.state != State::Live { return false; }
        let Some(a) = self.active.as_ref() else { return false; };
        if a.binding != binding || !a.lease.allows_receiver(receiver) {
            self.close(State::Failed);
            return false;
        }
        let Some(attested) = a.receivers.get(&receiver.receiver_id) else {
            // An already-attested device appearing on another receiver is a
            // native replacement, not a new pending remote. Require rekey.
            if a.receivers.values().any(|r| r.device_id == receiver.device_id) {
                self.close(State::Failed);
            }
            return false;
        };
        if attested != receiver || !self.verifier.path_current(&a.lease, attempt, binding, Some(receiver)) {
            self.close(State::Failed);
            return false;
        }
        true
    }

    /// Native owner calls on timer/authority notification, even when there
    /// are no frames. Result is diagnostic state, not permission to send/play.
    pub fn poll(&mut self, attempt: Attempt, now: u64) -> Result<State, GateError> {
        if !self.matches(attempt) { return Err(GateError::Stale); }
        if self.fresh(attempt, now) && self.state == State::Live
            && !self.active.as_ref().is_some_and(|a| self.verifier.path_current(
                &a.lease, attempt, a.binding, None)) {
            self.close(State::Failed);
        }
        Ok(self.state)
    }

    /// A current timeout/failure/rekey/revocation/reconnect invalidates both
    /// modeled paths synchronously; never reuse the old room generation or
    /// lease. The caller must close actual native gates BEFORE asynchronous
    /// sender/receiver/transport disposal. Stale callback is harmless.
    pub fn invalidate(&mut self, attempt: Attempt) {
        if self.matches(attempt) { self.close(State::Closed); }
    }

    /// Global native owner loss (logout/account/device switch, teardown).
    pub fn invalidate_all(&mut self) { self.close(State::Closed); }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::Cell, rc::Rc};

    // Synthetic proof verifier only; there is deliberately no native
    // cryptographic or media hook implementation in these tests.
    struct Controls {
        hooks: Cell<bool>,
        lease: Cell<bool>,
        evidence: Cell<bool>,
        path: Cell<bool>,
    }
    #[derive(Clone)]
    struct Mock(Rc<Controls>);
    impl Mock {
        fn new() -> Self {
            Self(Rc::new(Controls { hooks: Cell::new(true), lease: Cell::new(true),
                evidence: Cell::new(true), path: Cell::new(true) }))
        }
    }
    impl NativeVerifier for Mock {
        fn hooks_available(&self) -> bool { self.0.hooks.get() }
        fn current_lease(&self, _: &VoiceLease, _: u64) -> bool { self.0.lease.get() }
        fn evidence_valid(&self, _: &VoiceLease, _: Attempt, _: Binding, kind: EvidenceKind,
            evidence: Handle, receiver: Option<&ReceiverBinding>) -> bool {
            self.0.evidence.get() && match kind {
                EvidenceKind::CryptorInstalled => evidence == 101 && receiver.is_none(),
                EvidenceKind::PreSendHeldAndGuarded => evidence == 102 && receiver.is_none(),
                EvidenceKind::PrePlayoutHeldAndGuarded => evidence == 103 && receiver.is_none(),
                EvidenceKind::ReceiverCryptorInstalled => evidence == 104 && receiver.is_some(),
            }
        }
        fn path_current(&self, _: &VoiceLease, _: Attempt, _: Binding, _: Option<&ReceiverBinding>) -> bool {
            self.0.path.get()
        }
    }

    fn id(n: u64) -> String { format!("00000000-0000-0000-0000-{n:012x}") }
    fn lease(n: u64) -> VoiceLease {
        VoiceLease { group_id: vec![7; 16], epoch: 4, application_revision:4, context_digest:[8;32],
            binding_digest:[9;32], session_id:"native-session".into(), room_generation: id(n + 1000),
            room_id: "private-room".into(), lease_id: id(n + 2000),
            rider_id: "local".into(), device_id: id(1), expires_tick_ms: 200,
            members: vec![
                VoiceMember { rider_id: "local".into(), device_id: id(1), participant_id: "local-opaque".into() },
                VoiceMember { rider_id: "peer".into(), device_id: id(2), participant_id: "peer-opaque".into() },
                VoiceMember { rider_id: "other".into(), device_id: id(3), participant_id: "other-opaque".into() },
            ] }
    }
    fn binding() -> Binding { Binding { transport: 10, provider: 11, sender: 12,
        pre_send_hook: 13, pre_playout_hook: 14 } }
    fn receiver() -> ReceiverBinding { ReceiverBinding { receiver_id: 20, device_id: id(2),
        participant_id: "peer-opaque".into() } }
    fn start(gate: &mut VoiceGate<Mock>, n: u64) -> Attempt {
        gate.begin(lease(n), binding(), 100).unwrap()
    }
    fn guards(gate: &mut VoiceGate<Mock>, a: Attempt) {
        gate.attest_guard(a, binding(), EvidenceKind::CryptorInstalled, 101, 100).unwrap();
        gate.attest_guard(a, binding(), EvidenceKind::PreSendHeldAndGuarded, 102, 100).unwrap();
        gate.attest_guard(a, binding(), EvidenceKind::PrePlayoutHeldAndGuarded, 103, 100).unwrap();
    }
    fn live(gate: &mut VoiceGate<Mock>, n: u64) -> Attempt {
        let a = start(gate, n); guards(gate, a); gate.activate(a, binding(), 100).unwrap(); a
    }

    #[test]
    fn production_default_has_no_adapter_and_never_opens() {
        let mut gate = VoiceGate::default();
        assert_eq!(gate.state(), State::Unavailable);
        assert_eq!(gate.begin(lease(1), binding(), 100), Err(GateError::Unavailable));
        assert!(!gate.may_send(Attempt(1), binding(), 100));
        assert!(!gate.may_play(Attempt(1), binding(), &receiver(), 100));
        assert_eq!(gate.activate(Attempt(1), binding(), 100), Err(GateError::Stale));
        assert_eq!(gate.state(), State::Unavailable);
    }

    #[test]
    fn all_three_proofs_and_exact_receiver_required() {
        let mut gate = VoiceGate::new(Mock::new());
        let a = start(&mut gate, 1);
        assert_eq!(gate.state(), State::Preparing);
        assert!(!gate.may_send(a, binding(), 100));
        assert!(!gate.may_play(a, binding(), &receiver(), 100));
        gate.attest_guard(a, binding(), EvidenceKind::CryptorInstalled, 101, 100).unwrap();
        assert!(!gate.may_send(a, binding(), 100));
        // The two independent guard proofs may arrive in either order.
        gate.attest_guard(a, binding(), EvidenceKind::PrePlayoutHeldAndGuarded, 103, 100).unwrap();
        assert_eq!(gate.state(), State::Preparing);
        gate.attest_guard(a, binding(), EvidenceKind::PreSendHeldAndGuarded, 102, 100).unwrap();
        assert_eq!(gate.state(), State::Armed);
        assert!(!gate.may_send(a, binding(), 100));
        gate.activate(a, binding(), 100).unwrap();
        assert_eq!(gate.state(), State::Live);
        assert!(gate.may_send(a, binding(), 100));
        // Even a current legitimate participant is inaudible until its exact
        // native receiver proof arrives. No receiver-wide audio enable.
        assert!(!gate.may_play(a, binding(), &receiver(), 100));
        gate.attest_receiver(a, binding(), receiver(), 104, 100).unwrap();
        assert!(gate.may_play(a, binding(), &receiver(), 101));
        let forged = ReceiverBinding { receiver_id: 20, device_id: id(3),
            participant_id: "other-opaque".into() };
        assert!(!gate.may_play(a, binding(), &forged, 101));
        assert_eq!(gate.state(), State::Failed);
        assert!(!gate.may_send(a, binding(), 101));
    }

    #[test]
    fn incomplete_duplicate_forged_or_wrong_purpose_proofs_permanently_retire_attempt() {
        for case in 0..7 {
            let mock = Mock::new();
            let mut gate = VoiceGate::new(mock.clone());
            let a = start(&mut gate, 1);
            let result = match case {
                0 => gate.activate(a, binding(), 101), // missing all evidence
                1 => gate.attest_guard(a, binding(), EvidenceKind::PreSendHeldAndGuarded, 102, 101),
                2 => gate.attest_guard(a, binding(), EvidenceKind::CryptorInstalled, 0, 101),
                3 => gate.attest_guard(a, Binding { provider: 999, ..binding() }, EvidenceKind::CryptorInstalled, 101, 101),
                4 => {
                    gate.attest_guard(a, binding(), EvidenceKind::CryptorInstalled, 101, 101).unwrap();
                    gate.attest_guard(a, binding(), EvidenceKind::PreSendHeldAndGuarded, 101, 101)
                }
                5 => gate.attest_guard(a, binding(), EvidenceKind::ReceiverCryptorInstalled, 104, 101),
                _ => {
                    mock.0.evidence.set(false);
                    gate.attest_guard(a, binding(), EvidenceKind::CryptorInstalled, 101, 101)
                }
            };
            assert_eq!(result, Err(GateError::Denied));
            assert_eq!(gate.state(), State::Failed);
            assert_eq!(gate.attest_guard(a, binding(), EvidenceKind::CryptorInstalled, 101, 101),
                Err(GateError::Stale));
            assert!(!gate.may_send(a, binding(), 101));
            assert_eq!(gate.begin(lease(1), binding(), 101), Err(GateError::Invalid));
        }
    }

    #[test]
    fn duplicate_or_replaced_native_receiver_and_unauthorized_participant_fail_closed() {
        for invalid in [
            ReceiverBinding { receiver_id: 0, ..receiver() },
            ReceiverBinding { device_id: id(99), ..receiver() },
            ReceiverBinding { participant_id: "impostor".into(), ..receiver() },
            ReceiverBinding { device_id: id(1), participant_id: "local-opaque".into(), ..receiver() },
        ] {
            let mut gate = VoiceGate::new(Mock::new());
            let a = live(&mut gate, 1);
            assert_eq!(gate.attest_receiver(a, binding(), invalid, 104, 101), Err(GateError::Denied));
            assert!(!gate.may_send(a, binding(), 101));
        }
        let mut gate = VoiceGate::new(Mock::new());
        let a = live(&mut gate, 1);
        gate.attest_receiver(a, binding(), receiver(), 104, 101).unwrap();
        assert_eq!(gate.attest_receiver(a, binding(), ReceiverBinding { receiver_id: 21, ..receiver() }, 105, 101),
            Err(GateError::Denied));
        assert_eq!(gate.state(), State::Failed);
        let mut gate = VoiceGate::new(Mock::new());
        let a = live(&mut gate, 1);
        gate.attest_receiver(a, binding(), receiver(), 104, 101).unwrap();
        assert!(!gate.may_play(a, binding(), &ReceiverBinding { receiver_id: 22, ..receiver() }, 101));
        assert_eq!(gate.state(), State::Failed);
    }

    #[test]
    fn stale_callbacks_revoke_and_late_media_cannot_touch_new_generation() {
        let mut gate = VoiceGate::new(Mock::new());
        let old = live(&mut gate, 1);
        assert_eq!(gate.begin(lease(2), binding(), 100), Err(GateError::Busy));
        gate.invalidate(old);
        assert_eq!(gate.state(), State::Closed);
        assert!(!gate.may_send(old, binding(), 100));
        let new = live(&mut gate, 2);
        assert_ne!(old, new);
        // Even a stale timestamp must not move or regress the new clock.
        assert_eq!(gate.attest_guard(old, binding(), EvidenceKind::CryptorInstalled, 101, 1), Err(GateError::Stale));
        assert_eq!(gate.attest_receiver(old, binding(), receiver(), 104, 1), Err(GateError::Stale));
        assert_eq!(gate.activate(old, binding(), 1), Err(GateError::Stale));
        assert!(!gate.may_send(old, binding(), 1));
        assert!(!gate.may_play(old, binding(), &receiver(), 1));
        gate.invalidate(old);
        assert_eq!(gate.poll(old, 1), Err(GateError::Stale));
        assert!(gate.may_send(new, binding(), 101));
        gate.invalidate_all();
        assert_eq!(gate.state(), State::Closed);
        assert!(!gate.may_send(new, binding(), 101));
    }

    #[test]
    fn expiry_revocation_native_path_failure_hook_loss_and_clock_rollback_close() {
        for failure in 0..5 {
            let mock = Mock::new();
            let mut gate = VoiceGate::new(mock.clone());
            let a = live(&mut gate, 1);
            gate.attest_receiver(a, binding(), receiver(), 104, 100).unwrap();
            assert!(gate.may_send(a, binding(), 150));
            let time = match failure {
                0 => 200, // exact lease deadline, without media frames
                1 => { mock.0.lease.set(false); 151 }
                2 => { mock.0.path.set(false); 151 }
                3 => { mock.0.hooks.set(false); 151 }
                _ => 149, // monotonic timestamp regressed
            };
            assert_eq!(gate.poll(a, time), Ok(State::Failed));
            assert!(!gate.may_send(a, binding(), 201));
            assert!(!gate.may_play(a, binding(), &receiver(), 201));
        }
        let mock = Mock::new();
        let mut gate = VoiceGate::new(mock.clone());
        let a = live(&mut gate, 1);
        gate.attest_receiver(a, binding(), receiver(), 104, 100).unwrap();
        mock.0.path.set(false);
        assert!(!gate.may_play(a, binding(), &receiver(), 101));
        assert!(!gate.may_send(a, binding(), 101));
    }

    #[test]
    fn valid_scope_and_authority_required_before_prepare() {
        let mut invalid = Vec::new();
        let mut x = lease(1); x.group_id = vec![1; 15]; invalid.push(x);
        let mut x = lease(1); x.group_id = vec![1; 65]; invalid.push(x);
        let mut x = lease(1); x.epoch = i64::MAX as u64 + 1; invalid.push(x);
        let mut x = lease(1); x.application_revision = i64::MAX as u64 + 1; invalid.push(x);
        let mut x = lease(1); x.context_digest = [0;32]; invalid.push(x);
        let mut x = lease(1); x.binding_digest = [0;32]; invalid.push(x);
        let mut x = lease(1); x.session_id = "bad session".into(); invalid.push(x);
        let mut x = lease(1); x.members.swap(1,2); invalid.push(x);
        let mut x = lease(1); x.room_generation = "not-uuid".into(); invalid.push(x);
        let mut x = lease(1); x.room_id = "bad room".into(); invalid.push(x);
        let mut x = lease(1); x.lease_id = "not-uuid".into(); invalid.push(x);
        let mut x = lease(1); x.expires_tick_ms = 100; invalid.push(x);
        let mut x = lease(1); x.expires_tick_ms = 60_101; invalid.push(x);
        let mut x = lease(1); x.rider_id = "wrong".into(); invalid.push(x);
        let mut x = lease(1); x.device_id = id(99); invalid.push(x);
        let mut x = lease(1); x.members.truncate(1); invalid.push(x);
        let mut x = lease(1); x.members = vec![x.members[0].clone(); 21]; invalid.push(x);
        let mut x = lease(1); x.members[1].device_id = id(1); invalid.push(x);
        let mut x = lease(1); x.members[1].participant_id = x.members[0].participant_id.clone(); invalid.push(x);
        let mut x = lease(1); x.members[1].rider_id = "local".into(); invalid.push(x);
        let mut x = lease(1); x.members[1].device_id = "bad".into(); invalid.push(x);
        for lease in invalid {
            let mut gate = VoiceGate::new(Mock::new());
            assert_eq!(gate.begin(lease, binding(), 100), Err(GateError::Invalid));
            assert_eq!(gate.state(), State::Failed);
        }
        for binding in [Binding { pre_playout_hook: 0, ..binding() },
            Binding { pre_playout_hook: 13, ..binding() }] {
            let mut gate = VoiceGate::new(Mock::new());
            assert_eq!(gate.begin(lease(1), binding, 100), Err(GateError::Invalid));
        }
        let mock = Mock::new();
        let mut gate = VoiceGate::new(mock.clone());
        mock.0.lease.set(false);
        assert_eq!(gate.begin(lease(1), binding(), 100), Err(GateError::Denied));
        mock.0.hooks.set(false);
        assert_eq!(gate.begin(lease(1), binding(), 100), Err(GateError::Unavailable));
    }

    #[test]
    fn rekey_reconnect_reject_old_generation_lease_and_epoch() {
        let mut gate = VoiceGate::new(Mock::new());
        let a = live(&mut gate, 1);
        gate.invalidate(a);
        let mut stale = lease(2); stale.room_generation = lease(1).room_generation;
        assert_eq!(gate.begin(stale, binding(), 100), Err(GateError::Invalid));
        let mut stale = lease(2); stale.lease_id = lease(1).lease_id;
        assert_eq!(gate.begin(stale, binding(), 100), Err(GateError::Invalid));
        let mut old = lease(2); old.epoch -= 1;
        assert_eq!(gate.begin(old, binding(), 100), Err(GateError::Invalid));
        // A fresh authority-approved common generation can be used for
        // same-epoch reconnect; a new epoch never reuses old provider proof.
        let b = live(&mut gate, 2);
        gate.invalidate(b);
        let mut next = lease(3); next.epoch += 1;
        let c = gate.begin(next, binding(), 100).unwrap();
        assert!(!gate.may_send(c, binding(), 100));
        guards(&mut gate, c);
        gate.activate(c, binding(), 100).unwrap();
        assert!(gate.may_send(c, binding(), 100));
        gate.invalidate(c);
        assert_eq!(gate.begin(lease(4), binding(), 100), Err(GateError::Invalid));
    }

    #[test]
    fn actual_native_path_must_still_be_current_at_activation_and_every_send() {
        let mock = Mock::new();
        let mut gate = VoiceGate::new(mock.clone());
        let a = start(&mut gate, 1);
        guards(&mut gate, a);
        mock.0.path.set(false);
        assert_eq!(gate.activate(a, binding(), 100), Err(GateError::Denied));
        assert!(!gate.may_send(a, binding(), 100));
        mock.0.path.set(true);
        let b = live(&mut gate, 2);
        assert!(!gate.may_send(b, Binding { sender: 999, ..binding() }, 100));
        assert_eq!(gate.state(), State::Failed);
        let c = live(&mut gate, 3);
        mock.0.path.set(false);
        assert!(!gate.may_send(c, binding(), 101));
        assert_eq!(gate.state(), State::Failed);
    }

    #[test]
    fn capacity_refuses_instead_of_evicting_generation_tombstones() {
        let mut gate = VoiceGate::new(Mock::new());
        for i in 0..MAX_ATTEMPTS {
            let a = start(&mut gate, i as u64);
            gate.invalidate(a);
        }
        assert_eq!(gate.begin(lease(MAX_ATTEMPTS as u64), binding(), 100), Err(GateError::Capacity));
        assert_eq!(gate.begin(lease(0), binding(), 100), Err(GateError::Invalid));
        assert_eq!(gate.state(), State::Failed);
    }
}
