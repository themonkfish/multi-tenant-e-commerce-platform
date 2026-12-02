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

const UpdateSchema = z
  .object({
    active: z.boolean().optional(),
    password: z.string().min(14).max(128).optional(),
    permissions: z.array(HostStaffPermissionSchema).min(1).max(3).optional(),
  })
  .strict()
  .refine(
    (input) =>
      input.active !== undefined ||
      input.password !== undefined ||
      input.permissions !== undefined,
  );

export async function PATCH(
  request: Request,
  context: { params: Promise<{ staffId: string }> },
) {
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
  const parsed = UpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const { staffId } = await context.params;
  const store = getPlatformStore();
  const allowed = await store.consumeRateLimit({
    key: createRateLimitKey(request, "host-staff-update", session.userId),
    limit: 10,
    windowMs: 15 * 60 * 1000,
    now: Date.now(),
  });
  if (!allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const permissions = parsed.data.permissions
    ? [
        ...new Set([
          ...parsed.data.permissions,
          ...(parsed.data.permissions.includes("tenant:write")
            ? ["tenant:read" as const]
            : []),
        ]),
      ]
    : undefined;
  const passwordHash = parsed.data.password
    ? await hash(parsed.data.password, {
        algorithm: 2,
        memoryCost: 65536,
        timeCost: 3,
        parallelism: 1,
      })
    : undefined;
  const staff = await store.updateHostStaff({
    staffId,
    hostId: session.scope.id,
    active: parsed.data.active,
    passwordHash,
    permissions,
  });
  if (!staff) {
    return NextResponse.json({ error: "staff_not_found" }, { status: 404 });
  }
  await store.appendAuditEvent({
    id: randomUUID(),
    actorId: session.userId,
    scope: session.scope,
    action:
      parsed.data.password !== undefined
        ? "host.staff.password_reset"
        : parsed.data.permissions !== undefined
          ? "host.staff.permissions_updated"
          : "host.staff.status_updated",
    resourceType: "host_staff",
    resourceId: staff.id,
    createdAt: new Date().toISOString(),
  });
  return NextResponse.json({
    staff: HostStaffViewSchema.parse(staff),
  });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ staffId: string }> },
) {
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
  const { staffId } = await context.params;
  const store = getPlatformStore();
  const allowed = await store.consumeRateLimit({
    key: createRateLimitKey(request, "host-staff-delete", session.userId),
    limit: 10,
    windowMs: 15 * 60 * 1000,
    now: Date.now(),
  });
  if (!allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const deleted = await store.deleteHostStaff(staffId, session.scope.id);
  if (!deleted) {
    return NextResponse.json({ error: "staff_not_found" }, { status: 404 });
  }
  await store.appendAuditEvent({
    id: randomUUID(),
    actorId: session.userId,
    scope: session.scope,
    action: "host.staff.deleted",
    resourceType: "host_staff",
    resourceId: staffId,
    createdAt: new Date().toISOString(),
  });
  return NextResponse.json({ deleted: true });
}
