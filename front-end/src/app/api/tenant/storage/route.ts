import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  TenantStorageConnectionInputSchema,
  TenantStorageConnectionViewSchema,
  TenantStorageProviderConfigSchema,
  type TenantStorageProviderConfig,
} from "@/core/domain/tenant-config";
import { resolvePublicAddress } from "@/adapters/data/rest/health-check";
import { canAccessPermission } from "@/core/tenancy/scope";
import { createRateLimitKey, isSameOrigin } from "@/lib/server/http";
import { getPlatformStore, getSecretVault } from "@/lib/server/platform";
import { getTenantOwnerSession } from "@/lib/server/session";

function storageView(config: TenantStorageProviderConfig | null) {
  if (!config) return null;
  if (config.type === "supabase") {
    return TenantStorageConnectionViewSchema.parse({
      type: "supabase",
      projectUrl: config.projectUrl,
      bucket: config.bucket,
      credentialsConfigured: true,
    });
  }
  if (config.type === "gcs") {
    return TenantStorageConnectionViewSchema.parse({
      type: "gcs",
      bucket: config.bucket,
      publicBaseUrl: config.publicBaseUrl,
      credentialsConfigured: true,
    });
  }
  if (config.type === "azure") {
    return TenantStorageConnectionViewSchema.parse({
      type: "azure",
      accountName: config.accountName,
      container: config.container,
      publicBaseUrl: config.publicBaseUrl,
      credentialsConfigured: true,
    });
  }
  if (config.type === "cloudinary") {
    return TenantStorageConnectionViewSchema.parse({
      type: "cloudinary",
      cloudName: config.cloudName,
      credentialsConfigured: true,
    });
  }
  if (config.type === "gdrive") {
    return TenantStorageConnectionViewSchema.parse({
      type: "gdrive",
      folderId: config.folderId,
      accountEmail: config.accountEmail,
      credentialsConfigured: true,
    });
  }
  if (config.type === "dropbox") {
    return TenantStorageConnectionViewSchema.parse({
      type: "dropbox",
      folderId: config.folderId,
      accountEmail: config.accountEmail,
      credentialsConfigured: true,
    });
  }
  if (config.type === "onedrive") {
    return TenantStorageConnectionViewSchema.parse({
      type: "onedrive",
      folderId: config.folderId,
      accountEmail: config.accountEmail,
      credentialsConfigured: true,
    });
  }
  if (config.type === "custom") {
    return TenantStorageConnectionViewSchema.parse({
      type: "custom",
      uploadUrl: config.uploadUrl,
      ...(config.publicBaseUrl ? { publicBaseUrl: config.publicBaseUrl } : {}),
      credentialsConfigured: true,
    });
  }
  return TenantStorageConnectionViewSchema.parse({
    type: "s3",
    endpoint: config.endpoint,
    region: config.region,
    bucket: config.bucket,
    publicBaseUrl: config.publicBaseUrl,
    pathStyle: config.pathStyle,
    credentialsConfigured: true,
  });
}

async function isPublicHttpsUrl(value: string): Promise<boolean> {
  const url = new URL(value);
  try {
    return Boolean(await resolvePublicAddress(url.hostname));
  } catch {
    return false;
  }
}

export async function GET() {
  const session = await getTenantOwnerSession();
  if (!session || session.scope.kind !== "tenant") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "tenant:read")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const config = await getPlatformStore().getTenantStorageProvider(
    session.scope.id,
    session.scope.hostId,
  );
  return NextResponse.json({ connection: storageView(config) });
}

export async function PUT(request: Request) {
  const session = await getTenantOwnerSession();
  if (!session || session.scope.kind !== "tenant") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "tenant:write")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const parsed = TenantStorageConnectionInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_input", details: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }
  if (parsed.data.type === "gdrive") {
    return NextResponse.json(
      { error: "google_drive_oauth_required" },
      { status: 400 },
    );
  }
  if (parsed.data.type === "dropbox") {
    return NextResponse.json(
      { error: "dropbox_oauth_required" },
      { status: 400 },
    );
  }
  if (parsed.data.type === "onedrive") {
    return NextResponse.json(
      { error: "onedrive_oauth_required" },
      { status: 400 },
    );
  }
  const targets =
    parsed.data.type === "custom"
      ? [
          parsed.data.uploadUrl,
          ...(parsed.data.publicBaseUrl
            ? [parsed.data.publicBaseUrl]
            : []),
        ]
      : parsed.data.type === "supabase"
      ? [parsed.data.projectUrl]
      : parsed.data.type === "gcs"
        ? [parsed.data.publicBaseUrl]
        : parsed.data.type === "azure"
          ? [parsed.data.publicBaseUrl]
          : parsed.data.type === "cloudinary"
            ? [`https://res.cloudinary.com/${parsed.data.cloudName}`]
        : [
            ...(parsed.data.endpoint ? [parsed.data.endpoint] : []),
            parsed.data.publicBaseUrl,
          ];
  if (!(await Promise.all(targets.map(isPublicHttpsUrl))).every(Boolean)) {
    return NextResponse.json({ error: "unsafe_storage_url" }, { status: 400 });
  }

  const store = getPlatformStore();
  const existing = await store.getTenantStorageProvider(
    session.scope.id,
    session.scope.hostId,
  );
  if (parsed.data.type === "gcs" && parsed.data.serviceAccountJson) {
    let serviceAccount: unknown;
    try {
      serviceAccount = JSON.parse(parsed.data.serviceAccountJson);
    } catch {
      return NextResponse.json(
        { error: "invalid_gcs_credentials" },
        { status: 400 },
      );
    }
    if (
      typeof serviceAccount !== "object" ||
      serviceAccount === null ||
      !("client_email" in serviceAccount) ||
      typeof serviceAccount.client_email !== "string" ||
      !("private_key" in serviceAccount) ||
      typeof serviceAccount.private_key !== "string"
    ) {
      return NextResponse.json(
        { error: "invalid_gcs_credentials" },
        { status: 400 },
      );
    }
  }
  const suppliedCredentials =
    parsed.data.type === "custom"
      ? parsed.data.apiToken
        ? JSON.stringify({ apiToken: parsed.data.apiToken })
        : undefined
      : parsed.data.type === "supabase"
      ? parsed.data.serviceKey
        ? JSON.stringify({ serviceKey: parsed.data.serviceKey })
        : undefined
      : parsed.data.type === "gcs"
        ? parsed.data.serviceAccountJson
          ? parsed.data.serviceAccountJson
          : undefined
        : parsed.data.type === "azure"
          ? parsed.data.accountKey
            ? JSON.stringify({
                accountName: parsed.data.accountName,
                accountKey: parsed.data.accountKey,
              })
            : undefined
          : parsed.data.type === "cloudinary"
            ? parsed.data.apiKey && parsed.data.apiSecret
              ? JSON.stringify({
                  apiKey: parsed.data.apiKey,
                  apiSecret: parsed.data.apiSecret,
                })
              : undefined
          : parsed.data.accessKeyId && parsed.data.secretAccessKey
            ? JSON.stringify({
                accessKeyId: parsed.data.accessKeyId,
                secretAccessKey: parsed.data.secretAccessKey,
                ...(parsed.data.sessionToken
                  ? { sessionToken: parsed.data.sessionToken }
                  : {}),
              })
            : undefined;
  if (!suppliedCredentials && !existing) {
    return NextResponse.json(
      { error: "storage_credentials_required" },
      { status: 400 },
    );
  }
  const allowed = await store.consumeRateLimit({
    key: createRateLimitKey(
      request,
      "tenant-storage-provider-update",
      session.userId,
    ),
    limit: 10,
    windowMs: 15 * 60 * 1000,
    now: Date.now(),
  });
  if (!allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const vault = getSecretVault();
  const credentialsRef = suppliedCredentials
    ? await vault.putSecret({
        tenantId: session.scope.id,
        name:
          parsed.data.type === "supabase"
            ? "tenant-supabase-storage-service-key"
            : parsed.data.type === "gcs"
              ? "tenant-gcs-storage-service-account"
              : parsed.data.type === "azure"
                ? "tenant-azure-storage-account-key"
                : parsed.data.type === "cloudinary"
                  ? "tenant-cloudinary-storage-credentials"
                  : parsed.data.type === "custom"
                    ? "tenant-custom-storage-credentials"
                    : "tenant-s3-storage-credentials",
        value: suppliedCredentials,
      })
    : existing
      ? existing.type === "gdrive" ||
        existing.type === "dropbox" ||
        existing.type === "onedrive"
        ? existing.oauthTokenRef
        : existing.credentialsRef
      : undefined;
  if (!credentialsRef) {
    return NextResponse.json(
      { error: "storage_credentials_required" },
      { status: 400 },
    );
  }
  const config = TenantStorageProviderConfigSchema.parse(
    parsed.data.type === "supabase"
      ? {
          type: "supabase",
          projectUrl: parsed.data.projectUrl,
          bucket: parsed.data.bucket,
          credentialsRef,
        }
      : parsed.data.type === "gcs"
        ? {
            type: "gcs",
            bucket: parsed.data.bucket,
            publicBaseUrl: parsed.data.publicBaseUrl,
            credentialsRef,
          }
        : parsed.data.type === "azure"
          ? {
              type: "azure",
              accountName: parsed.data.accountName,
              container: parsed.data.container,
              publicBaseUrl: parsed.data.publicBaseUrl,
              credentialsRef,
            }
          : parsed.data.type === "cloudinary"
            ? {
                type: "cloudinary",
                cloudName: parsed.data.cloudName,
                credentialsRef,
              }
            : parsed.data.type === "custom"
              ? {
                  type: "custom",
                  uploadUrl: parsed.data.uploadUrl,
                  ...(parsed.data.publicBaseUrl
                    ? { publicBaseUrl: parsed.data.publicBaseUrl }
                    : {}),
                  credentialsRef,
                }
            : {
                type: "s3",
                endpoint: parsed.data.endpoint,
                region: parsed.data.region,
                bucket: parsed.data.bucket,
                publicBaseUrl: parsed.data.publicBaseUrl,
                pathStyle: parsed.data.pathStyle,
                credentialsRef,
              },
  );
  const now = new Date().toISOString();
  let saved: TenantStorageProviderConfig | null;
  try {
    saved = await store.updateTenantStorageProvider({
      tenantId: session.scope.id,
      hostId: session.scope.hostId,
      config,
      updatedAt: now,
      auditEvent: {
        id: randomUUID(),
        actorId: session.userId,
        scope: session.scope,
        action: "tenant.storage_provider.updated",
        resourceType: "tenant_storage_provider",
        resourceId: session.scope.id,
        createdAt: now,
      },
    });
  } catch (error) {
    if (suppliedCredentials) await vault.deleteSecret(credentialsRef);
    throw error;
  }
  if (!saved) {
    if (suppliedCredentials) await vault.deleteSecret(credentialsRef);
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  let credentialCleanupWarning = false;
  if (
    suppliedCredentials &&
    existing &&
    (
      existing.type === "gdrive" ||
      existing.type === "dropbox" ||
      existing.type === "onedrive"
        ? existing.oauthTokenRef
        : existing.credentialsRef
    ) !== credentialsRef
  ) {
    try {
      await vault.deleteSecret(
        existing.type === "gdrive" ||
        existing.type === "dropbox" ||
        existing.type === "onedrive"
          ? existing.oauthTokenRef
          : existing.credentialsRef,
      );
    } catch {
      credentialCleanupWarning = true;
    }
  }
  return NextResponse.json({
    connection: storageView(saved),
    ...(credentialCleanupWarning
      ? { warning: "previous_credential_cleanup_failed" }
      : {}),
  });
}

export async function DELETE(request: Request) {
  const session = await getTenantOwnerSession();
  if (!session || session.scope.kind !== "tenant") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "tenant:write")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }
  const store = getPlatformStore();
  const allowed = await store.consumeRateLimit({
    key: createRateLimitKey(
      request,
      "tenant-storage-provider-delete",
      session.userId,
    ),
    limit: 5,
    windowMs: 15 * 60 * 1000,
    now: Date.now(),
  });
  if (!allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const existing = await store.getTenantStorageProvider(
    session.scope.id,
    session.scope.hostId,
  );
  if (!existing) {
    return NextResponse.json(
      { error: "storage_not_configured" },
      { status: 404 },
    );
  }
  const now = new Date().toISOString();
  const removed = await store.deleteTenantStorageProvider({
    tenantId: session.scope.id,
    hostId: session.scope.hostId,
    updatedAt: now,
    auditEvent: {
      id: randomUUID(),
      actorId: session.userId,
      scope: session.scope,
      action: "tenant.storage_provider.deleted",
      resourceType: "tenant_storage_provider",
      resourceId: session.scope.id,
      createdAt: now,
    },
  });
  if (!removed) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  let credentialCleanupWarning = false;
  try {
    await getSecretVault().deleteSecret(
      existing.type === "gdrive" ||
      existing.type === "dropbox" ||
      existing.type === "onedrive"
        ? existing.oauthTokenRef
        : existing.credentialsRef,
    );
  } catch {
    credentialCleanupWarning = true;
  }
  return NextResponse.json({
    removed: true,
    ...(credentialCleanupWarning
      ? { warning: "credential_cleanup_failed" }
      : {}),
  });
}
