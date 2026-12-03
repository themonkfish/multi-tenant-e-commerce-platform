import { NextResponse } from "next/server";
import { getPlatformStore } from "@/lib/server/platform";
import { getTenantOwnerSession } from "@/lib/server/session";

export async function GET(request: Request) {
  const session = await getTenantOwnerSession();
  if (!session || session.scope.kind !== "tenant") {
    return NextResponse.redirect(new URL("/en/tenant", request.url));
  }
  const accountId = new URL(request.url).searchParams.get("accountId");
  if (!accountId) {
    return NextResponse.redirect(new URL("/en/tenant", request.url));
  }
  const settings = await getPlatformStore().getTenantStoreSettings(
    session.scope.id,
    session.scope.hostId,
    "",
  );
  if (settings.payments.stripeConnectConfig?.accountId !== accountId) {
    return NextResponse.redirect(new URL("/en/tenant", request.url));
  }
  return NextResponse.redirect(
    new URL("/en/tenant?stripeConnect=refresh", request.url),
  );
}
