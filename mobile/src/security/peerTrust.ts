/** Device identity pins are not a server directory, MLS epoch, or encryption.
 * The caller must obtain the LOCAL device descriptor from native custody and
 * the comparison digest independently from the other human, not the API. */
export type PeerDevice = Readonly<{ riderId: string; deviceId: string; publicKey: string }>;
export type TrustLease = Readonly<{ account: string; generation: number }>;
export type PeerStatus = 'unverified' | 'verified' | 'revoked' | 'key-changed';
type Pin = { device: PeerDevice; revoked: boolean; retired: string[] };
type Record = { version: 1; local: PeerDevice; pins: Pin[] };
type Dependencies = {
  lease(account: string): TrustLease | null;
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  sha256(text: string): Promise<string>;
};
const account = /^[A-Za-z0-9_-]{1,128}$(?![\s\S])/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$(?![\s\S])/;
const publicKey = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$(?![\s\S])/;
const digest = /^[0-9a-f]{64}$(?![\s\S])/;
const fail = (): never => { throw new Error('Private peer trust unavailable'); };
const MAX_PINS = 128; // Bounded store; capacity failure never evicts a pin.
const MAX_RETIRED = 32;

function device(value: unknown): PeerDevice {
  if (!value || typeof value !== 'object') return fail();
  const { riderId, deviceId, publicKey: key } = value as PeerDevice;
  if (typeof riderId !== 'string' || !account.test(riderId) || typeof deviceId !== 'string' || !uuid.test(deviceId)
    || typeof key !== 'string' || !publicKey.test(key)) return fail();
  return Object.freeze({ riderId, deviceId, publicKey: key });
}
function same(a: PeerDevice, b: PeerDevice) {
  return a.riderId === b.riderId && a.deviceId === b.deviceId && a.publicKey === b.publicKey;
}
function pair(local: PeerDevice, peer: PeerDevice) {
  if (local.riderId === peer.riderId || local.deviceId === peer.deviceId || local.publicKey === peer.publicKey) fail();
  const ordered = local.riderId < peer.riderId ? [local, peer] : [peer, local];
  return JSON.stringify(['rider-comms:peer-safety:v1', ...ordered.map(d => [d.riderId, d.deviceId, d.publicKey])]);
}
function parse(raw: string | null, local: PeerDevice): Record {
  if (raw === null) return { version: 1, local, pins: [] };
  if (raw.length > 100_000) return fail();
  const r = JSON.parse(raw) as Record;
  if (!r || r.version !== 1 || !same(device(r.local), local) || !Array.isArray(r.pins) || r.pins.length > MAX_PINS) return fail();
  const seen = new Set<string>();
  for (const pin of r.pins) {
    if (!pin || typeof pin.revoked !== 'boolean' || !Array.isArray(pin.retired) || pin.retired.length > MAX_RETIRED) return fail();
    pin.device = device(pin.device);
    pair(local, pin.device);
    if (seen.has(pin.device.riderId) || new Set(pin.retired).size !== pin.retired.length
      || pin.retired.some(id => typeof id !== 'string' || !uuid.test(id) || id === pin.device.deviceId)) return fail();
    seen.add(pin.device.riderId);
  }
  return r;
}
function status(pin: Pin | undefined, peer: PeerDevice): PeerStatus {
  if (!pin) return 'unverified';
  if (pin.retired.includes(peer.deviceId) || (pin.revoked && pin.device.deviceId === peer.deviceId)) return 'revoked';
  if (!same(pin.device, peer)) return 'key-changed';
  return 'verified';
}

/** One lifetime owner, with serialized access and exact session lease fencing.
 * A storage write dispatched before logout may complete for its OLD account;
 * its result never becomes authoritative for a new session. */
export function createPeerTrust(deps: Dependencies) {
  let tail = Promise.resolve();
  const deleted = new Set<string>();
  function run<T>(lease: TrustLease, localInput: PeerDevice, peerInput: PeerDevice,
    job: (state: Record, pin: Pin | undefined, peer: PeerDevice, check: () => void, key: string, local: PeerDevice) => Promise<T>): Promise<T> {
    const local = device(localInput);
    const peer = device(peerInput);
    pair(local, peer);
    const check = () => { if (deleted.has(local.riderId) || lease.account !== local.riderId || deps.lease(local.riderId) !== lease) fail(); };
    const key = 'privatePeerTrust.v1.' + local.riderId;
    const result = tail.then(async () => {
      check();
      const state = parse(await deps.get(key), local);
      check();
      const value = await job(state, state.pins.find(p => p.device.riderId === peer.riderId), peer, check, key, local);
      check();
      return value;
    }).catch(() => fail());
    tail = result.then(() => {}, () => {});
    return result;
  }
  async function safety(local: PeerDevice, peer: PeerDevice) {
    const code = await deps.sha256(pair(device(local), device(peer)));
    if (!digest.test(code)) return fail();
    return code;
  }
  return {
    /** Call ONLY after the server confirms account deletion; never on logout.
     * Fence the exact account synchronously and erase behind all pending writes.
     * If deletion fails, try replacing the record with a non-authorizing marker.
     * Cache failure cannot restore access for the remainder of this process. */
    async forgetDeletedAccount(riderId: string): Promise<void> {
      if (typeof riderId !== 'string' || !account.test(riderId)) fail();
      deleted.add(riderId);
      const key = 'privatePeerTrust.v1.' + riderId;
      const result = tail.then(async () => {
        try { await deps.remove(key); }
        catch {
          // Erase the private record if key deletion itself is unavailable.
          try { await deps.set(key, JSON.stringify({ version: 1, deleted: true })); } catch { /* locked storage */ }
          fail();
        }
      });
      tail = result.then(() => {}, () => {});
      return result;
    },
    /** Full 64 lowercase hex characters; UI may group visually but must never
     * accept a shortened prefix. Both independently known endpoints agree. */
    safetyCode: safety,
    async inspect(lease: TrustLease, local: PeerDevice, peer: PeerDevice) {
      return run(lease, local, peer, async (_r, pin, candidate, check, _key, ownedLocal) => {
        const previous = pin ? (await safety(ownedLocal, pin.device)) + (pin.revoked ? ':revoked' : '') : null;
        check();
        return { status: status(pin, candidate), previous };
      });
    },
    /** A caller explicitly compares the FULL independently obtained digest.
     * expectedPrevious is the opaque inspect().previous token, which also binds
     * revocation state. It fences a stale verification screen and makes replacement
     * explicit. A retired/revoked device UUID cannot be restored. */
    async verify(lease: TrustLease, local: PeerDevice, peer: PeerDevice, independentlyComparedCode: string, expectedPrevious: string | null) {
      return run(lease, local, peer, async (r, pin, candidate, check, key, ownedLocal) => {
        if (status(pin, candidate) === 'revoked') fail();
        const previous = pin ? (await safety(ownedLocal, pin.device)) + (pin.revoked ? ':revoked' : '') : null;
        check();
        if (previous !== expectedPrevious || !digest.test(independentlyComparedCode)) fail();
        const code = await safety(ownedLocal, candidate);
        check();
        if (code !== independentlyComparedCode) fail();
        if (pin && same(pin.device, candidate)) return;
        // A UUID is immutable: even explicit comparison cannot legitimize
        // replacement of its registered key. A replacement needs a new UUID.
        if (pin?.device.deviceId === candidate.deviceId) fail();
        if (r.pins.some(other => other !== pin && (other.device.deviceId === candidate.deviceId
          || other.device.publicKey === candidate.publicKey || other.retired.includes(candidate.deviceId)))) fail();
        if (pin) {
          if (pin.retired.length >= MAX_RETIRED) fail();
          pin.retired.push(pin.device.deviceId);
          pin.device = candidate;
          pin.revoked = false;
        } else {
          if (r.pins.length >= MAX_PINS) fail();
          r.pins.push({ device: candidate, revoked: false, retired: [] });
        }
        check();
        await deps.set(key, JSON.stringify(r));
        check();
      });
    },
    /** Explicit revocation of the exact pinned identity. A stale descriptor
     * cannot revoke its replacement; tombstones survive a later rotation. */
    async revoke(lease: TrustLease, local: PeerDevice, peer: PeerDevice) {
      return run(lease, local, peer, async (r, pin, candidate, check, key) => {
        if (!pin || !same(pin.device, candidate)) return fail();
        if (pin.revoked) return;
        pin.revoked = true;
        check();
        await deps.set(key, JSON.stringify(r));
        check();
      });
    },
    /** All participants checked in a single serialized local snapshot. An
     * empty or duplicate roster is not a private multi-device conversation. */
    async requireVerifiedRoster(lease: TrustLease, local: PeerDevice, peers: readonly PeerDevice[]) {
      if (!Array.isArray(peers) || peers.length === 0 || peers.length > MAX_PINS) return Promise.reject(new Error('Private peer trust unavailable'));
      const candidates = peers.map(device);
      return run(lease, local, candidates[0], async (r, _pin, _first, check, _key, ownedLocal) => {
        const seenRiders = new Set<string>(), seenDevices = new Set<string>(), seenKeys = new Set<string>();
        for (const candidate of candidates) {
          pair(ownedLocal, candidate);
          if (seenRiders.has(candidate.riderId) || seenDevices.has(candidate.deviceId) || seenKeys.has(candidate.publicKey)
            || status(r.pins.find(p => p.device.riderId === candidate.riderId), candidate) !== 'verified') fail();
          seenRiders.add(candidate.riderId); seenDevices.add(candidate.deviceId); seenKeys.add(candidate.publicKey);
        }
        check();
        return Object.freeze(candidates);
      });
    },
    /** A snapshot check only. Future MLS must also require current
     * authenticated membership, receipt/epoch authority and native key proof. */
    async requireVerified(lease: TrustLease, local: PeerDevice, peer: PeerDevice) {
      return run(lease, local, peer, async (_r, pin, candidate) => {
        if (status(pin, candidate) !== 'verified') fail();
        return candidate;
      });
    },
  };
}
