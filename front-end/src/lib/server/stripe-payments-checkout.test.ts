import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomerOrder } from "@/core/domain/tenant-identities";

const { createSession, createRefund } = vi.hoisted(() => ({
  createSession: vi.fn(),
  createRefund: vi.fn(),
}));

vi.mock("stripe", () => ({
  default: class {
    checkout = { sessions: { create: createSession } };
    refunds = { create: createRefund };
  },
}));

import {
  createStripeCheckoutSession,
  createStripeRefund,
} from "./stripe-payments";

const order: CustomerOrder = {
  id: "order-123",
  tenantId: "11111111-1111-4111-8111-111111111111",
  customerId: "22222222-2222-4222-8222-222222222222",
  status: "Confirmed",
  createdAt: "2026-10-24T00:00:00.000Z",
  items: [
    {
      productId: "product-1",
      title: "Canvas bag",
      slug: "canvas-bag",
      quantity: 2,
      unitPrice: 2500,
      currency: "INR",
    },
  ],
  subtotal: 5000,
  shippingAmount: 200,
  total: 5200,
  currency: "INR",
  itemCount: 2,
  paymentMethod: "stripe",
  paymentStatus: "pending",
  paymentAttempt: 1,
  backendSyncStatus: "not_configured",
};

describe("Stripe Checkout session creation", () => {
  beforeEach(() => {
    createSession.mockReset().mockResolvedValue({ id: "cs_test_checkout" });
    createRefund.mockReset().mockResolvedValue({
      id: "re_test_1",
      status: "succeeded",
    });
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_checkout_secret");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_test_webhook_secret");
  });

  it("adds a connected-account destination transfer for tenant Stripe Connect", async () => {
    await createStripeCheckoutSession({
      order,
      attempt: 1,
      successUrl: "https://shop.example/checkout/success",
      cancelUrl: "https://shop.example/cart",
      connectedAccountId: "acct_tenant_test",
    });

    const [session] = createSession.mock.calls[0];
    expect(session.payment_intent_data).toMatchObject({
      transfer_data: { destination: "acct_tenant_test" },
    });
  });

  it("adds shipping as a separate line item and matches the saved order total", async () => {
    await createStripeCheckoutSession({
      order,
      attempt: 1,
      successUrl: "https://shop.example/checkout/success",
      cancelUrl: "https://shop.example/cart",
    });

    const [session, options] = createSession.mock.calls[0];
    expect(session.line_items).toHaveLength(2);
    expect(session.line_items[1]).toMatchObject({
      quantity: 1,
      price_data: {
        currency: "inr",
        unit_amount: 200,
        product_data: { name: "Shipping" },
      },
    });
    const sessionTotal = session.line_items.reduce(
      (
        total: number,
        item: { quantity: number; price_data: { unit_amount: number } },
      ) => total + item.quantity * item.price_data.unit_amount,
      0,
    );
    expect(sessionTotal).toBe(order.total);
    expect(options).toEqual({
      idempotencyKey: "11111111-1111-4111-8111-111111111111-order-123-1",
    });
  });

  it("omits a shipping line item when shipping is free", async () => {
    await createStripeCheckoutSession({
      order: { ...order, shippingAmount: 0, total: 5000 },
      attempt: 1,
      successUrl: "https://shop.example/checkout/success",
      cancelUrl: "https://shop.example/cart",
    });

    const [session] = createSession.mock.calls[0];
    expect(session.line_items).toHaveLength(1);
    expect(session.line_items[0].price_data.unit_amount).toBe(2500);
  });

  it("applies the discount to merchandise before adding shipping", async () => {
    const discountedOrder: CustomerOrder = {
      ...order,
      discountCode: "SAVE10",
      discountAmount: 500,
      total: 4700,
    };
    await createStripeCheckoutSession({
      order: discountedOrder,
      attempt: 1,
      successUrl: "https://shop.example/checkout/success",
      cancelUrl: "https://shop.example/cart",
    });

    const [session] = createSession.mock.calls[0];
    expect(session.line_items).toHaveLength(2);
    expect(session.line_items[0]).toMatchObject({
      quantity: 1,
      price_data: {
        currency: "inr",
        unit_amount: 4500,
        product_data: {
          name: "Items after SAVE10 discount",
        },
      },
    });
    expect(session.metadata).toMatchObject({
      discountCode: "SAVE10",
      discountAmount: "500",
    });
    expect(
      session.line_items.reduce(
        (
          total: number,
          item: { quantity: number; price_data: { unit_amount: number } },
        ) => total + item.quantity * item.price_data.unit_amount,
        0,
      ),
    ).toBe(discountedOrder.total);
  });

  it("adds tax as a separate line item and verifies the saved total", async () => {
    const taxedOrder: CustomerOrder = {
      ...order,
      discountCode: "SAVE",
      discountAmount: 200,
      taxRateBasisPoints: 825,
      taxAmount: 396,
      total: 5396,
    };
    await createStripeCheckoutSession({
      order: taxedOrder,
      attempt: 1,
      successUrl: "https://shop.example/checkout/success",
      cancelUrl: "https://shop.example/cart",
    });

    const [session] = createSession.mock.calls[0];
    expect(session.line_items).toHaveLength(3);
    expect(session.line_items[1]).toMatchObject({
      quantity: 1,
      price_data: {
        currency: "inr",
        unit_amount: 396,
        product_data: { name: "Tax" },
      },
    });
    expect(session.metadata).toMatchObject({
      taxAmount: "396",
      taxRateBasisPoints: "825",
    });
    expect(
      session.line_items.reduce(
        (
          total: number,
          item: { quantity: number; price_data: { unit_amount: number } },
        ) => total + item.quantity * item.price_data.unit_amount,
        0,
      ),
    ).toBe(taxedOrder.total);
  });

  it("rejects order totals that do not match item, discount, and shipping amounts", async () => {
    await expect(
      createStripeCheckoutSession({
        order: { ...order, total: 5199 },
        attempt: 1,
        successUrl: "https://shop.example/checkout/success",
        cancelUrl: "https://shop.example/cart",
      }),
    ).rejects.toThrow("Stripe Checkout order amounts do not match");
    expect(createSession).not.toHaveBeenCalled();
  });

  it("refunds only the remaining Stripe balance after a partial refund", async () => {
    const paidOrder: CustomerOrder = {
      ...order,
      paymentStatus: "paid",
      paymentIntentId: "pi_test_refund",
      refundedAmount: 200,
    };

    await createStripeRefund({
      order: paidOrder,
      paymentIntentId: "pi_test_refund",
    });

    expect(createRefund).toHaveBeenCalledWith(
      { payment_intent: "pi_test_refund", amount: 5000 },
      expect.objectContaining({
        idempotencyKey: "11111111-1111-4111-8111-111111111111-order-123-refund",
      }),
    );
  });

  it("rejects a Stripe refund when the refunded balance is exhausted", async () => {
    const paidOrder: CustomerOrder = {
      ...order,
      paymentStatus: "paid",
      paymentIntentId: "pi_test_refund",
      refundedAmount: 5200,
    };

    await expect(
      createStripeRefund({
        order: paidOrder,
        paymentIntentId: "pi_test_refund",
      }),
    ).rejects.toThrow("Stripe order refund balance is not refundable");
    expect(createRefund).not.toHaveBeenCalled();
  });
});
