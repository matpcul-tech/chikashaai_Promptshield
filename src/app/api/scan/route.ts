import { NextRequest, NextResponse } from "next/server";
import { requestContext, writeAudit } from "@/lib/shield/audit";
import { dictionaryFingerprint, runShield, SHIELD_VERSION } from "@/lib/shield/engine";
import { authenticateTenant, criticalPolicyFor, loadTenants } from "@/lib/shield/tenants";

export const runtime = "edge";

// Bound the work a single request can ask for.
const MAX_TEXT_CHARS = 20000;

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateTenant(
      loadTenants(),
      req.headers.get("x-tenant-id"),
      req.headers.get("authorization"),
    );
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
    }
    const { tenantId, tenant } = auth;

    const body = await req.json().catch(() => null);
    const text = body && typeof body.text === "string" ? body.text : "";
    if (!text) {
      return NextResponse.json({ error: "No text provided", code: "NO_TEXT" }, { status: 400 });
    }
    if (text.length > MAX_TEXT_CHARS) {
      return NextResponse.json(
        { error: `Text is longer than ${MAX_TEXT_CHARS} characters`, code: "TOO_LARGE" },
        { status: 413 },
      );
    }
    const knownNames = Array.isArray(body.knownNames)
      ? body.knownNames.filter((n: unknown): n is string => typeof n === "string")
      : [];

    const result = await runShield(
      text,
      { secret: tenant.secret, terms: tenant.terms, criticalPolicy: criticalPolicyFor(tenant) },
      { knownNames },
    );

    const categories: Record<string, number> = {};
    for (const f of result.findings) categories[f.type] = f.count;
    const ctx = requestContext(req.headers);
    const audit = await writeAudit({
      tenantId,
      action: result.action,
      riskLevel: result.riskLevel,
      riskScore: result.riskScore,
      categories,
      termCount: result.terms.reduce((n, t) => n + t.count, 0),
      dictionaryFingerprint: await dictionaryFingerprint(tenant.secret, tenant.terms),
      inputChars: text.length,
      shieldVersion: SHIELD_VERSION,
      ip: ctx.ip,
      userAgent: ctx.userAgent,
    });

    // The response carries the tokenized text, categories and counts.
    // It never carries an original value or a value-to-token mapping.
    return NextResponse.json({
      ...result,
      tenantId,
      isDemo: tenant.demo === true,
      audit,
      shieldVersion: SHIELD_VERSION,
      timestamp: new Date().toISOString(),
    });
  } catch {
    return NextResponse.json({ error: "Scan error", code: "SCAN_ERROR" }, { status: 500 });
  }
}
