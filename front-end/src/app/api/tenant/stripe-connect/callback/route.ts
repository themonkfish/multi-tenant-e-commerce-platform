import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getPlatformStore } from "@/lib/server/platform";
import { getTenantOwnerSession } from "@/lib/server/session";
import { invalidateTenantSettingsCache } from "@/lib/server/tenant-cache";
import { retrieveStripeConnectAccount } from "@/lib/server/stripe-payments";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const session = await getTenantOwnerSession();
  if (!session || session.scope.kind !== "tenant") {
    return NextResponse.redirect(new URL("/en/tenant", request.url));
  }
  const accountId = new URL(request.url).searchParams.get("accountId");
  if (!accountId) {
    return NextResponse.redirect(new URL("/en/tenant", request.url));
  }
  const store = getPlatformStore();
  const settings = await store.getTenantStoreSettings(
    session.scope.id,
    session.scope.hostId,
    "",
  );
  const config = settings.payments.stripeConnectConfig;
  if (!config || config.accountId !== accountId) {
    return NextResponse.redirect(new URL("/en/tenant", request.url));
  }
  try {
    const account = await retrieveStripeConnectAccount(accountId);
    const now = new Date().toISOString();
    await store.updateTenantStoreSettings({
      tenantId: session.scope.id,
      hostId: session.scope.hostId,
      settings: {
        ...settings,
        payments: {
          ...settings.payments,
          stripeConnectConfig: {
            ...config,
            chargesEnabled: account.charges_enabled,
            payoutsEnabled: account.payouts_enabled,
            detailsSubmitted: account.details_submitted,
          },
        },
      },
      updatedAt: now,
      auditEvent: {
        id: randomUUID(),
        actorId: session.userId,
        scope: session.scope,
        action: "tenant.stripe_connect.reconciled",
        resourceType: "tenant_stripe_connect",
        resourceId: accountId,
        createdAt: now,
      },
    });
    invalidateTenantSettingsCache(session.scope.hostId, session.scope.id);
  } catch {
    // The next status check can retry provider reconciliation.
  }
  return NextResponse.redirect(new URL("/en/tenant", request.url));
}
