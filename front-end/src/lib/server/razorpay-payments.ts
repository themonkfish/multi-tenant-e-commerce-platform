import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { CustomerOrder } from "@/core/domain/tenant-identities";
import { getServerEnv } from "@/lib/server/env";

const RAZORPAY_API = "https://api.razorpay.com";

export class RazorpayPaymentConfigurationError extends Error {
  constructor() {
    super("Razorpay payment keys are not configured");
    this.name = "RazorpayPaymentConfigurationError";
  }
}

export type RazorpayCheckoutOrder = {
  keyId: string;
  orderId: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
};

export function getRazorpayConfiguration(): {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  mode: "test" | "live";
} {
  const env = getServerEnv();
  if (
    !env.RAZORPAY_KEY_ID ||
    !env.RAZORPAY_KEY_SECRET ||
    !env.RAZORPAY_WEBHOOK_SECRET
  ) {
    throw new RazorpayPaymentConfigurationError();
  }

  return {
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
    mode: env.RAZORPAY_KEY_ID.startsWith("rzp_live_") ? "live" : "test",
  };
}

export function getRazorpayConfigurationFromCredentials(credentials: {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
}): {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  mode: "test" | "live";
} {
  return {
    ...credentials,
    mode: credentials.keyId.startsWith("rzp_live_") ? "live" : "test",
  };
}

export async function createRazorpayCheckoutOrder(input: {
  order: CustomerOrder;
  storeName: string;
  credentials?: {
    keyId: string;
    keySecret: string;
    webhookSecret: string;
  };
}): Promise<RazorpayCheckoutOrder> {
  if (input.order.paymentStatus !== "pending") {
    throw new Error("Only unpaid orders can start a Razorpay checkout");
  }
  if (input.order.paymentMethod !== "razorpay") {
    throw new Error("Razorpay can only be used for Razorpay orders");
  }
  if (input.order.currency !== "INR" || input.order.total < 100) {
    throw new Error("Razorpay Checkout requires a positive INR order amount");
  }
  const config = input.credentials
    ? getRazorpayConfigurationFromCredentials(input.credentials)
    : getRazorpayConfiguration();
  const response = await fetch(`${RAZORPAY_API}/v1/orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization:
        "Basic " +
        Buffer.from(`${config.keyId}:${config.keySecret}`).toString("base64"),
    },
    signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({
      amount: input.order.total,
      currency: "INR",
      receipt: input.order.id,
      notes: {
        tenantId: input.order.tenantId,
        customerId: input.order.customerId,
        orderId: input.order.id,
        paymentMode: config.mode,
      },
    }),
  });
  const body = (await response.json().catch(() => null)) as {
    id?: string;
    amount?: number;
    currency?: string;
    error?: { description?: string };
  } | null;
  if (!response.ok || !body?.id || body.amount !== input.order.total) {
    throw new Error(
      body?.error?.description || "Razorpay order creation failed",
    );
  }
  return {
    keyId: config.keyId,
    orderId: body.id,
    amount: body.amount,
    currency: "INR",
    name: input.storeName,
    description: `Order ${input.order.id}`,
  };
}

export function verifyRazorpayPaymentSignature(input: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret?: string;
}): boolean {
  const keySecret = input.keySecret ?? getRazorpayConfiguration().keySecret;
  const expected = createHmac("sha256", keySecret)
    .update(`${input.orderId}|${input.paymentId}`)
    .digest("hex");
  const supplied = Buffer.from(input.signature, "hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  return (
    supplied.length === expectedBuffer.length &&
    timingSafeEqual(supplied, expectedBuffer)
  );
}

export async function retrieveRazorpayPayment(input: {
  paymentId: string;
  credentials: { keyId: string; keySecret: string };
}): Promise<{ id: string; orderId: string; amount: number; currency: string }> {
  const response = await fetch(
    `${RAZORPAY_API}/v1/payments/${encodeURIComponent(input.paymentId)}`,
    {
      method: "GET",
      headers: {
        Authorization:
          "Basic " +
          Buffer.from(
            `${input.credentials.keyId}:${input.credentials.keySecret}`,
          ).toString("base64"),
      },
      signal: AbortSignal.timeout(15_000),
    },
  );
  const body = (await response.json().catch(() => null)) as {
    id?: string;
    order_id?: string;
    amount?: number;
    currency?: string;
  } | null;
  if (
    !response.ok ||
    body?.id !== input.paymentId ||
    typeof body.order_id !== "string" ||
    !Number.isSafeInteger(body.amount) ||
    body.amount! < 100 ||
    body.currency !== "INR"
  ) {
    throw new Error("Razorpay payment verification failed");
  }
  const verifiedAmount = body.amount as number;
  const verifiedOrderId = body.order_id as string;
  const verifiedCurrency = body.currency as "INR";
  return {
    id: body.id,
    orderId: verifiedOrderId,
    amount: verifiedAmount,
    currency: verifiedCurrency,
  };
}

export function verifyRazorpayWebhookSignature(
  payload: string,
  signature: string | null,
  webhookSecretOverride?: string,
): boolean {
  if (!signature) return false;
  const webhookSecret =
    webhookSecretOverride ?? getRazorpayConfiguration().webhookSecret;
  const expected = createHmac("sha256", webhookSecret)
    .update(payload)
    .digest("hex");
  const supplied = Buffer.from(signature, "hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  return (
    /^[a-fA-F0-9]{64}$/.test(signature) &&
    supplied.length === expectedBuffer.length &&
    timingSafeEqual(supplied, expectedBuffer)
  );
}

export async function testRazorpayConnection(input?: {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
}): Promise<{ status: "healthy" | "unhealthy"; latencyMs: number }> {
  const startedAt = Date.now();
  let config:
    | {
        keyId: string;
        keySecret: string;
        webhookSecret: string;
        mode: "test" | "live";
      }
    | undefined;
  try {
    config = input
      ? getRazorpayConfigurationFromCredentials(input)
      : getRazorpayConfiguration();
  } catch (error) {
    if (error instanceof RazorpayPaymentConfigurationError) {
      return { status: "unhealthy", latencyMs: Date.now() - startedAt };
    }
    throw error;
  }
  try {
    const response = await fetch(`${RAZORPAY_API}/v1/payments?count=1`, {
      method: "GET",
      headers: {
        Authorization:
          "Basic " +
          Buffer.from(`${config.keyId}:${config.keySecret}`).toString("base64"),
      },
      signal: AbortSignal.timeout(10_000),
    });
    await response.arrayBuffer().catch(() => undefined);
    return {
      status: response.ok ? "healthy" : "unhealthy",
      latencyMs: Date.now() - startedAt,
    };
  } catch {
    return { status: "unhealthy", latencyMs: Date.now() - startedAt };
  }
}

export async function createRazorpayRefund(input: {
  order: CustomerOrder;
  paymentIntentId: string;
}) {
  if (input.order.paymentMethod !== "razorpay") {
    throw new Error("Only Razorpay orders can be refunded");
  }
  if (input.order.paymentStatus !== "paid") {
    throw new Error("Only paid orders can be refunded");
  }
  const alreadyRefunded = input.order.refundedAmount ?? 0;
  if (
    !Number.isSafeInteger(alreadyRefunded) ||
    alreadyRefunded < 0 ||
    alreadyRefunded >= input.order.total
  ) {
    throw new Error("Razorpay order refund balance is not refundable");
  }
  const remainingAmount = input.order.total - alreadyRefunded;
  const config = getRazorpayConfiguration();
  const response = await fetch(
    `${RAZORPAY_API}/v1/payments/${encodeURIComponent(input.paymentIntentId)}/refund`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization:
          "Basic " +
          Buffer.from(`${config.keyId}:${config.keySecret}`).toString("base64"),
      },
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({ amount: remainingAmount }),
    },
  );
  const body = (await response.json().catch(() => null)) as {
    id?: string;
    status?: string;
  } | null;
  if (!response.ok || !body?.id) {
    throw new Error("Razorpay refund failed");
  }
  return body;
}

export function createRazorpayEventId(payload: unknown): string {
  const digest = createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex");
  return `razorpay-${digest}`;
}
