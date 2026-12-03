import { NextResponse } from "next/server";
import { getTenantOwnerSession } from "@/lib/server/session";

export async function GET(request: Request) {
  const session = await getTenantOwnerSession();
  if (!session || session.scope.kind !== "tenant") {
    return NextResponse.redirect(new URL("/en/tenant", request.url));
  }
  return NextResponse.redirect(new URL("/en/tenant?stripeConnect=refresh", request.url));
}
