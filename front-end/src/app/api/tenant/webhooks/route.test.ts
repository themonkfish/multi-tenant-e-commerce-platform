import { afterEach, describe, expect, it, vi } from "vitest";

const { getTenantOwnerSession, getPlatformStore, deliverTenantWebhook } =
  vi.hoisted(() => ({
    getTenantOwnerSession: vi.fn(),
    getPlatformStore: vi.fn(),
    deliverTenantWebhook: vi.fn(),
  }));

vi.mock("@/lib/server/session", () => ({ getTenantOwnerSession }));
vi.mock("@/lib/server/platform", () => ({ getPlatformStore }));
vi.mock("@/lib/server/tenant-webhooks", () => ({ deliverTenantWebhook }));

import { POST } from "./route";

const tenantId = "550e8400-e29b-41d4-a716-446655440000";
const hostId = "550e8400-e29b-41d4-a716-446655440010";
const deliveryId = "550e8400-e29b-41d4-a716-446655440020";

function replayRequest() {
  return new Request("http://store.localhost:3000/api/tenant/webhooks", {
    method: "POST",
    headers: {
      host: "store.localhost:3000",
      origin: "http://store.localhost:3000",
      "content-type": "application/json",
    },
    body: JSON.stringify({ deliveryId }),
  });
}

describe("POST /api/tenant/webhooks", () => {
  afterEach(() => vi.clearAllMocks());

  it("replays a failed delivery within the tenant scope", async () => {
    getTenantOwnerSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440030",
      role: "tenant_owner",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["settings:write"],
    });
    const delivery = {
      id: deliveryId,
      tenantId,
      hostId,
      webhookId: "550e8400-e29b-41d4-a716-446655440040",
      eventType: "order.updated" as const,
      payload: { orderId: "ORD-test" },
      status: "failed" as const,
      attempts: 6,
      createdAt: "2026-12-03T10:00:00.000Z",
      updatedAt: "2026-12-03T10:00:00.000Z",
    };
    const reset = { ...delivery, status: "pending" as const, attempts: 0 };
    const updated = { ...reset, status: "succeeded" as const };
    const store = {
      getTenantWebhookDelivery: vi
        .fn()
        .mockResolvedValueOnce(delivery)
        .mockResolvedValueOnce(updated),
      updateTenantWebhookDelivery: vi.fn().mockResolvedValue(reset),
    };
    getPlatformStore.mockReturnValue(store);
    deliverTenantWebhook.mockResolvedValue({ ok: true, statusCode: 204 });

    const response = await POST(replayRequest());

    expect(response.status).toBe(200);
    expect(store.updateTenantWebhookDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ status: "pending", attempts: 0 }),
    );
    expect(deliverTenantWebhook).toHaveBeenCalledWith({
      tenantId,
      hostId,
      deliveryId,
    });
  });

  it("rejects replay while a delivery is already pending", async () => {
    getTenantOwnerSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440030",
      role: "tenant_owner",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["settings:write"],
    });
    getPlatformStore.mockReturnValue({
      getTenantWebhookDelivery: vi.fn().mockResolvedValue({
        id: deliveryId,
        tenantId,
        hostId,
        status: "pending",
      }),
    });

    const response = await POST(replayRequest());

    expect(response.status).toBe(409);
  });
});
