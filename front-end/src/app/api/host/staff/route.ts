import { hash } from "@node-rs/argon2";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  HostStaffPermissionSchema,
  HostStaffViewSchema,
} from "@/core/domain/host-portal";
import { canAccessPermission } from "@/core/tenancy/scope";
import { createRateLimitKey, isSameOrigin } from "@/lib/server/http";
import { getPlatformStore } from "@/lib/server/platform";
import { getHostPortalSession } from "@/lib/server/session";

const CreateSchema = z
  .object({
    email: z.email().transform((email) => email.trim().toLowerCase()),
    password: z.string().min(14).max(128),
    permissions: z.array(HostStaffPermissionSchema).min(1).max(3),
  })
  .strict();

export async function GET() {
  const session = await getHostPortalSession();
  if (!session || session.scope.kind !== "host") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "tenant:read")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const staff = await getPlatformStore().listHostStaff(session.scope.id);
  return NextResponse.json({
    data: staff.map((account) => HostStaffViewSchema.parse(account)),
  });
}

export async function POST(request: Request) {
  const session = await getHostPortalSession();
  if (!session || session.scope.kind !== "host") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "host_staff:manage")) {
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
    key: createRateLimitKey(request, "host-staff-create", session.userId),
    limit: 10,
    windowMs: 15 * 60 * 1000,
    now: Date.now(),
  });
  if (!allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  if (await store.getHostStaffByEmail(session.scope.id, parsed.data.email)) {
    return NextResponse.json({ error: "account_exists" }, { status: 409 });
  }
  const now = new Date().toISOString();
  const permissions = [
    ...new Set([
      ...parsed.data.permissions,
      ...(parsed.data.permissions.includes("tenant:write")
        ? ["tenant:read" as const]
        : []),
    ]),
  ];
  try {
    const staff = await store.createHostStaff({
      id: randomUUID(),
      hostId: session.scope.id,
      email: parsed.data.email,
      passwordHash: await hash(parsed.data.password, {
        algorithm: 2,
        memoryCost: 65536,
        timeCost: 3,
        parallelism: 1,
      }),
      permissions,
      active: true,
      createdAt: now,
    });
    await store.appendAuditEvent({
      id: randomUUID(),
      actorId: session.userId,
      scope: session.scope,
      action: "host.staff.created",
      resourceType: "host_staff",
      resourceId: staff.id,
      createdAt: now,
    });
    return NextResponse.json(
      { staff: HostStaffViewSchema.parse(staff) },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof Error && /already exists/i.test(error.message)) {
      return NextResponse.json({ error: "account_exists" }, { status: 409 });
    }
    throw error;
  }
}
