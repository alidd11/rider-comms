/** Account-scoped local storage; the injected provider must implement native AEAD
 * and device-only secret storage. This is encryption at rest, not E2EE. */
export interface PrivateCacheStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}
export interface PrivateCacheSecrets {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}
export interface PrivateCacheCrypto {
  generateKey(): Promise<string>;
  seal(plaintext: string, key: string, aad: string): Promise<string>;
  open(ciphertext: string, key: string, aad: string): Promise<string>;
  randomId(): Promise<string>;
}
export interface PrivateCacheLease { readonly account: string; readonly generation: number }
export interface PrivateCacheDependencies {
  storage: PrivateCacheStorage; secret: PrivateCacheSecrets; crypto: PrivateCacheCrypto;
}
const PREFIX = 'vault:1:';
const validId = (value: string) => /^[A-Za-z0-9_-]{1,128}$/.test(value);
const reject = (): never => { throw new Error('Private cache unavailable'); };

export function createPrivateCacheVault({ storage, secret, crypto }: PrivateCacheDependencies, namespace: string) {
  if (!validId(namespace)) reject();
  let active: PrivateCacheLease | null = null;
  let generation = 0;
  const deleted = new Set<string>();
  let tail = Promise.resolve();
  let installation: string | null = null;
  const installRecord = `privateCache.install.${namespace}`;
  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = tail.then(job);
    tail = result.then(() => {}, () => {});
    return result;
  }
  function activate(account: string): PrivateCacheLease {
    if (!validId(account) || deleted.has(account)) reject();
    active = Object.freeze({ account, generation: ++generation });
    return active;
  }
  function deactivate(lease: PrivateCacheLease | null) { if (active === lease) active = null; }
  function lease(account: string): PrivateCacheLease | null { return active?.account === account ? active : null; }
  function current(l: PrivateCacheLease | null): PrivateCacheLease {
    if (!l || active !== l || deleted.has(l.account)) return reject();
    return l;
  }
  function record(l: PrivateCacheLease | null, recordKey: string): PrivateCacheLease {
    const valid = current(l);
    // Callers retain their established account-suffixed paths; no arbitrary other-account key.
    if (recordKey.length > 512 || !['.', ':', '/'].some(sep => recordKey.endsWith(sep + valid.account))) reject();
    return valid;
  }
  async function install(): Promise<string> {
    if (!installation) {
      const existing = await storage.getItem(installRecord);
      if (existing !== null) {
        if (!validId(existing)) reject();
        installation = existing;
      } else {
        const id = await crypto.randomId();
        if (!validId(id)) reject();
        await storage.setItem(installRecord, id);
        installation = id;
      }
    }
    return installation;
  }
  function keyName(id: string, account: string) { return `privateCache.${namespace}.${id}.${account}`; }
  function migrationName(id: string, account: string, recordKey: string) {
    // SecureStore names cannot contain slash/@. Encode exact UTF-16 key name.
    const encoded = Array.from({ length: recordKey.length }, (_, i) => recordKey.charCodeAt(i).toString(16).padStart(4, '0')).join('');
    return `${keyName(id, account)}.record.${encoded}`;
  }
  async function migrated(l: PrivateCacheLease, recordKey: string): Promise<boolean> {
    const id = await install();
    current(l);
    const marker = await secret.get(migrationName(id, l.account, recordKey));
    current(l);
    if (marker !== null && marker !== '1') reject();
    return marker === '1';
  }
  async function markMigrated(l: PrivateCacheLease, recordKey: string, id: string) {
    // Marker precedes ciphertext commit: failure between these two operations
    // blocks the still-plaintext record rather than allowing a downgrade.
    const name = migrationName(id, l.account, recordKey);
    if (!await migrated(l, recordKey)) await secret.set(name, '1');
    current(l);
  }
  async function key(l: PrivateCacheLease, create: boolean): Promise<{ key: string; id: string }> {
    const id = await install();
    current(l);
    const name = keyName(id, l.account);
    let value = await secret.get(name);
    current(l);
    if (value === null) {
      if (!create || await storage.getItem(name + '.created') !== null) return reject(); // Never rotate a lost key to conceal failed decryption.
      value = await crypto.generateKey();
      current(l);
      await secret.set(name, value);
      current(l);
      await storage.setItem(name + '.created', '1');
      current(l);
    }
    if (!/^[a-f0-9]{64}$/.test(value)) reject();
    if (await storage.getItem(name + '.created') === null) { current(l); await storage.setItem(name + '.created', '1'); }
    current(l);
    return { key: value, id };
  }
  function aad(id: string, l: PrivateCacheLease, recordKey: string) {
    return JSON.stringify(['private-cache', 1, namespace, id, l.account, recordKey]);
  }
  async function encode(l: PrivateCacheLease, recordKey: string, value: string, mayCreate: boolean): Promise<void> {
    if (value.length > 1_000_000) reject();
    const material = await key(l, mayCreate);
    const encrypted = await crypto.seal(value, material.key, aad(material.id, l, recordKey));
    current(l);
    if (!encrypted || encrypted.length > 6_000_000) reject();
    await markMigrated(l, recordKey, material.id);
    await storage.setItem(recordKey, PREFIX + encrypted);
    current(l);
  }
  async function decode(l: PrivateCacheLease, recordKey: string): Promise<string | null> {
    const raw = await storage.getItem(recordKey);
    current(l);
    if (raw === null) return null;
    if (raw.startsWith(PREFIX)) {
      if (raw.length > 6_000_000) reject();
      const material = await key(l, false);
      const value = await crypto.open(raw.slice(PREFIX.length), material.key, aad(material.id, l, recordKey));
      current(l);
      await markMigrated(l, recordKey, material.id);
      return value;
    }
    // Only an actual legacy JSON record may migrate. Unknown vault formats
    // and malformed data must never be interpreted as empty history.
    if (raw.startsWith('vault:') || raw.length > 1_000_000 || await migrated(l, recordKey)) reject();
    try { JSON.parse(raw); } catch { reject(); }
    await encode(l, recordKey, raw, true); // Original overwritten only after sealing succeeds.
    return raw;
  }
  function read(l: PrivateCacheLease | null, recordKey: string): Promise<string | null> {
    return enqueue(() => decode(record(l, recordKey), recordKey));
  }
  function update(l: PrivateCacheLease | null, recordKey: string, mutator: (value: string | null) => string | null): Promise<string | null> {
    return enqueue(async () => {
      const valid = record(l, recordKey);
      const existing = await decode(valid, recordKey);
      const next = mutator(existing);
      current(valid);
      if (next !== existing) {
        if (next === null) { await storage.removeItem(recordKey); current(valid); }
        else await encode(valid, recordKey, next, existing === null);
      }
      return next;
    });
  }
  function write(l: PrivateCacheLease | null, recordKey: string, value: string): Promise<void> {
    return update(l, recordKey, () => value).then(() => {});
  }
  function remove(l: PrivateCacheLease | null, recordKey: string): Promise<void> {
    return enqueue(async () => { const valid = record(l, recordKey); await storage.removeItem(recordKey); current(valid); });
  }
  function forget(account: string, recordKeys: readonly string[]): Promise<void> {
    if (!validId(account) || recordKeys.some(k => !['.', ':', '/'].some(sep => k.endsWith(sep + account)))) return Promise.reject(new Error('Private cache unavailable'));
    deleted.add(account);
    if (active?.account === account) active = null;
    return enqueue(async () => {
      // Key deletion first, so ciphertext left by a failed disk deletion cannot open.
      const id = await install();
      let failure = false;
      try { await secret.remove(keyName(id, account)); } catch { failure = true; }
      for (const key of recordKeys) {
        try { await storage.removeItem(key); } catch { failure = true; }
        // Preserve the protected migration marker if deletion failed.
        if (!failure) { try { await secret.remove(migrationName(id, account, key)); } catch { failure = true; } }
      }
      if (failure) reject();
    });
  }
  return { activate, deactivate, lease, read, write, update, remove, forget };
}
