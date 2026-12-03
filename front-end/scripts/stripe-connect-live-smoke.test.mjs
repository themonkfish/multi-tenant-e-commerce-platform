import test from "node:test";
import assert from "node:assert/strict";
import { runStripeConnectLiveSmoke } from "./stripe-connect-live-smoke.mjs";

function productionEnv(overrides = {}) {
  return {
    NODE_ENV: "production",
    STRIPE_SECRET_KEY: "sk_live_test",
    STRIPE_WEBHOOK_SECRET: "whsec_test",
    STRIPE_CONNECT_ENABLED: "true",
    STRIPE_CONNECT_APPROVAL_CONFIRMED: "true",
    STRIPE_CONNECT_COUNTRY: "GB",
    STRIPE_CONNECT_LIVE_SMOKE_CONFIRM: "LIVE_SMOKE",
    ...overrides,
  };
}

test("requires explicit live smoke confirmation", async () => {
  await assert.rejects(
    () =>
      runStripeConnectLiveSmoke({
        env: productionEnv({
          STRIPE_CONNECT_LIVE_SMOKE_CONFIRM: "false",
        }),
      }),
    /LIVE_SMOKE/,
  );
});

test("runs read-only balance and connected-account probes", async () => {
  const balanceRetrieve = async () => ({
    available: [{ currency: "gbp" }, { currency: "usd" }],
  });
  const accountList = async () => ({ data: [{ id: "acct_test" }] });
  const result = await runStripeConnectLiveSmoke({
    env: productionEnv(),
    stripeFactory: () => ({
      balance: { retrieve: balanceRetrieve },
      accounts: { list: accountList },
    }),
  });

  assert.deepEqual(result, {
    verified: true,
    country: "GB",
    webhookEndpoint: "/api/webhooks/stripe",
    balanceAvailableCurrencies: ["gbp", "usd"],
    connectedAccountApiReachable: true,
  });
});

test("does not bypass approval or live-key preflight", async () => {
  await assert.rejects(
    () =>
      runStripeConnectLiveSmoke({
        env: productionEnv({
          STRIPE_CONNECT_APPROVAL_CONFIRMED: "false",
          STRIPE_CONNECT_COUNTRY: "GB",
        }),
      }),
    /approval/i,
  );
});
