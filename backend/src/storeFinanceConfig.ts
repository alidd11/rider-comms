import { createPrivateKey, type KeyObject } from 'node:crypto';

export type AppleFinanceConfig = {
  issuerId: string; keyId: string; key: KeyObject; vendorNumber: string; appId: string; appSku: string;
};
export type GoogleFinanceConfig = { serviceEmail: string; key: KeyObject; bucket: string; packageName: string };
type Config<T> = { state: 'off' | 'invalid' } | { state: 'configured'; settings: T };
type Environment = Record<string, string | undefined>;

const appleVars = ['ASC_FINANCE_ISSUER_ID', 'ASC_FINANCE_KEY_ID', 'ASC_FINANCE_PRIVATE_KEY', 'ASC_VENDOR_NUMBER', 'ASC_FINANCE_APP_ID', 'ASC_FINANCE_APP_SKU'] as const;
const googleVars = ['GOOGLE_PLAY_REPORTS_BUCKET', 'GOOGLE_PLAY_FINANCE_SERVICE_ACCOUNT_JSON'] as const;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const appSkuPattern = /^[\w.-]{1,100}$/;
const packagePattern = /^(?:[A-Za-z][\w]*\.)+[A-Za-z][\w]*$/;
const keyFor = (value: string) => createPrivateKey(value.replace(/\\n/g, '\n').trim());

function apple(env: Environment): Config<AppleFinanceConfig> {
  const [issuerId, keyId, pem, vendorNumber, appId, appSku] = appleVars.map(key => env[key]?.trim() ?? '');
  if (![issuerId, keyId, pem, vendorNumber, appId, appSku].some(Boolean)) return { state: 'off' };
  if (!uuid.test(issuerId) || !/^[A-Z0-9]{10}$/.test(keyId) || !pem || !/^\d{1,18}$/.test(vendorNumber) ||
      !/^\d{1,18}$/.test(appId) || !appSkuPattern.test(appSku)) return { state: 'invalid' };
  try {
    const key = keyFor(pem);
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') return { state: 'invalid' };
    return { state: 'configured', settings: { issuerId, keyId, key, vendorNumber, appId, appSku } };
  } catch {
    return { state: 'invalid' };
  }
}
function google(env: Environment): Config<GoogleFinanceConfig> {
  const [bucket, json] = googleVars.map(key => env[key]?.trim() ?? '');
  if (!bucket && !json) return { state: 'off' };
  const packageName = env.GOOGLE_PLAY_PACKAGE_NAME?.trim() ?? '';
  if (!/^pubsite_prod_rev_\d{1,32}$/.test(bucket) || !json || json.length > 16384 ||
      !packagePattern.test(packageName)) return { state: 'invalid' };
  try {
    const account: unknown = JSON.parse(json);
    if (!account || typeof account !== 'object') return { state: 'invalid' };
    const { client_email: serviceEmail, private_key: pem, type } = account as Record<string, unknown>;
    if (type !== 'service_account' || typeof serviceEmail !== 'string' ||
        !/^[a-z\d][a-z\d._-]*@[a-z\d][a-z\d-]*\.iam\.gserviceaccount\.com$/i.test(serviceEmail) ||
        typeof pem !== 'string') return { state: 'invalid' };
    const key = keyFor(pem);
    if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) return { state: 'invalid' };
    return { state: 'configured', settings: { serviceEmail, key, bucket, packageName } };
  } catch {
    return { state: 'invalid' };
  }
}

// No network calls. Report state only; never serialize settings or raw errors.
export function readStoreFinanceConfig(env: Environment) {
  return { apple: apple(env), google: google(env) };
}
