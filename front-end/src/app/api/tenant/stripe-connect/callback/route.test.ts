import { afterEach, describe, expect, it, vi } from "vitest";

const {
  getTenantOwnerSession,
  getPlatformStore,
  retrieveStripeConnectAccount,
} = vi.hoisted(() => ({
  getTenantOwnerSession: vi.fn(),
  getPlatformStore: vi.fn(),
  retrieveStripeConnectAccount: vi.fn(),
}));

vi.mock("@/lib/server/session", () => ({ getTenantOwnerSession }));
vi.mock("@/lib/server/platform", () => ({ getPlatformStore }));
vi.mock("@/lib/server/tenant-cache", () => ({
  invalidateTenantSettingsCache: vi.fn(),
}));
vi.mock("@/lib/server/stripe-payments", () => ({
  retrieveStripeConnectAccount,
}));

import { GET } from "./route";

const tenantId = "550e8400-e29b-41d4-a716-446655440000";
const hostId = "550e8400-e29b-41d4-a716-446655440010";

describe("/api/tenant/stripe-connect/callback", () => {
  afterEach(() => vi.clearAllMocks());

  it("rejects a callback for another tenant account", async () => {
    getTenantOwnerSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440020",
      role: "tenant_owner",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["settings:read"],
    });
    getPlatformStore.mockReturnValue({
      getTenantStoreSettings: vi.fn().mockResolvedValue({
        payments: {
          stripeConnectConfig: {
            accountId: "acct_tenant_expected",
            mode: "test",
            country: "IN",
            chargesEnabled: false,
            payoutsEnabled: false,
            detailsSubmitted: false,
          },
        },
      }),
    });

    const response = await GET(
      new Request(
        "http://store.localhost:3000/api/tenant/stripe-connect/callback?accountId=acct_tenant_other",
      ),
    );

    expect(response.status).toBe(307);
    expect(retrieveStripeConnectAccount).not.toHaveBeenCalled();
  });
});
