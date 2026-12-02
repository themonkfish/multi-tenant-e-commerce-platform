import { afterEach, describe, expect, it, vi } from "vitest";

const {
  getSuperAdminSession,
  getPlatformStore,
  isSameOrigin,
  createRateLimitKey,
  canAccessPermission,
  hash,
  encryptSecret,
  hashToken,
} = vi.hoisted(() => ({
  getSuperAdminSession: vi.fn(),
  getPlatformStore: vi.fn(),
  isSameOrigin: vi.fn(),
  createRateLimitKey: vi.fn(),
  canAccessPermission: vi.fn(),
  hash: vi.fn(),
  encryptSecret: vi.fn(),
  hashToken: vi.fn(),
}));

vi.mock("@/lib/server/session", () => ({ getSuperAdminSession }));
vi.mock("@/lib/server/platform", () => ({ getPlatformStore }));
vi.mock("@/lib/server/http", () => ({ isSameOrigin, createRateLimitKey }));
vi.mock("@/core/tenancy/scope", () => ({ canAccessPermission }));
vi.mock("@node-rs/argon2", () => ({ hash }));
vi.mock("@/lib/server/crypto", () => ({ encryptSecret, hashToken }));

import { GET, POST } from "./route";

const session = {
  userId: "550e8400-e29b-41d4-a716-446655440020",
  role: "super_admin" as const,
  scope: { kind: "platform" as const, id: "platform" },
  permissions: ["platform:read", "platform:write"] as const,
};

function request(body?: unknown) {
  return new Request("https://admin.example.com/api/platform/super-admins", {
    method: body ? "POST" : "GET",
    headers: {
      "content-type": "application/json",
      origin: "https://admin.example.com",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

describe("platform Super Admin account routes", () => {
  afterEach(() => vi.clearAllMocks());

  it("lists platform Super Admin accounts", async () => {
    getSuperAdminSession.mockResolvedValue(session);
    canAccessPermission.mockReturnValue(true);
    getPlatformStore.mockReturnValue({
      listSuperAdmins: vi.fn().mockResolvedValue([
        {
          id: "550e8400-e29b-41d4-a716-446655440021",
          email: "admin@example.com",
          passwordHash: "hash",
          totpSecretCiphertext: "{}",
          recoveryCodeHashes: ["one", "two"],
          createdAt: "2026-12-02T10:00:00.000Z",
        },
      ]),
    });

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data[0]).toMatchObject({
      email: "admin@example.com",
      recoveryCodeCount: 2,
    });
  });

  it("creates a Super Admin account with TOTP and recovery setup", async () => {
    getSuperAdminSession.mockResolvedValue(session);
    canAccessPermission.mockReturnValue(true);
    isSameOrigin.mockReturnValue(true);
    createRateLimitKey.mockReturnValue("super-admin-create-key");
    hash.mockResolvedValue("$argon2id$test");
    encryptSecret.mockReturnValue({
      version: 1,
      iv: "test",
      ciphertext: "test",
      authTag: "test",
    });
    hashToken.mockReturnValue("recovery-hash");
    const createSuperAdminAccount = vi
      .fn()
      .mockImplementation(({ superAdmin }) => Promise.resolve(superAdmin));
    getPlatformStore.mockReturnValue({
      consumeRateLimit: vi.fn().mockResolvedValue(true),
      getSuperAdminByEmail: vi.fn().mockResolvedValue(null),
      createSuperAdminAccount,
    });

    const response = await POST(
      request({
        email: "NEW@EXAMPLE.COM",
        password: "Temporary-Password-2026!",
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(createSuperAdminAccount).toHaveBeenCalled();
    expect(body.account.email).toBe("new@example.com");
    expect(body.setup.totpSecret).toBeTruthy();
    expect(body.setup.recoveryCodes).toHaveLength(10);
  });

  it("rejects duplicate Super Admin emails", async () => {
    getSuperAdminSession.mockResolvedValue(session);
    canAccessPermission.mockReturnValue(true);
    isSameOrigin.mockReturnValue(true);
    createRateLimitKey.mockReturnValue("super-admin-create-key");
    getPlatformStore.mockReturnValue({
      consumeRateLimit: vi.fn().mockResolvedValue(true),
      getSuperAdminByEmail: vi.fn().mockResolvedValue({ id: "existing" }),
    });

    const response = await POST(
      request({
        email: "existing@example.com",
        password: "Temporary-Password-2026!",
      }),
    );

    expect(response.status).toBe(409);
  });
});
