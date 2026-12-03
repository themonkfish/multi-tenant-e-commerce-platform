"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import {
  TenantStoreSettingsSchema,
  type TenantStoreSettings,
} from "@/core/domain/host-portal";
import {
  findMatchingTenantThemePreset,
  TENANT_THEME_PRESETS,
  type TenantThemePreset,
} from "@/core/domain/theme-presets";

function csvValues(value: FormDataEntryValue | null): string[] {
  return [
    ...new Set(
      String(value ?? "")
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  ];
}

function parseCurrencyAmount(
  value: FormDataEntryValue | null,
  currency: string,
): number | undefined {
  const text = String(value ?? "").trim();
  if (!text) return undefined;
  if (!/^[A-Z]{3}$/.test(currency)) return Number.NaN;
  if (!/^\d+(?:\.\d+)?$/.test(text)) return Number.NaN;
  const fractionDigits =
    new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > fractionDigits) return Number.NaN;
  const amount =
    Number(whole) * 10 ** fractionDigits +
    Number(fraction.padEnd(fractionDigits, "0") || 0);
  return Number.isSafeInteger(amount) ? amount : Number.NaN;
}

function displayCurrencyAmount(amount: number, currency: string): string {
  const fractionDigits =
    new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  return (amount / 10 ** fractionDigits).toFixed(fractionDigits);
}

function parseTaxRate(value: FormDataEntryValue | null): number | undefined {
  const text = String(value ?? "").trim();
  if (!/^(?:\d{1,3})(?:\.\d{1,2})?$/.test(text)) return undefined;
  const [whole, fraction = ""] = text.split(".");
  const rateBasisPoints =
    Number(whole) * 100 + Number(fraction.padEnd(2, "0") || 0);
  return rateBasisPoints <= 10_000 ? rateBasisPoints : undefined;
}

export function TenantStoreSettingsForm({
  initialSettings,
}: {
  initialSettings: TenantStoreSettings;
}) {
  const t = useTranslations("TenantSettings");
  const [settings, setSettings] = useState(initialSettings);
  const [themePreset, setThemePreset] = useState<
    TenantThemePreset["id"] | "custom"
  >(
    findMatchingTenantThemePreset(
      initialSettings.branding.primaryColor,
      initialSettings.branding.accentColor,
    ),
  );
  const [taxRate, setTaxRate] = useState(
    (initialSettings.tax.rateBasisPoints / 100)
      .toFixed(2)
      .replace(/\.?0+$/, ""),
  );
  const [taxJurisdictionsText, setTaxJurisdictionsText] = useState(
    JSON.stringify(initialSettings.tax.jurisdictions ?? [], null, 2),
  );
  const [discountsText, setDiscountsText] = useState(
    JSON.stringify(initialSettings.discounts, null, 2),
  );
  const [cmsPagesText, setCmsPagesText] = useState(
    JSON.stringify(initialSettings.branding.pages ?? [], null, 2),
  );
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [previewPrimary, setPreviewPrimary] = useState(
    initialSettings.branding.primaryColor,
  );
  const [previewAccent, setPreviewAccent] = useState(
    initialSettings.branding.accentColor,
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const currency = String(form.get("currency") ?? "")
      .trim()
      .toUpperCase();
    const flatRate = parseCurrencyAmount(
      form.get("shippingFlatRate"),
      currency,
    );
    const freeShippingThreshold = parseCurrencyAmount(
      form.get("freeShippingThreshold"),
      currency,
    );
    const rateBasisPoints = parseTaxRate(form.get("taxRate"));
    if (
      flatRate === undefined ||
      Number.isNaN(flatRate) ||
      (freeShippingThreshold !== undefined &&
        (Number.isNaN(freeShippingThreshold) || freeShippingThreshold <= 0))
    ) {
      setError(t("invalidShippingAmounts"));
      setNotice("");
      return;
    }
    if (rateBasisPoints === undefined) {
      setError(t("invalidTaxRate"));
      setNotice("");
      return;
    }
    let discounts: unknown;
    try {
      discounts = JSON.parse(discountsText);
    } catch {
      setError(t("invalidDiscountJson"));
      setNotice("");
      return;
    }
    let jurisdictions: unknown;
    try {
      jurisdictions = JSON.parse(taxJurisdictionsText);
    } catch {
      setError(t("invalidTaxJurisdictions"));
      setNotice("");
      return;
    }
    let pages: unknown;
    try {
      pages = JSON.parse(cmsPagesText);
    } catch {
      setError(t("invalidCmsPages"));
      setNotice("");
      return;
    }
    const rawSettings = {
      branding: {
        name: form.get("brandName"),
        description: form.get("description"),
        ...(String(form.get("logoUrl") ?? "").trim()
          ? { logoUrl: String(form.get("logoUrl")).trim() }
          : {}),
        primaryColor: form.get("primaryColor"),
        accentColor: form.get("accentColor"),
        pages,
      },
      locale: {
        defaultLocale: form.get("defaultLocale"),
        locales: csvValues(form.get("locales")),
        currency,
        currencies: csvValues(form.get("currencies")).map((currency) =>
          currency.toUpperCase(),
        ),
      },
      shipping: {
        flatRate,
        ...(freeShippingThreshold !== undefined
          ? { freeShippingThreshold }
          : {}),
        ...(settings.shipping.logistics
          ? { logistics: settings.shipping.logistics }
          : {}),
      },
      tax: { rateBasisPoints, jurisdictions },
      payments: {
        stripe: form.get("paymentStripe") === "on",
        ...(settings.payments.stripeConnectConfig
          ? { stripeConnectConfig: settings.payments.stripeConnectConfig }
          : {}),
        razorpay: form.get("paymentRazorpay") === "on",
        phonepe: form.get("paymentPhonePe") === "on",
        ...(settings.payments.razorpayConfig
          ? { razorpayConfig: settings.payments.razorpayConfig }
          : {}),
        ...(settings.payments.phonepeConfig
          ? { phonepeConfig: settings.payments.phonepeConfig }
          : {}),
        cashOnDelivery: form.get("paymentCashOnDelivery") === "on",
      },
      discounts,
    };
    const validated = TenantStoreSettingsSchema.safeParse(rawSettings);
    if (!validated.success) {
      setError(t("invalidSettings"));
      setNotice("");
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/tenant/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validated.data),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        const code =
          typeof body === "object" && body !== null && "error" in body
            ? body.error
            : undefined;
        setError(
          code === "rate_limited" ? t("tooManyUpdates") : t("saveFailed"),
        );
        return;
      }
      const responseSettings =
        typeof body === "object" && body !== null && "settings" in body
          ? TenantStoreSettingsSchema.safeParse(body.settings)
          : null;
      if (!responseSettings?.success) {
        setError(t("invalidSettingsResponse"));
        return;
      }
      setSettings(responseSettings.data);
      setPreviewPrimary(responseSettings.data.branding.primaryColor);
      setPreviewAccent(responseSettings.data.branding.accentColor);
      setThemePreset(
        findMatchingTenantThemePreset(
          responseSettings.data.branding.primaryColor,
          responseSettings.data.branding.accentColor,
        ),
      );
      setTaxRate(
        (responseSettings.data.tax.rateBasisPoints / 100)
          .toFixed(2)
          .replace(/\.?0+$/, ""),
      );
      setDiscountsText(
        JSON.stringify(responseSettings.data.discounts, null, 2),
      );
      setNotice(t("settingsSaved"));
    } catch {
      setError(t("requestUnavailable"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="grid gap-5 rounded-lg border border-slate-200 bg-white p-5 sm:grid-cols-2"
      onSubmit={submit}
    >
      <label className="space-y-1 text-sm font-medium">
        {t("storeDisplayName")}
        <input
          className="w-full rounded-md border border-slate-300 px-3 py-2"
          name="brandName"
          defaultValue={settings.branding.name}
          maxLength={120}
          required
        />
      </label>
      <fieldset className="space-y-3 rounded-md border border-slate-200 p-4 sm:col-span-2">
        <legend className="px-1 text-sm font-semibold">
          {t("shippingRates")}
        </legend>
        <p className="text-xs text-slate-600">{t("shippingDescription")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1 text-sm font-medium">
            {t("flatShippingFee", { currency: settings.locale.currency })}
            <input
              className="w-full rounded-md border border-slate-300 px-3 py-2"
              name="shippingFlatRate"
              inputMode="decimal"
              defaultValue={displayCurrencyAmount(
                settings.shipping.flatRate,
                settings.locale.currency,
              )}
              required
            />
          </label>
          <label className="space-y-1 text-sm font-medium">
            {t("freeShippingThreshold", {
              currency: settings.locale.currency,
            })}
            <input
              className="w-full rounded-md border border-slate-300 px-3 py-2"
              name="freeShippingThreshold"
              inputMode="decimal"
              defaultValue={
                settings.shipping.freeShippingThreshold === undefined
                  ? ""
                  : displayCurrencyAmount(
                      settings.shipping.freeShippingThreshold,
                      settings.locale.currency,
                    )
              }
              placeholder={t("optional")}
            />
          </label>
        </div>
      </fieldset>
      <fieldset className="space-y-3 rounded-md border border-slate-200 p-4 sm:col-span-2">
        <legend className="px-1 text-sm font-semibold">{t("salesTax")}</legend>
        <p className="text-xs text-slate-600">{t("salesTaxDescription")}</p>
        <label className="block max-w-xs space-y-1 text-sm font-medium">
          {t("taxRate")}
          <input
            className="w-full rounded-md border border-slate-300 px-3 py-2"
            name="taxRate"
            type="number"
            min="0"
            max="100"
            step="0.01"
            inputMode="decimal"
            value={taxRate}
            onChange={(event) => setTaxRate(event.target.value)}
            required
          />
        </label>
        <label className="block space-y-1 text-sm font-medium">
          {t("taxJurisdictions")}
          <textarea
            className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs"
            name="taxJurisdictions"
            rows={5}
            value={taxJurisdictionsText}
            onChange={(event) => setTaxJurisdictionsText(event.target.value)}
            placeholder={
              '[\n  { "country": "IN", "state": "Maharashtra", "rateBasisPoints": 825 }\n]'
            }
          />
          <span className="block font-normal text-slate-600">
            {t("taxJurisdictionsHelp")}
          </span>
        </label>
      </fieldset>
      <fieldset className="space-y-3 rounded-md border border-slate-200 p-4 sm:col-span-2">
        <legend className="px-1 text-sm font-semibold">
          {t("paymentMethods")}
        </legend>
        <p className="text-xs text-slate-600">
          {t("paymentMethodsDescription")}
        </p>
        <label className="flex items-start gap-2 text-sm font-medium">
          <input
            className="mt-0.5"
            name="paymentStripe"
            type="checkbox"
            defaultChecked={settings.payments.stripe}
          />
          <span>
            {t("stripeCheckout")}
            <span className="block font-normal text-slate-600">
              {t("stripeCheckoutDescription")}
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm font-medium">
          <input
            className="mt-0.5"
            name="paymentRazorpay"
            type="checkbox"
            defaultChecked={settings.payments.razorpay}
          />
          <span>
            {t("razorpayCheckout")}
            <span className="block font-normal text-slate-600">
              {t("razorpayCheckoutDescription")}
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm font-medium">
          <input
            className="mt-0.5"
            name="paymentPhonePe"
            type="checkbox"
            defaultChecked={settings.payments.phonepe}
          />
          <span>
            {t("phonePeCheckout")}
            <span className="block font-normal text-slate-600">
              {t("phonePeCheckoutDescription")}
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm font-medium">
          <input
            className="mt-0.5"
            name="paymentCashOnDelivery"
            type="checkbox"
            defaultChecked={settings.payments.cashOnDelivery}
          />
          <span>
            {t("cashOnDelivery")}
            <span className="block font-normal text-slate-600">
              {t("cashOnDeliveryDescription")}
            </span>
          </span>
        </label>
      </fieldset>
      <label className="space-y-2 text-sm font-medium sm:col-span-2">
        {t("discountCodesJson")}
        <textarea
          className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs font-normal"
          name="discounts"
          rows={8}
          value={discountsText}
          onChange={(event) => setDiscountsText(event.target.value)}
          spellCheck={false}
        />
        <span className="block font-normal text-slate-600">
          {t.rich("discountHelp", {
            code: (chunks) => <code>{chunks}</code>,
            example: '[{"code":"SAVE10","type":"percentage","value":10}]',
          })}
        </span>
      </label>
      <label className="space-y-1 text-sm font-medium">
        {t("logoUrl")}
        <input
          className="w-full rounded-md border border-slate-300 px-3 py-2"
          name="logoUrl"
          type="url"
          defaultValue={settings.branding.logoUrl ?? ""}
          placeholder={t("logoUrlPlaceholder")}
        />
      </label>
      <label className="space-y-1 text-sm font-medium sm:col-span-2">
        {t("storeDescription")}
        <textarea
          className="w-full rounded-md border border-slate-300 px-3 py-2"
          name="description"
          defaultValue={settings.branding.description}
          maxLength={500}
          rows={3}
        />
      </label>
      <label className="space-y-1 text-sm font-medium sm:col-span-2">
        {t("cmsPages")}
        <textarea
          className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs"
          name="cmsPages"
          rows={10}
          value={cmsPagesText}
          onChange={(event) => setCmsPagesText(event.target.value)}
          spellCheck={false}
        />
        <span className="block font-normal text-slate-600">
          {t("cmsPagesHelp")}
        </span>
      </label>
      <label className="space-y-1 text-sm font-medium">
        {t("primaryColor")}
        <input
          className="h-11 w-full rounded-md border border-slate-300 p-1"
          name="primaryColor"
          type="color"
          defaultValue={settings.branding.primaryColor}
          onChange={(event) => {
            setPreviewPrimary(event.target.value);
            setThemePreset("custom");
          }}
          required
        />
      </label>
      <label className="space-y-1 text-sm font-medium">
        {t("accentColor")}
        <input
          className="h-11 w-full rounded-md border border-slate-300 p-1"
          name="accentColor"
          type="color"
          defaultValue={settings.branding.accentColor}
          onChange={(event) => {
            setPreviewAccent(event.target.value);
            setThemePreset("custom");
          }}
          required
        />
      </label>
      <fieldset className="space-y-3 rounded-md border border-slate-200 p-4 sm:col-span-2">
        <legend className="px-1 text-sm font-semibold">
          {t("themePreset")}
        </legend>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {TENANT_THEME_PRESETS.map((preset) => (
            <button
              className="rounded-md border p-3 text-left text-sm font-medium transition hover:-translate-y-0.5 disabled:opacity-60"
              disabled={busy}
              key={preset.id}
              type="button"
              onClick={() => {
                setThemePreset(preset.id);
                setPreviewPrimary(preset.primaryColor);
                setPreviewAccent(preset.accentColor);
                const primaryInput = document.querySelector<HTMLInputElement>(
                  'input[name="primaryColor"]',
                );
                const accentInput = document.querySelector<HTMLInputElement>(
                  'input[name="accentColor"]',
                );
                if (primaryInput) primaryInput.value = preset.primaryColor;
                if (accentInput) accentInput.value = preset.accentColor;
              }}
              style={{
                borderColor:
                  themePreset === preset.id ? preset.primaryColor : "#CBD5E1",
              }}
            >
              <span
                className="mb-2 block h-8 rounded"
                style={{
                  background: `linear-gradient(135deg, ${preset.primaryColor} 0%, ${preset.accentColor} 100%)`,
                }}
              />
              {t(`theme${preset.id[0].toUpperCase()}${preset.id.slice(1)}`)}
            </button>
          ))}
          <button
            className="rounded-md border p-3 text-left text-sm font-medium"
            type="button"
            onClick={() => setThemePreset("custom")}
            style={{
              borderColor:
                themePreset === "custom" ? previewPrimary : "#CBD5E1",
            }}
          >
            <span
              className="mb-2 block h-8 rounded"
              style={{
                background: `linear-gradient(135deg, ${previewPrimary} 0%, ${previewAccent} 100%)`,
              }}
            />
            {t("themeCustom")}
          </button>
        </div>
        <div
          className="rounded-lg border p-4"
          style={{
            borderColor: `${previewPrimary}33`,
            background: `linear-gradient(135deg, ${previewPrimary}12, ${previewAccent}12)`,
          }}
        >
          <p
            className="text-xs font-semibold uppercase tracking-wide"
            style={{ color: previewAccent }}
          >
            {t("themePreview")}
          </p>
          <p className="mt-1 font-semibold" style={{ color: previewPrimary }}>
            {settings.branding.name || t("themePreviewStore")}
          </p>
        </div>
      </fieldset>
      <label className="space-y-1 text-sm font-medium">
        {t("defaultLocale")}
        <input
          className="w-full rounded-md border border-slate-300 px-3 py-2"
          name="defaultLocale"
          defaultValue={settings.locale.defaultLocale}
          placeholder={t("defaultLocalePlaceholder")}
          required
        />
      </label>
      <label className="space-y-1 text-sm font-medium">
        {t("supportedLocales")}
        <input
          className="w-full rounded-md border border-slate-300 px-3 py-2"
          name="locales"
          defaultValue={settings.locale.locales.join(", ")}
          placeholder={t("supportedLocalesPlaceholder")}
          required
        />
      </label>
      <label className="space-y-1 text-sm font-medium">
        {t("defaultCurrency")}
        <input
          className="w-full rounded-md border border-slate-300 px-3 py-2 uppercase"
          name="currency"
          defaultValue={settings.locale.currency}
          maxLength={3}
          required
        />
      </label>
      <label className="space-y-1 text-sm font-medium">
        {t("supportedCurrencies")}
        <input
          className="w-full rounded-md border border-slate-300 px-3 py-2 uppercase"
          name="currencies"
          defaultValue={settings.locale.currencies.join(", ")}
          placeholder={t("supportedCurrenciesPlaceholder")}
          required
        />
      </label>
      {(error || notice) && (
        <p
          className={`text-sm sm:col-span-2 ${error ? "text-red-700" : "text-green-700"}`}
          role={error ? "alert" : "status"}
        >
          {error || notice}
        </p>
      )}
      <div className="sm:col-span-2">
        <button
          className="rounded-md bg-indigo-700 px-4 py-2 font-medium text-white hover:bg-indigo-800 disabled:opacity-60"
          disabled={busy}
          type="submit"
        >
          {busy ? t("saving") : t("saveSettings")}
        </button>
      </div>
    </form>
  );
}
