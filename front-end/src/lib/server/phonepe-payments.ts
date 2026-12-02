import "server-only";
import type { CustomerOrder } from "@/core/domain/tenant-identities";

export type PhonePeCheckoutOrder = {
  merchantId: string;
  merchantTransactionId: string;
  amount: number;
  mode: "test" | "live";
};

export async function createPhonePeCheckoutOrder(input: {
  order: CustomerOrder;
  merchantId: string;
  saltKey: string;
  saltIndex: number;
  mode: "test" | "live";
}): Promise<PhonePeCheckoutOrder> {
  if (input.order.paymentMethod !== "phonepe") {
    throw new Error("PhonePe can only be used for PhonePe orders");
  }
  if (input.order.currency !== "INR" || input.order.total < 100) {
    throw new Error("PhonePe Checkout requires a positive INR order amount");
  }
  return {
    merchantId: input.merchantId,
    merchantTransactionId: input.order.id,
    amount: input.order.total,
    mode: input.mode,
  };
}
