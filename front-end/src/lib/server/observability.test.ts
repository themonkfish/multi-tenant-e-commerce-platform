import { describe, expect, it, vi } from "vitest";
import {
  createStructuredLogger,
  getRequestCorrelationId,
  getObservabilityMetrics,
  recordObservabilityMetric,
  recordScopedObservabilityMetric,
  resetObservabilityMetricsForTests,
  formatPrometheusMetrics,
} from "./observability";

describe("observability", () => {
  it("returns cumulative process counters and uptime", () => {
    resetObservabilityMetricsForTests();
    recordObservabilityMetric("carrier.webhook.received");
    recordObservabilityMetric("carrier.webhook.received");
    recordObservabilityMetric("carrier.webhook.failed");
    expect(getObservabilityMetrics()).toMatchObject({
      uptimeSeconds: expect.any(Number),
      counters: {
        "carrier.webhook.received": 2,
        "carrier.webhook.failed": 1,
      },
    });
  });
  it("formats tenant-scoped Prometheus counters", () => {
    resetObservabilityMetricsForTests();
    recordScopedObservabilityMetric("carrier.webhook.sync_failed", {
      hostId: "host-1",
      tenantId: "tenant-1",
    });
    expect(formatPrometheusMetrics()).toContain(
      'ecommerce_scoped_event_total{event="carrier_webhook_sync_failed",host_id="host-1",tenant_id="tenant-1"} 1',
    );
  });
  it("reuses a valid request correlation ID", () => {
    const request = new Request("https://store.example.com/api/health", {
      headers: { "x-request-id": "request-123_abc" },
    });
    expect(getRequestCorrelationId(request)).toBe("request-123_abc");
  });

  it("generates a correlation ID for an invalid header", () => {
    const request = new Request("https://store.example.com/api/health", {
      headers: { "x-request-id": "bad value with spaces" },
    });
    expect(getRequestCorrelationId(request)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("writes JSON error records with tenant scope", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    createStructuredLogger({
      tenantId: "tenant-1",
      hostId: "host-1",
      requestId: "request-1",
    }).error("tenant.operation_failed", new Error("backend unavailable"), {
      orderId: "ORD-1",
    });
    const record = JSON.parse(String(spy.mock.calls[0]?.[0]));
    expect(record).toMatchObject({
      level: "error",
      event: "tenant.operation_failed",
      tenantId: "tenant-1",
      hostId: "host-1",
      requestId: "request-1",
      errorName: "Error",
      errorMessage: "backend unavailable",
      orderId: "ORD-1",
    });
    spy.mockRestore();
  });

  it("delivers error records to a configured HTTPS webhook", () => {
    vi.stubEnv(
      "OBSERVABILITY_ERROR_WEBHOOK_URL",
      "https://alerts.example.test/ecommerce",
    );
    vi.stubEnv("OBSERVABILITY_ERROR_WEBHOOK_TOKEN", "observability-token");
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 202 }));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    createStructuredLogger({
      tenantId: "tenant-1",
      requestId: "request-1",
    }).error("tenant.operation_failed", new Error("backend unavailable"), {
      orderId: "ORD-1",
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      "https://alerts.example.test/ecommerce",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer observability-token",
          "Content-Type": "application/json",
        }),
      }),
    );
    spy.mockRestore();
    fetchSpy.mockRestore();
    vi.unstubAllEnvs();
  });
});
