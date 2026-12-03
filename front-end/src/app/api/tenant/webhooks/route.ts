import { randomBytes, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { TenantWebhookEventSchema } from "@/core/domain/host-portal";
import { canAccessPermission } from "@/core/tenancy/scope";
import { createRateLimitKey, isSameOrigin } from "@/lib/server/http";
import { getPlatformStore, getSecretVault } from "@/lib/server/platform";
import { getTenantOwnerSession } from "@/lib/server/session";
import { deliverTenantWebhook } from "@/lib/server/tenant-webhooks";

const WebhookInputSchema = z
  .object({
    url: z.url({ protocol: /^https$/ }),
    events: z.array(TenantWebhookEventSchema).min(1).max(4),
    secret: z.string().min(16).max(2048).optional(),
    active: z.boolean().default(true),
  })
  .strict();

export async function GET() {
  const session = await getTenantOwnerSession();
  if (!session || session.scope.kind !== "tenant") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "settings:read")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const store = getPlatformStore();
  const config = await store.getTenantWebhookConfig(
    session.scope.id,
    session.scope.hostId,
  );
  const deliveries = await store.listTenantWebhookDeliveries(
    session.scope.id,
    session.scope.hostId,
    50,
  );
  return NextResponse.json({
    webhook: config
      ? {
          id: config.id,
          url: config.url,
          events: config.events,
          active: config.active,
          secretConfigured: true,
          createdAt: config.createdAt,
          updatedAt: config.updatedAt,
        }
      : null,
    deliveries,
  });
}

export async function PUT(request: Request) {
  const session = await getTenantOwnerSession();
  if (!session || session.scope.kind !== "tenant") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "settings:write")) {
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
  const parsed = WebhookInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const store = getPlatformStore();
  const allowed = await store.consumeRateLimit({
    key: createRateLimitKey(request, "tenant-webhook-update", session.userId),
    limit: 10,
    windowMs: 15 * 60 * 1000,
    now: Date.now(),
  });
  if (!allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const now = new Date().toISOString();
  const existing = await store.getTenantWebhookConfig(
    session.scope.id,
    session.scope.hostId,
  );
  const vault = getSecretVault();
  let secretRef = existing?.secretRef;
  let suppliedRef: string | undefined;
  if (parsed.data.secret) {
    suppliedRef = await vault.putSecret({
      tenantId: session.scope.id,
      name: "tenant-webhook-secret",
      value: parsed.data.secret,
    });
    secretRef = suppliedRef;
  }
  if (!secretRef) {
    suppliedRef = await vault.putSecret({
      tenantId: session.scope.id,
      name: "tenant-webhook-secret",
      value: randomBytes(32).toString("base64url"),
    });
    secretRef = suppliedRef;
  }

  const config = await store.upsertTenantWebhookConfig({
    id: existing?.id ?? randomUUID(),
    tenantId: session.scope.id,
    hostId: session.scope.hostId,
    url: parsed.data.url.toString(),
    secretRef,
    events: [...new Set(parsed.data.events)],
    active: parsed.data.active,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  });
  if (suppliedRef && existing && existing.secretRef !== suppliedRef) {
    await vault.deleteSecret(existing.secretRef).catch(() => undefined);
  }
  await store.appendAuditEvent({
    id: randomUUID(),
    actorId: session.userId,
    scope: session.scope,
    action: "tenant.webhook.updated",
    resourceType: "tenant_webhook",
    resourceId: config.id,
    createdAt: now,
  });
  return NextResponse.json({
    webhook: {
      id: config.id,
      url: config.url,
      events: config.events,
      active: config.active,
      secretConfigured: true,
      createdAt: config.createdAt,
      updatedAt: config.updatedAt,
      ...(parsed.data.secret ? { secretRotated: true } : {}),
    },
  });
}

export async function POST(request: Request) {
  const session = await getTenantOwnerSession();
  if (!session || session.scope.kind !== "tenant") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "settings:write")) {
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
  const parsed = z.object({ deliveryId: z.uuid() }).strict().safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const store = getPlatformStore();
  const delivery = await store.getTenantWebhookDelivery(
    session.scope.id,
    session.scope.hostId,
    parsed.data.deliveryId,
  );
  if (!delivery) {
    return NextResponse.json({ error: "delivery_not_found" }, { status: 404 });
  }
  if (delivery.status === "pending") {
    return NextResponse.json(
      { error: "delivery_already_pending" },
      { status: 409 },
    );
  }
  const reset = await store.updateTenantWebhookDelivery({
    ...delivery,
    status: "pending",
    attempts: 0,
    lastStatusCode: undefined,
    lastError: undefined,
    nextRetryAt: undefined,
    updatedAt: new Date().toISOString(),
  });
  if (!reset) {
    return NextResponse.json({ error: "delivery_not_found" }, { status: 404 });
  }
  const result = await deliverTenantWebhook({
    tenantId: session.scope.id,
    hostId: session.scope.hostId,
    deliveryId: parsed.data.deliveryId,
  });
  const updated = await store.getTenantWebhookDelivery(
    session.scope.id,
    session.scope.hostId,
    parsed.data.deliveryId,
  );
  return NextResponse.json(
    {
      delivery: updated,
      result: {
        ok: result.ok,
        statusCode: result.statusCode,
        error: result.error,
      },
    },
    { status: result.ok ? 200 : 202 },
  );
}

export async function DELETE(request: Request) {
  const session = await getTenantOwnerSession();
  if (!session || session.scope.kind !== "tenant") {
    return NextResponse.json({ error: "unauthorized" }, { status: 403 });
  }
  if (!canAccessPermission(session, "settings:write")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }
  const store = getPlatformStore();
  const existing = await store.getTenantWebhookConfig(
    session.scope.id,
    session.scope.hostId,
  );
  if (!existing) {
    return NextResponse.json(
      { error: "webhook_not_configured" },
      { status: 404 },
    );
  }
  if (
    !(await store.deleteTenantWebhookConfig(
      session.scope.id,
      session.scope.hostId,
    ))
  ) {
    return NextResponse.json(
      { error: "webhook_not_configured" },
      { status: 404 },
    );
  }
  await getSecretVault()
    .deleteSecret(existing.secretRef)
    .catch(() => undefined);
  await store.appendAuditEvent({
    id: randomUUID(),
    actorId: session.userId,
    scope: session.scope,
    action: "tenant.webhook.deleted",
    resourceType: "tenant_webhook",
    resourceId: existing.id,
    createdAt: new Date().toISOString(),
  });
  return NextResponse.json({ deleted: true });
}
