"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";

type WebhookView = {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  secretConfigured: boolean;
  createdAt: string;
  updatedAt: string;
};

type DeliveryView = {
  id: string;
  eventType: string;
  status: "pending" | "succeeded" | "failed";
  attempts: number;
  lastStatusCode?: number;
  lastError?: string;
  nextRetryAt?: string;
  createdAt: string;
  updatedAt: string;
};

export function TenantWebhookSettings({
  initialWebhook,
  initialDeliveries,
}: {
  initialWebhook: WebhookView | null;
  initialDeliveries: DeliveryView[];
}) {
  const t = useTranslations("TenantWebhooks");
  const [webhook, setWebhook] = useState(initialWebhook);
  const [deliveries, setDeliveries] = useState(initialDeliveries);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const events = form.getAll("events").map(String);
    if (events.length === 0) {
      setError(t("eventRequired"));
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/tenant/webhooks", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: form.get("url"),
          events,
          active: form.get("active") === "on",
          ...(String(form.get("secret") ?? "").trim()
            ? { secret: String(form.get("secret")) }
            : {}),
        }),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        setError(t("saveFailed"));
        return;
      }
      if (
        typeof body !== "object" ||
        body === null ||
        !("webhook" in body) ||
        typeof body.webhook !== "object" ||
        body.webhook === null
      ) {
        setError(t("invalidResponse"));
        return;
      }
      setWebhook(body.webhook as WebhookView);
      event.currentTarget.reset();
      setNotice(t("saved"));
    } catch {
      setError(t("requestUnavailable"));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(t("deleteConfirm"))) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/tenant/webhooks", {
        method: "DELETE",
      });
      if (!response.ok) {
        setError(t("removeFailed"));
        return;
      }
      setWebhook(null);
      setDeliveries([]);
      setNotice(t("removed"));
    } catch {
      setError(t("requestUnavailable"));
    } finally {
      setBusy(false);
    }
  }

  async function replay(deliveryId: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/tenant/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deliveryId }),
      });
      const body: unknown = await response.json();
      if (!response.ok && response.status !== 202) {
        setError(t("replayFailed"));
        return;
      }
      if (
        typeof body === "object" &&
        body !== null &&
        "delivery" in body &&
        typeof body.delivery === "object" &&
        body.delivery !== null
      ) {
        setDeliveries((current) =>
          current.map((delivery) =>
            delivery.id === deliveryId
              ? (body.delivery as DeliveryView)
              : delivery,
          ),
        );
      }
      setNotice(response.ok ? t("replayed") : t("replayScheduled"));
    } catch {
      setError(t("requestUnavailable"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
      <div>
        <h3 className="font-semibold">{t("title")}</h3>
        <p className="mt-1 text-sm text-slate-600">{t("description")}</p>
      </div>
      <form className="grid gap-4" onSubmit={save}>
        <label className="space-y-1 text-sm font-medium">
          {t("endpoint")}
          <input
            name="url"
            type="url"
            required
            defaultValue={webhook?.url ?? ""}
            placeholder="https://example.com/webhooks"
            className="w-full rounded-md border border-slate-300 px-3 py-2"
          />
        </label>
        <label className="space-y-1 text-sm font-medium">
          {t("secret")}
          <input
            name="secret"
            type="password"
            minLength={16}
            maxLength={2048}
            placeholder={webhook ? t("secretOptional") : t("secretGenerated")}
            className="w-full rounded-md border border-slate-300 px-3 py-2"
          />
        </label>
        <fieldset className="flex flex-wrap gap-4 text-sm">
          <legend className="mb-2 font-medium">{t("events")}</legend>
          {[
            ["order.created", t("orderCreated")],
            ["order.updated", t("orderUpdated")],
            ["payment.updated", t("paymentUpdated")],
            ["fulfillment.updated", t("fulfillmentUpdated")],
          ].map(([value, label]) => (
            <label className="flex items-center gap-2" key={value}>
              <input
                type="checkbox"
                name="events"
                value={value}
                defaultChecked={webhook?.events.includes(value)}
              />
              {label}
            </label>
          ))}
        </fieldset>
        <label className="flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            name="active"
            defaultChecked={webhook?.active ?? true}
          />
          {t("active")}
        </label>
        {error && (
          <p className="text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="text-sm text-emerald-700" role="status">
            {notice}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={busy}
            className="rounded-md bg-indigo-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            {busy ? t("saving") : t("save")}
          </button>
          {webhook && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void remove()}
              className="rounded-md border border-red-300 px-4 py-2 text-sm font-medium text-red-700 disabled:opacity-60"
            >
              {t("remove")}
            </button>
          )}
        </div>
      </form>
      {deliveries.length > 0 && (
        <div>
          <h4 className="font-medium">{t("deliveries")}</h4>
          <ul className="mt-2 divide-y rounded-md border text-sm">
            {deliveries.map((delivery) => (
              <li className="px-3 py-2" key={delivery.id}>
                <span className="font-medium">{delivery.eventType}</span>
                {" · "}
                {delivery.status}
                {" · "}
                {t("attempts", { count: delivery.attempts })}
                {delivery.lastStatusCode
                  ? ` · HTTP ${delivery.lastStatusCode}`
                  : ""}
                {delivery.status !== "pending" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void replay(delivery.id)}
                    className="ml-3 text-xs font-medium text-indigo-700 underline disabled:opacity-60"
                  >
                    {t("replay")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
