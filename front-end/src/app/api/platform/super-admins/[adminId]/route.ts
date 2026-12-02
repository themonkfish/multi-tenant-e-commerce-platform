import { hash } from "@node-rs/argon2";
import { randomBytes, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import * as OTPAuth from "otpauth";
import { z } from "zod";
import { encryptSecret, hashToken } from "@/lib/server/crypto";
import { canAccessPermission } from "@/core/tenancy/scope";
import { createRateLimitKey, isSameOrigin } from "@/lib/server/http";
import { getPlatformStore } from "@/lib/server/platform";
import { getSuperAdminSession } from "@/lib/server/session";

const ResetSchema = z
  .object({ password: z.string().min(14).max(128) })
  .strict();

export async function PATCH(
  request: Request,
  context: { params: Promise<{ adminId: string }> },
) {
  const session = await getSuperAdminSession();
  if (!session || session.scope.kind !== "platform") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "platform:write")) {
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
  const parsed = ResetSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const { adminId } = await context.params;
  const store = getPlatformStore();
  const allowed = await store.consumeRateLimit({
    key: createRateLimitKey(
      request,
      "super-admin-account-reset",
      session.userId,
    ),
    limit: 10,
    windowMs: 15 * 60 * 1000,
    now: Date.now(),
  });
  if (!allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const totpSecret = new OTPAuth.Secret({ size: 20 });
  const recoveryCodes = Array.from({ length: 10 }, () =>
    randomBytes(12).toString("base64url").toUpperCase(),
  );
  const now = new Date().toISOString();
  const admin = await store.resetSuperAdminAccount({
    id: adminId,
    passwordHash: await hash(parsed.data.password, {
      algorithm: 2,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    }),
    totpSecretCiphertext: JSON.stringify(encryptSecret(totpSecret.base32)),
    recoveryCodeHashes: recoveryCodes.map(hashToken),
    auditEvent: {
      id: randomUUID(),
      actorId: session.userId,
      scope: session.scope,
      action: "super_admin.account.credentials_reset",
      resourceType: "super_admin_account",
      resourceId: adminId,
      createdAt: now,
    },
  });
  if (!admin) {
    return NextResponse.json({ error: "account_not_found" }, { status: 404 });
  }
  const totp = new OTPAuth.TOTP({
    issuer: "Commerce Workspace",
    label: admin.email,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: totpSecret,
  });
  return NextResponse.json({
    setup: {
      totpSecret: totpSecret.base32,
      otpauthUrl: totp.toString(),
      recoveryCodes,
    },
  });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ adminId: string }> },
) {
  const session = await getSuperAdminSession();
  if (!session || session.scope.kind !== "platform") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "platform:write")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }
  if ((await context.params).adminId === session.userId) {
    return NextResponse.json(
      { error: "cannot_delete_current_account" },
      { status: 409 },
    );
  }
  const { adminId } = await context.params;
  const store = getPlatformStore();
  const allowed = await store.consumeRateLimit({
    key: createRateLimitKey(
      request,
      "super-admin-account-delete",
      session.userId,
    ),
    limit: 10,
    windowMs: 15 * 60 * 1000,
    now: Date.now(),
  });
  if (!allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const result = await store.deleteSuperAdminAccount(adminId, {
    id: randomUUID(),
    actorId: session.userId,
    scope: session.scope,
    action: "super_admin.account.deleted",
    resourceType: "super_admin_account",
    resourceId: adminId,
    createdAt: new Date().toISOString(),
  });
  if (result === "not_found") {
    return NextResponse.json({ error: "account_not_found" }, { status: 404 });
  }
  if (result === "last_account") {
    return NextResponse.json({ error: "last_account" }, { status: 409 });
  }
  return NextResponse.json({ deleted: true });
}
