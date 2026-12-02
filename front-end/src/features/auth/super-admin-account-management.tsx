"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";

type SuperAdminAccount = {
  id: string;
  email: string;
  recoveryCodeCount: number;
  createdAt: string;
};

type SetupOutput = {
  totpSecret: string;
  otpauthUrl: string;
  recoveryCodes: string[];
};

export function SuperAdminAccountManagement({
  initialAccounts,
  currentAccountId,
}: {
  initialAccounts: SuperAdminAccount[];
  currentAccountId: string;
}) {
  const t = useTranslations("SuperAdminAccounts");
  const [accounts, setAccounts] = useState(initialAccounts);
  const [setup, setSetup] = useState<SetupOutput | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setNotice("");
    setSetup(null);
    try {
      const response = await fetch("/api/platform/super-admins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: form.get("email"),
          password: form.get("password"),
        }),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        setError(
          typeof body === "object" &&
            body !== null &&
            "error" in body &&
            body.error === "account_exists"
            ? t("accountExists")
            : t("createFailed"),
        );
        return;
      }
      if (
        typeof body !== "object" ||
        body === null ||
        !("account" in body) ||
        !("setup" in body)
      ) {
        setError(t("invalidResponse"));
        return;
      }
      const account = body.account as SuperAdminAccount;
      setAccounts((current) =>
        [...current, account].sort((left, right) =>
          left.email.localeCompare(right.email),
        ),
      );
      setSetup(body.setup as SetupOutput);
      event.currentTarget.reset();
      setNotice(t("accountCreated"));
    } catch {
      setError(t("requestUnavailable"));
    } finally {
      setBusy(false);
    }
  }

  async function resetAccount(accountId: string, password: string) {
    setBusy(true);
    setError("");
    setNotice("");
    setSetup(null);
    try {
      const response = await fetch(`/api/platform/super-admins/${accountId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        setError(t("resetFailed"));
        return;
      }
      if (typeof body !== "object" || body === null || !("setup" in body)) {
        setError(t("invalidResponse"));
        return;
      }
      setSetup(body.setup as SetupOutput);
      setNotice(t("accountReset"));
    } catch {
      setError(t("requestUnavailable"));
    } finally {
      setBusy(false);
    }
  }

  async function deleteAccount(accountId: string) {
    if (!window.confirm(t("deleteConfirm"))) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/platform/super-admins/${accountId}`, {
        method: "DELETE",
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        const errorCode =
          typeof body === "object" &&
          body !== null &&
          "error" in body &&
          typeof body.error === "string"
            ? body.error
            : undefined;
        setError(
          errorCode === "last_account"
            ? t("lastAccount")
            : errorCode === "cannot_delete_current_account"
              ? t("currentAccount")
              : t("deleteFailed"),
        );
        return;
      }
      setAccounts((current) =>
        current.filter((account) => account.id !== accountId),
      );
      setNotice(t("accountDeleted"));
    } catch {
      setError(t("requestUnavailable"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-5 rounded-lg border border-slate-200 bg-white p-5">
      <div>
        <h2 className="text-xl font-semibold">{t("title")}</h2>
        <p className="mt-1 text-sm text-slate-600">{t("description")}</p>
      </div>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={createAccount}>
        <label className="space-y-1 text-sm font-medium">
          {t("email")}
          <input
            className="w-full rounded-md border border-slate-300 px-3 py-2"
            name="email"
            type="email"
            required
          />
        </label>
        <label className="space-y-1 text-sm font-medium">
          {t("password")}
          <input
            className="w-full rounded-md border border-slate-300 px-3 py-2"
            name="password"
            type="password"
            minLength={14}
            maxLength={128}
            required
          />
        </label>
        <button
          className="rounded-md bg-indigo-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-60 sm:justify-self-start"
          disabled={busy}
          type="submit"
        >
          {busy ? t("creating") : t("createAccount")}
        </button>
      </form>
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
      {setup && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm">
          <p className="font-semibold">{t("showOnce")}</p>
          <p className="mt-2 break-all">
            <strong>{t("totpSecret")}:</strong> {setup.totpSecret}
          </p>
          <p className="mt-2 break-all">
            <strong>{t("otpauthUrl")}:</strong> {setup.otpauthUrl}
          </p>
          <p className="mt-2 font-medium">{t("recoveryCodes")}:</p>
          <ul className="mt-1 grid gap-1 font-mono sm:grid-cols-2">
            {setup.recoveryCodes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
        </div>
      )}
      <ul className="divide-y rounded-md border border-slate-200">
        {accounts.map((account) => (
          <li
            className="grid gap-3 p-4 sm:grid-cols-[1fr_auto]"
            key={account.id}
          >
            <div>
              <p className="font-medium">{account.email}</p>
              <p className="text-xs text-slate-500">
                {t("recoveryCodesCount", { count: account.recoveryCodeCount })}
                {account.id === currentAccountId ? ` · ${t("current")}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  void resetAccount(account.id, String(form.get("password")));
                  event.currentTarget.reset();
                }}
              >
                <input
                  aria-label={t("resetPasswordFor", { email: account.email })}
                  className="w-48 rounded-md border border-slate-300 px-2 py-1.5 text-sm"
                  name="password"
                  type="password"
                  minLength={14}
                  maxLength={128}
                  required
                />
                <button
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium disabled:opacity-60"
                  disabled={busy}
                  type="submit"
                >
                  {t("reset")}
                </button>
              </form>
              <button
                className="rounded-md border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 disabled:opacity-60"
                disabled={busy || account.id === currentAccountId}
                onClick={() => void deleteAccount(account.id)}
                type="button"
              >
                {t("delete")}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
