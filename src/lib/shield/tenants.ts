/**
 * Tenant registry for the Sovereign Prompt Shield.
 *
 * SHIELD_TENANTS is a server-side JSON object mapping a tenant id to its
 * record. Each tenant has its own API key, its own HMAC secret and its own
 * protected terms dictionary. There is no default or shared key: if the
 * registry is missing the Shield refuses every request.
 */

import { MIN_SECRET_LENGTH, type CriticalPolicy } from "./engine";

export interface TenantConfig {
  /** API key the caller presents as "Authorization: Bearer <key>". */
  key: string;
  /** HMAC-SHA-256 secret. Every token this tenant produces is keyed by it. */
  secret: string;
  /** Protected terms dictionary. There is no built-in list. */
  terms?: string[];
  /** Marks a demo tenant in scan responses. */
  demo?: boolean;
  /** "block" refuses text holding a critical identifier. "tokenize" replaces it. */
  criticalPolicy?: CriticalPolicy;
  /**
   * The tenant's restore PUBLIC key (RSA-OAEP, JWK). The Shield uses it to
   * seal the token-to-original pairs of each scan. Only the matching private
   * key, which the tenant keeps and the Shield never sees, can open them.
   */
  restorePublicKey?: JsonWebKey;
}

export type TenantLookup =
  | { ok: true; tenantId: string; tenant: TenantConfig }
  | { ok: false; status: 401 | 503; code: "NOT_CONFIGURED" | "UNAUTHORIZED" | "WEAK_SECRET"; error: string };

export function loadTenants(raw: string | undefined = process.env.SHIELD_TENANTS): Record<string, TenantConfig> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, TenantConfig>;
  } catch {
    return null;
  }
}

async function sha256(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

/**
 * Compare two secrets without leaking where, or whether, they differ.
 * Both sides are hashed first so the comparison length is always the same.
 */
export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([sha256(a), sha256(b)]);
  let acc = 0;
  for (let i = 0; i < ha.length; i++) acc |= ha[i] ^ hb[i];
  return acc === 0;
}

/** Demo tenants show tokenization. Every other tenant blocks critical identifiers unless it opts out. */
export function criticalPolicyFor(tenant: TenantConfig): CriticalPolicy {
  if (tenant.criticalPolicy === "block" || tenant.criticalPolicy === "tokenize") return tenant.criticalPolicy;
  return tenant.demo === true ? "tokenize" : "block";
}

export async function authenticateTenant(
  tenants: Record<string, TenantConfig> | null,
  tenantId: string | null,
  authorization: string | null,
): Promise<TenantLookup> {
  if (!tenants) {
    return { ok: false, status: 503, code: "NOT_CONFIGURED", error: "Shield tenant registry is not configured" };
  }
  const header = authorization ?? "";
  const providedKey = header.startsWith("Bearer ") ? header.slice(7) : "";
  const tenant = tenantId && Object.prototype.hasOwnProperty.call(tenants, tenantId) ? tenants[tenantId] : undefined;
  // Always run one comparison so a missing tenant takes as long as a wrong key.
  const expected = tenant && typeof tenant.key === "string" && tenant.key ? tenant.key : "\u0000no-such-tenant";
  const match = await constantTimeEqual(providedKey, expected);
  if (!tenantId || !tenant || !providedKey || !match) {
    return { ok: false, status: 401, code: "UNAUTHORIZED", error: "Invalid tenant credentials" };
  }
  if (typeof tenant.secret !== "string" || tenant.secret.length < MIN_SECRET_LENGTH) {
    return { ok: false, status: 503, code: "WEAK_SECRET", error: "Tenant secret is missing or too short" };
  }
  return { ok: true, tenantId, tenant };
}
