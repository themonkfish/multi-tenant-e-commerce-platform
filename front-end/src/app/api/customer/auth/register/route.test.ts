import { afterEach, describe, expect, it, vi } from "vitest";

const {
  getPlatformStore,
  getRequestDomainScope,
  isSameOrigin,
  createCustomerSession,
  hash,
  randomUUID,
} = vi.hoisted(() => ({
  getPlatformStore: vi.fn(),
  getRequestDomainScope: vi.fn(),
  isSameOrigin: vi.fn(),
  createCustomerSession: vi.fn(),
  hash: vi.fn(),
  randomUUID: vi.fn(),
}));

vi.mock("@/lib/server/platform", () => ({ getPlatformStore }));
vi.mock("@/lib/server/request-scope", () => ({ getRequestDomainScope }));
vi.mock("@/lib/server/http", () => ({
  isSameOrigin,
  createRateLimitKey: vi.fn(() => "register-rate-key"),
}));
vi.mock("@/lib/server/crypto", () => ({ hashToken: (value: string) => value }));
vi.mock("@node-rs/argon2", () => ({ hash }));
vi.mock("node:crypto", () => ({
  randomUUID,
}));
vi.mock("@/lib/server/session", () => ({
  createCustomerSession,
  customerCookieOptions: vi.fn(() => ({ httpOnly: true })),
  getCustomerCookieName: vi.fn(() => "store-customer"),
}));

import { POST } from "./route";

const tenantId = "550e8400-e29b-41d4-a716-446655440000";
const hostId = "550e8400-e29b-41d4-a716-446655440001";

function request() {
  return new Request("https://store.example.com/en/api/customer/auth/register", {
    method: "POST",
    headers: {
      origin: "https://store.example.com",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      email: "customer@example.com",
      password: "long-enough-password",
    }),
  });
}

describe("customer registration tenant scope", () => {
  afterEach(() => vi.clearAllMocks());

  it("rejects an account adapter that creates the account under another tenant", async () => {
    isSameOrigin.mockReturnValue(true);
    getRequestDomainScope.mockResolvedValue({
      kind: "tenant",
      host: { id: hostId },
      tenant: { id: tenantId, hostId },
      scope: { kind: "tenant", id: tenantId, hostId },
    });
    hash.mockResolvedValue("password-hash");
    randomUUID.mockReturnValue("550e8400-e29b-41d4-a716-446655440002");
    getPlatformStore.mockReturnValue({
      consumeRateLimit: vi.fn().mockResolvedValue(true),
      createCustomerAccount: vi.fn().mockResolvedValue({
        id: "550e8400-e29b-41d4-a716-446655440002",
        tenantId: "550e8400-e29b-41d4-a716-446655440099",
      }),
    });

    const response = await POST(request());

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "tenant_account_scope_mismatch",
    });
    expect(createCustomerSession).not.toHaveBeenCalled();
  });

  it("creates and signs in an account under the resolved tenant", async () => {
    isSameOrigin.mockReturnValue(true);
    getRequestDomainScope.mockResolvedValue({
      kind: "tenant",
      host: { id: hostId },
      tenant: { id: tenantId, hostId },
      scope: { kind: "tenant", id: tenantId, hostId },
    });
    hash.mockResolvedValue("password-hash");
    randomUUID.mockReturnValue("550e8400-e29b-41d4-a716-446655440002");
    createCustomerSession.mockResolvedValue("customer-session");
    getPlatformStore.mockReturnValue({
      consumeRateLimit: vi.fn().mockResolvedValue(true),
      createCustomerAccount: vi.fn().mockResolvedValue({
        id: "550e8400-e29b-41d4-a716-446655440002",
        tenantId,
      }),
      appendAuditEvent: vi.fn().mockResolvedValue(undefined),
    });

    const response = await POST(request());

    expect(response.status).toBe(201);
    expect(createCustomerSession).toHaveBeenCalledWith(
      "550e8400-e29b-41d4-a716-446655440002",
      tenantId,
      hostId,
    );
  });
});
