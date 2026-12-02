import { describe, expect, it, vi, afterEach } from "vitest";
import { TenantCustomStorageAdapter } from "./tenant-custom-storage";

describe("TenantCustomStorageAdapter", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("reports server-proxy capabilities and validates tenant scope", async () => {
    const adapter = new TenantCustomStorageAdapter(
      {
        type: "custom",
        uploadUrl: "https://storage.example.com/upload",
        publicBaseUrl: "https://cdn.example.com",
        credentialsRef: "secret-ref",
      },
      "550e8400-e29b-41d4-a716-446655440000",
      { apiToken: "test-token" },
    );
    expect(adapter.capabilities).toMatchObject({
      oauth: false,
      presignedUploads: false,
      publicCdn: true,
    });
    await expect(
      adapter.prepareUpload({
        tenantId: "550e8400-e29b-41d4-a716-446655440001",
        fileName: "photo.jpg",
        contentType: "image/jpeg",
        size: 100,
      }),
    ).rejects.toThrow("does not match");
  });

  it("generates a tenant-scoped public CDN URL", () => {
    const tenantId = "550e8400-e29b-41d4-a716-446655440000";
    const adapter = new TenantCustomStorageAdapter(
      {
        type: "custom",
        uploadUrl: "https://storage.example.com/upload",
        publicBaseUrl: "https://cdn.example.com",
        credentialsRef: "secret-ref",
      },
      tenantId,
      { apiToken: "test-token" },
    );
    expect(
      adapter.getPublicUrl(
        `${tenantId}/550e8400-e29b-41d4-a716-446655440002.jpg`,
      ),
    ).toBe(
      `https://cdn.example.com/${tenantId}/550e8400-e29b-41d4-a716-446655440002.jpg`,
    );
  });

  it("falls back to a safe CDN URL when the custom provider returns an unsafe URL", async () => {
    const tenantId = "550e8400-e29b-41d4-a716-446655440000";
    const adapter = new TenantCustomStorageAdapter(
      {
        type: "custom",
        uploadUrl: "https://storage.example.com/upload",
        publicBaseUrl: "https://cdn.example.com",
        credentialsRef: "secret-ref",
      },
      tenantId,
      { apiToken: "test-token" },
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            key: `${tenantId}/550e8400-e29b-41d4-a716-446655440002.jpg`,
            url: "http://unsafe.example.com/photo.jpg?token=secret",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    const stored = await adapter.upload(
      `${tenantId}/550e8400-e29b-41d4-a716-446655440002.jpg`,
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([255, 216, 255]));
          controller.close();
        },
      }),
      {
        tenantId,
        fileName: "photo.jpg",
        contentType: "image/jpeg",
        size: 3,
      },
    );

    expect(stored.url).toBe(
      `https://cdn.example.com/${tenantId}/550e8400-e29b-41d4-a716-446655440002.jpg`,
    );
  });
});
