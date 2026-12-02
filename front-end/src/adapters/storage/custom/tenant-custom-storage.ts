import "server-only";
import type { TenantStorageProviderConfig } from "@/core/domain/tenant-config";
import type {
  FileMeta,
  StoredFile,
  StoragePort,
  UploadTarget,
} from "@/core/ports/storage";
import {
  assertTenantStorageKey,
  readUploadStream,
  validateUploadMeta,
} from "../s3/upload-validation";

type CustomStorageCredentials = {
  apiToken: string;
};

export class TenantCustomStorageAdapter implements StoragePort {
  readonly capabilities = {
    presignedUploads: false,
    publicCdn: true,
    imageTransforms: false,
    oauth: false,
  } as const;

  constructor(
    private readonly config: Extract<
      TenantStorageProviderConfig,
      { type: "custom" }
    >,
    private readonly tenantId: string,
    private readonly credentials: CustomStorageCredentials,
  ) {}

  async prepareUpload(input: FileMeta): Promise<UploadTarget> {
    const meta = validateUploadMeta(input);
    this.assertTenant(meta.tenantId);
    const key = `${this.tenantId}/${crypto.randomUUID()}-${meta.fileName}`;
    assertTenantStorageKey(this.tenantId, key);
    return { mode: "server-proxy", key };
  }

  async upload(
    key: string,
    data: ReadableStream<Uint8Array>,
    input: FileMeta,
  ): Promise<StoredFile> {
    const meta = validateUploadMeta(input);
    this.assertTenant(meta.tenantId);
    assertTenantStorageKey(this.tenantId, key);
    const bytes = await readUploadStream(data, meta.size);
    const form = new FormData();
    form.append(
      "file",
      new Blob([Uint8Array.from(bytes)], { type: meta.contentType }),
      meta.fileName,
    );
    form.append("tenantId", this.tenantId);
    form.append("key", key);
    form.append("contentType", meta.contentType);
    const response = await fetch(this.config.uploadUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.credentials.apiToken}` },
      signal: AbortSignal.timeout(30_000),
      body: form,
    });
    if (!response.ok) {
      throw new Error(`Custom storage upload failed with HTTP ${response.status}`);
    }
    const body = (await response.json().catch(() => null)) as
      | { key?: string; url?: string }
      | null;
    const storedKey =
      typeof body?.key === "string" && body.key.trim()
        ? body.key
        : key;
    assertTenantStorageKey(this.tenantId, storedKey);
    let publicUrl = this.getPublicUrl(storedKey);
    if (typeof body?.url === "string") {
      try {
        const parsedUrl = new URL(body.url);
        if (
          parsedUrl.protocol === "https:" &&
          !parsedUrl.username &&
          !parsedUrl.password &&
          !parsedUrl.search &&
          !parsedUrl.hash
        ) {
          publicUrl = parsedUrl.toString();
        }
      } catch {}
    }
    return {
      key: storedKey,
      url: publicUrl,
      contentType: meta.contentType,
      size: bytes.byteLength,
    };
  }

  getPublicUrl(key: string): string {
    assertTenantStorageKey(this.tenantId, key);
    if (this.config.publicBaseUrl) {
      return `${this.config.publicBaseUrl.replace(/\/$/, "")}/${key.split("/").map(encodeURIComponent).join("/")}`;
    }
    return `${this.config.uploadUrl.replace(/\/$/, "")}/${key.split("/").map(encodeURIComponent).join("/")}`;
  }

  async delete(key: string): Promise<void> {
    assertTenantStorageKey(this.tenantId, key);
    const url = new URL(this.config.uploadUrl);
    url.pathname = `${url.pathname.replace(/\/$/, "")}/delete`;
    const response = await fetch(url.toString(), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.credentials.apiToken}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({ tenantId: this.tenantId, key }),
    });
    if (!response.ok) {
      throw new Error(`Custom storage delete failed with HTTP ${response.status}`);
    }
  }

  async healthCheck(): Promise<{
    ok: boolean;
    latencyMs: number;
    details?: string;
  }> {
    const startedAt = Date.now();
    try {
      const url = new URL(this.config.uploadUrl);
      url.pathname = `${url.pathname.replace(/\/$/, "")}/health`;
      const response = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${this.credentials.apiToken}` },
        signal: AbortSignal.timeout(10_000),
      });
      return {
        ok: response.ok,
        latencyMs: Date.now() - startedAt,
        ...(response.ok ? {} : { details: `HTTP ${response.status}` }),
      };
    } catch (error) {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        details:
          error instanceof Error
            ? error.message
            : "Custom storage unavailable",
      };
    }
  }

  private assertTenant(tenantId: string): void {
    if (tenantId !== this.tenantId) {
      throw new Error("Custom storage upload scope does not match the tenant");
    }
  }
}
