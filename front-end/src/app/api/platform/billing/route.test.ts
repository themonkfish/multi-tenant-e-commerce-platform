import { afterEach, describe, expect, it, vi } from "vitest";

const {
  getSuperAdminSession,
  getPlatformStore,
  canAccessPermission,
  isSameOrigin,
  createStripeBillingCheckout,
  createStripeBillingPortal,
} = vi.hoisted(() => ({
  getSuperAdminSession: vi.fn(),
  getPlatformStore: vi.fn(),
  canAccessPermission: vi.fn(),
  isSameOrigin: vi.fn(),
  createStripeBillingCheckout: vi.fn(),
  createStripeBillingPortal: vi.fn(),
}));

vi.mock("@/lib/server/session", () => ({ getSuperAdminSession }));
vi.mock("@/lib/server/platform", () => ({ getPlatformStore }));
vi.mock("@/core/tenancy/scope", () => ({ canAccessPermission }));
vi.mock("@/lib/server/http", () => ({ isSameOrigin }));
vi.mock("@/lib/server/stripe-payments", () => ({
  createStripeBillingCheckout,
  createStripeBillingPortal,
  StripePaymentConfigurationError: class StripePaymentConfigurationError extends Error {},
}));

import { POST } from "./route";

const hostId = "550e8400-e29b-41d4-a716-446655440010";

function billingRequest(body: unknown) {
  return new Request("https://admin.example.com/api/platform/billing", {
    method: "POST",
    headers: {
      origin: "https://admin.example.com",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

describe("POST /api/platform/billing", () => {
  afterEach(() => vi.clearAllMocks());

  it("starts a scoped Stripe subscription checkout", async () => {
    getSuperAdminSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440020",
      role: "super_admin",
      scope: { kind: "platform", id: "platform" },
      permissions: ["platform:write"],
    });
    canAccessPermission.mockReturnValue(true);
    isSameOrigin.mockReturnValue(true);
    getPlatformStore.mockReturnValue({
      listHosts: vi.fn().mockResolvedValue([{ id: hostId }]),
    });
    createStripeBillingCheckout.mockResolvedValue({
      url: "https://checkout.stripe.com/c/pay/test",
    });

    const response = await POST(billingRequest({ action: "checkout", hostId }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      url: "https://checkout.stripe.com/c/pay/test",
    });
  });

  it("opens a customer portal only after reconciliation", async () => {
    getSuperAdminSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440020",
      role: "super_admin",
      scope: { kind: "platform", id: "platform" },
      permissions: ["platform:write"],
    });
    canAccessPermission.mockReturnValue(true);
    isSameOrigin.mockReturnValue(true);
    getPlatformStore.mockReturnValue({
      listHosts: vi.fn().mockResolvedValue([{ id: hostId }]),
      getPlatformBillingRecord: vi.fn().mockResolvedValue({
        hostId,
        provider: "stripe",
        customerId: "cus_test_1",
        status: "active",
        cancelAtPeriodEnd: false,
        updatedAt: "2026-12-03T10:00:00.000Z",
      }),
    });
    createStripeBillingPortal.mockResolvedValue({
      url: "https://billing.stripe.com/p/session/test",
    });

    const response = await POST(billingRequest({ action: "portal", hostId }));

    expect(response.status).toBe(200);
    expect(createStripeBillingPortal).toHaveBeenCalledWith({
      customerId: "cus_test_1",
      returnUrl: "https://admin.example.com/en/super-admin",
    });
  });

  it("rejects portal access before a Stripe customer exists", async () => {
    getSuperAdminSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440020",
      role: "super_admin",
      scope: { kind: "platform", id: "platform" },
      permissions: ["platform:write"],
    });
    canAccessPermission.mockReturnValue(true);
    isSameOrigin.mockReturnValue(true);
    getPlatformStore.mockReturnValue({
      listHosts: vi.fn().mockResolvedValue([{ id: hostId }]),
      getPlatformBillingRecord: vi.fn().mockResolvedValue(null),
    });

    const response = await POST(billingRequest({ action: "portal", hostId }));

    expect(response.status).toBe(404);
  });
});
