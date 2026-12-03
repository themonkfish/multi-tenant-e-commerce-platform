"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

type Connection = {
  accountId: string;
  country: string;
  mode: "test" | "live";
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
};

export function TenantStripeConnectForm() {
  const t = useTranslations("TenantStripeConnect");
  const [connection, setConnection] = useState<Connection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    void fetch("/api/tenant/stripe-connect")
      .then(async (response) => {
        const body = (await response.json()) as
          | { connection: Connection | null }
          | { error: string };
        if ("connection" in body) setConnection(body.connection);
        else setError(t("statusUnavailable"));
      })
      .catch(() => setError(t("statusUnavailable")));
  }, [t]);

  async function startOnboarding() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/tenant/stripe-connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const body = (await response.json()) as { url?: string; error?: string };
      if (!response.ok || !body.url) {
        setError(
          body.error === "stripe_connect_country_not_configured"
            ? t("countryNotConfigured")
            : t("onboardingFailed"),
        );
        return;
      }
      const url = new URL(body.url);
      if (url.protocol !== "https:" || url.hostname !== "connect.stripe.com") {
        setError(t("onboardingFailed"));
        return;
      }
      window.location.assign(url.toString());
    } catch {
      setError(t("onboardingFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/tenant/stripe-connect", {
        method: "DELETE",
      });
      if (!response.ok) {
        setError(t("disconnectFailed"));
        return;
      }
      setConnection(null);
    } catch {
      setError(t("disconnectFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-5">
      <h3 className="mb-2 font-semibold">{t("title")}</h3>
      <p className="mb-4 text-sm text-slate-600">{t("description")}</p>
      {error && (
        <p className="mb-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
      {connection ? (
        <div className="space-y-3">
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="font-medium">{t("country")}</dt>
              <dd>{connection.country}</dd>
            </div>
            <div>
              <dt className="font-medium">{t("mode")}</dt>
              <dd>{connection.mode}</dd>
            </div>
            <div>
              <dt className="font-medium">{t("payments")}</dt>
              <dd>{connection.chargesEnabled ? t("enabled") : t("pending")}</dd>
            </div>
            <div>
              <dt className="font-medium">{t("payouts")}</dt>
              <dd>{connection.payoutsEnabled ? t("enabled") : t("pending")}</dd>
            </div>
          </dl>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void startOnboarding()}
              className="rounded-md border border-indigo-300 px-3 py-2 text-sm font-medium text-indigo-800 disabled:opacity-60"
            >
              {connection.detailsSubmitted
                ? t("reviewOnboarding")
                : t("continueOnboarding")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void disconnect()}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-60"
            >
              {t("disconnect")}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => void startOnboarding()}
          className="rounded-md bg-indigo-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
        >
          {t("startOnboarding")}
        </button>
      )}
    </section>
  );
}
