import { afterEach, describe, expect, it, vi } from "vitest";
import { buildWebhookSignature } from "./tenant-webhooks";

describe("tenant webhook signing", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("creates a deterministic sha256 signature header value", () => {
    const payload = JSON.stringify({
      id: "delivery-1",
      event: "order.created",
    });
    expect(buildWebhookSignature(payload, "test-webhook-secret")).toMatch(
      /^sha256=[a-f0-9]{64}$/,
    );
  });

  it("delivers JSON and records an HTTP success", async () => {
    const store = {
      getTenantWebhookDelivery: vi.fn().mockResolvedValue({
        id: "delivery-1",
        tenantId: "550e8400-e29b-41d4-a716-446655440000",
        hostId: "550e8400-e29b-41d4-a716-446655440010",
        webhookId: "550e8400-e29b-41d4-a716-446655440020",
        eventType: "order.created",
        payload: { id: "payload-1", event: "order.created" },
        status: "pending",
        attempts: 0,
        createdAt: "2026-12-02T10:00:00.000Z",
        updatedAt: "2026-12-02T10:00:00.000Z",
      }),
      getTenantWebhookConfig: vi.fn().mockResolvedValue({
        id: "550e8400-e29b-41d4-a716-446655440020",
        tenantId: "550e8400-e29b-41d4-a716-446655440000",
        hostId: "550e8400-e29b-41d4-a716-446655440010",
        url: "https://example.test/webhook",
        secretRef: "secret-ref",
        events: ["order.created"],
        active: true,
        createdAt: "2026-12-02T10:00:00.000Z",
        updatedAt: "2026-12-02T10:00:00.000Z",
      }),
      updateTenantWebhookDelivery: vi.fn().mockResolvedValue(undefined),
    };
    vi.doMock("./platform", () => ({
      getPlatformStore: () => store,
      getSecretVault: () => ({
        getSecret: vi.fn().mockResolvedValue("test-webhook-secret"),
      }),
    }));
    vi.resetModules();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const { deliverTenantWebhook } = await import("./tenant-webhooks");

    const result = await deliverTenantWebhook({
      tenantId: "550e8400-e29b-41d4-a716-446655440000",
      hostId: "550e8400-e29b-41d4-a716-446655440010",
      deliveryId: "delivery-1",
    });

    expect(result).toEqual({ ok: true, statusCode: 204 });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.test/webhook",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "X-Webhook-Event": "order.created",
          "X-Webhook-ID": "delivery-1",
          "X-Webhook-Signature": expect.stringMatching(/^sha256=[a-f0-9]{64}$/),
        }),
      }),
    );
  });

  it("stops retrying after the sixth failed HTTP attempt", async () => {
    const updateTenantWebhookDelivery = vi.fn().mockResolvedValue(undefined);
    const store = {
      getTenantWebhookDelivery: vi.fn().mockResolvedValue({
        id: "delivery-1",
        tenantId: "550e8400-e29b-41d4-a716-446655440000",
        hostId: "550e8400-e29b-41d4-a716-446655440010",
        webhookId: "550e8400-e29b-41d4-a716-446655440020",
        eventType: "order.created",
        payload: { id: "payload-1", event: "order.created" },
        status: "failed",
        attempts: 5,
        createdAt: "2026-12-02T10:00:00.000Z",
        updatedAt: "2026-12-02T10:00:00.000Z",
      }),
      getTenantWebhookConfig: vi.fn().mockResolvedValue({
        id: "550e8400-e29b-41d4-a716-446655440020",
        tenantId: "550e8400-e29b-41d4-a716-446655440000",
        hostId: "550e8400-e29b-41d4-a716-446655440010",
        url: "https://example.test/webhook",
        secretRef: "secret-ref",
        events: ["order.created"],
        active: true,
        createdAt: "2026-12-02T10:00:00.000Z",
        updatedAt: "2026-12-02T10:00:00.000Z",
      }),
      updateTenantWebhookDelivery,
    };
    vi.doMock("./platform", () => ({
      getPlatformStore: () => store,
      getSecretVault: () => ({
        getSecret: vi.fn().mockResolvedValue("test-webhook-secret"),
      }),
    }));
    vi.doMock("./inngest", () => ({
      enqueueBackgroundEvent: vi.fn(),
    }));
    vi.resetModules();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 503 })),
    );
    const { deliverTenantWebhook } = await import("./tenant-webhooks");

    const result = await deliverTenantWebhook({
      tenantId: "550e8400-e29b-41d4-a716-446655440000",
      hostId: "550e8400-e29b-41d4-a716-446655440010",
      deliveryId: "delivery-1",
    });

    expect(result).toMatchObject({ ok: false, statusCode: 503 });
    expect(updateTenantWebhookDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "failed",
        attempts: 6,
        lastStatusCode: 503,
        nextRetryAt: undefined,
      }),
    );
  });
});
