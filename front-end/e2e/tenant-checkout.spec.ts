import { expect, test } from "@playwright/test";

const tenantUrl = "http://store.localhost:3100";

async function signInCustomer(page: import("@playwright/test").Page) {
  await page.goto("/en/customer/login");
  await page.getByLabel("Email").fill("customer@store.e2e.test");
  await page.getByLabel("Password").fill("E2ECustomerAccount-2026!");
  const loginResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/customer/auth/login") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Sign in" }).click();
  expect((await loginResponse).ok()).toBe(true);
  await page.waitForURL(/\/en\/account$/);
}

test("offline cart connection banner and reconnect state", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ baseURL: tenantUrl });
  const page = await context.newPage();
  await signInCustomer(page);

  await page.goto("/en/products");
  await expect(page.locator("h1")).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByText(/You are offline/i).first()).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByText(/You are offline/i)).toHaveCount(0);
  await context.close();
});

test("empty cart remains blocked before checkout", async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ baseURL: tenantUrl });
  const page = await context.newPage();
  await signInCustomer(page);

  await page.goto("/en/cart");
  await expect(page.getByText("Your cart is empty")).toBeVisible();
  await context.close();
});

test("cash-on-delivery checkout creates and synchronizes an INR order", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ baseURL: tenantUrl });
  const page = await context.newPage();
  await signInCustomer(page);
  await page.goto("/en/cart");
  await page.evaluate(() => localStorage.removeItem("tenant-storefront-cart"));
  await page.reload();

  await page.goto("/en/products/e2e-checkout-product");
  await page.getByRole("button", { name: /Add to cart/i }).click();
  await page.goto("/en/cart");
  await page.getByLabel("Full name").fill("E2E Checkout Customer");
  await page.getByLabel("Address line 1").fill("1 Checkout Road");
  await page.getByLabel("City").fill("Mumbai");
  await page.getByLabel("State").fill("Maharashtra");
  await page.getByLabel("PIN code").fill("400001");
  await page.getByLabel("Mobile (+91)").fill("+919876543210");
  await page.getByLabel("Cash on delivery").check();

  const checkoutResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/customer/orders") &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Place cash-on-delivery order" })
    .click();
  const response = await checkoutResponse;
  expect(response.ok()).toBe(true);
  await page.waitForURL(/\/en\/checkout\/success\?orderId=/);
  await expect(page.getByText("Cash on delivery")).toBeVisible();
  await context.close();
});
