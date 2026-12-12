import assert from "node:assert/strict";
import { test } from "node:test";
import { writeAudit } from "../src/lib/shield/audit";
import { dictionaryFingerprint, runShield } from "../src/lib/shield/engine";
import { HIPAA_TYPES_COVERED } from "../src/lib/shield/patterns";
import { authenticateTenant, constantTimeEqual, criticalPolicyFor, loadTenants } from "../src/lib/shield/tenants";

const SECRET_A = "tenant-a-secret-that-is-long-enough-000001";
const SECRET_B = "tenant-b-secret-that-is-long-enough-000002";
const TERMS = ["pashofa", "stomp dance", "Chikashshanompa'", "dance"];

const tok = (cfg: object, text: string, opts: object = {}) =>
  runShield(text, { secret: SECRET_A, criticalPolicy: "tokenize", ...cfg }, opts);

const tokens = (s: string | null, prefix: string) =>
  Array.from((s || "").matchAll(new RegExp(`\\[${prefix}_[0-9a-f]{16}\\]`, "g")), (m) => m[0]);

test("protected terms become keyed tokens and the term is gone", async () => {
  const r = await tok({ terms: TERMS }, "We served pashofa after the Stomp Dance.");
  assert.equal(r.action, "TOKENIZED");
  assert.equal(tokens(r.sanitized, "SOVEREIGN").length, 2);
  assert.ok(!/pashofa|stomp dance/i.test(r.sanitized || ""));
  assert.equal(r.terms.length, 2);
});

test("the same term gives the same token for one tenant and a different one for another", async () => {
  const a1 = await tok({ terms: TERMS }, "pashofa");
  const a2 = await tok({ terms: TERMS }, "PASHOFA today");
  const b = await runShield("pashofa", { secret: SECRET_B, terms: TERMS, criticalPolicy: "tokenize" });
  assert.equal(tokens(a1.sanitized, "SOVEREIGN")[0], tokens(a2.sanitized, "SOVEREIGN")[0]);
  assert.notEqual(tokens(a1.sanitized, "SOVEREIGN")[0], tokens(b.sanitized, "SOVEREIGN")[0]);
});

test("longest term wins and terms only match whole words", async () => {
  const r = await tok({ terms: TERMS }, "The stomp dance, then a dance. Attendance was high.");
  assert.equal(tokens(r.sanitized, "SOVEREIGN").length, 2);
  assert.equal(new Set(tokens(r.sanitized, "SOVEREIGN")).size, 2);
  assert.ok((r.sanitized || "").includes("Attendance"));
});

test("terms with apostrophes match", async () => {
  const r = await tok({ terms: TERMS }, "She teaches Chikashshanompa' on Tuesdays.");
  assert.equal(tokens(r.sanitized, "SOVEREIGN").length, 1);
});

test("two different phone numbers stay distinguishable, one number in two formats does not", async () => {
  const r = await tok({}, "Call 580-555-0142 or (405) 555-0199. Again: +1 580 555 0142.");
  const t = tokens(r.sanitized, "PHONE");
  assert.equal(t.length, 3);
  assert.equal(t[0], t[2]);
  assert.notEqual(t[0], t[1]);
  assert.ok(!/555/.test(r.sanitized || ""));
});

test("labelled identifiers key on the value, whatever the label wording", async () => {
  const r = await tok({}, "MRN 000-482-117 was updated. Medical record number: 000-482-117.");
  const t = tokens(r.sanitized, "MRN");
  assert.equal(t.length, 2);
  assert.equal(t[0], t[1]);
});

test("sample clinic note loses every identifier and keeps the clinical question", async () => {
  const text =
    "Patient James Colbert, enrollment number: 12847 and DOB is 03/15/1978. Phone is 580-555-0142. " +
    "He needs a revised insulin protocol. Email james@example.org, 412 Maple Street, Ada, OK 74820.";
  const r = await tok({}, text);
  const s = r.sanitized || "";
  for (const leaked of ["James", "Colbert", "12847", "03/15/1978", "580-555-0142", "james@example.org", "412 Maple", "74820"]) {
    assert.ok(!s.includes(leaked), `leaked ${leaked}`);
  }
  assert.ok(s.includes("insulin protocol"));
  assert.ok(r.healthFound.includes("insulin"));
  const types = r.findings.map((f) => f.type);
  for (const t of ["NAME", "TRIBAL_ID", "DOB", "PHONE", "EMAIL", "ADDRESS", "ZIP"]) {
    assert.ok(types.includes(t), `missing ${t}`);
  }
});

test("ordinary words and numbers are left alone", async () => {
  const text =
    "Open enrollment for the program starts soon. The license agreement covers 10000 steps and a budget of 25000. " +
    "Patient care improved. A1C of 8.4, blood pressure 120/80, version 5.1.0.";
  const r = await tok({}, text);
  assert.equal(r.sanitized, text);
  assert.equal(r.action, "CLEAN");
});

test("critical identifiers block by default and nothing is returned", async () => {
  const r = await runShield("SSN 456-78-9012 for pashofa night", { secret: SECRET_A, terms: TERMS });
  assert.equal(r.action, "BLOCKED");
  assert.equal(r.sanitized, null);
  assert.deepEqual(r.terms, []);
  assert.equal(r.criticalCount, 1);
});

test("known names are replaced, parts share the full name's token", async () => {
  const r = await tok({}, "Dana Example called. Dana asked about refills.", { knownNames: ["Dana Example"] });
  const t = tokens(r.sanitized, "NAME");
  assert.equal(t.length, 2);
  assert.equal(t[0], t[1]);
  assert.ok(!/Dana|Example/.test(r.sanitized || ""));
});

test("the result never carries an original value", async () => {
  const text = "Patient Sarah Watkins, SSN 456-78-9012, sarah.watkins@example.org, pashofa.";
  const r = await tok({ terms: TERMS }, text);
  const dump = JSON.stringify(r);
  for (const leaked of ["Sarah", "Watkins", "456-78-9012", "9012", "sarah.watkins", "pashofa"]) {
    assert.ok(!dump.includes(leaked), `result leaked ${leaked}`);
  }
});

test("a short secret is refused", async () => {
  await assert.rejects(() => runShield("hello", { secret: "short" }));
});

test("sixteen HIPAA identifier types have a text pattern", () => {
  assert.equal(HIPAA_TYPES_COVERED.length, 16);
});

test("dictionary fingerprint changes when the dictionary changes and is keyed", async () => {
  const a = await dictionaryFingerprint(SECRET_A, ["one", "two"]);
  assert.equal(a, await dictionaryFingerprint(SECRET_A, ["Two", "one"]));
  assert.notEqual(a, await dictionaryFingerprint(SECRET_A, ["one", "two", "three"]));
  assert.notEqual(a, await dictionaryFingerprint(SECRET_B, ["one", "two"]));
});

test("tenant authentication", async () => {
  const tenants = loadTenants(
    JSON.stringify({
      nation: { key: "nation-key", secret: SECRET_A, terms: TERMS },
      demo: { key: "demo-key", secret: SECRET_B, demo: true },
      weak: { key: "weak-key", secret: "short" },
    }),
  );
  assert.equal((await authenticateTenant(null, "nation", "Bearer nation-key")).ok, false);
  assert.equal((await authenticateTenant(tenants, "nation", "Bearer nation-key")).ok, true);
  for (const [id, header] of [["nation", "Bearer wrong"], ["nation", null], ["missing", "Bearer nation-key"], ["__proto__", "Bearer x"]] as const) {
    const res = await authenticateTenant(tenants, id, header);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.status, 401);
  }
  const weak = await authenticateTenant(tenants, "weak", "Bearer weak-key");
  assert.equal(weak.ok, false);
  if (!weak.ok) assert.equal(weak.code, "WEAK_SECRET");
  assert.equal(criticalPolicyFor(tenants!.nation), "block");
  assert.equal(criticalPolicyFor(tenants!.demo), "tokenize");
  assert.equal(await constantTimeEqual("abc", "abc"), true);
  assert.equal(await constantTimeEqual("abc", "abcd"), false);
});

test("audit reports honestly when no store is configured, and never sends text", async () => {
  const entry = {
    tenantId: "nation", action: "TOKENIZED" as const, riskLevel: "HIGH", riskScore: 25,
    categories: { PHONE: 1 }, termCount: 0, dictionaryFingerprint: "abc", inputChars: 10, shieldVersion: "3.0.0",
  };
  assert.equal(await writeAudit(entry, {} as NodeJS.ProcessEnv), "not_configured");
  let sent = "";
  const fakeFetch = (async (_url: unknown, init?: { body?: unknown }) => {
    sent = String(init?.body);
    return new Response(null, { status: 201 });
  }) as unknown as typeof fetch;
  const env = { SHIELD_AUDIT_URL: "https://example.test", SHIELD_AUDIT_KEY: "k" } as unknown as NodeJS.ProcessEnv;
  assert.equal(await writeAudit(entry, env, fakeFetch), "written");
  assert.ok(sent.includes('"tenant_id":"nation"'));
  assert.ok(!sent.includes("text"));
});

test("lower-case titles and an IP address at the end of a sentence are caught", async () => {
  const r = await tok({}, "Clinic note for patient Dana Example. The server is 10.0.0.12.");
  assert.ok(!/Dana|Example|10\.0\.0\.12/.test(r.sanitized || ""));
  assert.equal(tokens(r.sanitized, "NAME").length, 1);
  assert.equal(tokens(r.sanitized, "IP").length, 1);
});

// ---------------------------------------------------------------------------
// The second end: sealed vault and restore.

import { runShieldWithPairs } from "../src/lib/shield/engine";
import { generateRestoreKeyPair, isRestorePublicKey, openVault, restoreText, sealVault } from "../src/lib/shield/vault";

const NOTE = "Patient Dana Example called 580-555-0142 about pashofa. Dana Example wants a call back.";
const sealNote = async (publicJwk: JsonWebKey) => {
  const { result, pairs } = await runShieldWithPairs(
    NOTE,
    { secret: SECRET_A, terms: TERMS, criticalPolicy: "tokenize" },
    { knownNames: ["Dana Example"] },
  );
  return { result, pairs, vault: await sealVault(pairs, publicJwk) };
};

test("round trip: the tenant private key restores the exact original text", async () => {
  const keys = await generateRestoreKeyPair();
  const { result, vault } = await sealNote(keys.publicJwk);
  assert.equal(result.action, "TOKENIZED");
  assert.ok(!/Dana|580-555|pashofa/.test(result.sanitized || ""));
  const opened = await openVault(vault, keys.privateKey);
  const back = restoreText(result.sanitized || "", opened);
  assert.equal(back.text, NOTE);
  assert.equal(back.unknown, 0);
  assert.ok(back.restored >= 3);
});

test("the vault shows no original value and a different key cannot open it", async () => {
  const keys = await generateRestoreKeyPair();
  const other = await generateRestoreKeyPair();
  const { vault } = await sealNote(keys.publicJwk);
  const wire = JSON.stringify(vault);
  assert.ok(!/Dana|Example|580|pashofa/i.test(wire));
  await assert.rejects(openVault(vault, other.privateKey));
});

test("a vault that was tampered with does not open", async () => {
  const keys = await generateRestoreKeyPair();
  const { vault } = await sealNote(keys.publicJwk);
  const flipped = vault.data.slice(0, -4) + (vault.data.slice(-4) === "AAAA" ? "BBBB" : "AAAA");
  await assert.rejects(openVault({ ...vault, data: flipped }, keys.privateKey));
});

test("restore puts values back inside a model's answer and leaves unknown tokens alone", async () => {
  const keys = await generateRestoreKeyPair();
  const { result, vault } = await sealNote(keys.publicJwk);
  const nameToken = tokens(result.sanitized, "NAME")[0];
  const answer = `Call ${nameToken} back today. Also see [NAME_0000000000000000].`;
  const back = restoreText(answer, await openVault(vault, keys.privateKey));
  assert.match(back.text, /^Call (Patient )?Dana Example back today\. Also see \[NAME_0000000000000000\]\.$/);
  assert.equal(back.restored, 1);
  assert.equal(back.unknown, 1);
});

test("the Shield refuses a private key and a weak key as the restore key", async () => {
  const keys = await generateRestoreKeyPair();
  assert.equal(isRestorePublicKey(keys.publicJwk), true);
  assert.equal(isRestorePublicKey({ ...keys.publicJwk, d: "AAAA" }), false);
  assert.equal(isRestorePublicKey({ kty: "RSA", n: "AQAB", e: "AQAB" }), false);
  assert.equal(isRestorePublicKey({ kty: "oct", k: "AAAA" }), false);
  await assert.rejects(sealVault([["[NAME_0000000000000000]", "x"]], { ...keys.publicJwk, d: "AAAA" }));
});

test("a blocked request yields no pairs, and runShield never returns pairs", async () => {
  const blocked = await runShieldWithPairs("SSN 456-78-9012 for Dr. Sam Example", { secret: SECRET_A });
  assert.equal(blocked.result.action, "BLOCKED");
  assert.equal(blocked.pairs.length, 0);
  const plain = await runShield(
    NOTE,
    { secret: SECRET_A, terms: TERMS, criticalPolicy: "tokenize" },
    { knownNames: ["Dana Example"] },
  );
  assert.ok(!("pairs" in plain));
  assert.ok(!JSON.stringify(plain).includes("Dana"));
});

// ---------------------------------------------------------------------------
// The tenant key maker.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importRestorePrivateKey, restoreKeyId } from "../src/lib/shield/vault";

const KEY_MAKER = join(__dirname, "..", "scripts", "make-tenant-keys.mjs");

test("keys a tenant makes itself work with the Shield, and no secret is printed", async () => {
  const base = mkdtempSync(join(tmpdir(), "shield-keys-"));
  const out = join(base, "keys");
  try {
    const printed = execFileSync("node", [KEY_MAKER, "--tenant", "example-tenant", "--out", out], { encoding: "utf8" });
    assert.deepEqual(readdirSync(out).sort(), [
      "KEEP-ON-NODE.tenant-record.json", "KEEP-PRIVATE.restore-key.json", "SHARE.restore-lock.json",
    ]);
    const priv = JSON.parse(readFileSync(join(out, "KEEP-PRIVATE.restore-key.json"), "utf8"));
    const node = JSON.parse(readFileSync(join(out, "KEEP-ON-NODE.tenant-record.json"), "utf8"));
    const share = JSON.parse(readFileSync(join(out, "SHARE.restore-lock.json"), "utf8"));

    // The shared file is a lock only, and the Shield accepts it.
    assert.equal(isRestorePublicKey(share.restorePublicKey), true);
    assert.ok(!("d" in share.restorePublicKey));
    assert.ok(!JSON.stringify(share).includes(priv.privateKey.d));
    assert.equal(await restoreKeyId(share.restorePublicKey), share.keyId);

    // Nothing secret reached the terminal.
    const record = node["example-tenant"];
    for (const secret of [priv.privateKey.d, record.secret, record.key]) assert.ok(!printed.includes(secret));

    // Private files are readable by the owner only.
    assert.equal(statSync(join(out, "KEEP-PRIVATE.restore-key.json")).mode & 0o077, 0);
    assert.equal(statSync(join(out, "KEEP-ON-NODE.tenant-record.json")).mode & 0o077, 0);

    // The node record is a working tenant record, and the round trip closes.
    const tenants = loadTenants(JSON.stringify(node));
    const auth = await authenticateTenant(tenants, "example-tenant", `Bearer ${record.key}`);
    assert.equal(auth.ok, true);
    const { result, pairs } = await runShieldWithPairs(
      "Dr. Dana Example called 580-555-0142.",
      { secret: record.secret, criticalPolicy: "tokenize" },
    );
    const vault = await sealVault(pairs, record.restorePublicKey);
    const key = await importRestorePrivateKey(priv.privateKey);
    assert.equal(restoreText(result.sanitized || "", await openVault(vault, key)).text, "Dr. Dana Example called 580-555-0142.");

    // It refuses to write over an existing folder.
    assert.throws(() => execFileSync("node", [KEY_MAKER, "--tenant", "example-tenant", "--out", out], { stdio: "pipe" }));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
