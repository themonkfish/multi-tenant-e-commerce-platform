import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import Stripe from "stripe";
import { validateStripeConnectProductionEnv } from "./stripe-connect-production.mjs";

export async function runStripeConnectLiveSmoke({
  env = process.env,
  stripeFactory = (secretKey) => new Stripe(secretKey),
} = {}) {
  if (env.STRIPE_CONNECT_LIVE_SMOKE_CONFIRM !== "LIVE_SMOKE") {
    throw new Error(
      "Live Stripe smoke testing requires STRIPE_CONNECT_LIVE_SMOKE_CONFIRM=LIVE_SMOKE",
    );
  }

  const preflight = validateStripeConnectProductionEnv(env);
  const stripe = stripeFactory(env.STRIPE_SECRET_KEY);
  const [balance, connectedAccounts] = await Promise.all([
    stripe.balance.retrieve(),
    stripe.accounts.list({ limit: 1 }),
  ]);

  return {
    verified: true,
    country: preflight.country,
    webhookEndpoint: preflight.webhookEndpoint,
    balanceAvailableCurrencies: (balance.available ?? [])
      .map((entry) => entry.currency)
      .filter(
        (currency, index, currencies) => currencies.indexOf(currency) === index,
      ),
    connectedAccountApiReachable: Array.isArray(connectedAccounts.data),
  };
}

const isDirectRun =
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  try {
    const result = await runStripeConnectLiveSmoke();
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
