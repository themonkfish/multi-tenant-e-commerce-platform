import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

export function validateStripeConnectProductionEnv(env) {
  const failures = [];

  if (env.NODE_ENV !== "production") {
    failures.push("NODE_ENV must be production");
  }
  if (!env.STRIPE_SECRET_KEY?.startsWith("sk_live_")) {
    failures.push("STRIPE_SECRET_KEY must be a live-mode Stripe key");
  }
  if (!env.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_")) {
    failures.push("STRIPE_WEBHOOK_SECRET must be configured");
  }
  if (env.STRIPE_CONNECT_ENABLED !== "true") {
    failures.push("STRIPE_CONNECT_ENABLED must be true");
  }
  if (env.STRIPE_CONNECT_APPROVAL_CONFIRMED !== "true") {
    failures.push(
      "STRIPE_CONNECT_APPROVAL_CONFIRMED must be true after written provider/compliance approval",
    );
  }
  if (
    !env.STRIPE_CONNECT_COUNTRY ||
    !/^[A-Z]{2}$/.test(env.STRIPE_CONNECT_COUNTRY)
  ) {
    failures.push(
      "STRIPE_CONNECT_COUNTRY must be an uppercase two-letter country code",
    );
  }
  if (env.STRIPE_CONNECT_COUNTRY === "IN") {
    failures.push(
      "India Stripe Connect enablement requires written approval; Stripe currently does not list India as a supported Express platform country",
    );
  }

  if (failures.length) {
    throw new Error(
      `Stripe Connect production preflight failed:\n- ${failures.join("\n- ")}`,
    );
  }
  return {
    verified: true,
    country: env.STRIPE_CONNECT_COUNTRY,
    webhookEndpoint: "/api/webhooks/stripe",
  };
}

const isDirectRun =
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  try {
    const result = validateStripeConnectProductionEnv(process.env);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
