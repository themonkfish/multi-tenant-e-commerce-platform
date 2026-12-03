import { expect, test } from "@playwright/test";

const tenantUrl = "http://store.localhost:3100";

async function signIn(
  page: import("@playwright/test").Page,
  email: string,
  password: string,
) {
  await page.goto("/en/tenant/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  const loginResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/tenant/auth/login") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Sign in" }).click();
  const response = await loginResponse;
  expect(response.ok()).toBe(true);
  await page.waitForURL(/\/en\/tenant$/);
}

test("Tenant Owner can review and start Stripe Connect onboarding", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ baseURL: tenantUrl });
  const page = await context.newPage();

  await page.route("**/api/tenant/stripe-connect", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          connection: {
            accountId: "acct_e2e_tenant",
            country: "IN",
            mode: "test",
            chargesEnabled: false,
            payoutsEnabled: false,
            detailsSubmitted: false,
          },
        }),
      });
      return;
    }
    if (route.request().method() === "POST") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          url: "https://connect.stripe.com/setup/e2e-onboarding",
        }),
      });
      return;
    }
    await route.continue();
  });

  await page.route("https://connect.stripe.com/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<html><title>Stripe Connect E2E</title><body>E2E onboarding</body></html>",
    });
  });

  await signIn(page, "owner@store.e2e.test", "E2ETenantOwner-2026!");

  await expect(
    page.getByRole("heading", { name: "Stripe Connect" }),
  ).toBeVisible();
  await expect(page.getByText("Pending").first()).toBeVisible();

  await page.getByRole("button", { name: "Continue onboarding" }).click();
  await page.waitForURL(/connect\.stripe\.com\/setup\/e2e-onboarding/);
  await expect(page.getByText("E2E onboarding")).toBeVisible();
  await context.close();
});

test("Stripe Connect callbacks reject mismatched tenant accounts", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ baseURL: tenantUrl });
  const page = await context.newPage();
  await signIn(page, "owner@store.e2e.test", "E2ETenantOwner-2026!");

  await page.goto(
    "/api/tenant/stripe-connect/callback?accountId=acct_another_tenant",
  );
  await page.waitForURL(/\/en\/tenant(?:\/login)?$/);
  await context.close();
});

test("Tenant Staff cannot start Stripe Connect onboarding", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ baseURL: tenantUrl });
  const page = await context.newPage();
  await page.goto("/en/tenant/staff/login");
  await page.getByLabel("Email").fill("readonly@store.e2e.test");
  await page.getByLabel("Password").fill("E2EReadOnlyStaff-2026!");
  const loginResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/tenant/staff/auth/login") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Sign in" }).click();
  await loginResponse;
  await page.waitForURL(/\/en\/tenant\/orders$/);

  const forbidden = await page.evaluate(async () => {
    const response = await fetch("/api/tenant/stripe-connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    return response.status;
  });
  expect(forbidden).toBe(401);
  await context.close();
});
