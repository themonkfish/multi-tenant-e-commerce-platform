import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getPlatformStore } from "@/lib/server/platform";
import { isSameOrigin } from "@/lib/server/http";
import {
  getHostOwnerCookieName,
  getHostStaffCookieName,
  getHostOwnerSession,
  getHostStaffSession,
  hostOwnerCookieOptions,
  hostStaffCookieOptions,
} from "@/lib/server/session";

export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }

  const session =
    (await getHostOwnerSession()) ?? (await getHostStaffSession());
  if (session) {
    await getPlatformStore().appendAuditEvent({
      id: randomUUID(),
      actorId: session.userId,
      scope: session.scope,
      action:
        session.role === "host_owner"
          ? "host.owner_logout"
          : "host.staff_logout",
      resourceType:
        session.role === "host_owner" ? "host_owner_auth" : "host_staff_auth",
      createdAt: new Date().toISOString(),
    });
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(getHostOwnerCookieName(), "", {
    ...hostOwnerCookieOptions(),
    maxAge: 0,
  });
  response.cookies.set(getHostStaffCookieName(), "", {
    ...hostStaffCookieOptions(),
    maxAge: 0,
  });
  return response;
}
