import test from "node:test";
import assert from "node:assert/strict";
import { validateStripeConnectProductionEnv } from "./stripe-connect-production.mjs";

test("rejects production Connect configuration before explicit approval", () => {
  assert.throws(
    () =>
      validateStripeConnectProductionEnv({
        NODE_ENV: "production",
        STRIPE_SECRET_KEY: "sk_live_test",
        STRIPE_WEBHOOK_SECRET: "whsec_test",
        STRIPE_CONNECT_ENABLED: "true",
        STRIPE_CONNECT_APPROVAL_CONFIRMED: "false",
        STRIPE_CONNECT_COUNTRY: "IN",
      }),
    /approval|India/i,
  );
});

test("requires live keys and mode-safe webhook signing", () => {
  assert.throws(
    () =>
      validateStripeConnectProductionEnv({
        NODE_ENV: "production",
        STRIPE_SECRET_KEY: "sk_test_test",
        STRIPE_WEBHOOK_SECRET: "invalid",
        STRIPE_CONNECT_ENABLED: "true",
        STRIPE_CONNECT_APPROVAL_CONFIRMED: "true",
        STRIPE_CONNECT_COUNTRY: "GB",
      }),
    /live-mode|webhook/i,
  );
});

test("accepts an approved production country configuration", () => {
  assert.deepEqual(
    validateStripeConnectProductionEnv({
      NODE_ENV: "production",
      STRIPE_SECRET_KEY: "sk_live_test",
      STRIPE_WEBHOOK_SECRET: "whsec_test",
      STRIPE_CONNECT_ENABLED: "true",
      STRIPE_CONNECT_APPROVAL_CONFIRMED: "true",
      STRIPE_CONNECT_COUNTRY: "GB",
    }),
    {
      verified: true,
      country: "GB",
      webhookEndpoint: "/api/webhooks/stripe",
    },
  );
});
