"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

export function TenantPhonePeSettingsForm({
  initialConnection,
}: {
  initialConnection: {
    merchantId: string;
    mode: "test" | "live";
    credentialsConfigured: boolean;
  } | null;
}) {
  const t = useTranslations("TenantPhonePe");
  const [merchantId, setMerchantId] = useState(
    initialConnection?.merchantId ?? "",
  );
  const [mode, setMode] = useState<"test" | "live">(
    initialConnection?.mode ?? "test",
  );
  const [saltKey, setSaltKey] = useState("");
  const [saltIndex, setSaltIndex] = useState("1");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [configured, setConfigured] = useState(Boolean(initialConnection));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function save() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body: Record<string, unknown> = {
        merchantId,
        mode,
        ...(saltKey ? { saltKey } : {}),
        ...(saltIndex ? { saltIndex: Number(saltIndex) } : {}),
        ...(webhookSecret ? { webhookSecret } : {}),
      };
      const response = await fetch("/api/tenant/phonepe", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const result = (await response.json()) as { error?: string };
        setError(
          result.error === "phonepe_live_not_approved"
            ? t("liveNotApproved")
            : t("saveFailed"),
        );
        return;
      }
      setConfigured(true);
      setSaltKey("");
      setWebhookSecret("");
      setNotice(t("settingsSaved"));
    } catch {
      setError(t("requestUnavailable"));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/tenant/phonepe", {
        method: "DELETE",
      });
      if (!response.ok) {
        setError(t("removeFailed"));
        return;
      }
      setConfigured(false);
      setMerchantId("");
      setMode("test");
      setNotice(t("settingsRemoved"));
    } catch {
      setError(t("requestUnavailable"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
      <div>
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <p className="mt-1 text-sm text-slate-600">{t("description")}</p>
      </div>
      {configured && (
        <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {t("configured")}
        </p>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
      {notice && <p className="text-sm text-emerald-700">{notice}</p>}
      <label className="block space-y-1 text-sm font-medium">
        {t("merchantId")}
        <input
          className="w-full rounded-md border border-slate-300 px-3 py-2"
          value={merchantId}
          onChange={(event) => setMerchantId(event.target.value)}
        />
      </label>
      <label className="block space-y-1 text-sm font-medium">
        {t("mode")}
        <select
          className="w-full rounded-md border border-slate-300 px-3 py-2"
          value={mode}
          onChange={(event) =>
            setMode(event.target.value === "live" ? "live" : "test")
          }
        >
          <option value="test">{t("testMode")}</option>
          <option value="live">{t("liveMode")}</option>
        </select>
      </label>
      <label className="block space-y-1 text-sm font-medium">
        {t("saltKey")}
        <input
          className="w-full rounded-md border border-slate-300 px-3 py-2"
          type="password"
          value={saltKey}
          onChange={(event) => setSaltKey(event.target.value)}
          placeholder={configured ? t("keepCurrentHint") : ""}
        />
      </label>
      <label className="block space-y-1 text-sm font-medium">
        {t("saltIndex")}
        <select
          className="w-full rounded-md border border-slate-300 px-3 py-2"
          value={saltIndex}
          onChange={(event) => setSaltIndex(event.target.value)}
        >
          <option value="1">1</option>
          <option value="2">2</option>
          <option value="3">3</option>
        </select>
      </label>
      <label className="block space-y-1 text-sm font-medium">
        {t("webhookSecret")}
        <input
          className="w-full rounded-md border border-slate-300 px-3 py-2"
          type="password"
          value={webhookSecret}
          onChange={(event) => setWebhookSecret(event.target.value)}
          placeholder={configured ? t("keepCurrentHint") : ""}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          className="rounded-md bg-indigo-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          type="button"
          disabled={busy}
          onClick={() => void save()}
        >
          {busy ? t("saving") : t("save")}
        </button>
        {configured && (
          <button
            className="rounded-md border border-red-300 px-4 py-2 text-sm font-medium text-red-700 disabled:opacity-60"
            type="button"
            disabled={busy}
            onClick={() => void remove()}
          >
            {t("remove")}
          </button>
        )}
      </div>
    </section>
  );
}
