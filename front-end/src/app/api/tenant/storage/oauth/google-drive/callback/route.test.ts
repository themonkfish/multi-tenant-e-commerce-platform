import { afterEach, describe, expect, it, vi } from "vitest";

const { getTenantOwnerSession, canAccessPermission } = vi.hoisted(() => ({
  getTenantOwnerSession: vi.fn(),
  canAccessPermission: vi.fn(),
}));

vi.mock("@/lib/server/session", () => ({ getTenantOwnerSession }));
vi.mock("@/core/tenancy/scope", () => ({ canAccessPermission }));

import { GET } from "./route";

describe("GET Google Drive OAuth callback", () => {
  afterEach(() => vi.clearAllMocks());

  it("rejects callback sessions without tenant write permission", async () => {
    getTenantOwnerSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440020",
      role: "tenant_owner",
      scope: {
        kind: "tenant",
        id: "550e8400-e29b-41d4-a716-446655440000",
        hostId: "550e8400-e29b-41d4-a716-446655440010",
      },
      permissions: ["tenant:read"],
    });
    canAccessPermission.mockReturnValue(false);

    const response = await GET(
      new Request(
        "https://store.example.test/api/tenant/storage/oauth/google-drive/callback?code=test&state=test",
      ),
    );

    expect(response.status).toBe(403);
  });
});
