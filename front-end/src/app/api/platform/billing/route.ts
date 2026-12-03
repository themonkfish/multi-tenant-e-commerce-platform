import { NextResponse } from "next/server";
import { z } from "zod";
import { canAccessPermission } from "@/core/tenancy/scope";
import { isSameOrigin } from "@/lib/server/http";
import { getPlatformStore } from "@/lib/server/platform";
import { getSuperAdminSession } from "@/lib/server/session";
import {
  createStripeBillingCheckout,
  createStripeBillingPortal,
  StripePaymentConfigurationError,
} from "@/lib/server/stripe-payments";

const BillingActionSchema = z
  .object({
    action: z.enum(["checkout", "portal"]),
    hostId: z.uuid(),
  })
  .strict();

export async function POST(request: Request) {
  const session = await getSuperAdminSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "platform:write")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const parsed = BillingActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const store = getPlatformStore();
  const host = (await store.listHosts()).find(
    (candidate) => candidate.id === parsed.data.hostId,
  );
  if (!host) {
    return NextResponse.json({ error: "host_not_found" }, { status: 404 });
  }
  const origin = request.headers.get("origin");
  if (!origin) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }
  try {
    if (parsed.data.action === "checkout") {
      const locale = "en";
      const successUrl = new URL(`/${locale}/super-admin`, origin);
      successUrl.searchParams.set("billing", "success");
      const cancelUrl = new URL(`/${locale}/super-admin`, origin);
      cancelUrl.searchParams.set("billing", "cancelled");
      const checkout = await createStripeBillingCheckout({
        hostId: host.id,
        successUrl: successUrl.toString(),
        cancelUrl: cancelUrl.toString(),
      });
      if (!checkout.url) {
        return NextResponse.json(
          { error: "billing_checkout_unavailable" },
          { status: 502 },
        );
      }
      return NextResponse.json({ url: checkout.url });
    }
    const billing = await store.getPlatformBillingRecord(host.id);
    if (!billing?.customerId) {
      return NextResponse.json(
        { error: "billing_customer_not_found" },
        { status: 404 },
      );
    }
    const returnUrl = new URL("/en/super-admin", origin);
    const portal = await createStripeBillingPortal({
      customerId: billing.customerId,
      returnUrl: returnUrl.toString(),
    });
    return NextResponse.json({ url: portal.url });
  } catch (error) {
    if (error instanceof StripePaymentConfigurationError) {
      return NextResponse.json(
        { error: "payment_not_configured" },
        { status: 503 },
      );
    }
    console.error("Platform billing session creation failed", error);
    return NextResponse.json(
      { error: "billing_provider_unavailable" },
      { status: 502 },
    );
  }
}
