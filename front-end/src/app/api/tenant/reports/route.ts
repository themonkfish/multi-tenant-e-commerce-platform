import { NextResponse } from "next/server";
import { canAccessPermission } from "@/core/tenancy/scope";
import { summarizeTenantOrders } from "@/features/tenants/tenant-order-report";
import { getPlatformStore } from "@/lib/server/platform";
import { getTenantPortalSession } from "@/lib/server/session";

export async function GET() {
  const session = await getTenantPortalSession();
  if (!session || session.scope.kind !== "tenant") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "reports:read")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const orders = await getPlatformStore().listTenantOrders(session.scope.id);
  return NextResponse.json({ report: summarizeTenantOrders(orders) });
}
