/**
 * Append-only audit record for the Sovereign Prompt Shield.
 *
 * One row per scan: who (tenant), when, what was decided, and which kinds of
 * identifier were found with their counts. A row never holds the text, an
 * original value, or a token.
 *
 * The store is a Postgres table reached over PostgREST (Supabase works as is).
 * See supabase/migrations for the table. When SHIELD_AUDIT_URL and
 * SHIELD_AUDIT_KEY are not set, nothing is written and the scan response says
 * so plainly with audit: "not_configured". The Shield never claims a log it
 * did not write.
 */

import type { ShieldAction } from "./engine";

export type AuditStatus = "written" | "not_configured" | "failed";

export interface AuditEntry {
  tenantId: string;
  action: ShieldAction;
  riskLevel: string;
  riskScore: number;
  /** Category to count, for example { PHONE: 2, SSN: 1 }. */
  categories: Record<string, number>;
  termCount: number;
  dictionaryFingerprint: string;
  inputChars: number;
  shieldVersion: string;
  ip?: string | null;
  userAgent?: string | null;
}

export function auditConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean((env.SHIELD_AUDIT_URL || "").trim() && (env.SHIELD_AUDIT_KEY || "").trim());
}

export function requestContext(headers: Headers): { ip: string | null; userAgent: string | null } {
  const ip = headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || null;
  return { ip, userAgent: headers.get("user-agent") };
}

export async function writeAudit(
  entry: AuditEntry,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<AuditStatus> {
  const base = (env.SHIELD_AUDIT_URL || "").trim().replace(/\/+$/, "");
  const key = (env.SHIELD_AUDIT_KEY || "").trim();
  if (!base || !key) return "not_configured";
  try {
    const r = await fetchImpl(`${base}/rest/v1/shield_audit_log`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: key,
        Authorization: `Bearer ${key}`,
        Prefer: "return=minimal",
      },
      body: JSON.stringify([
        {
          tenant_id: entry.tenantId,
          action: entry.action,
          risk_level: entry.riskLevel,
          risk_score: entry.riskScore,
          categories: entry.categories,
          term_count: entry.termCount,
          dictionary_fingerprint: entry.dictionaryFingerprint,
          input_chars: entry.inputChars,
          shield_version: entry.shieldVersion,
          ip: entry.ip ?? null,
          user_agent: entry.userAgent ?? null,
        },
      ]),
    });
    if (!r.ok) {
      console.error("[shield audit] write failed", r.status);
      return "failed";
    }
    return "written";
  } catch (e) {
    console.error("[shield audit] write threw", (e as Error).message);
    return "failed";
  }
}
