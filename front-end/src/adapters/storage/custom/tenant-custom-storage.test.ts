import { describe, expect, it } from "vitest";
import { TenantCustomStorageAdapter } from "./tenant-custom-storage";

describe("TenantCustomStorageAdapter", () => {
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
});
