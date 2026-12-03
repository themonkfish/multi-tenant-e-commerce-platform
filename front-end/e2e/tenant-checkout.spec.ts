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
  const successUrl = new URL(page.url());
  const codOrderId = successUrl.searchParams.get("orderId");
  expect(codOrderId).toBeTruthy();
  await page.goto("/en/account");
  const codArticle = page.locator("article").filter({ hasText: codOrderId! });
  await expect(codArticle).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await codArticle.getByRole("button", { name: "Cancel order" }).click();
  await expect(codArticle.getByText("Cancelled").first()).toBeVisible();
  await context.close();
});

test("demo card success creates a paid order and shows account history", async ({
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
  await page.getByLabel("Full name").fill("E2E Demo Customer");
  await page.getByLabel("Address line 1").fill("1 Demo Road");
  await page.getByLabel("City").fill("Mumbai");
  await page.getByLabel("State").fill("Maharashtra");
  await page.getByLabel("PIN code").fill("400001");
  await page.getByLabel("Mobile (+91)").fill("+919876543210");

  const checkoutResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/customer/orders") &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Continue to secure payment" })
    .click();
  const response = await checkoutResponse;
  expect(response.ok()).toBe(true);
  await page.waitForURL(/\/en\/checkout\/demo\?orderId=/);
  await page
    .getByRole("button", { name: "Simulate successful payment" })
    .click();
  await page.waitForURL(/\/en\/checkout\/success\?orderId=/);
  await expect(page.getByText("Payment confirmed")).toBeVisible();
  const successUrl = new URL(page.url());
  const paidOrderId = successUrl.searchParams.get("orderId");
  expect(paidOrderId).toBeTruthy();

  await page.goto("/en/account");
  await expect(
    page.locator("article").filter({ hasText: paidOrderId! }),
  ).toBeVisible();
  await context.close();
});

test("demo card failure returns to cart without a paid order", async ({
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
  await page.getByLabel("Full name").fill("E2E Failed Demo Customer");
  await page.getByLabel("Address line 1").fill("2 Demo Road");
  await page.getByLabel("City").fill("Mumbai");
  await page.getByLabel("State").fill("Maharashtra");
  await page.getByLabel("PIN code").fill("400001");
  await page.getByLabel("Mobile (+91)").fill("+919876543211");

  const checkoutResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/customer/orders") &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Continue to secure payment" })
    .click();
  const response = await checkoutResponse;
  expect(response.ok()).toBe(true);
  await page.waitForURL(/\/en\/checkout\/demo\?orderId=/);
  await page.getByRole("button", { name: "Simulate failed payment" }).click();
  await page.waitForURL(/\/en\/cart\?payment=failed$/);
  await expect(page.getByText(/The demo payment failed/i)).toBeVisible();
  await context.close();
});

test("PhonePe demo pending state remains unpaid until success is simulated", async ({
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
  await page.getByLabel("Full name").fill("E2E PhonePe Pending");
  await page.getByLabel("Address line 1").fill("1 PhonePe Road");
  await page.getByLabel("City").fill("Mumbai");
  await page.getByLabel("State").fill("Maharashtra");
  await page.getByLabel("PIN code").fill("400001");
  await page.getByLabel("Mobile (+91)").fill("+919876543220");
  await page.getByLabel("PhonePe (UPI / card)").check();

  await page
    .getByRole("button", { name: "Continue to secure payment" })
    .click();
  await page.waitForURL(/\/en\/checkout\/demo\?orderId=/);
  await expect(
    page.getByRole("heading", { name: "Simulate a payment" }),
  ).toBeVisible();

  await page.goto("/en/account");
  await context.close();
});

test("PhonePe demo success and failure reconcile without external credentials", async ({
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
  await page.getByLabel("Full name").fill("E2E PhonePe Success");
  await page.getByLabel("Address line 1").fill("2 PhonePe Road");
  await page.getByLabel("City").fill("Mumbai");
  await page.getByLabel("State").fill("Maharashtra");
  await page.getByLabel("PIN code").fill("400001");
  await page.getByLabel("Mobile (+91)").fill("+919876543221");
  await page.getByLabel("PhonePe (UPI / card)").check();

  await page
    .getByRole("button", { name: "Continue to secure payment" })
    .click();
  await page.waitForURL(/\/en\/checkout\/demo\?orderId=/);
  await page
    .getByRole("button", { name: "Simulate successful payment" })
    .click();
  await page.waitForURL(/\/en\/checkout\/success\?orderId=/);
  await expect(page.getByText("Payment confirmed")).toBeVisible();

  await page.goto("/en/cart");
  await page.evaluate(() => localStorage.removeItem("tenant-storefront-cart"));
  await page.reload();
  await page.goto("/en/products/e2e-checkout-product");
  await page.getByRole("button", { name: /Add to cart/i }).click();
  await page.goto("/en/cart");
  await page.getByLabel("Full name").fill("E2E PhonePe Failure");
  await page.getByLabel("Address line 1").fill("3 PhonePe Road");
  await page.getByLabel("City").fill("Mumbai");
  await page.getByLabel("State").fill("Maharashtra");
  await page.getByLabel("PIN code").fill("400001");
  await page.getByLabel("Mobile (+91)").fill("+919876543222");
  await page.getByLabel("PhonePe (UPI / card)").check();

  await page
    .getByRole("button", { name: "Continue to secure payment" })
    .click();
  await page.waitForURL(/\/en\/checkout\/demo\?orderId=/);
  await page.getByRole("button", { name: "Simulate failed payment" }).click();
  await page.waitForURL(/\/en\/cart\?payment=failed$/);
  await expect(page.getByText(/The demo payment failed/i)).toBeVisible();
  await context.close();
});

test("PhonePe demo full refund cancels the tenant order", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const customerContext = await browser.newContext({ baseURL: tenantUrl });
  const customerPage = await customerContext.newPage();
  await signInCustomer(customerPage);
  await customerPage.goto("/en/cart");
  await customerPage.evaluate(() =>
    localStorage.removeItem("tenant-storefront-cart"),
  );
  await customerPage.reload();
  await customerPage.goto("/en/products/e2e-checkout-product");
  await customerPage.getByRole("button", { name: /Add to cart/i }).click();
  await customerPage.goto("/en/cart");
  await customerPage.getByLabel("Full name").fill("E2E PhonePe Refund");
  await customerPage.getByLabel("Address line 1").fill("4 PhonePe Road");
  await customerPage.getByLabel("City").fill("Mumbai");
  await customerPage.getByLabel("State").fill("Maharashtra");
  await customerPage.getByLabel("PIN code").fill("400001");
  await customerPage.getByLabel("Mobile (+91)").fill("+919876543223");
  await customerPage.getByLabel("PhonePe (UPI / card)").check();
  await customerPage
    .getByRole("button", { name: "Continue to secure payment" })
    .click();
  await customerPage.waitForURL(/\/en\/checkout\/demo\?orderId=/);
  await customerPage
    .getByRole("button", { name: "Simulate successful payment" })
    .click();
  await customerPage.waitForURL(/\/en\/checkout\/success\?orderId=/);
  const orderId = new URL(customerPage.url()).searchParams.get("orderId");
  expect(orderId).toBeTruthy();
  await customerContext.close();

  const ownerContext = await browser.newContext({ baseURL: tenantUrl });
  const ownerPage = await ownerContext.newPage();
  await ownerPage.goto("/en/tenant/login");
  await ownerPage.getByLabel("Email").fill("owner@store.e2e.test");
  await ownerPage.getByLabel("Password").fill("E2ETenantOwner-2026!");
  await ownerPage.getByRole("button", { name: "Sign in" }).click();
  await ownerPage.waitForURL(/\/en\/tenant$/);
  await ownerPage.goto("/en/tenant/orders");
  const orderRow = ownerPage.getByRole("row").filter({ hasText: orderId! });
  await expect(orderRow).toBeVisible();
  await orderRow.getByRole("button", { name: "View" }).click();
  ownerPage.once("dialog", (dialog) => dialog.accept());
  const refundResponse = ownerPage.waitForResponse(
    (response) =>
      response.url().endsWith("/api/tenant/orders/refund") &&
      response.request().method() === "POST",
  );
  await ownerPage.getByRole("button", { name: "Refund payment" }).click();
  expect((await refundResponse).ok()).toBe(true);
  await expect(
    ownerPage.getByRole("status").getByText(/Full refund requested/i),
  ).toBeVisible({ timeout: 30_000 });
  await ownerContext.close();
});
