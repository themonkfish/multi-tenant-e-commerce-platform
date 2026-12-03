import { afterEach, describe, expect, it, vi } from "vitest";

const {
  getTenantOwnerSession,
  getPlatformStore,
  getServerEnv,
  getStripeConfiguration,
  createStripeConnectAccount,
  createStripeConnectAccountLink,
  retrieveStripeConnectAccount,
} = vi.hoisted(() => ({
  getTenantOwnerSession: vi.fn(),
  getPlatformStore: vi.fn(),
  getServerEnv: vi.fn(),
  getStripeConfiguration: vi.fn(),
  createStripeConnectAccount: vi.fn(),
  createStripeConnectAccountLink: vi.fn(),
  retrieveStripeConnectAccount: vi.fn(),
}));

vi.mock("@/lib/server/session", () => ({ getTenantOwnerSession }));
vi.mock("@/lib/server/platform", () => ({ getPlatformStore }));
vi.mock("@/lib/server/env", () => ({ getServerEnv }));
vi.mock("@/lib/server/tenant-cache", () => ({
  invalidateTenantSettingsCache: vi.fn(),
}));
vi.mock("@/lib/server/stripe-payments", () => ({
  getStripeConfiguration,
  createStripeConnectAccount,
  createStripeConnectAccountLink,
  retrieveStripeConnectAccount,
  StripePaymentConfigurationError: class StripePaymentConfigurationError extends Error {},
}));

import { DELETE, GET, POST } from "./route";

const tenantId = "550e8400-e29b-41d4-a716-446655440000";
const hostId = "550e8400-e29b-41d4-a716-446655440010";
const accountId = "acct_tenant_test";

function request(method: "GET" | "POST" | "DELETE") {
  return new Request("http://store.localhost:3000/api/tenant/stripe-connect", {
    method,
    headers: {
      host: "store.localhost:3000",
      origin: "http://store.localhost:3000",
      "content-type": "application/json",
    },
  });
}

describe("/api/tenant/stripe-connect", () => {
  afterEach(() => vi.clearAllMocks());

  it("requires a tenant read permission for status", async () => {
    getTenantOwnerSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440020",
      role: "tenant_staff",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["tenant:write"],
    });

    const response = await GET();

    expect(response.status).toBe(403);
  });

  it("starts onboarding and stores the connected account", async () => {
    getTenantOwnerSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440020",
      role: "tenant_owner",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["settings:write"],
    });
    getServerEnv.mockReturnValue({
      STRIPE_CONNECT_COUNTRY: "IN",
      STRIPE_CONNECT_ENABLED: true,
      STRIPE_CONNECT_APPROVAL_CONFIRMED: true,
    });
    getStripeConfiguration.mockReturnValue({ mode: "test" });
    createStripeConnectAccount.mockResolvedValue({ id: accountId });
    createStripeConnectAccountLink.mockResolvedValue({
      url: "https://connect.stripe.com/setup/test",
    });
    const settings = { payments: { stripe: true, razorpay: false } };
    const updateTenantStoreSettings = vi.fn().mockResolvedValue(settings);
    getPlatformStore.mockReturnValue({
      consumeRateLimit: vi.fn().mockResolvedValue(true),
      getTenantStoreSettings: vi.fn().mockResolvedValue(settings),
      updateTenantStoreSettings,
    });

    const response = await POST(request("POST"));

    expect(response.status).toBe(200);
    expect(createStripeConnectAccount).toHaveBeenCalledWith({
      tenantId,
      hostId,
      country: "IN",
    });
    expect(updateTenantStoreSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({
          payments: expect.objectContaining({
            stripeConnectConfig: expect.objectContaining({
              accountId,
              mode: "test",
              country: "IN",
            }),
          }),
        }),
      }),
    );
  });

  it("rejects mode or country configuration changes", async () => {
    getTenantOwnerSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440020",
      role: "tenant_owner",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["settings:write"],
    });
    getServerEnv.mockReturnValue({
      STRIPE_CONNECT_COUNTRY: "IN",
      STRIPE_CONNECT_ENABLED: true,
      STRIPE_CONNECT_APPROVAL_CONFIRMED: true,
    });
    getStripeConfiguration.mockReturnValue({ mode: "live" });
    getPlatformStore.mockReturnValue({
      consumeRateLimit: vi.fn().mockResolvedValue(true),
      getTenantStoreSettings: vi.fn().mockResolvedValue({
        payments: {
          stripe: true,
          stripeConnectConfig: {
            accountId,
            mode: "test",
            country: "IN",
            chargesEnabled: false,
            payoutsEnabled: false,
            detailsSubmitted: false,
          },
        },
      }),
    });

    const response = await POST(request("POST"));

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "stripe_connect_configuration_mismatch",
    });
  });

  it("disconnects a configured account", async () => {
    getTenantOwnerSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440020",
      role: "tenant_owner",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["settings:write"],
    });
    const settings = {
      payments: {
        stripe: true,
        stripeConnectConfig: {
          accountId,
          mode: "test",
          country: "IN",
          chargesEnabled: true,
          payoutsEnabled: true,
          detailsSubmitted: true,
        },
      },
    };
    const updateTenantStoreSettings = vi.fn().mockResolvedValue(settings);
    getPlatformStore.mockReturnValue({
      getTenantStoreSettings: vi.fn().mockResolvedValue(settings),
      updateTenantStoreSettings,
    });

    const response = await DELETE(request("DELETE"));

    expect(response.status).toBe(200);
    expect(updateTenantStoreSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({
          payments: expect.objectContaining({
            stripeConnectConfig: undefined,
          }),
        }),
      }),
    );
  });
});
