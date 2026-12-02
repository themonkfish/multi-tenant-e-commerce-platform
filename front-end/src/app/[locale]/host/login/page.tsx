import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { HostLoginForm } from "@/features/host-auth/host-login-form";
import { getHostPortalSession } from "@/lib/server/session";

type HostLoginPageProps = {
  params: Promise<{ locale: string }>;
};

export default async function HostLoginPage({ params }: HostLoginPageProps) {
  await connection();
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "HostAuth" });
  if (await getHostPortalSession()) {
    redirect(`/${locale}/host`);
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-lg items-center px-6 py-12">
      <section className="w-full space-y-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10">
        <header>
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-indigo-700">
            {t("hostPortal")}
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight">
            {t("loginTitle")}
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            {t("loginDescription")}
          </p>
        </header>
        <HostLoginForm />
      </section>
    </main>
  );
}
