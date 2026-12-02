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

const CreateSchema = z
  .object({
    email: z.email().transform((value) => value.trim().toLowerCase()),
    password: z.string().min(14).max(128),
  })
  .strict();

export async function GET() {
  const session = await getSuperAdminSession();
  if (!session || session.scope.kind !== "platform") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "platform:read")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const admins = await getPlatformStore().listSuperAdmins();
  return NextResponse.json({
    data: admins.map((admin) => ({
      id: admin.id,
      email: admin.email,
      recoveryCodeCount: admin.recoveryCodeHashes.length,
      createdAt: admin.createdAt,
    })),
  });
}

export async function POST(request: Request) {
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
  const parsed = CreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  const store = getPlatformStore();
  const allowed = await store.consumeRateLimit({
    key: createRateLimitKey(
      request,
      "super-admin-account-create",
      session.userId,
    ),
    limit: 10,
    windowMs: 15 * 60 * 1000,
    now: Date.now(),
  });
  if (!allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  if (await store.getSuperAdminByEmail(parsed.data.email)) {
    return NextResponse.json({ error: "account_exists" }, { status: 409 });
  }

  const now = new Date().toISOString();
  const totpSecret = new OTPAuth.Secret({ size: 20 });
  const recoveryCodes = Array.from({ length: 10 }, () =>
    randomBytes(12).toString("base64url").toUpperCase(),
  );
  const admin = await store.createSuperAdminAccount({
    superAdmin: {
      id: randomUUID(),
      email: parsed.data.email,
      passwordHash: await hash(parsed.data.password, {
        algorithm: 2,
        memoryCost: 65536,
        timeCost: 3,
        parallelism: 1,
      }),
      totpSecretCiphertext: JSON.stringify(encryptSecret(totpSecret.base32)),
      recoveryCodeHashes: recoveryCodes.map(hashToken),
      createdAt: now,
    },
    auditEvent: {
      id: randomUUID(),
      actorId: session.userId,
      scope: session.scope,
      action: "super_admin.account.created",
      resourceType: "super_admin_account",
      createdAt: now,
    },
  });

  const totp = new OTPAuth.TOTP({
    issuer: "Commerce Workspace",
    label: admin.email,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: totpSecret,
  });
  return NextResponse.json(
    {
      account: {
        id: admin.id,
        email: admin.email,
        createdAt: admin.createdAt,
      },
      setup: {
        totpSecret: totpSecret.base32,
        otpauthUrl: totp.toString(),
        recoveryCodes,
      },
    },
    { status: 201 },
  );
}
