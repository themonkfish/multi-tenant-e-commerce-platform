import { afterEach, describe, expect, it, vi } from "vitest";

const { getTenantPortalSession, getPlatformStore, canAccessPermission } =
  vi.hoisted(() => ({
    getTenantPortalSession: vi.fn(),
    getPlatformStore: vi.fn(),
    canAccessPermission: vi.fn(),
  }));

vi.mock("@/lib/server/session", () => ({ getTenantPortalSession }));
vi.mock("@/lib/server/platform", () => ({ getPlatformStore }));
vi.mock("@/core/tenancy/scope", () => ({ canAccessPermission }));

import { GET } from "./route";

describe("GET /api/tenant/reports", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns tenant-scoped reports to authorized Staff", async () => {
    getTenantPortalSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440020",
      role: "tenant_staff",
      scope: {
        kind: "tenant",
        id: "550e8400-e29b-41d4-a716-446655440000",
        hostId: "550e8400-e29b-41d4-a716-446655440010",
      },
      permissions: ["reports:read"],
    });
    canAccessPermission.mockReturnValue(true);
    getPlatformStore.mockReturnValue({
      listTenantOrders: vi.fn().mockResolvedValue([
        {
          id: "ORD-1",
          tenantId: "550e8400-e29b-41d4-a716-446655440000",
          customerId: "550e8400-e29b-41d4-a716-446655440030",
          status: "Confirmed",
          createdAt: "2026-12-01T10:00:00.000Z",
          items: [],
          total: 2500,
          currency: "INR",
          itemCount: 1,
        },
      ]),
    });

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.report.orderCount).toBe(1);
  });

  it("rejects sessions without report access", async () => {
    getTenantPortalSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440020",
      role: "tenant_staff",
      scope: {
        kind: "tenant",
        id: "550e8400-e29b-41d4-a716-446655440000",
        hostId: "550e8400-e29b-41d4-a716-446655440010",
      },
      permissions: ["orders:read"],
    });
    canAccessPermission.mockReturnValue(false);

    const response = await GET();

    expect(response.status).toBe(403);
  });
});
