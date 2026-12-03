import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { CustomerOrder } from "@/core/domain/tenant-identities";

const PHONEPE_TEST_API = "https://api-preprod.phonepe.com/apis/pg-sandbox";
const PHONEPE_LIVE_API = "https://api.phonepe.com/apis/hermes";

export type PhonePeCheckoutOrder = {
  merchantId: string;
  merchantTransactionId: string;
  amount: number;
  mode: "test" | "live";
  checkoutUrl: string;
};

export async function createPhonePeCheckoutOrder(input: {
  order: CustomerOrder;
  merchantId: string;
  saltKey: string;
  saltIndex: number;
  mode: "test" | "live";
  redirectUrl: string;
  callbackUrl: string;
}): Promise<PhonePeCheckoutOrder> {
  if (input.order.paymentMethod !== "phonepe") {
    throw new Error("PhonePe can only be used for PhonePe orders");
  }
  if (input.order.currency !== "INR" || input.order.total < 100) {
    throw new Error("PhonePe Checkout requires a positive INR order amount");
  }
  const baseUrl = input.mode === "live" ? PHONEPE_LIVE_API : PHONEPE_TEST_API;
  const payload = Buffer.from(
    JSON.stringify({
      merchantId: input.merchantId,
      merchantTransactionId: input.order.id,
      merchantUserId: input.order.customerId,
      amount: input.order.total,
      redirectUrl: input.redirectUrl,
      redirectMode: "REDIRECT",
      callbackUrl: input.callbackUrl,
      paymentInstrument: { type: "PAY_PAGE" },
    }),
  ).toString("base64");
  const signature = createHmac("sha256", input.saltKey)
    .update(`${payload}/pg/v1/pay`)
    .digest("hex");
  const response = await fetch(`${baseUrl}/pg/v1/pay`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-VERIFY": `${signature}###${input.saltIndex}`,
    },
    signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({ request: payload }),
  });
  const body = (await response.json().catch(() => null)) as {
    success?: boolean;
    code?: string;
    data?: { instrumentResponse?: { redirectInfo?: { url?: string } } };
  } | null;
  const checkoutUrl = body?.data?.instrumentResponse?.redirectInfo?.url;
  if (!response.ok || body?.success !== true || !checkoutUrl) {
    throw new Error("PhonePe checkout creation failed");
  }
  return {
    merchantId: input.merchantId,
    merchantTransactionId: input.order.id,
    amount: input.order.total,
    mode: input.mode,
    checkoutUrl,
  };
}

export function verifyPhonePeCallback(
  payloadBase64: string,
  xVerify: string | null,
  saltKey: string,
  saltIndex: number,
): boolean {
  if (!xVerify) return false;
  const [supplied, index] = xVerify.split("###");
  if (!supplied || index !== String(saltIndex)) return false;
  const expected = createHmac("sha256", saltKey)
    .update(payloadBase64)
    .digest("hex");
  const suppliedBuffer = Buffer.from(supplied, "hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  return (
    suppliedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(suppliedBuffer, expectedBuffer)
  );
}

export async function retrievePhonePeStatus(input: {
  merchantId: string;
  merchantTransactionId: string;
  saltKey: string;
  saltIndex: number;
  mode: "test" | "live";
}): Promise<{
  transactionId: string;
  amount: number;
  state: string;
}> {
  const baseUrl =
    input.mode === "live" ? PHONEPE_LIVE_API : PHONEPE_TEST_API;
  const path = `/pg/v1/status/${encodeURIComponent(input.merchantId)}/${encodeURIComponent(input.merchantTransactionId)}`;
  const xVerify = `${createHmac("sha256", input.saltKey)
    .update(`${path}${input.saltKey}`)
    .digest("hex")}###${input.saltIndex}`;
  const response = await fetch(`${baseUrl}${path}`, {
    method: "GET",
    headers: { "X-VERIFY": xVerify, "X-MERCHANT-ID": input.merchantId },
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await response.json().catch(() => null)) as {
    success?: boolean;
    code?: string;
    data?: {
      transactionId?: string;
      amount?: number;
      state?: string;
    };
  } | null;
  if (
    !response.ok ||
    body?.success !== true ||
    !body.data?.transactionId ||
    !Number.isSafeInteger(body.data.amount) ||
    !body.data.state
  ) {
    throw new Error("PhonePe payment status unavailable");
  }
  return {
    transactionId: body.data.transactionId,
    amount: body.data.amount as number,
    state: body.data.state,
  };
}

export async function createPhonePeRefund(input: {
  order: CustomerOrder;
  merchantId: string;
  merchantTransactionId: string;
  saltKey: string;
  saltIndex: number;
  mode: "test" | "live";
}): Promise<{ merchantRefundId: string }> {
  if (input.order.paymentMethod !== "phonepe") {
    throw new Error("Only PhonePe orders can be refunded");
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
    throw new Error("PhonePe order refund balance is not refundable");
  }
  const refundAmount = input.order.total - alreadyRefunded;
  const baseUrl =
    input.mode === "live" ? PHONEPE_LIVE_API : PHONEPE_TEST_API;
  const merchantRefundId = `REF-${input.order.id}-${randomUUID()}`;
  const payload = Buffer.from(
    JSON.stringify({
      merchantId: input.merchantId,
      merchantTransactionId: input.merchantTransactionId,
      merchantUserId: input.order.customerId,
      amount: refundAmount,
      merchantRefundId,
    }),
  ).toString("base64");
  const xVerify = `${createHmac("sha256", input.saltKey)
    .update(`${payload}/pg/v1/refund`)
    .digest("hex")}###${input.saltIndex}`;
  const response = await fetch(`${baseUrl}/pg/v1/refund`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-VERIFY": xVerify,
    },
    signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({ request: payload }),
  });
  const body = (await response.json().catch(() => null)) as {
    success?: boolean;
  } | null;
  if (!response.ok || body?.success !== true) {
    throw new Error("PhonePe refund failed");
  }
  return { merchantRefundId };
}
