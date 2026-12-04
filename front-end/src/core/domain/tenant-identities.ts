import { z } from "zod";
import { calculateTaxAmount } from "./tax";
import { ProductVariantSelectionsSchema } from "./product";

export const TenantStaffPermissionSchema = z.enum([
  "catalog:read",
  "catalog:write",
  "orders:read",
  "orders:write",
  "reports:read",
  "refunds:write",
]);

export const TenantStaffSchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  hostId: z.uuid(),
  email: z.email(),
  passwordHash: z.string().min(1),
  permissions: z
    .array(TenantStaffPermissionSchema)
    .min(1)
    .refine(
      (permissions) =>
        (!permissions.includes("catalog:write") ||
          permissions.includes("catalog:read")) &&
        (!permissions.includes("orders:write") ||
          permissions.includes("orders:read")) &&
        (!permissions.includes("refunds:write") ||
          permissions.includes("orders:read")),
      "Write permissions require the matching read permission",
    ),
  active: z.boolean(),
  createdAt: z.iso.datetime(),
});
export const TenantStaffViewSchema = TenantStaffSchema.omit({
  passwordHash: true,
});

export type TenantStaff = z.infer<typeof TenantStaffSchema>;
export type TenantStaffView = z.infer<typeof TenantStaffViewSchema>;
export type TenantStaffPermission = z.infer<typeof TenantStaffPermissionSchema>;

export const CustomerAccountSchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  email: z.email(),
  passwordHash: z.string().min(1),
  createdAt: z.iso.datetime(),
});

export type CustomerAccount = z.infer<typeof CustomerAccountSchema>;

export const CustomerPasswordResetSchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  customerId: z.uuid(),
  tokenHash: z.string().length(64),
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});
export type CustomerPasswordReset = z.infer<typeof CustomerPasswordResetSchema>;

export const CustomerOrderItemSchema = z.object({
  productId: z.string().min(1).max(128),
  title: z.string().min(1),
  slug: z.string().min(1),
  quantity: z.number().int().positive(),
  variantSelections: ProductVariantSelectionsSchema.optional(),
  sku: z.string().trim().min(1).max(100).optional(),
  inventoryTracked: z.boolean().optional(),
  unitPrice: z.number().int().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
});

export const CustomerDeliveryAddressSchema = z
  .object({
    fullName: z.string().trim().min(1).max(120),
    line1: z.string().trim().min(1).max(200),
    line2: z.string().trim().max(200).optional(),
    city: z.string().trim().min(1).max(100),
    state: z.string().trim().min(1).max(100),
    postalCode: z.string().regex(/^\d{6}$/),
    country: z.literal("IN"),
    phone: z.string().regex(/^\+91[6-9]\d{9}$/),
  })
  .strict();
export type CustomerDeliveryAddress = z.infer<
  typeof CustomerDeliveryAddressSchema
>;

export const OrderFulfillmentSchema = z
  .object({
    carrier: z.string().trim().min(1).max(80).optional(),
    trackingNumber: z.string().trim().min(1).max(120),
    trackingUrl: z
      .url()
      .max(2048)
      .refine((value) => new URL(value).protocol === "https:", {
        message: "Tracking URLs must use HTTPS",
      })
      .optional(),
    labelUrl: z
      .url()
      .max(2048)
      .refine((value) => new URL(value).protocol === "https:", {
        message: "Label URLs must use HTTPS",
      })
      .optional(),
    cancelled: z.boolean().optional(),
  })
  .strict();
export type OrderFulfillment = z.infer<typeof OrderFulfillmentSchema>;

const CARRIER_TRACKING_URLS: Record<
  string,
  (trackingNumber: string) => string
> = {
  fedex: (trackingNumber) =>
    `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(trackingNumber)}`,
  ups: (trackingNumber) =>
    `https://www.ups.com/track?tracknum=${encodeURIComponent(trackingNumber)}`,
  dhl: (trackingNumber) =>
    `https://www.dhl.com/global-en/home/tracking.html?tracking-id=${encodeURIComponent(trackingNumber)}`,
  "dhl express": (trackingNumber) =>
    `https://www.dhl.com/global-en/home/tracking.html?tracking-id=${encodeURIComponent(trackingNumber)}`,
  usps: (trackingNumber) =>
    `https://tools.usps.com/go/TrackConfirmAction?tLabels=${encodeURIComponent(trackingNumber)}`,
  delhivery: (trackingNumber) =>
    `https://www.delhivery.com/track/package/${encodeURIComponent(trackingNumber)}`,
  bluedart: (trackingNumber) =>
    `https://www.bluedart.com/tracking?awb=${encodeURIComponent(trackingNumber)}`,
};

export function buildCarrierTrackingUrl(
  carrier: string | undefined,
  trackingNumber: string,
): string | undefined {
  if (!carrier) return undefined;
  const normalized = carrier.trim().toLowerCase();
  const builder =
    CARRIER_TRACKING_URLS[normalized] ??
    Object.entries(CARRIER_TRACKING_URLS).find(([name]) =>
      normalized.startsWith(`${name} `),
    )?.[1];
  return builder?.(trackingNumber);
}

const CustomerOrderBaseSchema = z.object({
  id: z.string().min(1).max(100),
  tenantId: z.uuid(),
  customerId: z.uuid(),
  status: z.enum([
    "Confirmed",
    "Processing",
    "Shipped",
    "Delivered",
    "Cancelled",
  ]),
  createdAt: z.iso.datetime(),
  items: z.array(CustomerOrderItemSchema).default([]),
  subtotal: z.number().int().min(0).max(2_147_483_647).optional(),
  shippingAmount: z.number().int().min(0).max(2_147_483_647).optional(),
  discountCode: z.string().trim().min(3).max(40).optional(),
  discountAmount: z.number().int().min(0).max(2_147_483_647).optional(),
  taxRateBasisPoints: z.number().int().min(0).max(10_000).optional(),
  taxAmount: z.number().int().min(0).max(2_147_483_647).optional(),
  total: z.number().int().min(0).max(2_147_483_647),
  currency: z.string().regex(/^[A-Z]{3}$/),
  itemCount: z.number().int().positive(),
  paymentMethod: z
    .enum(["stripe", "razorpay", "phonepe", "cash_on_delivery"])
    .default("stripe"),
  paymentStatus: z
    .enum(["pending", "paid", "failed", "cod_due", "refunded"])
    .default("paid"),
  paymentAttempt: z.number().int().nonnegative().default(0),
  paymentSessionId: z.string().min(1).optional(),
  paymentIntentId: z.string().min(1).optional(),
  refundedAmount: z.number().int().min(0).max(2_147_483_647).optional(),
  refundIds: z.array(z.string().min(1).max(128)).max(100).optional(),
  deliveryAddress: CustomerDeliveryAddressSchema.optional(),
  fulfillment: OrderFulfillmentSchema.optional(),
  backendSyncStatus: z
    .enum(["not_configured", "pending", "synced", "failed"])
    .default("not_configured"),
  backendSyncError: z.string().max(200).optional(),
});

function validateOrderAmounts(
  order: Pick<
    z.infer<typeof CustomerOrderBaseSchema>,
    | "items"
    | "subtotal"
    | "shippingAmount"
    | "discountAmount"
    | "taxRateBasisPoints"
    | "taxAmount"
    | "total"
  >,
  context: z.RefinementCtx,
) {
  if (
    order.subtotal === undefined &&
    order.shippingAmount === undefined &&
    order.discountAmount === undefined &&
    order.taxRateBasisPoints === undefined &&
    order.taxAmount === undefined
  )
    return;
  const subtotal =
    order.subtotal ??
    order.items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  const shippingAmount = order.shippingAmount ?? 0;
  const discountAmount = order.discountAmount ?? 0;
  const taxAmount = order.taxAmount ?? 0;
  const taxRateBasisPoints = order.taxRateBasisPoints ?? 0;
  const hasTaxRate = order.taxRateBasisPoints !== undefined;
  const hasTaxAmount = order.taxAmount !== undefined;
  const validTaxRate =
    Number.isSafeInteger(taxRateBasisPoints) &&
    taxRateBasisPoints >= 0 &&
    taxRateBasisPoints <= 10_000;
  const taxableSubtotal = subtotal - discountAmount;
  const validTaxableSubtotal =
    Number.isSafeInteger(taxableSubtotal) && taxableSubtotal >= 0;
  const expectedTax =
    validTaxRate && validTaxableSubtotal
      ? calculateTaxAmount(taxableSubtotal, taxRateBasisPoints)
      : undefined;
  if (
    !Number.isSafeInteger(subtotal) ||
    !Number.isSafeInteger(shippingAmount) ||
    !Number.isSafeInteger(discountAmount) ||
    !Number.isSafeInteger(taxAmount) ||
    discountAmount > subtotal ||
    hasTaxRate !== hasTaxAmount ||
    (hasTaxRate &&
      hasTaxAmount &&
      (!validTaxRate || !validTaxableSubtotal || taxAmount !== expectedTax)) ||
    !Number.isSafeInteger(order.total) ||
    subtotal - discountAmount + taxAmount + shippingAmount !== order.total
  ) {
    context.addIssue({
      code: "custom",
      path: ["total"],
      message: "Order total must match subtotal, discount, tax, and shipping",
    });
  }
}

export const CustomerOrderSchema = CustomerOrderBaseSchema.superRefine(
  (order, context) => {
    validateOrderAmounts(order, context);
    if (
      order.paymentMethod === "cash_on_delivery" &&
      (order.currency !== "INR" ||
        !order.deliveryAddress ||
        !["cod_due", "paid"].includes(order.paymentStatus) ||
        order.paymentAttempt !== 0 ||
        order.paymentSessionId !== undefined ||
        order.paymentIntentId !== undefined)
    ) {
      context.addIssue({
        code: "custom",
        message:
          "Cash on delivery requires an Indian delivery address, INR currency, and a valid unpaid or collected status",
      });
    }
    if (
      (order.paymentMethod === "stripe" ||
        order.paymentMethod === "razorpay") &&
      order.paymentStatus === "cod_due"
    ) {
      context.addIssue({
        code: "custom",
        message: "Card payment orders cannot be awaiting cash collection",
      });
    }
  },
);

export type CustomerOrder = z.infer<typeof CustomerOrderSchema>;

export const TenantOrderSchema = CustomerOrderBaseSchema.omit({
  backendSyncStatus: true,
  backendSyncError: true,
  paymentStatus: true,
  paymentAttempt: true,
  paymentSessionId: true,
  paymentIntentId: true,
}).superRefine((order, context) => {
  validateOrderAmounts(order, context);
  if (
    order.paymentMethod === "cash_on_delivery" &&
    (order.currency !== "INR" || !order.deliveryAddress)
  ) {
    context.addIssue({
      code: "custom",
      message:
        "Cash-on-delivery tenant orders require an Indian delivery address and INR currency",
    });
  }
});
export type TenantOrder = z.infer<typeof TenantOrderSchema>;

export function canTransitionTenantOrderStatus(
  current: TenantOrder["status"],
  next: TenantOrder["status"],
): boolean {
  if (current === next) return true;
  if (current === "Cancelled" || current === "Delivered") return false;
  if (next === "Cancelled") return true;

  switch (current) {
    case "Confirmed":
      return next === "Processing" || next === "Shipped";
    case "Processing":
      return next === "Shipped";
    case "Shipped":
      return next === "Delivered";
  }
}
