import { afterEach, describe, expect, it, vi } from "vitest";

const {
  getTenantOwnerSession,
  getPlatformStore,
  getSecretVault,
  isSameOrigin,
  canAccessPermission,
  createRateLimitKey,
} = vi.hoisted(() => ({
  getTenantOwnerSession: vi.fn(),
  getPlatformStore: vi.fn(),
  getSecretVault: vi.fn(),
  isSameOrigin: vi.fn(),
  canAccessPermission: vi.fn(),
  createRateLimitKey: vi.fn(() => "phonepe-rate-key"),
}));

vi.mock("@/lib/server/session", () => ({ getTenantOwnerSession }));
vi.mock("@/lib/server/platform", () => ({ getPlatformStore, getSecretVault }));
vi.mock("@/lib/server/http", () => ({ isSameOrigin, createRateLimitKey }));
vi.mock("@/core/tenancy/scope", () => ({ canAccessPermission }));

import { DELETE, GET, PUT } from "./route";

const tenantId = "550e8400-e29b-41d4-a716-446655440000";
const hostId = "550e8400-e29b-41d4-a716-446655440010";
const ownerId = "550e8400-e29b-41d4-a716-446655440020";

function request(method: "GET" | "PUT" | "DELETE", body?: unknown) {
  return new Request("https://store.example.com/api/tenant/phonepe", {
    method,
    headers: {
      origin: "https://store.example.com",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe("Tenant PhonePe settings", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it("returns a write-only-safe connection view", async () => {
    getTenantOwnerSession.mockResolvedValue({
      userId: ownerId,
      role: "tenant_owner",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["tenant:read"],
    });
    canAccessPermission.mockReturnValue(true);
    getPlatformStore.mockReturnValue({
      getTenantStoreSettings: vi.fn().mockResolvedValue({
        payments: {
          phonepeConfig: {
            merchantId: "merchant-test",
            credentialsRef: "secret-ref",
            mode: "test",
          },
        },
      }),
    });

    const response = await GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      connection: {
        merchantId: "merchant-test",
        mode: "test",
        credentialsConfigured: true,
      },
    });
  });

  it("requires all write secrets on initial configuration", async () => {
    getTenantOwnerSession.mockResolvedValue({
      userId: ownerId,
      role: "tenant_owner",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["tenant:write"],
    });
    canAccessPermission.mockReturnValue(true);
    isSameOrigin.mockReturnValue(true);
    getPlatformStore.mockReturnValue({
      consumeRateLimit: vi.fn().mockResolvedValue(true),
      getTenantStoreSettings: vi.fn().mockResolvedValue({
        payments: { phonepe: false },
      }),
    });

    const response = await PUT(
      request("PUT", {
        merchantId: "merchant-test",
        saltKey: "1234567890123456",
        mode: "test",
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "phonepe_credentials_required",
    });
  });

  it("rejects live mode until provider approval is configured", async () => {
    getTenantOwnerSession.mockResolvedValue({
      userId: ownerId,
      role: "tenant_owner",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["tenant:write"],
    });
    canAccessPermission.mockReturnValue(true);
    isSameOrigin.mockReturnValue(true);
    vi.stubEnv("PHONEPE_LIVE_ENABLED", "false");
    vi.stubEnv("PHONEPE_LIVE_APPROVAL_CONFIRMED", "false");
    getPlatformStore.mockReturnValue({
      consumeRateLimit: vi.fn().mockResolvedValue(true),
      getTenantStoreSettings: vi.fn().mockResolvedValue({
        payments: { phonepe: false },
      }),
    });

    const response = await PUT(
      request("PUT", {
        merchantId: "merchant-live",
        saltKey: "1234567890123456",
        saltIndex: 1,
        webhookSecret: "1234567890123456",
        mode: "live",
      }),
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "phonepe_live_not_approved",
    });
  });

  it("removes an existing connection and encrypted credentials", async () => {
    getTenantOwnerSession.mockResolvedValue({
      userId: ownerId,
      role: "tenant_owner",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["tenant:write"],
    });
    canAccessPermission.mockReturnValue(true);
    isSameOrigin.mockReturnValue(true);
    const updateTenantStoreSettings = vi.fn().mockResolvedValue({
      payments: { phonepe: false },
    });
    getPlatformStore.mockReturnValue({
      getTenantStoreSettings: vi.fn().mockResolvedValue({
        payments: {
          phonepe: true,
          phonepeConfig: {
            merchantId: "merchant-test",
            credentialsRef: "secret-ref",
            mode: "test",
          },
        },
      }),
      updateTenantStoreSettings,
    });
    const deleteSecret = vi.fn().mockResolvedValue(undefined);
    getSecretVault.mockReturnValue({ deleteSecret });

    const response = await DELETE(request("DELETE"));

    expect(response.status).toBe(200);
    expect(deleteSecret).toHaveBeenCalledWith("secret-ref");
  });
});
