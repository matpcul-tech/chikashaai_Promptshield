# Sovereign Prompt Shield

A data protection layer that sits in front of AI tools. It replaces the
identifiers it detects, and the terms a community has chosen to protect, with
tokens made from a key that belongs to that tenant.

Version 3.0.0 is one Shield. It joins the detection, blocking and audit
record proven in CareIQ and CareCircle with the tenant-keyed tokens and
protected terms dictionary from the standalone Shield.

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
   value, never a value-to-token mapping.
6. **Writes an audit row** when an audit store is configured.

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
  "shieldVersion": "3.0.0"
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
