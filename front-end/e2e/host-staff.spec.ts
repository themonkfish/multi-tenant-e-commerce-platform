import { expect, test } from "@playwright/test";

const hostUrl = "http://host.localhost:3100";

test("Host Staff can sign in and manage only the assigned host", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ baseURL: hostUrl });
  const page = await context.newPage();

  await page.goto("/en/host/login");
  await page.getByLabel("Email").fill("staff@host.e2e.test");
  await page.getByLabel("Password").fill("E2EHostStaff-2026!");
  const ownerLogin = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/host/auth/login") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Sign in" }).click();
  await ownerLogin;
  await page.waitForURL(/\/en\/host$/);
  await expect(page.getByText("E2E Host")).toBeVisible();
  await expect(page.getByText("Create Host Staff")).toHaveCount(0);
  await context.close();
});
