# Sovereign Prompt Shield

A data protection layer that sits in front of AI tools. It replaces the
identifiers it detects, and the terms a community has chosen to protect, with
tokens made from a key that belongs to that tenant.

Version 3.0.0 made it one Shield. It joined the detection, blocking and audit
record proven in CareIQ and CareCircle with the tenant-keyed tokens and
protected terms dictionary from the standalone Shield.

Version 3.1.0 adds the second end. The tenant owns a restore key pair. The
Shield holds the public half and seals the way back with it. Only the tenant's
private half can put original values back, and the Shield never sees it.

## What it does

1. **Authenticates the tenant.** `x-tenant-id` plus `Authorization: Bearer <key>`.
   No registry, no service. There is no default or shared key.
2. **Finds protected terms** from the tenant's own dictionary. Longest first,
   whole words only, case-insensitive, works with apostrophes and accents.
3. **Finds identifiers** by pattern: titled and known names, phone, fax, email,
   street address, SSN, date of birth, tribal and enrollment IDs, medical
   record and health plan numbers, account, license and device numbers, dates,
   ZIP codes, IP addresses. 16 of the 18 HIPAA identifier types have a pattern.
4. **Blocks or tokenizes.** A critical identifier either stops the request or
   is replaced, by tenant policy. Everything else found is replaced with
   `[TYPE_<16 hex>]`, an HMAC-SHA-256 of the value keyed by the tenant secret.
5. **Returns the tokenized text** with categories and counts. Never an original
   value, never a readable value-to-token mapping.
6. **Seals the way back.** The token-to-original pairs are encrypted under the
   tenant's restore public key (AES-256-GCM, key wrapped with RSA-OAEP) and
   returned as `vault`. The Shield cannot open it.
7. **Writes an audit row** when an audit store is configured.

## The second end: restore

Restoring runs on the tenant's side, where the private key lives. It is a
library call, not a Shield route, because the Shield must never hold that key.

```ts
import { openVault, restoreText } from "@/lib/shield/vault";

const pairs = await openVault(scan.vault, tenantPrivateKey);
const { text } = restoreText(answerFromTheModel, pairs);
```

### The tenant makes its own keys

The Shield never makes a tenant's keys. The tenant does, on its own computer:

```
node scripts/make-tenant-keys.mjs --tenant example-tenant --out ./my-shield-keys
```

It needs Node 20 or later and nothing else, makes no network calls, and
prints no secret. It writes three files:

| File | What it is | Where it goes |
| --- | --- | --- |
| `KEEP-PRIVATE.restore-key.json` | The key. Only this opens a vault. | Stays with the tenant. Never sent anywhere. |
| `KEEP-ON-NODE.tenant-record.json` | Tokenizing secret, API key and the lock, as a ready tenant record. | The `SHIELD_TENANTS` setting of a Shield the tenant runs on its own hardware. |
| `SHARE.restore-lock.json` | The lock only. Seals, cannot open. | Whoever hosts a Shield for the tenant. |

To restore on the tenant's side with the saved key:

```ts
import { importRestorePrivateKey, openVault, restoreText } from "@/lib/shield/vault";

const key = await importRestorePrivateKey(savedFile.privateKey);
const { text } = restoreText(answerFromTheModel, await openVault(scan.vault, key));
```

One limit to be plain about. Whoever runs a Shield has to hold the tokenizing
secret, because the Shield uses it on every request. So the tenant holds that
secret only when the Shield runs on the tenant's own hardware. A hosted Shield
can be given the tenant's lock without risk, but its tokenizing secret is held
by the host. Holding that secret does not open a vault. It does let the holder
test a guess, by tokenizing a value and seeing whether the token matches.

- A real tenant's public key comes only from `restorePublicKey` in its tenant
  record. A key that carries any private part is refused.
- A demo tenant may send a public key made in the visitor's browser. The demo
  page does this: the private key is non-exportable, lives in page memory and
  is gone when the page closes.
- A blocked request seals nothing.
- A token restores to the text as first written in that scan.

## What it does not do

- It is pattern matching, not full de-identification. A name with no title
  that the caller did not supply as a known name will pass through.
- It is not certified for HIPAA or anything else, and has not had an
  independent security review.
- In the hosted build the tenant secret lives in this deployment's
  environment. The Nation holds the secret only when the Shield runs on
  hardware the Nation owns.
- It does not send anything to an AI model. The caller does that with the
  tokenized text.
- It has no rate limiter of its own. Put it behind one.
- It does not log restores. A restore happens on the tenant's side with the
  tenant's key, where the Shield cannot see it. Logging and approval rules for
  restores belong in the tenant's own app or node, and are not built here.
- It does not store vaults. The caller keeps the vault with the tokenized
  text. Lose the vault or the private key and those tokens cannot be turned
  back.

## API

`POST /api/scan`

```json
{ "text": "the prompt", "knownNames": ["Dana Example"] }
```

Response:

```json
{
  "action": "TOKENIZED",
  "sanitized": "[NAME_…] called about [SOVEREIGN_…]",
  "findings": [{ "type": "NAME", "label": "Name", "sev": "HIGH", "count": 1, "hipaaIdentifier": 1 }],
  "terms": [{ "token": "[SOVEREIGN_…]", "count": 1 }],
  "riskLevel": "HIGH",
  "audit": "not_configured",
  "restore": "sealed",
  "vault": { "v": 1, "alg": "RSA-OAEP-256+A256GCM", "keyId": "…", "wrappedKey": "…", "iv": "…", "data": "…", "count": 2 },
  "shieldVersion": "3.1.0"
}
```

`action` is `CLEAN`, `TOKENIZED` or `BLOCKED`. When blocked, `sanitized` is null.

## Setup

Copy `.env.example` to `.env.local` and fill in `SHIELD_TENANTS`. To turn on
the audit record, run the SQL in `supabase/migrations` and set
`SHIELD_AUDIT_URL` and `SHIELD_AUDIT_KEY`.

```
npm install
npm test
npm run dev
```

## Layout

- `src/lib/shield/patterns.ts` identifier patterns
- `src/lib/shield/engine.ts` detection and tokenization, no I/O
- `src/lib/shield/tenants.ts` tenant registry and authentication
- `src/lib/shield/audit.ts` audit record
- `src/app/api/scan/route.ts` the endpoint
- `tests/shield.test.ts` tests

The `src/lib/shield` folder has no dependency on Next.js, so the same files
can be copied into CareIQ, CareCircle and Sovereign Health OS.

Sovereign Shield Technologies LLC is an independent citizen-founded company.
It does not represent or speak for any tribal nation.
