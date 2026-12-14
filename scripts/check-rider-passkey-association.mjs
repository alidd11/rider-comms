import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const appIdSuffix = '.com.ridercomms.app';
const host = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Offline preflight only: these files are not proof of an on-device association or origin. */
export function checkRiderPasskeyAssociation({ rpId, expectedOrigin, signedEntitlements, aasa }) {
  if (typeof rpId !== 'string' || !host.test(rpId) || rpId === 'staff.btslabs.co.uk') {
    throw new Error('Expected an explicit consumer relying-party hostname, separate from Staff.');
  }
  if (expectedOrigin !== `https://${rpId}`) throw new Error('The expected origin must match the exact HTTPS relying party.');
  const appId = signedEntitlements?.['application-identifier'];
  if (typeof appId !== 'string' || !/^[A-Z0-9]{10}$/.test(appId.slice(0, 10)) || appId.slice(10) !== appIdSuffix) {
    throw new Error('Expected the signed Rider Comms iOS application identifier.');
  }
  const domains = signedEntitlements?.['com.apple.developer.associated-domains'];
  if (!Array.isArray(domains) || !domains.includes(`webcredentials:${rpId}`)) {
    throw new Error('Signed entitlements must include the exact webcredentials relying party without a developer-mode suffix.');
  }
  if (!Array.isArray(aasa?.webcredentials?.apps) || !aasa.webcredentials.apps.includes(appId)) {
    throw new Error('AASA webcredentials must include the exact application identifier from the signed app.');
  }
  return { ok: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [rpId, expectedOrigin, entitlementPath, aasaPath, ...extra] = process.argv.slice(2);
    if (!rpId || !expectedOrigin || !entitlementPath || !aasaPath || extra.length) {
      throw new Error('Usage: node scripts/check-rider-passkey-association.mjs <rp-host> <https-origin> <signed-entitlements.json> <aasa.json>');
    }
    const [signedEntitlements, aasa] = await Promise.all(
      [entitlementPath, aasaPath].map(path => readFile(path, 'utf8').then(JSON.parse)),
    );
    checkRiderPasskeyAssociation({ rpId, expectedOrigin, signedEntitlements, aasa });
    console.log('Local Rider Comms passkey association contract passed. No device, hosting or native-origin proof performed.');
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid JSON in the supplied evidence.' : error.message);
    process.exitCode = 1;
  }
}
