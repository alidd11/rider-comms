import type { RiderCommsClient } from '../api/client.ts';
import type { NativePrivateDevice } from './nativePrivateDevice.ts';
import { PRIVATE_DEVICE_BOOTSTRAP_PROTOCOL } from './privateDeviceContract.ts';

type Client = Pick<RiderCommsClient, 'listPrivateDevices' | 'beginPrivateDeviceEnrollment'
  | 'completePrivateDeviceEnrollment' | 'revokePrivateDevice'>;
export type PrivateDeviceInfo = { id: string; createdAt: string; revokedAt: string | null };

/** The owning session must replace the opaque generation on every login,
 * logout or account/token switch, even if the rider later switches back. */
export type PrivateDeviceScope = {
  riderId: string;
  client: Client;
  generation: object;
};
const validAccount = /^[A-Za-z0-9_-]{1,128}$(?![\s\S])/;
const bytes32 = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$(?![\s\S])/;
const bytes64 = /^[A-Za-z0-9_-]{85}[AQgw]$(?![\s\S])/;
const validId = (value: unknown): value is string => typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$(?![\s\S])/.test(value);
const validDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$(?![\s\S])/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const unavailable = () => new Error('Private device identity is unavailable.');

/** Explicitly invoked staging client. No automatic key creation, retries,
 * account switching, or production enablement. An already-dispatched request
 * cannot be undone; stale responses never become current state. */
export function createPrivateDeviceEnrollment(getScope: () => PrivateDeviceScope | null, native: NativePrivateDevice) {
  let committing = false;
  function snapshot(signal: AbortSignal): PrivateDeviceScope {
    const scope = getScope();
    if (!scope || signal.aborted || !validAccount.test(scope.riderId)) throw unavailable();
    return { ...scope };
  }
  function assertCurrent(scope: PrivateDeviceScope, signal: AbortSignal) {
    const current = getScope();
    if (signal.aborted || !current || current.riderId !== scope.riderId || current.client !== scope.client
      || current.generation !== scope.generation) throw unavailable();
  }
  return {
    async list(signal: AbortSignal): Promise<PrivateDeviceInfo[]> {
      const scope = snapshot(signal);
      try {
        const reply = await scope.client.listPrivateDevices(signal);
        assertCurrent(scope, signal);
        if (!Array.isArray(reply?.devices) || reply.devices.length > 1) throw unavailable();
        return reply.devices.map(device => {
          if (!device || !validId(device.id) || !validDate(device.createdAt)
            || (device.revokedAt !== null && (!validDate(device.revokedAt) || device.revokedAt < device.createdAt))) throw unavailable();
          return { id: device.id, createdAt: device.createdAt, revokedAt: device.revokedAt };
        });
      } catch { throw unavailable(); }
    },
    async enrol(signal: AbortSignal): Promise<{ id: string }> {
      const scope = snapshot(signal);
      if (committing || !native.available()) throw unavailable();
      committing = true;
      try {
        const challenge = await scope.client.beginPrivateDeviceEnrollment(signal);
        assertCurrent(scope, signal);
        if (!challenge || challenge.riderId !== scope.riderId || challenge.protocol !== PRIVATE_DEVICE_BOOTSTRAP_PROTOCOL
          || typeof challenge.challenge !== 'string' || !bytes32.test(challenge.challenge)) throw unavailable();
        // A key can only be prepared after this explicit call receives a
        // correctly scoped server challenge. No plaintext or raw private key.
        const key = await native.prepareBootstrapKey(scope.riderId);
        assertCurrent(scope, signal);
        if (typeof key !== 'string' || !bytes32.test(key)) throw unavailable();
        const proof = await native.signBootstrapChallenge(scope.riderId, challenge, key);
        assertCurrent(scope, signal);
        if (!proof || proof.publicKey !== key || typeof proof.signature !== 'string' || !bytes64.test(proof.signature)) throw unavailable();
        const result = await scope.client.completePrivateDeviceEnrollment({ publicKey: key, signature: proof.signature }, signal);
        assertCurrent(scope, signal);
        if (!result || !validId(result.id)) throw unavailable();
        return { id: result.id };
      } catch { throw unavailable(); }
      finally { committing = false; }
    },
    async revoke(id: string, signal: AbortSignal): Promise<void> {
      const scope = snapshot(signal);
      if (committing || !validId(id)) throw unavailable();
      committing = true;
      try {
        const result = await scope.client.revokePrivateDevice(id, signal);
        assertCurrent(scope, signal);
        if (result?.revoked !== true) throw unavailable();
        // Do not delete the device key: history/recovery lifecycle not yet defined.
      } catch { throw unavailable(); }
      finally { committing = false; }
    },
  };
}
