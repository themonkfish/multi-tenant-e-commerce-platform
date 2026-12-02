"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";

type HostStaffAccount = {
  id: string;
  email: string;
  permissions: string[];
  active: boolean;
  createdAt: string;
};

export function HostStaffManagement({
  initialStaff,
}: {
  initialStaff: HostStaffAccount[];
}) {
  const t = useTranslations("HostStaff");
  const [staff, setStaff] = useState(initialStaff);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function updateStaff(
    staffId: string,
    update: {
      active?: boolean;
      password?: string;
      permissions?: string[];
    },
  ) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/host/staff/${staffId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(update),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        setError("Host Staff account could not be updated.");
        return;
      }
      if (
        typeof body !== "object" ||
        body === null ||
        !("staff" in body) ||
        typeof body.staff !== "object" ||
        body.staff === null
      ) {
        setError("The server returned invalid Host Staff data.");
        return;
      }
      const updated = body.staff as HostStaffAccount;
      setStaff((current) =>
        current.map((account) => (account.id === staffId ? updated : account)),
      );
      setNotice("Host Staff account updated.");
    } catch {
      setError("The Host Staff request could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteStaff(staffId: string) {
    if (!window.confirm("Permanently delete this Host Staff account?")) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/host/staff/${staffId}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        setError("Host Staff account could not be deleted.");
        return;
      }
      setStaff((current) =>
        current.filter((account) => account.id !== staffId),
      );
      setNotice("Host Staff account deleted.");
    } catch {
      setError("The Host Staff request could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  async function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const permissions = form.getAll("permissions").map(String);
    if (permissions.length === 0) {
      setError("Assign at least one permission.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/host/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: form.get("email"),
          password: form.get("password"),
          permissions,
        }),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        setError("Host Staff account could not be created.");
        return;
      }
      if (
        typeof body !== "object" ||
        body === null ||
        !("staff" in body) ||
        typeof body.staff !== "object" ||
        body.staff === null
      ) {
        setError("The server returned invalid Host Staff data.");
        return;
      }
      setStaff((current) => [...current, body.staff as HostStaffAccount]);
      event.currentTarget.reset();
      setNotice("Host Staff account created.");
    } catch {
      setError("The Host Staff request could not reach the server.");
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
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={submitCreate}>
        <label className="space-y-1 text-sm font-medium">
          {t("email")}
          <input
            className="w-full rounded-md border px-3 py-2"
            name="email"
            type="email"
            required
          />
        </label>
        <label className="space-y-1 text-sm font-medium">
          {t("initialPassword")}
          <input
            className="w-full rounded-md border px-3 py-2"
            name="password"
            type="password"
            minLength={14}
            required
          />
        </label>
        <fieldset className="flex flex-wrap gap-4 text-sm sm:col-span-2">
          <legend className="mb-2 font-medium">{t("permissions")}</legend>
          {[
            ["tenant:read", t("readTenants")],
            ["tenant:write", t("manageTenants")],
            ["reports:read", t("readReports")],
          ].map(([permission, label]) => (
            <label className="flex items-center gap-2" key={permission}>
              <input type="checkbox" name="permissions" value={permission} />
              {label}
            </label>
          ))}
        </fieldset>
        <button
          className="rounded-md bg-indigo-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-60 sm:justify-self-start"
          disabled={busy}
          type="submit"
        >
          {t("create")}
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
      <ul className="divide-y rounded-md border">
        {staff.map((account) => (
          <li className="p-4" key={account.id}>
            <p className="font-medium">{account.email}</p>
            <p className="text-xs text-slate-500">
              {account.active ? t("active") : t("disabled")} ·{" "}
              {account.permissions.join(", ")}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                className="rounded-md border px-3 py-1.5 text-sm"
                disabled={busy}
                type="button"
                onClick={() =>
                  void updateStaff(account.id, { active: !account.active })
                }
              >
                {account.active ? t("disable") : t("reactivate")}
              </button>
              <button
                className="rounded-md border border-red-300 px-3 py-1.5 text-sm text-red-700"
                disabled={busy}
                type="button"
                onClick={() => void deleteStaff(account.id)}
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
