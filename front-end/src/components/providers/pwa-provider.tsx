"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

export function PwaProvider() {
  const t = useTranslations("Pwa");
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const updateConnectivity = () => setOnline(navigator.onLine);
    updateConnectivity();
    window.addEventListener("online", updateConnectivity);
    window.addEventListener("offline", updateConnectivity);
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker
        .register("/sw.js", { scope: "/" })
        .catch(() => {
          // Service-worker registration is optional and must not block the app.
        });
    }
    return () => {
      window.removeEventListener("online", updateConnectivity);
      window.removeEventListener("offline", updateConnectivity);
    };
  }, []);
  return online ? null : (
    <div
      className="fixed inset-x-3 top-3 z-50 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-center text-sm font-medium text-amber-950 shadow-lg"
      role="status"
    >
      {t("offline")}
    </div>
  );
}
