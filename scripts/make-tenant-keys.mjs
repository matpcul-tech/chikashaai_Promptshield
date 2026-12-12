#!/usr/bin/env node
/**
 * Sovereign Prompt Shield: tenant key maker.
 *
 * A tenant runs this on its OWN computer. It needs Node 20 or later and
 * nothing else. It makes no network calls and can run with the network
 * unplugged.
 *
 * It makes three things, all on this machine:
 *
 *   1. The restore key pair. The public half is the lock. The private half is
 *      the key, and it never needs to leave this machine.
 *   2. The tokenizing secret that turns values into tokens.
 *   3. An API key for calling the Shield.
 *
 * It writes three files and prints none of their secret contents:
 *
 *   KEEP-PRIVATE.restore-key.json   The private key. Stays with the tenant.
 *   KEEP-ON-NODE.tenant-record.json The tenant record for a Shield that the
 *                                   tenant runs on its own hardware.
 *   SHARE.restore-lock.json         The lock only. Safe to hand to whoever
 *                                   hosts a Shield for the tenant.
 *
 * Usage:
 *   node scripts/make-tenant-keys.mjs --tenant <tenant-id> --out <new-folder>
 */

import { mkdir, writeFile, access } from "node:fs/promises";
import { join, resolve } from "node:path";
import { webcrypto as crypto } from "node:crypto";

const MODULUS_BITS = 3072;

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

function fail(message) {
  console.error(`\n${message}\n`);
  console.error("Usage: node scripts/make-tenant-keys.mjs --tenant <tenant-id> --out <new-folder>\n");
  process.exit(1);
}

function randomToken(bytes) {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("base64url");
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

const tenantId = arg("tenant");
const outArg = arg("out");
if (!tenantId || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(tenantId)) {
  fail("Give a tenant id: lower-case letters, digits and hyphens, for example --tenant example-tenant");
}
if (!outArg) fail("Give a new folder to write the files into, for example --out ./my-shield-keys");

const outDir = resolve(outArg);
if (await exists(outDir)) {
  fail(`The folder ${outDir} already exists. Pick a new folder so no existing key is overwritten.`);
}

const pair = await crypto.subtle.generateKey(
  { name: "RSA-OAEP", hash: "SHA-256", modulusLength: MODULUS_BITS, publicExponent: new Uint8Array([1, 0, 1]) },
  true,
  ["encrypt", "decrypt"],
);
const publicFull = await crypto.subtle.exportKey("jwk", pair.publicKey);
const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
const restorePublicKey = { kty: "RSA", n: publicFull.n, e: publicFull.e };

// Same fingerprint the Shield computes (see restoreKeyId in src/lib/shield/vault.ts).
const digest = await crypto.subtle.digest(
  "SHA-256",
  new TextEncoder().encode(`${restorePublicKey.e}.${restorePublicKey.n}`),
);
const keyId = Buffer.from(digest).subarray(0, 8).toString("hex");

const madeAt = new Date().toISOString();
const privateFile = {
  note: "PRIVATE restore key. Keep it with the tenant. Never send it to a Shield or to anyone who hosts one.",
  tenantId,
  keyId,
  madeAt,
  privateKey: privateJwk,
};
const nodeRecord = {
  [tenantId]: {
    key: randomToken(32),
    secret: randomToken(48),
    terms: [],
    criticalPolicy: "block",
    restorePublicKey,
  },
};
const shareFile = {
  note: "Restore lock (public key). Safe to share. It can seal a vault and cannot open one.",
  tenantId,
  keyId,
  madeAt,
  restorePublicKey,
};

await mkdir(outDir, { recursive: true, mode: 0o700 });
const write = (name, data, mode) =>
  writeFile(join(outDir, name), JSON.stringify(data, null, 2) + "\n", { mode, flag: "wx" });
await write("KEEP-PRIVATE.restore-key.json", privateFile, 0o600);
await write("KEEP-ON-NODE.tenant-record.json", nodeRecord, 0o600);
await write("SHARE.restore-lock.json", shareFile, 0o644);

console.log(`
Keys made on this computer for tenant "${tenantId}". Lock ID: ${keyId}

Written to ${outDir}

  KEEP-PRIVATE.restore-key.json
      The key. Only this opens a vault. Keep it with the tenant, back it up
      somewhere the tenant controls, and never send it anywhere.

  KEEP-ON-NODE.tenant-record.json
      For a Shield the tenant runs on its own hardware. Put its contents in
      that Shield's SHIELD_TENANTS setting and add the protected terms.
      It holds the tokenizing secret and the API key, so it stays on the node.

  SHARE.restore-lock.json
      The lock only. Hand this to whoever hosts a Shield for the tenant.

Nothing secret was printed here and nothing was sent anywhere.
If the private key is lost, vaults sealed with this lock cannot be opened.
`);
