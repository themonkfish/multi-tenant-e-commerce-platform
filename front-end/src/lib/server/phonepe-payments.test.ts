import { afterEach, describe, expect, it, vi } from "vitest";
import type { CustomerOrder } from "@/core/domain/tenant-identities";
import { createPhonePeCheckoutOrder } from "./phonepe-payments";

const order = {
  id: "ORD-550e8400-e29b-41d4-a716-446655440001",
  tenantId: "550e8400-e29b-41d4-a716-446655440000",
  customerId: "550e8400-e29b-41d4-a716-446655440002",
  status: "Confirmed",
  createdAt: "2026-12-02T10:00:00.000Z",
  items: [],
  total: 2500,
  currency: "INR",
  itemCount: 1,
  paymentMethod: "phonepe",
  paymentStatus: "pending",
  paymentAttempt: 0,
  backendSyncStatus: "not_configured",
} satisfies CustomerOrder;

describe("PhonePe checkout", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("creates a server-validated INR checkout descriptor", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            success: true,
            data: {
              instrumentResponse: {
                redirectInfo: {
                  url: "https://mercury.phonepe.com/transact/test",
                },
              },
            },
          }),
          { status: 200 },
        ),
      ),
    );
    await expect(
      createPhonePeCheckoutOrder({
        order,
        merchantId: "merchant-test",
        saltKey: "test-salt",
        saltIndex: 1,
        mode: "test",
        redirectUrl: "https://store.example.com/en/checkout/success",
        callbackUrl: "https://store.example.com/api/webhooks/phonepe",
      }),
    ).resolves.toEqual({
      merchantId: "merchant-test",
      merchantTransactionId: order.id,
      amount: 2500,
      mode: "test",
      checkoutUrl: "https://mercury.phonepe.com/transact/test",
    });
  });

  it("rejects non-PhonePe and non-INR orders", async () => {
    const redirectUrl =
      "https://store.example.com/en/checkout/success";
    const callbackUrl =
      "https://store.example.com/api/webhooks/phonepe";
    await expect(
      createPhonePeCheckoutOrder({
        order: { ...order, paymentMethod: "razorpay" },
        merchantId: "merchant-test",
        saltKey: "test-salt",
        saltIndex: 1,
        mode: "test",
        redirectUrl,
        callbackUrl,
      }),
    ).rejects.toThrow("PhonePe");
    await expect(
      createPhonePeCheckoutOrder({
        order: { ...order, currency: "USD" },
        merchantId: "merchant-test",
        saltKey: "test-salt",
        saltIndex: 1,
        mode: "test",
        redirectUrl,
        callbackUrl,
      }),
    ).rejects.toThrow("INR");
  });
});
