import type { HostConfig } from "@/core/domain/host-config";
import type { TenantRecord } from "@/core/domain/host-portal";
import type { PlatformBillingRecord } from "@/core/domain/host-portal";
import { useTranslations } from "next-intl";

export function PlatformBillingSummary({
  hosts,
  tenants,
  billingRecords,
}: {
  hosts: HostConfig[];
  tenants: TenantRecord[];
  billingRecords: PlatformBillingRecord[];
}) {
  const t = useTranslations("SuperAdminOperations");
  return (
    <section aria-labelledby="platform-billing-heading" className="space-y-4">
      <div>
        <h2 id="platform-billing-heading" className="text-xl font-semibold">
          {t("billingTitle")}
        </h2>
        <p className="mt-1 text-sm text-slate-600">{t("billingDescription")}</p>
      </div>
      {hosts.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 p-6 text-sm text-slate-600">
          {t("noHostPlans")}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-4 py-3 font-medium" scope="col">
                  {t("host")}
                </th>
                <th className="px-4 py-3 font-medium" scope="col">
                  {t("plan")}
                </th>
                <th className="px-4 py-3 font-medium" scope="col">
                  {t("tenants")}
                </th>
                <th className="px-4 py-3 font-medium" scope="col">
                  {t("customDomains")}
                </th>
                <th className="px-4 py-3 font-medium" scope="col">
                  {t("status")}
                </th>
                <th className="px-4 py-3 font-medium" scope="col">
                  {t("billingStatus")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {hosts.map((host) => {
                const tenantCount = tenants.filter(
                  (tenant) => tenant.hostId === host.id,
                ).length;
                const billing = billingRecords.find(
                  (record) => record.hostId === host.id,
                );
                return (
                  <tr key={host.id}>
                    <td className="px-4 py-3 font-medium">{host.name}</td>
                    <td className="px-4 py-3 text-slate-600">{host.plan}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {tenantCount} / {host.limits.maxTenants}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {host.domains.length} / {host.limits.maxCustomDomains}
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-medium capitalize text-slate-700">
                        {t(host.status)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {billing ? billing.status.replaceAll("_", " ") : "none"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
