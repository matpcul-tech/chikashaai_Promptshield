/**
 * Sovereign Prompt Shield engine.
 *
 * One pass over the original text. Three kinds of spans are collected, in
 * priority order, and none may overlap an earlier one:
 *
 *   1. Tenant protected terms (the dictionary the community controls).
 *   2. Known names supplied with the request.
 *   3. Identifier patterns.
 *
 * Every span is replaced with a token derived from HMAC-SHA-256 keyed by the
 * tenant secret. The same value always gives the same token for one tenant,
 * and a different token for any other tenant. The result of runShield carries
 * no original value and no value-to-token mapping.
 *
 * runShieldWithPairs also hands back the token-to-original pairs, for one
 * purpose only: so the caller can seal them at once under the tenant's restore
 * public key (see vault.ts). The pairs must never be logged, stored in the
 * clear, or returned to a client.
 *
 * Pure and runtime neutral: Web Crypto only, so it runs on the Edge runtime
 * and on Node 20 or later. No network, no storage.
 */

import { HEALTH_TERMS, RULES, type Normalizer, type Severity } from "./patterns";

export const SHIELD_VERSION = "3.1.0";

/** What to do when a CRITICAL identifier (SSN, DOB, tribal ID, MRN, plan ID) is present. */
export type CriticalPolicy = "block" | "tokenize";

export interface ShieldConfig {
  /** Tenant HMAC secret, 32 characters or more. */
  secret: string;
  /** Tenant protected terms dictionary. */
  terms?: string[];
  criticalPolicy?: CriticalPolicy;
}

export interface ShieldOptions {
  /** Names the caller already knows belong to people in this text. */
  knownNames?: string[];
}

export interface Finding {
  type: string;
  label: string;
  sev: Severity;
  count: number;
  hipaaIdentifier?: number;
}

export interface TermToken {
  token: string;
  count: number;
}

export type ShieldAction = "CLEAN" | "TOKENIZED" | "BLOCKED";

export interface ShieldResult {
  action: ShieldAction;
  /** Tokenized text. Null when the request is blocked. */
  sanitized: string | null;
  findings: Finding[];
  /** One entry per protected term found. Tokens and counts only, never the term. */
  terms: TermToken[];
  healthFound: string[];
  riskScore: number;
  riskLevel: Severity;
  isClean: boolean;
  totalFindings: number;
  criticalCount: number;
}

export const MIN_SECRET_LENGTH = 32;
const MAX_TERMS = 5000;
const MAX_KNOWN_NAMES = 50;
const MAX_NAME_CHARS = 80;
const TOKEN_HEX_CHARS = 16;

const SEVERITY_RANK: Record<Severity, number> = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };
const SEVERITY_SCORE: Record<Severity, number> = { LOW: 0, MEDIUM: 10, HIGH: 25, CRITICAL: 40 };

const TITLES = new Set([
  "mr", "mrs", "ms", "miss", "dr", "prof", "rev", "patient", "employee", "client", "resident", "citizen",
]);

/** Short or common words are never replaced on their own as a name part. */
const NAME_PART_STOP = new Set([
  "all", "and", "any", "are", "but", "can", "for", "from", "has", "have", "her", "him", "his",
  "not", "our", "she", "that", "the", "this", "was", "were", "who", "with", "you", "your",
]);

interface Span {
  start: number;
  end: number;
  type: string;
  label: string;
  severity: Severity;
  hipaa?: number;
  kind: "term" | "name" | "rule";
  prefix: string;
  keyInput: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function collapse(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

/** Whole-word match that also works for words with apostrophes or accents. */
function wholeWord(literal: string): RegExp {
  const body = escapeRegExp(collapse(literal)).replace(/ /g, "\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])`, "giu");
}

export function normalizeTerm(term: string): string {
  return collapse(term).toLowerCase();
}

function normalizeSpan(match: string, how: Normalizer): string {
  switch (how) {
    case "digits": {
      const digits = match.replace(/\D/g, "");
      return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
    }
    case "name": {
      const words = collapse(match).split(" ");
      const first = (words[0] || "").toLowerCase().replace(/\./g, "");
      const rest = TITLES.has(first) ? words.slice(1) : words;
      return rest.join(" ").toLowerCase();
    }
    case "value": {
      const chunks = collapse(match).split(/[\s:#]+/).filter(Boolean);
      return (chunks[chunks.length - 1] || "").toUpperCase();
    }
    default:
      return collapse(match).toLowerCase();
  }
}

function overlaps(spans: Span[], start: number, end: number): boolean {
  for (const s of spans) {
    if (start < s.end && end > s.start) return true;
  }
  return false;
}

async function importKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

async function hmacHex(key: CryptoKey, message: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Keyed fingerprint of a dictionary, so an audit row can say which version was in force. */
export async function dictionaryFingerprint(secret: string, terms: string[] = []): Promise<string> {
  const cleaned = cleanTerms(terms).map(normalizeTerm).sort();
  const key = await importKey(secret);
  return (await hmacHex(key, "dictionary\n" + cleaned.join("\n"))).slice(0, TOKEN_HEX_CHARS);
}

function cleanTerms(terms: unknown): string[] {
  if (!Array.isArray(terms)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of terms) {
    if (typeof t !== "string") continue;
    const norm = normalizeTerm(t);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(collapse(t));
    if (out.length >= MAX_TERMS) break;
  }
  return out;
}

/** Each known name, plus its usable single-word parts, all keyed to the full name. */
function expandKnownNames(names: unknown): Array<{ literal: string; keyInput: string }> {
  if (!Array.isArray(names)) return [];
  const out: Array<{ literal: string; keyInput: string }> = [];
  const seen = new Set<string>();
  for (const raw of names.slice(0, MAX_KNOWN_NAMES)) {
    if (typeof raw !== "string") continue;
    const full = collapse(raw).slice(0, MAX_NAME_CHARS);
    if (full.length < 2) continue;
    const keyInput = "NAME:" + full.toLowerCase();
    const literals = [full];
    for (const part of full.split(" ")) {
      const letters = part.replace(/[^\p{L}'-]/gu, "");
      if (letters.length >= 3 && !NAME_PART_STOP.has(letters.toLowerCase())) literals.push(letters);
    }
    for (const literal of literals) {
      const k = literal.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ literal, keyInput });
    }
  }
  return out.sort((a, b) => b.literal.length - a.literal.length);
}

/** One token and the original text it replaced, exactly as first written. */
export type RestorePair = [token: string, original: string];

export async function runShield(
  text: string,
  config: ShieldConfig,
  options: ShieldOptions = {},
): Promise<ShieldResult> {
  return (await shieldCore(text, config, options)).result;
}

/** As runShield, plus the pairs needed to build a sealed restore vault. */
export async function runShieldWithPairs(
  text: string,
  config: ShieldConfig,
  options: ShieldOptions = {},
): Promise<{ result: ShieldResult; pairs: RestorePair[] }> {
  return shieldCore(text, config, options);
}

async function shieldCore(
  text: string,
  config: ShieldConfig,
  options: ShieldOptions,
): Promise<{ result: ShieldResult; pairs: RestorePair[] }> {
  if (typeof config.secret !== "string" || config.secret.length < MIN_SECRET_LENGTH) {
    throw new Error("Shield secret is missing or too short");
  }
  const spans: Span[] = [];

  // 1. Tenant protected terms, longest first so a phrase wins over its fragments.
  const terms = cleanTerms(config.terms).sort((a, b) => b.length - a.length);
  for (const term of terms) {
    for (const m of text.matchAll(wholeWord(term))) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (overlaps(spans, start, end)) continue;
      spans.push({
        start, end, type: "PROTECTED_TERM", label: "Protected term", severity: "LOW",
        kind: "term", prefix: "SOVEREIGN", keyInput: normalizeTerm(term),
      });
    }
  }

  // 2. Names the caller already knows.
  for (const { literal, keyInput } of expandKnownNames(options.knownNames)) {
    for (const m of text.matchAll(wholeWord(literal))) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (overlaps(spans, start, end)) continue;
      spans.push({
        start, end, type: "KNOWN_NAME", label: "Known name", severity: "HIGH", hipaa: 1,
        kind: "name", prefix: "NAME", keyInput,
      });
    }
  }

  // 3. Identifier patterns, in priority order.
  for (const rule of RULES) {
    for (const m of text.matchAll(new RegExp(rule.source, rule.flags))) {
      const match = m[0];
      if (!match) continue;
      if (rule.reject && rule.reject(match)) continue;
      const start = m.index ?? 0;
      const end = start + match.length;
      if (overlaps(spans, start, end)) continue;
      spans.push({
        start, end, type: rule.type, label: rule.label, severity: rule.severity, hipaa: rule.hipaa,
        kind: "rule", prefix: rule.type,
        keyInput: `${rule.type}:${normalizeSpan(match, rule.normalize)}`,
      });
    }
  }

  spans.sort((a, b) => a.start - b.start);

  // Findings by type. Protected terms are reported separately.
  const byType = new Map<string, Finding>();
  for (const s of spans) {
    if (s.kind === "term") continue;
    const existing = byType.get(s.type);
    if (existing) {
      existing.count += 1;
    } else {
      byType.set(s.type, {
        type: s.type, label: s.label, sev: s.severity, count: 1,
        ...(typeof s.hipaa === "number" ? { hipaaIdentifier: s.hipaa } : {}),
      });
    }
  }
  const findings = Array.from(byType.values()).sort(
    (a, b) => SEVERITY_RANK[b.sev] - SEVERITY_RANK[a.sev] || a.type.localeCompare(b.type),
  );

  let riskScore = 0;
  let riskLevel: Severity = "LOW";
  for (const f of findings) {
    riskScore += SEVERITY_SCORE[f.sev];
    if (SEVERITY_RANK[f.sev] > SEVERITY_RANK[riskLevel]) riskLevel = f.sev;
  }
  riskScore = Math.min(riskScore, 100);

  const criticalCount = findings.filter((f) => f.sev === "CRITICAL").reduce((n, f) => n + f.count, 0);
  const totalFindings = findings.reduce((n, f) => n + f.count, 0);
  const termSpanCount = spans.filter((s) => s.kind === "term").length;
  const isClean = totalFindings === 0 && termSpanCount === 0;

  const lower = text.toLowerCase();
  const healthFound = HEALTH_TERMS.filter((t) => lower.includes(t));

  const base = { findings, healthFound, riskScore, riskLevel, isClean, totalFindings, criticalCount };

  const policy: CriticalPolicy = config.criticalPolicy === "tokenize" ? "tokenize" : "block";
  if (criticalCount > 0 && policy === "block") {
    return { result: { action: "BLOCKED", sanitized: null, terms: [], ...base }, pairs: [] };
  }

  // Tokenize. One HMAC per distinct value.
  const key = await importKey(config.secret);
  const tokenCache = new Map<string, string>();
  const tokenFor = async (s: Span): Promise<string> => {
    const cacheKey = s.prefix + "\u0000" + s.keyInput;
    let token = tokenCache.get(cacheKey);
    if (!token) {
      token = `[${s.prefix}_${(await hmacHex(key, s.keyInput)).slice(0, TOKEN_HEX_CHARS)}]`;
      tokenCache.set(cacheKey, token);
    }
    return token;
  };

  let out = "";
  let cursor = 0;
  const termCounts = new Map<string, number>();
  const originals = new Map<string, string>();
  for (const s of spans) {
    const token = await tokenFor(s);
    if (!originals.has(token)) originals.set(token, text.slice(s.start, s.end));
    out += text.slice(cursor, s.start) + token;
    cursor = s.end;
    if (s.kind === "term") termCounts.set(token, (termCounts.get(token) || 0) + 1);
  }
  out += text.slice(cursor);

  return {
    result: {
      action: isClean ? "CLEAN" : "TOKENIZED",
      sanitized: out,
      terms: Array.from(termCounts, ([token, count]) => ({ token, count })),
      ...base,
    },
    pairs: Array.from(originals),
  };
}
