import { afterEach, describe, expect, it, vi } from "vitest";

const {
  getHostPortalSession,
  getPlatformStore,
  isSameOrigin,
  createRateLimitKey,
  canAccessPermission,
  hash,
} = vi.hoisted(() => ({
  getHostPortalSession: vi.fn(),
  getPlatformStore: vi.fn(),
  isSameOrigin: vi.fn(),
  createRateLimitKey: vi.fn(),
  canAccessPermission: vi.fn(),
  hash: vi.fn(),
}));

vi.mock("@/lib/server/session", () => ({ getHostPortalSession }));
vi.mock("@/lib/server/platform", () => ({ getPlatformStore }));
vi.mock("@/lib/server/http", () => ({ isSameOrigin, createRateLimitKey }));
vi.mock("@/core/tenancy/scope", () => ({ canAccessPermission }));
vi.mock("@node-rs/argon2", () => ({ hash }));

import { GET, POST } from "./route";

const hostId = "550e8400-e29b-41d4-a716-446655440010";
const session = {
  userId: "550e8400-e29b-41d4-a716-446655440020",
  role: "host_owner" as const,
  scope: { kind: "host" as const, id: hostId },
  permissions: ["tenant:read", "tenant:write", "host_staff:manage"] as const,
};

function request(body?: unknown) {
  return new Request("https://host.example.com/api/host/staff", {
    method: body ? "POST" : "GET",
    headers: {
      "content-type": "application/json",
      origin: "https://host.example.com",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

describe("Host Staff account routes", () => {
  afterEach(() => vi.clearAllMocks());

  it("lists Host Staff in host scope", async () => {
    getHostPortalSession.mockResolvedValue(session);
    canAccessPermission.mockReturnValue(true);
    getPlatformStore.mockReturnValue({
      listHostStaff: vi.fn().mockResolvedValue([
        {
          id: "550e8400-e29b-41d4-a716-446655440030",
          hostId,
          email: "staff@host.example.com",
          passwordHash: "hash",
          permissions: ["tenant:read"],
          active: true,
          createdAt: "2026-12-02T10:00:00.000Z",
        },
      ]),
    });

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].email).toBe("staff@host.example.com");
  });

  it("creates Host Staff and adds tenant read access to write access", async () => {
    getHostPortalSession.mockResolvedValue(session);
    canAccessPermission.mockReturnValue(true);
    isSameOrigin.mockReturnValue(true);
    createRateLimitKey.mockReturnValue("host-staff-create-key");
    hash.mockResolvedValue("$argon2id$test");
    const createHostStaff = vi
      .fn()
      .mockImplementation((input) => Promise.resolve(input));
    getPlatformStore.mockReturnValue({
      consumeRateLimit: vi.fn().mockResolvedValue(true),
      getHostStaffByEmail: vi.fn().mockResolvedValue(null),
      createHostStaff,
      appendAuditEvent: vi.fn().mockResolvedValue(undefined),
    });

    const response = await POST(
      request({
        email: "STAFF@HOST.EXAMPLE.COM",
        password: "Temporary-Password-2026!",
        permissions: ["tenant:write"],
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(createHostStaff).toHaveBeenCalledWith(
      expect.objectContaining({
        hostId,
        email: "staff@host.example.com",
        permissions: ["tenant:write", "tenant:read"],
      }),
    );
    expect(body.staff.email).toBe("staff@host.example.com");
  });
});
