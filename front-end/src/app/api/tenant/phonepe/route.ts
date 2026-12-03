import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { canAccessPermission } from "@/core/tenancy/scope";
import { createRateLimitKey, isSameOrigin } from "@/lib/server/http";
import { getPlatformStore, getSecretVault } from "@/lib/server/platform";
import { getTenantOwnerSession } from "@/lib/server/session";
import { getServerEnv } from "@/lib/server/env";

const PhonePeInputSchema = z
  .object({
    merchantId: z.string().trim().min(1).max(80),
    saltKey: z.string().trim().min(16).max(2048).optional(),
    saltIndex: z.number().int().min(1).max(3).optional(),
    webhookSecret: z.string().trim().min(16).max(2048).optional(),
    mode: z.enum(["test", "live"]).default("test"),
  })
  .strict();

export async function GET() {
  const session = await getTenantOwnerSession();
  if (!session || session.scope.kind !== "tenant") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "tenant:read")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const settings = await getPlatformStore().getTenantStoreSettings(
    session.scope.id,
    session.scope.hostId,
    "",
  );
  const config = settings.payments.phonepeConfig;
  return NextResponse.json({
    connection: config
      ? {
          merchantId: config.merchantId,
          mode: config.mode,
          credentialsConfigured: true,
        }
      : null,
  });
}

export async function PUT(request: Request) {
  const session = await getTenantOwnerSession();
  if (!session || session.scope.kind !== "tenant") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "tenant:write")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const parsed = PhonePeInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const env = getServerEnv();
  if (
    parsed.data.mode === "live" &&
    (!env.PHONEPE_LIVE_ENABLED || !env.PHONEPE_LIVE_APPROVAL_CONFIRMED)
  ) {
    return NextResponse.json(
      { error: "phonepe_live_not_approved" },
      { status: 503 },
    );
  }
  const store = getPlatformStore();
  const allowed = await store.consumeRateLimit({
    key: createRateLimitKey(request, "tenant-phonepe-config", session.userId),
    limit: 10,
    windowMs: 15 * 60 * 1000,
    now: Date.now(),
  });
  if (!allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const settings = await store.getTenantStoreSettings(
    session.scope.id,
    session.scope.hostId,
    "",
  );
  const existing = settings.payments.phonepeConfig;
  const hasCompleteCredentials =
    Boolean(parsed.data.saltKey) &&
    parsed.data.saltIndex !== undefined &&
    Boolean(parsed.data.webhookSecret);
  if (!hasCompleteCredentials && !existing) {
    return NextResponse.json(
      { error: "phonepe_credentials_required" },
      { status: 400 },
    );
  }
  const vault = getSecretVault();
  let credentialsRef = existing?.credentialsRef;
  let newRef: string | undefined;
  if (hasCompleteCredentials) {
    newRef = await vault.putSecret({
      tenantId: session.scope.id,
      name: "tenant-phonepe-credentials",
      value: JSON.stringify({
        merchantId: parsed.data.merchantId,
        saltKey: parsed.data.saltKey,
        saltIndex: parsed.data.saltIndex,
        webhookSecret: parsed.data.webhookSecret,
      }),
    });
    credentialsRef = newRef;
  }
  if (!credentialsRef) {
    return NextResponse.json(
      { error: "phonepe_credentials_required" },
      { status: 400 },
    );
  }
  const now = new Date().toISOString();
  const saved = await store.updateTenantStoreSettings({
    tenantId: session.scope.id,
    hostId: session.scope.hostId,
    settings: {
      ...settings,
      payments: {
        ...settings.payments,
        phonepe: true,
        phonepeConfig: {
          merchantId: parsed.data.merchantId,
          credentialsRef,
          mode: parsed.data.mode,
        },
      },
    },
    updatedAt: now,
    auditEvent: {
      id: randomUUID(),
      actorId: session.userId,
      scope: session.scope,
      action: "tenant.phonepe.updated",
      resourceType: "tenant_phonepe",
      resourceId: session.scope.id,
      createdAt: now,
    },
  });
  if (!saved) {
    if (newRef) await vault.deleteSecret(newRef);
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  if (newRef && existing && existing.credentialsRef !== newRef) {
    await vault.deleteSecret(existing.credentialsRef).catch(() => undefined);
  }
  return NextResponse.json({
    connection: {
      merchantId: parsed.data.merchantId,
      mode: parsed.data.mode,
      credentialsConfigured: true,
    },
  });
}

export async function DELETE(request: Request) {
  const session = await getTenantOwnerSession();
  if (!session || session.scope.kind !== "tenant") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "tenant:write")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }
  const store = getPlatformStore();
  const settings = await store.getTenantStoreSettings(
    session.scope.id,
    session.scope.hostId,
    "",
  );
  const existing = settings.payments.phonepeConfig;
  if (!existing) {
    return NextResponse.json(
      { error: "phonepe_not_configured" },
      { status: 404 },
    );
  }
  const now = new Date().toISOString();
  const saved = await store.updateTenantStoreSettings({
    tenantId: session.scope.id,
    hostId: session.scope.hostId,
    settings: {
      ...settings,
      payments: {
        ...settings.payments,
        phonepe: false,
        phonepeConfig: undefined,
      },
    },
    updatedAt: now,
    auditEvent: {
      id: randomUUID(),
      actorId: session.userId,
      scope: session.scope,
      action: "tenant.phonepe.deleted",
      resourceType: "tenant_phonepe",
      resourceId: session.scope.id,
      createdAt: now,
    },
  });
  if (!saved) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  await getSecretVault().deleteSecret(existing.credentialsRef);
  return NextResponse.json({ connection: null });
}
