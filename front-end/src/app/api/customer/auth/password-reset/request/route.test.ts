import { afterEach, describe, expect, it, vi } from "vitest";

const {
  getPlatformStore,
  getRequestDomainScope,
  isSameOrigin,
  enqueueBackgroundEvent,
  sendPasswordResetEmail,
  hashToken,
  createRateLimitKey,
} = vi.hoisted(() => ({
  getPlatformStore: vi.fn(),
  getRequestDomainScope: vi.fn(),
  isSameOrigin: vi.fn(),
  enqueueBackgroundEvent: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  hashToken: vi.fn((value: string) => `hash:${value}`),
  createRateLimitKey: vi.fn(() => "reset-rate-key"),
}));

vi.mock("@/lib/server/platform", () => ({ getPlatformStore }));
vi.mock("@/lib/server/request-scope", () => ({ getRequestDomainScope }));
vi.mock("@/lib/server/http", () => ({ isSameOrigin, createRateLimitKey }));
vi.mock("@/lib/server/inngest", () => ({ enqueueBackgroundEvent }));
vi.mock("@/lib/server/password-reset-email", () => ({
  sendPasswordResetEmail,
}));
vi.mock("@/lib/server/crypto", () => ({ hashToken }));

import { POST } from "./route";

const tenantId = "550e8400-e29b-41d4-a716-446655440000";
const customerId = "550e8400-e29b-41d4-a716-446655440001";

function request() {
  return new Request(
    "https://store.example.com/en/api/customer/auth/password-reset/request",
    {
      method: "POST",
      headers: {
        origin: "https://store.example.com",
        "content-type": "application/json",
      },
      body: JSON.stringify({ email: "customer@example.com" }),
    },
  );
}

describe("customer password-reset request", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns a generic response and queues reset email delivery", async () => {
    isSameOrigin.mockReturnValue(true);
    getRequestDomainScope.mockResolvedValue({
      kind: "tenant",
      tenant: { id: tenantId },
      scope: { kind: "tenant", id: tenantId },
    });
    getPlatformStore.mockReturnValue({
      consumeRateLimit: vi.fn().mockResolvedValue(true),
      getCustomerAccountByEmail: vi.fn().mockResolvedValue({
        id: customerId,
        tenantId,
        email: "customer@example.com",
      }),
      createCustomerPasswordReset: vi.fn().mockResolvedValue(undefined),
    });
    enqueueBackgroundEvent.mockResolvedValue(true);

    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(enqueueBackgroundEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "email/password-reset.requested",
        data: expect.objectContaining({
          to: "customer@example.com",
          resetUrl: expect.stringContaining(
            "/en/customer/password-reset?tenant=",
          ),
        }),
      }),
    );
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  it("falls back to direct Resend delivery when queueing fails", async () => {
    isSameOrigin.mockReturnValue(true);
    getRequestDomainScope.mockResolvedValue({
      kind: "tenant",
      tenant: { id: tenantId },
      scope: { kind: "tenant", id: tenantId },
    });
    getPlatformStore.mockReturnValue({
      consumeRateLimit: vi.fn().mockResolvedValue(true),
      getCustomerAccountByEmail: vi.fn().mockResolvedValue({
        id: customerId,
        tenantId,
        email: "customer@example.com",
      }),
      createCustomerPasswordReset: vi.fn().mockResolvedValue(undefined),
    });
    enqueueBackgroundEvent.mockRejectedValue(new Error("queue unavailable"));
    sendPasswordResetEmail.mockResolvedValue("sent");

    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(sendPasswordResetEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "customer@example.com",
        resetUrl: expect.stringContaining(
          "/en/customer/password-reset?tenant=",
        ),
      }),
    );
  });
});
