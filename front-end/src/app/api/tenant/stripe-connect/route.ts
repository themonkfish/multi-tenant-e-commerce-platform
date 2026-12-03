import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { canAccessPermission } from "@/core/tenancy/scope";
import { getServerEnv } from "@/lib/server/env";
import { createRateLimitKey, isSameOrigin } from "@/lib/server/http";
import { getPlatformStore } from "@/lib/server/platform";
import { getTenantOwnerSession } from "@/lib/server/session";
import { invalidateTenantSettingsCache } from "@/lib/server/tenant-cache";
import {
  createStripeConnectAccount,
  createStripeConnectAccountLink,
  retrieveStripeConnectAccount,
  StripePaymentConfigurationError,
  getStripeConfiguration,
} from "@/lib/server/stripe-payments";

export const runtime = "nodejs";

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
  const config = settings.payments.stripeConnectConfig;
  if (!config) return NextResponse.json({ connection: null });
  try {
    const account = await retrieveStripeConnectAccount(config.accountId);
    return NextResponse.json({
      connection: {
        accountId: config.accountId,
        country: config.country,
        mode: config.mode,
        chargesEnabled: account.charges_enabled,
        payoutsEnabled: account.payouts_enabled,
        detailsSubmitted: account.details_submitted,
      },
    });
  } catch {
    return NextResponse.json(
      { error: "stripe_connect_unavailable" },
      { status: 502 },
    );
  }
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
  const origin = request.headers.get("origin");
  if (!origin) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }
  const store = getPlatformStore();
  const allowed = await store.consumeRateLimit({
    key: createRateLimitKey(request, "tenant-stripe-connect", session.userId),
    limit: 10,
    windowMs: 15 * 60 * 1000,
    now: Date.now(),
  });
  if (!allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const env = getServerEnv();
  if (
    !env.STRIPE_CONNECT_ENABLED ||
    !env.STRIPE_CONNECT_APPROVAL_CONFIRMED ||
    !env.STRIPE_CONNECT_COUNTRY
  ) {
    return NextResponse.json(
      { error: "stripe_connect_country_not_configured" },
      { status: 503 },
    );
  }

  try {
    const { mode } = getStripeConfiguration();
    const settings = await store.getTenantStoreSettings(
      session.scope.id,
      session.scope.hostId,
      "",
    );
    let config = settings.payments.stripeConnectConfig;
    if (
      config &&
      (config.mode !== mode || config.country !== env.STRIPE_CONNECT_COUNTRY)
    ) {
      return NextResponse.json(
        { error: "stripe_connect_configuration_mismatch" },
        { status: 409 },
      );
    }

    if (!config) {
      const account = await createStripeConnectAccount({
        tenantId: session.scope.id,
        hostId: session.scope.hostId,
        country: env.STRIPE_CONNECT_COUNTRY,
      });
      config = {
        accountId: account.id,
        mode,
        country: env.STRIPE_CONNECT_COUNTRY,
        chargesEnabled: false,
        payoutsEnabled: false,
        detailsSubmitted: false,
      };
      const now = new Date().toISOString();
      await store.updateTenantStoreSettings({
        tenantId: session.scope.id,
        hostId: session.scope.hostId,
        settings: {
          ...settings,
          payments: {
            ...settings.payments,
            stripe: true,
            stripeConnectConfig: config,
          },
        },
        updatedAt: now,
        auditEvent: {
          id: randomUUID(),
          actorId: session.userId,
          scope: session.scope,
          action: "tenant.stripe_connect.started",
          resourceType: "tenant_stripe_connect",
          resourceId: account.id,
          createdAt: now,
        },
      });
      invalidateTenantSettingsCache(session.scope.hostId, session.scope.id);
    }

    const returnUrl = new URL("/api/tenant/stripe-connect/callback", origin);
    returnUrl.searchParams.set("accountId", config.accountId);
    const refreshUrl = new URL("/api/tenant/stripe-connect/refresh", origin);
    refreshUrl.searchParams.set("accountId", config.accountId);
    const link = await createStripeConnectAccountLink({
      accountId: config.accountId,
      refreshUrl: refreshUrl.toString(),
      returnUrl: returnUrl.toString(),
    });
    if (!link.url) {
      return NextResponse.json(
        { error: "stripe_connect_link_unavailable" },
        { status: 502 },
      );
    }
    return NextResponse.json({ url: link.url });
  } catch (error) {
    if (error instanceof StripePaymentConfigurationError) {
      return NextResponse.json(
        { error: "payment_not_configured" },
        { status: 503 },
      );
    }
    console.error("Stripe Connect account setup failed", error);
    return NextResponse.json(
      { error: "stripe_connect_provider_unavailable" },
      { status: 502 },
    );
  }
}

export async function DELETE(request: Request) {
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
  const store = getPlatformStore();
  const settings = await store.getTenantStoreSettings(
    session.scope.id,
    session.scope.hostId,
    "",
  );
  if (!settings.payments.stripeConnectConfig) {
    return NextResponse.json(
      { error: "stripe_connect_not_configured" },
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
        stripeConnectConfig: undefined,
      },
    },
    updatedAt: now,
    auditEvent: {
      id: randomUUID(),
      actorId: session.userId,
      scope: session.scope,
      action: "tenant.stripe_connect.disconnected",
      resourceType: "tenant_stripe_connect",
      resourceId: settings.payments.stripeConnectConfig.accountId,
      createdAt: now,
    },
  });
  if (!saved) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  invalidateTenantSettingsCache(session.scope.hostId, session.scope.id);
  return NextResponse.json({ connection: null });
}
