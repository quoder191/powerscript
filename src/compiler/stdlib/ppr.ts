/**
 * PowerScript Private Realms (PPR) Runtime Vault, Capability Guard & Cryptographic Ops
 *
 * Shared between:
 *  - Compiled EasyJS prelude (`PPR_STDLIB_SOURCE`)
 *  - ASTInterpreter (`createPprRuntime()`)
 *
 * Pure synchronous SHA-256 / HMAC-SHA256 / authenticated stream cipher ensure
 * identical behavior in synchronous VM execution, async execution, and interpreter.
 */

export interface PprRuntimeInstance {
  createRealm(
    name: string,
    capabilities?: string[],
    allowedOrigins?: string[] | null
  ): { realmName: string; grantToken: object };
  destroyRealm(realmOrToken: string | { realmName: string; grantToken: object }): void;
  createSecret(
    rawValue: unknown,
    realmOrToken?: string | { realmName: string; grantToken: object },
    label?: string
  ): object;
  isSecret(val: unknown): boolean;
  isSecretClassInstance(val: unknown): boolean;
  registerSecretClassInstance(instance: object): void;
  assertNotSecret(val: unknown, operationName: string): void;
  scrubText(text: string): string;
  revealForAuthorizedOp(
    handle: unknown,
    requiredCaps: string[],
    targetOrigin?: string | null,
    callerGrantToken?: object | null
  ): string;
  hmac(handle: unknown, data: unknown, callerGrantToken?: object | null): string;
  signWithSecret(handle: unknown, payload: unknown, callerGrantToken?: object | null): string;
  verifyWithSecret(
    handle: unknown,
    payload: unknown,
    signature: unknown,
    callerGrantToken?: object | null
  ): boolean;
  encrypt(handle: unknown, plaintext: unknown, callerGrantToken?: object | null): string;
  decrypt(handle: unknown, ciphertext: unknown, callerGrantToken?: object | null): string;
  createToken(
    handle: unknown,
    claims?: Record<string, unknown>,
    callerGrantToken?: object | null
  ): string;
  verifyToken(
    handle: unknown,
    token: unknown,
    callerGrantToken?: object | null
  ): Record<string, unknown> | null;
  initClassSecrets(
    vaultMap: WeakMap<object, Record<string, object>>,
    instance: object,
    entries: Record<string, { value: unknown; realm?: string | { realmName: string; grantToken: object } }>
  ): void;
  getClassField(
    vaultMap: WeakMap<object, Record<string, object>>,
    instance: object,
    fieldName: string
  ): object;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function utf8ToBytes(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

function bytesToUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(bin)
      : Buffer.from(bin, 'binary').toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64u: string): Uint8Array {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64u.length + 3) % 4);
  const bin =
    typeof atob === 'function'
      ? atob(b64)
      : Buffer.from(b64, 'base64').toString('binary');
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function sha256Bytes(msg: Uint8Array): Uint8Array {
  const bitLen = msg.length * 8;
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg, 0);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e;
      e = (d + temp1) >>> 0;
      d = c; c = b; b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false); outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false); outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false); outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false); outView.setUint32(28, h7, false);
  return out;
}

function hmacSha256Bytes(keyBytes: Uint8Array, msgBytes: Uint8Array): Uint8Array {
  const blockSize = 64;
  let k = keyBytes;
  if (k.length > blockSize) {
    k = sha256Bytes(k);
  }
  const ipad = new Uint8Array(blockSize + msgBytes.length);
  const opad = new Uint8Array(blockSize + 32);
  for (let i = 0; i < blockSize; i++) {
    const kb = i < k.length ? k[i] : 0;
    ipad[i] = kb ^ 0x36;
    opad[i] = kb ^ 0x5c;
  }
  ipad.set(msgBytes, blockSize);
  const inner = sha256Bytes(ipad);
  opad.set(inner, blockSize);
  return sha256Bytes(opad);
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function randomNonceBytes(len = 16): Uint8Array {
  const buf = new Uint8Array(len);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(buf);
    return buf;
  }
  for (let i = 0; i < len; i++) {
    buf[i] = Math.floor(Math.random() * 256);
  }
  return buf;
}

function deriveKeystream(keyBytes: Uint8Array, nonce: Uint8Array, length: number): Uint8Array {
  const out = new Uint8Array(length);
  let offset = 0;
  let counter = 0;
  while (offset < length) {
    const ctrBytes = new Uint8Array(nonce.length + 4);
    ctrBytes.set(nonce, 0);
    new DataView(ctrBytes.buffer).setUint32(nonce.length, counter++, false);
    const block = hmacSha256Bytes(keyBytes, ctrBytes);
    const take = Math.min(block.length, length - offset);
    out.set(block.subarray(0, take), offset);
    offset += take;
  }
  return out;
}

interface SecretRecord {
  value: string;
  realmName: string;
  label: string;
  destroyed: boolean;
}

interface RealmState {
  name: string;
  capabilities: Set<string>;
  allowedOrigins: string[] | null;
  grantToken: object;
  destroyed: boolean;
  handles: Set<object>;
}

const ALL_CAPS = ['auth', 'encrypt', 'sign', 'network'];

export function createPprRuntime(ProxyCtor?: ProxyConstructor | null): PprRuntimeInstance {
  const proxyImpl = ProxyCtor ?? (typeof Proxy === 'function' ? Proxy : null);
  const records = new WeakMap<object, SecretRecord>();
  const secretInstances = new WeakSet<object>();
  const realms = new Map<string, RealmState>();
  const trackedValues = new Set<string>();

  const ensureRealm = (
    name: string,
    capabilities?: string[],
    allowedOrigins?: string[] | null
  ): RealmState => {
    const existing = realms.get(name);
    if (existing && !existing.destroyed) return existing;
    const state: RealmState = {
      name,
      capabilities: new Set(capabilities && capabilities.length > 0 ? capabilities : ALL_CAPS),
      allowedOrigins: allowedOrigins && allowedOrigins.length > 0 ? [...allowedOrigins] : null,
      grantToken: Object.freeze({}),
      destroyed: false,
      handles: new Set(),
    };
    realms.set(name, state);
    return state;
  };

  ensureRealm('__app__', ALL_CAPS, null);

  const resolveRealmState = (
    realmOrToken?: string | { realmName: string; grantToken: object }
  ): RealmState => {
    if (!realmOrToken) return ensureRealm('__app__', ALL_CAPS, null);
    if (typeof realmOrToken === 'string') {
      const st = realms.get(realmOrToken);
      if (!st) {
        if (realmOrToken === '__app__') return ensureRealm('__app__', ALL_CAPS, null);
        throw new Error(`SecurityError: Unknown private realm '${realmOrToken}'.`);
      }
      if (st.destroyed) {
        throw new Error(`SecurityError: Private realm '${realmOrToken}' has been destroyed.`);
      }
      return st;
    }
    const st = realms.get(realmOrToken.realmName);
    if (!st || st.grantToken !== realmOrToken.grantToken) {
      throw new Error(`SecurityError: Invalid or forged capability grant for realm '${realmOrToken.realmName}'.`);
    }
    if (st.destroyed) {
      throw new Error(`SecurityError: Private realm '${realmOrToken.realmName}' has been destroyed.`);
    }
    return st;
  };

  const makeHandle = (record: SecretRecord): object => {
    const target = Object.freeze(Object.create(null)) as object;
    if (!proxyImpl) {
      records.set(target, record);
      return target;
    }
    const handle = new proxyImpl(target, {
      get(_t, prop) {
        if (prop === 'then') return undefined;
        throw new Error('SecurityError: Direct property inspection or method access on a protected secret is forbidden.');
      },
      set() {
        throw new Error('SecurityError: Protected secret values are permanently immutable.');
      },
      defineProperty() {
        throw new Error('SecurityError: Protected secret values are permanently immutable.');
      },
      deleteProperty() {
        throw new Error('SecurityError: Protected secret values cannot be deleted.');
      },
      has() {
        throw new Error('SecurityError: Protected secret values cannot be inspected.');
      },
      ownKeys() {
        throw new Error('SecurityError: Protected secret values cannot be enumerated or serialized.');
      },
      getOwnPropertyDescriptor() {
        throw new Error('SecurityError: Protected secret values cannot be inspected.');
      },
      getPrototypeOf() {
        return null;
      },
      setPrototypeOf() {
        throw new Error('SecurityError: Protected secret values are permanently immutable.');
      },
    });
    records.set(handle, record);
    return handle;
  };

  const isSecret = (val: unknown): boolean => {
    return val !== null && typeof val === 'object' && records.has(val);
  };

  const isSecretClassInstance = (val: unknown): boolean => {
    return val !== null && typeof val === 'object' && secretInstances.has(val);
  };

  const registerSecretClassInstance = (instance: object): void => {
    if (instance && typeof instance === 'object') {
      secretInstances.add(instance);
    }
  };

  const assertNotSecret = (val: unknown, operationName: string, seen = new WeakSet<object>()): void => {
    if (val === null || typeof val !== 'object') return;
    if (records.has(val)) {
      throw new Error(`SecurityError: Secret values cannot be exposed via '${operationName}'.`);
    }
    if (secretInstances.has(val)) {
      throw new Error(`SecurityError: Secret class instances cannot be exposed via '${operationName}'.`);
    }
    if (seen.has(val)) return;
    seen.add(val);
    if (Array.isArray(val)) {
      for (const item of val) assertNotSecret(item, operationName, seen);
      return;
    }
    if (val instanceof Set || val instanceof Map) {
      for (const item of val.values()) assertNotSecret(item, operationName, seen);
      return;
    }
    for (const k of Object.keys(val)) {
      assertNotSecret((val as Record<string, unknown>)[k], operationName, seen);
    }
  };

  const scrubText = (text: string): string => {
    let out = String(text ?? '');
    for (const secretStr of trackedValues) {
      if (secretStr.length >= 4 && out.includes(secretStr)) {
        out = out.split(secretStr).join('<secret [protected]>');
      }
    }
    return out;
  };

  const createSecret = (
    rawValue: unknown,
    realmOrToken?: string | { realmName: string; grantToken: object },
    label = 'secret'
  ): object => {
    if (isSecret(rawValue)) {
      throw new Error('SecurityError: Secret values cannot be copied or aliased.');
    }
    assertNotSecret(rawValue, 'secret initialization');
    const realm = resolveRealmState(realmOrToken);
    const valStr = rawValue === null || rawValue === undefined ? '' : String(rawValue);
    if (valStr.length >= 4) {
      trackedValues.add(valStr);
    }
    const rec: SecretRecord = {
      value: valStr,
      realmName: realm.name,
      label,
      destroyed: false,
    };
    const handle = makeHandle(rec);
    realm.handles.add(handle);
    return handle;
  };

  const revealForAuthorizedOp = (
    handle: unknown,
    requiredCaps: string[],
    targetOrigin?: string | null,
    callerGrantToken?: object | null
  ): string => {
    if (handle === null || typeof handle !== 'object' || !records.has(handle)) {
      throw new Error('SecurityError: Authorized operation requires a valid protected secret handle.');
    }
    const rec = records.get(handle)!;
    if (rec.destroyed) {
      throw new Error(`SecurityError: Secret '${rec.label}' has been destroyed.`);
    }
    const realm = realms.get(rec.realmName);
    if (!realm || realm.destroyed) {
      throw new Error(`SecurityError: Secret '${rec.label}' belongs to a destroyed realm.`);
    }
    if (callerGrantToken && callerGrantToken !== realm.grantToken) {
      throw new Error(`SecurityError: Cross-realm secret access denied for realm '${rec.realmName}'.`);
    }
    const hasCap = requiredCaps.some((cap) => realm.capabilities.has(cap));
    if (!hasCap) {
      throw new Error(
        `SecurityError: Realm '${realm.name}' does not have capability [${requiredCaps.join(' | ')}].`
      );
    }
    if (targetOrigin && realm.allowedOrigins && realm.allowedOrigins.length > 0) {
      let targetUrl: URL;
      try {
        targetUrl = new URL(targetOrigin);
      } catch {
        throw new Error(`SecurityError: Invalid target URL '${targetOrigin}'.`);
      }
      const okOrigin = realm.allowedOrigins.some((allowed) => {
        const clean = allowed.trim().toLowerCase().replace(/\/+$/, '');
        if (!clean) return false;
        try {
          return new URL(clean).origin.toLowerCase() === targetUrl.origin.toLowerCase();
        } catch {
          return targetUrl.hostname.toLowerCase() === clean;
        }
      });
      if (!okOrigin) {
        throw new Error(
          `SecurityError: Realm '${realm.name}' is not authorized to transmit secret to '${targetUrl.origin}'.`
        );
      }
    }
    return rec.value;
  };

  return {
    createRealm(name: string, capabilities?: string[], allowedOrigins?: string[] | null) {
      const st = ensureRealm(name, capabilities, allowedOrigins);
      return { realmName: st.name, grantToken: st.grantToken };
    },
    destroyRealm(realmOrToken) {
      const name = typeof realmOrToken === 'string' ? realmOrToken : realmOrToken.realmName;
      const st = realms.get(name);
      if (!st) return;
      if (typeof realmOrToken === 'object' && realmOrToken.grantToken !== st.grantToken) {
        throw new Error(`SecurityError: Invalid realm grant token for '${name}'.`);
      }
      st.destroyed = true;
      for (const h of st.handles) {
        const rec = records.get(h);
        if (rec) {
          rec.value = '';
          rec.destroyed = true;
        }
      }
      st.handles.clear();
    },
    createSecret,
    isSecret,
    isSecretClassInstance,
    registerSecretClassInstance,
    assertNotSecret,
    scrubText,
    revealForAuthorizedOp,
    hmac(handle, data, callerGrantToken) {
      assertNotSecret(data, 'crypto.hmac payload');
      const secret = revealForAuthorizedOp(handle, ['sign', 'auth'], null, callerGrantToken);
      const mac = hmacSha256Bytes(utf8ToBytes(secret), utf8ToBytes(String(data ?? '')));
      return bytesToHex(mac);
    },
    signWithSecret(handle, payload, callerGrantToken) {
      assertNotSecret(payload, 'crypto.signWithSecret payload');
      const secret = revealForAuthorizedOp(handle, ['sign'], null, callerGrantToken);
      const mac = hmacSha256Bytes(utf8ToBytes(secret), utf8ToBytes(String(payload ?? '')));
      return bytesToBase64Url(mac);
    },
    verifyWithSecret(handle, payload, signature, callerGrantToken) {
      assertNotSecret(payload, 'crypto.verifyWithSecret payload');
      assertNotSecret(signature, 'crypto.verifyWithSecret signature');
      const secret = revealForAuthorizedOp(handle, ['sign'], null, callerGrantToken);
      const expected = hmacSha256Bytes(utf8ToBytes(secret), utf8ToBytes(String(payload ?? '')));
      try {
        const provided = base64UrlToBytes(String(signature ?? ''));
        return constantTimeEqual(expected, provided);
      } catch {
        return false;
      }
    },
    encrypt(handle, plaintext, callerGrantToken) {
      assertNotSecret(plaintext, 'crypto.encrypt plaintext');
      const secret = revealForAuthorizedOp(handle, ['encrypt'], null, callerGrantToken);
      const key = sha256Bytes(utf8ToBytes('ppr-enc:' + secret));
      const macKey = sha256Bytes(utf8ToBytes('ppr-mac:' + secret));
      const nonce = randomNonceBytes(16);
      const plainBytes = utf8ToBytes(String(plaintext ?? ''));
      const stream = deriveKeystream(key, nonce, plainBytes.length);
      const cipher = new Uint8Array(plainBytes.length);
      for (let i = 0; i < plainBytes.length; i++) {
        cipher[i] = plainBytes[i] ^ stream[i];
      }
      const authInput = new Uint8Array(nonce.length + cipher.length);
      authInput.set(nonce, 0);
      authInput.set(cipher, nonce.length);
      const tag = hmacSha256Bytes(macKey, authInput);
      return `ppr1.${bytesToBase64Url(nonce)}.${bytesToBase64Url(cipher)}.${bytesToBase64Url(tag)}`;
    },
    decrypt(handle, ciphertext, callerGrantToken) {
      assertNotSecret(ciphertext, 'crypto.decrypt ciphertext');
      const secret = revealForAuthorizedOp(handle, ['encrypt'], null, callerGrantToken);
      const parts = String(ciphertext ?? '').split('.');
      if (parts.length !== 4 || parts[0] !== 'ppr1') {
        throw new Error('CryptoError: Invalid PPR ciphertext envelope.');
      }
      const nonce = base64UrlToBytes(parts[1]);
      const cipher = base64UrlToBytes(parts[2]);
      const tag = base64UrlToBytes(parts[3]);
      const key = sha256Bytes(utf8ToBytes('ppr-enc:' + secret));
      const macKey = sha256Bytes(utf8ToBytes('ppr-mac:' + secret));
      const authInput = new Uint8Array(nonce.length + cipher.length);
      authInput.set(nonce, 0);
      authInput.set(cipher, nonce.length);
      const expectedTag = hmacSha256Bytes(macKey, authInput);
      if (!constantTimeEqual(expectedTag, tag)) {
        throw new Error('CryptoError: Ciphertext authentication tag verification failed.');
      }
      const stream = deriveKeystream(key, nonce, cipher.length);
      const plain = new Uint8Array(cipher.length);
      for (let i = 0; i < cipher.length; i++) {
        plain[i] = cipher[i] ^ stream[i];
      }
      return bytesToUtf8(plain);
    },
    createToken(handle, claims = {}, callerGrantToken) {
      assertNotSecret(claims, 'auth.createToken claims');
      const secret = revealForAuthorizedOp(handle, ['auth'], null, callerGrantToken);
      const headerB64 = bytesToBase64Url(utf8ToBytes(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
      const payloadObj =
        claims && typeof claims === 'object' ? { ...claims } : { value: claims };
      const payloadB64 = bytesToBase64Url(utf8ToBytes(JSON.stringify(payloadObj)));
      const signingInput = `${headerB64}.${payloadB64}`;
      const sig = hmacSha256Bytes(utf8ToBytes(secret), utf8ToBytes(signingInput));
      return `${signingInput}.${bytesToBase64Url(sig)}`;
    },
    verifyToken(handle, token, callerGrantToken) {
      assertNotSecret(token, 'auth.verifyToken token');
      const secret = revealForAuthorizedOp(handle, ['auth'], null, callerGrantToken);
      const parts = String(token ?? '').split('.');
      if (parts.length !== 3) return null;
      const signingInput = `${parts[0]}.${parts[1]}`;
      const expected = hmacSha256Bytes(utf8ToBytes(secret), utf8ToBytes(signingInput));
      try {
        const provided = base64UrlToBytes(parts[2]);
        if (!constantTimeEqual(expected, provided)) return null;
        return JSON.parse(bytesToUtf8(base64UrlToBytes(parts[1]))) as Record<string, unknown>;
      } catch {
        return null;
      }
    },
    initClassSecrets(vaultMap, instance, entries) {
      secretInstances.add(instance);
      const box = Object.create(null) as Record<string, object>;
      for (const [k, spec] of Object.entries(entries)) {
        box[k] = createSecret(spec.value, spec.realm, k);
      }
      vaultMap.set(instance, Object.freeze(box));
    },
    getClassField(vaultMap, instance, fieldName) {
      const box = vaultMap.get(instance);
      if (!box || !(fieldName in box)) {
        throw new Error(`SecurityError: Secret class field '${fieldName}' is inaccessible.`);
      }
      return box[fieldName];
    },
  };
}

/**
 * Self-contained JS runtime string embedded inside `__ejs` closure in stdlib prelude.
 */
export const PPR_STDLIB_SOURCE = `
  const pprEngine = (() => {
    const SHA256_K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    const utf8ToBytes = (s) => new TextEncoder().encode(String(s));
    const bytesToUtf8 = (b) => new TextDecoder().decode(b);
    const bytesToHex = (b) => {
      let out = "";
      for (let i = 0; i < b.length; i++) out += b[i].toString(16).padStart(2, "0");
      return out;
    };
    const bytesToBase64Url = (b) => {
      let bin = "";
      for (let i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
      return btoa(bin).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
    };
    const base64UrlToBytes = (b64u) => {
      const b64 = String(b64u).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(b64u).length + 3) % 4);
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    };
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    const sha256Bytes = (msg) => {
      const bitLen = msg.length * 8;
      const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
      const padded = new Uint8Array(paddedLen);
      padded.set(msg, 0);
      padded[msg.length] = 0x80;
      const view = new DataView(padded.buffer);
      view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
      view.setUint32(paddedLen - 4, bitLen >>> 0, false);
      let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
      let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
      const w = new Uint32Array(64);
      for (let offset = 0; offset < paddedLen; offset += 64) {
        for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
        for (let i = 16; i < 64; i++) {
          const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
          const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
          w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
        }
        let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
        for (let i = 0; i < 64; i++) {
          const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
          const ch = (e & f) ^ (~e & g);
          const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
          const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
          const maj = (a & b) ^ (a & c) ^ (b & c);
          const temp2 = (S0 + maj) >>> 0;
          h = g; g = f; f = e; e = (d + temp1) >>> 0; d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
        }
        h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
        h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
      }
      const out = new Uint8Array(32);
      const ov = new DataView(out.buffer);
      ov.setUint32(0, h0, false); ov.setUint32(4, h1, false); ov.setUint32(8, h2, false); ov.setUint32(12, h3, false);
      ov.setUint32(16, h4, false); ov.setUint32(20, h5, false); ov.setUint32(24, h6, false); ov.setUint32(28, h7, false);
      return out;
    };
    const hmacSha256Bytes = (keyBytes, msgBytes) => {
      const bs = 64;
      let k = keyBytes.length > bs ? sha256Bytes(keyBytes) : keyBytes;
      const ipad = new Uint8Array(bs + msgBytes.length);
      const opad = new Uint8Array(bs + 32);
      for (let i = 0; i < bs; i++) {
        const kb = i < k.length ? k[i] : 0;
        ipad[i] = kb ^ 0x36;
        opad[i] = kb ^ 0x5c;
      }
      ipad.set(msgBytes, bs);
      opad.set(sha256Bytes(ipad), bs);
      return sha256Bytes(opad);
    };
    const constantTimeEqual = (a, b) => {
      if (a.length !== b.length) return false;
      let diff = 0;
      for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
      return diff === 0;
    };
    const randomNonceBytes = (len = 16) => {
      const buf = new Uint8Array(len);
      for (let i = 0; i < len; i++) buf[i] = Math.floor(Math.random() * 256);
      return buf;
    };
    const deriveKeystream = (keyBytes, nonce, length) => {
      const out = new Uint8Array(length);
      let offset = 0, counter = 0;
      while (offset < length) {
        const ctrBytes = new Uint8Array(nonce.length + 4);
        ctrBytes.set(nonce, 0);
        new DataView(ctrBytes.buffer).setUint32(nonce.length, counter++, false);
        const block = hmacSha256Bytes(keyBytes, ctrBytes);
        const take = Math.min(block.length, length - offset);
        out.set(block.subarray(0, take), offset);
        offset += take;
      }
      return out;
    };

    const ALL_CAPS = ["auth", "encrypt", "sign", "network"];
    const records = new WeakMap();
    const secretInstances = new WeakSet();
    const realms = new Map();
    const trackedValues = new Set();

    const ensureRealm = (name, capabilities = null, allowedOrigins = null) => {
      const existing = realms.get(name);
      if (existing && !existing.destroyed) return existing;
      const st = {
        name,
        capabilities: new Set(Array.isArray(capabilities) && capabilities.length > 0 ? capabilities : ALL_CAPS),
        allowedOrigins: Array.isArray(allowedOrigins) && allowedOrigins.length > 0 ? [...allowedOrigins] : null,
        grantToken: Object.freeze({}),
        destroyed: false,
        handles: new Set(),
      };
      realms.set(name, st);
      return st;
    };
    ensureRealm("__app__", ALL_CAPS, null);

    const resolveRealmState = (realmOrToken) => {
      if (!realmOrToken) return ensureRealm("__app__", ALL_CAPS, null);
      if (typeof realmOrToken === "string") {
        const st = realms.get(realmOrToken);
        if (!st) {
          if (realmOrToken === "__app__") return ensureRealm("__app__", ALL_CAPS, null);
          throw new Error(\`SecurityError: Unknown private realm '\${realmOrToken}'.\`);
        }
        if (st.destroyed) throw new Error(\`SecurityError: Private realm '\${realmOrToken}' has been destroyed.\`);
        return st;
      }
      const st = realms.get(realmOrToken.realmName);
      if (!st || st.grantToken !== realmOrToken.grantToken) {
        throw new Error(\`SecurityError: Invalid or forged capability grant for realm '\${realmOrToken.realmName}'.\`);
      }
      if (st.destroyed) throw new Error(\`SecurityError: Private realm '\${realmOrToken.realmName}' has been destroyed.\`);
      return st;
    };

    const makeHandle = (record) => {
      const target = Object.freeze(Object.create(null));
      if (!__ejs_host_Proxy) {
        records.set(target, record);
        return target;
      }
      const handle = new __ejs_host_Proxy(target, {
        get() { throw new Error("SecurityError: Direct property inspection or method access on a protected secret is forbidden."); },
        set() { throw new Error("SecurityError: Protected secret values are permanently immutable."); },
        defineProperty() { throw new Error("SecurityError: Protected secret values are permanently immutable."); },
        deleteProperty() { throw new Error("SecurityError: Protected secret values cannot be deleted."); },
        has() { throw new Error("SecurityError: Protected secret values cannot be inspected."); },
        ownKeys() { throw new Error("SecurityError: Protected secret values cannot be enumerated or serialized."); },
        getOwnPropertyDescriptor() { throw new Error("SecurityError: Protected secret values cannot be inspected."); },
        getPrototypeOf() { return null; },
        setPrototypeOf() { throw new Error("SecurityError: Protected secret values are permanently immutable."); },
      });
      records.set(handle, record);
      return handle;
    };

    const isSecret = (val) => val !== null && typeof val === "object" && records.has(val);
    const isSecretClassInstance = (val) => val !== null && typeof val === "object" && secretInstances.has(val);
    const registerSecretClassInstance = (inst) => { if (inst && typeof inst === "object") secretInstances.add(inst); };

    const assertNotSecret = (val, operationName, seen = new WeakSet()) => {
      if (val === null || typeof val !== "object") return;
      if (records.has(val)) throw new Error(\`SecurityError: Secret values cannot be exposed via '\${operationName}'.\`);
      if (secretInstances.has(val)) throw new Error(\`SecurityError: Secret class instances cannot be exposed via '\${operationName}'.\`);
      if (seen.has(val)) return;
      seen.add(val);
      if (Array.isArray(val)) {
        for (const item of val) assertNotSecret(item, operationName, seen);
        return;
      }
      if (val instanceof Set || val instanceof Map) {
        for (const item of val.values()) assertNotSecret(item, operationName, seen);
        return;
      }
      for (const k of Object.keys(val)) assertNotSecret(val[k], operationName, seen);
    };

    const scrubText = (text) => {
      let out = String(text ?? "");
      for (const s of trackedValues) {
        if (s.length >= 4 && out.includes(s)) {
          out = out.split(s).join("<secret [protected]>");
        }
      }
      return out;
    };

    const createSecret = (rawValue, realmOrToken, label = "secret") => {
      if (isSecret(rawValue)) throw new Error("SecurityError: Secret values cannot be copied or aliased.");
      assertNotSecret(rawValue, "secret initialization");
      const realm = resolveRealmState(realmOrToken);
      const valStr = rawValue === null || rawValue === undefined ? "" : String(rawValue);
      if (valStr.length >= 4) trackedValues.add(valStr);
      const rec = { value: valStr, realmName: realm.name, label, destroyed: false };
      const handle = makeHandle(rec);
      realm.handles.add(handle);
      return handle;
    };

    const revealForAuthorizedOp = (handle, requiredCaps, targetOrigin = null, callerGrantToken = null) => {
      if (handle === null || typeof handle !== "object" || !records.has(handle)) {
        throw new Error("SecurityError: Authorized operation requires a valid protected secret handle.");
      }
      const rec = records.get(handle);
      if (rec.destroyed) throw new Error(\`SecurityError: Secret '\${rec.label}' has been destroyed.\`);
      const realm = realms.get(rec.realmName);
      if (!realm || realm.destroyed) throw new Error(\`SecurityError: Secret '\${rec.label}' belongs to a destroyed realm.\`);
      if (callerGrantToken && callerGrantToken !== realm.grantToken) {
        throw new Error(\`SecurityError: Cross-realm secret access denied for realm '\${rec.realmName}'.\`);
      }
      if (!requiredCaps.some((cap) => realm.capabilities.has(cap))) {
        throw new Error(\`SecurityError: Realm '\${realm.name}' does not have capability [\${requiredCaps.join(" | ")}].\`);
      }
      if (targetOrigin && realm.allowedOrigins && realm.allowedOrigins.length > 0) {
        let targetUrl;
        try { targetUrl = new URL(targetOrigin); } catch {
          throw new Error(\`SecurityError: Invalid target URL '\${targetOrigin}'.\`);
        }
        const okOrigin = realm.allowedOrigins.some((allowed) => {
          const clean = String(allowed).trim().toLowerCase().replace(/\\/+$/, "");
          if (!clean) return false;
          try { return new URL(clean).origin.toLowerCase() === targetUrl.origin.toLowerCase(); }
          catch { return targetUrl.hostname.toLowerCase() === clean; }
        });
        if (!okOrigin) {
          throw new Error(\`SecurityError: Realm '\${realm.name}' is not authorized to transmit secret to '\${targetUrl.origin}'.\`);
        }
      }
      return rec.value;
    };

    return Object.freeze({
      enterRealm: (name, capabilities, allowedOrigins) => {
        const st = ensureRealm(name, capabilities, allowedOrigins);
        return { realmName: st.name, grantToken: st.grantToken };
      },
      destroyRealm: (realmOrToken) => {
        const name = typeof realmOrToken === "string" ? realmOrToken : realmOrToken.realmName;
        const st = realms.get(name);
        if (!st) return;
        if (typeof realmOrToken === "object" && realmOrToken.grantToken !== st.grantToken) {
          throw new Error(\`SecurityError: Invalid realm grant token for '\${name}'.\`);
        }
        st.destroyed = true;
        for (const h of st.handles) {
          const rec = records.get(h);
          if (rec) { rec.value = ""; rec.destroyed = true; }
        }
        st.handles.clear();
      },
      createSecret,
      isSecret,
      isSecretClassInstance,
      registerSecretClassInstance,
      assertNotSecret,
      scrubText,
      revealForAuthorizedOp,
      hmac: (handle, data) => {
        assertNotSecret(data, "crypto.hmac payload");
        const secret = revealForAuthorizedOp(handle, ["sign", "auth"]);
        return bytesToHex(hmacSha256Bytes(utf8ToBytes(secret), utf8ToBytes(String(data ?? ""))));
      },
      signWithSecret: (handle, payload) => {
        assertNotSecret(payload, "crypto.signWithSecret payload");
        const secret = revealForAuthorizedOp(handle, ["sign"]);
        return bytesToBase64Url(hmacSha256Bytes(utf8ToBytes(secret), utf8ToBytes(String(payload ?? ""))));
      },
      verifyWithSecret: (handle, payload, sig) => {
        assertNotSecret(payload, "crypto.verifyWithSecret payload");
        assertNotSecret(sig, "crypto.verifyWithSecret signature");
        const secret = revealForAuthorizedOp(handle, ["sign"]);
        const expected = hmacSha256Bytes(utf8ToBytes(secret), utf8ToBytes(String(payload ?? "")));
        try { return constantTimeEqual(expected, base64UrlToBytes(String(sig ?? ""))); } catch { return false; }
      },
      encrypt: (handle, plaintext) => {
        assertNotSecret(plaintext, "crypto.encrypt plaintext");
        const secret = revealForAuthorizedOp(handle, ["encrypt"]);
        const key = sha256Bytes(utf8ToBytes("ppr-enc:" + secret));
        const macKey = sha256Bytes(utf8ToBytes("ppr-mac:" + secret));
        const nonce = randomNonceBytes(16);
        const pb = utf8ToBytes(String(plaintext ?? ""));
        const stream = deriveKeystream(key, nonce, pb.length);
        const cipher = new Uint8Array(pb.length);
        for (let i = 0; i < pb.length; i++) cipher[i] = pb[i] ^ stream[i];
        const authInput = new Uint8Array(nonce.length + cipher.length);
        authInput.set(nonce, 0);
        authInput.set(cipher, nonce.length);
        const tag = hmacSha256Bytes(macKey, authInput);
        return "ppr1." + bytesToBase64Url(nonce) + "." + bytesToBase64Url(cipher) + "." + bytesToBase64Url(tag);
      },
      decrypt: (handle, ciphertext) => {
        assertNotSecret(ciphertext, "crypto.decrypt ciphertext");
        const secret = revealForAuthorizedOp(handle, ["encrypt"]);
        const parts = String(ciphertext ?? "").split(".");
        if (parts.length !== 4 || parts[0] !== "ppr1") throw new Error("CryptoError: Invalid PPR ciphertext envelope.");
        const nonce = base64UrlToBytes(parts[1]);
        const cipher = base64UrlToBytes(parts[2]);
        const tag = base64UrlToBytes(parts[3]);
        const key = sha256Bytes(utf8ToBytes("ppr-enc:" + secret));
        const macKey = sha256Bytes(utf8ToBytes("ppr-mac:" + secret));
        const authInput = new Uint8Array(nonce.length + cipher.length);
        authInput.set(nonce, 0);
        authInput.set(cipher, nonce.length);
        const expectedTag = hmacSha256Bytes(macKey, authInput);
        if (!constantTimeEqual(expectedTag, tag)) throw new Error("CryptoError: Ciphertext authentication tag verification failed.");
        const stream = deriveKeystream(key, nonce, cipher.length);
        const plain = new Uint8Array(cipher.length);
        for (let i = 0; i < cipher.length; i++) plain[i] = cipher[i] ^ stream[i];
        return bytesToUtf8(plain);
      },
      createToken: (handle, claims = {}) => {
        assertNotSecret(claims, "auth.createToken claims");
        const secret = revealForAuthorizedOp(handle, ["auth"]);
        const h = bytesToBase64Url(utf8ToBytes(JSON.stringify({ alg: "HS256", typ: "JWT" })));
        const payloadObj = claims && typeof claims === "object" ? { ...claims } : { value: claims };
        const p = bytesToBase64Url(utf8ToBytes(JSON.stringify(payloadObj)));
        const sigInput = h + "." + p;
        return sigInput + "." + bytesToBase64Url(hmacSha256Bytes(utf8ToBytes(secret), utf8ToBytes(sigInput)));
      },
      verifyToken: (handle, token) => {
        assertNotSecret(token, "auth.verifyToken token");
        const secret = revealForAuthorizedOp(handle, ["auth"]);
        const parts = String(token ?? "").split(".");
        if (parts.length !== 3) return null;
        const sigInput = parts[0] + "." + parts[1];
        const expected = hmacSha256Bytes(utf8ToBytes(secret), utf8ToBytes(sigInput));
        try {
          if (!constantTimeEqual(expected, base64UrlToBytes(parts[2]))) return null;
          return JSON.parse(bytesToUtf8(base64UrlToBytes(parts[1])));
        } catch { return null; }
      },
      initClassSecrets: (vaultMap, instance, entries) => {
        secretInstances.add(instance);
        const box = Object.create(null);
        for (const [k, spec] of Object.entries(entries)) {
          box[k] = createSecret(spec.value, spec.realm, k);
        }
        vaultMap.set(instance, Object.freeze(box));
      },
      getClassField: (vaultMap, instance, fieldName) => {
        const box = vaultMap.get(instance);
        if (!box || !(fieldName in box)) {
          throw new Error(\`SecurityError: Secret class field '\${fieldName}' is inaccessible.\`);
        }
        return box[fieldName];
      },
      scrubError: (err) => {
        if (err && typeof err === "object" && typeof err.message === "string") {
          const cleanMsg = scrubText(err.message);
          if (cleanMsg !== err.message) {
            const safeErr = new Error(cleanMsg);
            safeErr.name = err.name || "Error";
            return safeErr;
          }
          return err;
        }
        if (typeof err === "string") return scrubText(err);
        return err;
      },
    });
  })();
`;
