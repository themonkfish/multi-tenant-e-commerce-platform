"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

export function TenantStaffLoginForm() {
  const router = useRouter();
  const t = useTranslations("TenantStaff");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/tenant/staff/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: form.get("email"),
          password: form.get("password"),
        }),
      });
      if (!response.ok) {
        setError(
          response.status === 429
            ? t("tooManyLoginAttempts")
            : t("invalidLogin"),
        );
        return;
      }
      const body: unknown = await response.json();
      const permissions =
        typeof body === "object" &&
        body !== null &&
        "permissions" in body &&
        Array.isArray(body.permissions)
          ? body.permissions
          : [];
      router.push(
        permissions.includes("reports:read")
          ? "/tenant/reports"
          : permissions.includes("orders:read")
            ? "/tenant/orders"
            : "/tenant/products",
      );
      router.refresh();
    } catch {
      setError(t("loginRequestUnavailable"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="space-y-5" onSubmit={submit}>
      <label
        className="block space-y-2 text-sm font-medium"
        htmlFor="staff-email"
      >
        {t("loginEmail")}
        <input
          className="w-full rounded-md border border-slate-300 px-3 py-2"
          id="staff-email"
          name="email"
          type="email"
          autoComplete="username"
          required
        />
      </label>
      <label
        className="block space-y-2 text-sm font-medium"
        htmlFor="staff-password"
      >
        {t("loginPassword")}
        <input
          className="w-full rounded-md border border-slate-300 px-3 py-2"
          id="staff-password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </label>
      {error && (
        <p className="text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
      <button
        className="rounded-md bg-indigo-700 px-4 py-2 font-medium text-white hover:bg-indigo-800 disabled:opacity-60"
        disabled={busy}
        type="submit"
      >
        {busy ? t("signingIn") : t("signIn")}
      </button>
    </form>
  );
}
