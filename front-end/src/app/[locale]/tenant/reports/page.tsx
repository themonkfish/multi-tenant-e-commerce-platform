import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getTenantPortalSession } from "@/lib/server/session";
import { getPlatformStore } from "@/lib/server/platform";
import { summarizeTenantOrders } from "@/features/tenants/tenant-order-report";
import { canAccessPermission } from "@/core/tenancy/scope";
import { getTranslations } from "next-intl/server";

export default async function TenantReportsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  await connection();
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "TenantReports" });
  const session = await getTenantPortalSession();
  if (
    !session ||
    session.scope.kind !== "tenant" ||
    !canAccessPermission(session, "reports:read")
  ) {
    redirect(`/${locale}/tenant/login`);
  }

  const report = summarizeTenantOrders(
    await getPlatformStore().listTenantOrders(session.scope.id),
  );

  return (
    <main className="mx-auto min-h-screen w-full max-w-6xl px-6 py-8 sm:px-10">
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <dl className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          [t("orders"), report.orderCount],
          [t("grossSales"), report.grossSalesMinor],
          [t("averageOrder"), report.averageOrderMinor],
          [t("unitsSold"), report.unitsSold],
          [t("paid"), report.paidCount],
          [t("codDue"), report.codDueCount],
          [t("refunded"), report.refundedCount],
          [t("cancelled"), report.cancelledCount],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-md border p-4">
            <dt className="text-sm text-slate-600">{label}</dt>
            <dd className="mt-1 text-xl font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
    </main>
  );
}
