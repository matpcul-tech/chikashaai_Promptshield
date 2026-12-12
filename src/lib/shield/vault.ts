/**
 * Restore vault for the Sovereign Prompt Shield: the second end.
 *
 * The first end (engine.ts) turns original values into tokens. This file lets
 * the tenant, and only the tenant, turn tokens back into original values.
 *
 * The tenant owns a key pair:
 *
 *   - The PUBLIC key is the lock. The Shield holds it and uses it to seal the
 *     token-to-original pairs of each scan into a vault.
 *   - The PRIVATE key is the key. It stays with the tenant, on a tenant
 *     device or the tenant's own node. The Shield never receives it, so the
 *     Shield cannot open a vault it sealed a moment earlier.
 *
 * Sealing: a fresh AES-256-GCM key encrypts the pairs, and that key is
 * wrapped with RSA-OAEP (SHA-256) under the tenant public key.
 *
 * Pure Web Crypto. The sealing half runs on the Edge runtime. The opening
 * half runs wherever the private key lives: a browser or Node 20 or later.
 */

import type { RestorePair } from "./engine";

export const VAULT_VERSION = 1;
export const VAULT_ALG = "RSA-OAEP-256+A256GCM";
const MIN_MODULUS_BITS = 2048;
const RSA_PARAMS = { name: "RSA-OAEP", hash: "SHA-256" } as const;
const TOKEN_PATTERN = /\[[A-Z][A-Z0-9_]*_[0-9a-f]{16}\]/g;

export interface RestoreVault {
  v: number;
  alg: string;
  /** Fingerprint of the public key that sealed this vault. */
  keyId: string;
  /** AES key, wrapped under the tenant public key. Base64. */
  wrappedKey: string;
  iv: string;
  /** Encrypted token-to-original pairs. Base64. */
  data: string;
  /** How many distinct tokens the vault can restore. */
  count: number;
}

export type RestoreStatus = "sealed" | "not_configured" | "nothing_to_restore";

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const s = atob(value);
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function base64UrlBytes(value: string): number {
  return Math.floor((value.replace(/=+$/, "").length * 3) / 4);
}

/**
 * Accept only an RSA public key of 2048 bits or more. A key that carries any
 * private part is refused: nobody should ever send the Shield a private key.
 */
export function isRestorePublicKey(jwk: unknown): jwk is JsonWebKey {
  if (!jwk || typeof jwk !== "object" || Array.isArray(jwk)) return false;
  const k = jwk as Record<string, unknown>;
  if (k.kty !== "RSA" || typeof k.n !== "string" || typeof k.e !== "string") return false;
  for (const priv of ["d", "p", "q", "dp", "dq", "qi", "oth"]) if (priv in k) return false;
  return base64UrlBytes(k.n) * 8 >= MIN_MODULUS_BITS;
}

/** Short fingerprint of a public key, so a tenant can tell which key opens a vault. */
export async function restoreKeyId(jwk: JsonWebKey): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${jwk.e}.${jwk.n}`));
  return Array.from(new Uint8Array(digest).slice(0, 8))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Make a tenant restore key pair. The private key cannot be exported from where it was made. */
export async function generateRestoreKeyPair(): Promise<{ publicJwk: JsonWebKey; privateKey: CryptoKey }> {
  const pair = await crypto.subtle.generateKey(
    { ...RSA_PARAMS, modulusLength: MIN_MODULUS_BITS, publicExponent: new Uint8Array([1, 0, 1]) },
    false,
    ["encrypt", "decrypt"],
  );
  const full = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { publicJwk: { kty: "RSA", n: full.n, e: full.e }, privateKey: pair.privateKey };
}

/**
 * Tenant side. Load a private key the tenant made and saved itself, for
 * example with scripts/make-tenant-keys.mjs. The loaded key cannot be
 * exported again from the running program.
 */
export async function importRestorePrivateKey(jwk: JsonWebKey): Promise<CryptoKey> {
  if (!jwk || jwk.kty !== "RSA" || typeof jwk.d !== "string") throw new Error("Not a restore private key");
  const { kty, n, e, d, p, q, dp, dq, qi } = jwk;
  return crypto.subtle.importKey("jwk", { kty, n, e, d, p, q, dp, dq, qi }, RSA_PARAMS, false, ["decrypt"]);
}

/** Shield side. Seal the pairs so that only the holder of the private key can read them. */
export async function sealVault(pairs: RestorePair[], publicJwk: JsonWebKey): Promise<RestoreVault> {
  if (!isRestorePublicKey(publicJwk)) throw new Error("Restore public key is missing or not acceptable");
  const publicKey = await crypto.subtle.importKey(
    "jwk",
    { kty: "RSA", n: publicJwk.n, e: publicJwk.e },
    RSA_PARAMS,
    false,
    ["encrypt"],
  );
  const aesKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    aesKey,
    new TextEncoder().encode(JSON.stringify(pairs)),
  );
  const rawAes = await crypto.subtle.exportKey("raw", aesKey);
  const wrappedKey = await crypto.subtle.encrypt(RSA_PARAMS, publicKey, rawAes);
  return {
    v: VAULT_VERSION,
    alg: VAULT_ALG,
    keyId: await restoreKeyId(publicJwk),
    wrappedKey: toBase64(new Uint8Array(wrappedKey)),
    iv: toBase64(iv),
    data: toBase64(new Uint8Array(data)),
    count: pairs.length,
  };
}

/** Tenant side. Open a vault with the private key. Throws if the key is the wrong one. */
export async function openVault(vault: RestoreVault, privateKey: CryptoKey): Promise<RestorePair[]> {
  if (!vault || vault.v !== VAULT_VERSION || vault.alg !== VAULT_ALG) {
    throw new Error("Unsupported restore vault");
  }
  const rawAes = await crypto.subtle.decrypt(RSA_PARAMS, privateKey, fromBase64(vault.wrappedKey));
  const aesKey = await crypto.subtle.importKey("raw", rawAes, { name: "AES-GCM" }, false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(vault.iv) }, aesKey, fromBase64(vault.data));
  const parsed: unknown = JSON.parse(new TextDecoder().decode(plain));
  if (!Array.isArray(parsed)) throw new Error("Restore vault is damaged");
  return parsed.filter(
    (p): p is RestorePair => Array.isArray(p) && p.length === 2 && typeof p[0] === "string" && typeof p[1] === "string",
  );
}

export interface RestoreOutcome {
  text: string;
  /** Token occurrences put back. */
  restored: number;
  /** Tokens seen in the text that these pairs do not cover. They are left as they are. */
  unknown: number;
}

/**
 * Tenant side. Put original values back wherever their tokens appear, for
 * example in an AI system's answer. One pass, so a restored value is never
 * scanned again.
 */
export function restoreText(text: string, pairs: RestorePair[]): RestoreOutcome {
  const lookup = new Map(pairs);
  let restored = 0;
  let unknown = 0;
  const out = text.replace(TOKEN_PATTERN, (token) => {
    const original = lookup.get(token);
    if (original === undefined) {
      unknown += 1;
      return token;
    }
    restored += 1;
    return original;
  });
  return { text: out, restored, unknown };
}
