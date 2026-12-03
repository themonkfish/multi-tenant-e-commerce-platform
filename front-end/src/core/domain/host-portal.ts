import { z } from "zod";

export const TenantWebhookEventSchema = z.enum([
  "order.created",
  "order.updated",
  "payment.updated",
  "fulfillment.updated",
]);
export type TenantWebhookEvent = z.infer<typeof TenantWebhookEventSchema>;

export const TenantWebhookConfigSchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  hostId: z.uuid(),
  url: z.url({ protocol: /^https$/ }),
  secretRef: z.string().min(1),
  events: z.array(TenantWebhookEventSchema).min(1).max(4),
  active: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type TenantWebhookConfig = z.infer<typeof TenantWebhookConfigSchema>;

export const TenantWebhookDeliverySchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  hostId: z.uuid(),
  webhookId: z.uuid(),
  eventType: TenantWebhookEventSchema,
  payload: z.record(z.string(), z.unknown()),
  status: z.enum(["pending", "succeeded", "failed"]),
  attempts: z.number().int().nonnegative(),
  lastStatusCode: z.number().int().optional(),
  lastError: z.string().max(500).optional(),
  nextRetryAt: z.iso.datetime().optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type TenantWebhookDelivery = z.infer<typeof TenantWebhookDeliverySchema>;

export const HostOwnerSchema = z.object({
  id: z.uuid(),
  hostId: z.uuid(),
  email: z.email(),
  passwordHash: z.string().min(1),
  createdAt: z.iso.datetime(),
});

export type HostOwner = z.infer<typeof HostOwnerSchema>;

export const HostOwnerInviteSchema = z.object({
  id: z.uuid(),
  hostId: z.uuid(),
  email: z.email(),
  tokenHash: z.string().length(64),
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});

export const HostStaffPermissionSchema = z.enum([
  "tenant:read",
  "tenant:write",
  "reports:read",
]);

export const HostStaffSchema = z.object({
  id: z.uuid(),
  hostId: z.uuid(),
  email: z.email(),
  passwordHash: z.string().min(1),
  permissions: z
    .array(HostStaffPermissionSchema)
    .min(1)
    .refine(
      (permissions) =>
        !permissions.includes("tenant:write") ||
        permissions.includes("tenant:read"),
      "Host Staff write permissions require tenant read access",
    ),
  active: z.boolean(),
  createdAt: z.iso.datetime(),
});

export const HostStaffViewSchema = HostStaffSchema.omit({
  passwordHash: true,
});

export type HostStaffPermission = z.infer<typeof HostStaffPermissionSchema>;
export type HostStaff = z.infer<typeof HostStaffSchema>;
export type HostStaffView = z.infer<typeof HostStaffViewSchema>;

export type HostOwnerInvite = z.infer<typeof HostOwnerInviteSchema>;

export const TenantOwnerSchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  hostId: z.uuid(),
  email: z.email(),
  passwordHash: z.string().min(1),
  createdAt: z.iso.datetime(),
});

export type TenantOwner = z.infer<typeof TenantOwnerSchema>;

export const TenantOwnerInviteSchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  hostId: z.uuid(),
  email: z.email(),
  tokenHash: z.string().length(64),
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});

export type TenantOwnerInvite = z.infer<typeof TenantOwnerInviteSchema>;

export const PlatformBillingRecordSchema = z.object({
  hostId: z.uuid(),
  provider: z.literal("stripe"),
  customerId: z.string().min(1).max(255).optional(),
  subscriptionId: z.string().min(1).max(255).optional(),
  status: z.enum([
    "none",
    "trialing",
    "active",
    "past_due",
    "unpaid",
    "incomplete",
    "incomplete_expired",
    "paused",
    "canceled",
  ]),
  cancelAtPeriodEnd: z.boolean().default(false),
  currentPeriodEnd: z.iso.datetime().optional(),
  lastInvoiceId: z.string().min(1).max(255).optional(),
  lastInvoiceStatus: z
    .enum(["draft", "open", "paid", "uncollectible", "void"])
    .optional(),
  updatedAt: z.iso.datetime(),
});
export type PlatformBillingRecord = z.infer<typeof PlatformBillingRecordSchema>;

export function isRestrictedBillingStatus(
  status: PlatformBillingRecord["status"],
): boolean {
  return (
    status === "past_due" ||
    status === "unpaid" ||
    status === "canceled" ||
    status === "incomplete_expired"
  );
}

export const TenantRecordSchema = z.object({
  id: z.uuid(),
  hostId: z.uuid(),
  slug: z
    .string()
    .min(1)
    .max(63)
    .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/),
  name: z.string().min(1).max(120),
  status: z.enum(["pending", "active", "suspended"]),
  plan: z.string().min(1).max(80),
  domains: z.array(z.string().min(1).max(253)).max(100),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type TenantRecord = z.infer<typeof TenantRecordSchema>;

export const UpdateTenantInputSchema = z.object({
  name: TenantRecordSchema.shape.name,
  plan: TenantRecordSchema.shape.plan,
});

export type UpdateTenantInput = z.infer<typeof UpdateTenantInputSchema>;

export const CreateTenantInputSchema = z.object({
  slug: TenantRecordSchema.shape.slug,
  name: TenantRecordSchema.shape.name,
  plan: TenantRecordSchema.shape.plan.default("starter"),
});

export const TenantDomainClaimSchema = z.object({
  tenantId: z.uuid(),
  hostId: z.uuid(),
  domain: z.string().min(1).max(253),
  verificationToken: z.string().length(64),
  createdAt: z.iso.datetime(),
});

export type TenantDomainClaim = z.infer<typeof TenantDomainClaimSchema>;

export const TenantStatusSchema = TenantRecordSchema.shape.status;
export type TenantStatus = z.infer<typeof TenantStatusSchema>;

const LocaleTagSchema = z
  .string()
  .min(2)
  .max(35)
  .regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/);

const CurrencyCodeSchema = z.string().regex(/^[A-Z]{3}$/);

export const TenantDiscountSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(3)
      .max(40)
      .regex(/^[A-Za-z0-9_-]+$/)
      .transform((value) => value.toUpperCase()),
    type: z.enum(["percentage", "fixed_amount"]),
    value: z.number().int().positive().max(2_147_483_647),
    minimumSubtotal: z.number().int().positive().max(2_147_483_647).optional(),
    expiresAt: z.iso.datetime().optional(),
    redemptionLimit: z.number().int().positive().max(1_000_000).optional(),
  })
  .strict()
  .refine(
    (discount) => discount.type !== "percentage" || discount.value <= 99,
    "Percentage discounts must be between 1 and 99",
  );

const TenantDiscountsSchema = z
  .array(TenantDiscountSchema)
  .max(100)
  .refine(
    (discounts) =>
      new Set(discounts.map((discount) => discount.code)).size ===
      discounts.length,
    "Discount codes must be unique",
  );

export const TenantStoreSettingsSchema = z
  .object({
    branding: z
      .object({
        name: z.string().trim().min(1).max(120),
        description: z.string().trim().max(500),
        logoUrl: z.url({ protocol: /^https$/ }).optional(),
        primaryColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
        accentColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
        pages: z
          .array(
            z
              .object({
                slug: z
                  .string()
                  .trim()
                  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
                  .max(80),
                title: z.string().trim().min(1).max(120),
                content: z.string().trim().min(1).max(10_000),
                published: z.boolean(),
              })
              .strict(),
          )
          .max(50)
          .optional(),
      })
      .superRefine((branding, context) => {
        const slugs = new Set<string>();
        (branding.pages ?? []).forEach((page, index) => {
          if (slugs.has(page.slug)) {
            context.addIssue({
              code: "custom",
              path: ["pages", index, "slug"],
              message: "CMS page slugs must be unique",
            });
          }
          slugs.add(page.slug);
        });
      }),
    locale: z.object({
      defaultLocale: LocaleTagSchema,
      locales: z.array(LocaleTagSchema).min(1).max(20),
      currency: CurrencyCodeSchema,
      currencies: z.array(CurrencyCodeSchema).min(1).max(20),
    }),
    shipping: z
      .object({
        flatRate: z.number().int().min(0).max(2_147_483_647),
        freeShippingThreshold: z
          .number()
          .int()
          .positive()
          .max(2_147_483_647)
          .optional(),
        logistics: z
          .union([
            z.object({
              type: z.literal("shiprocket"),
              apiEmail: z.email(),
              pickupLocation: z.string().trim().min(1).max(120),
              credentialsRef: z.string().min(1),
            }),
            z.object({
              type: z.literal("bluedart"),
              baseUrl: z.url({ protocol: /^https$/ }),
              customerCode: z.string().trim().min(1).max(80),
              loginId: z.string().trim().min(1).max(80),
              credentialsRef: z.string().min(1),
            }),
          ])
          .optional(),
      })
      .default({ flatRate: 0 })
      .refine(
        (shipping) =>
          shipping.freeShippingThreshold === undefined || shipping.flatRate > 0,
        "A free-shipping threshold requires a positive flat shipping rate",
      ),
    tax: z
      .object({
        rateBasisPoints: z.number().int().min(0).max(10_000),
        jurisdictions: z
          .array(
            z
              .object({
                country: z
                  .string()
                  .trim()
                  .regex(/^[A-Za-z]{2}$/)
                  .transform((country) => country.toUpperCase()),
                state: z
                  .string()
                  .trim()
                  .min(1)
                  .max(100)
                  .transform((state) => state.toLowerCase())
                  .optional(),
                rateBasisPoints: z.number().int().min(0).max(10_000),
              })
              .strict(),
          )
          .max(50)
          .optional()
          .superRefine((jurisdictions, context) => {
            if (!jurisdictions) return;
            const keys = new Set<string>();
            for (const [index, jurisdiction] of jurisdictions.entries()) {
              const key = `${jurisdiction.country}:${jurisdiction.state ?? "*"}`;
              if (keys.has(key)) {
                context.addIssue({
                  code: "custom",
                  path: [index],
                  message:
                    "Duplicate country and state tax jurisdiction is not allowed",
                });
              }
              keys.add(key);
            }
          }),
      })
      .default({ rateBasisPoints: 0, jurisdictions: [] }),
    payments: z
      .object({
        stripe: z.boolean().default(true),
        stripeConnectConfig: z
          .object({
            accountId: z.string().startsWith("acct_").max(255),
            mode: z.enum(["test", "live"]).default("test"),
            country: z
              .string()
              .length(2)
              .regex(/^[A-Z]{2}$/),
            chargesEnabled: z.boolean().default(false),
            payoutsEnabled: z.boolean().default(false),
            detailsSubmitted: z.boolean().default(false),
          })
          .optional(),
        razorpay: z.boolean().default(false),
        razorpayConfig: z
          .object({
            keyId: z.string().trim().min(1).max(80),
            credentialsRef: z.string().min(1),
          })
          .optional(),
        phonepe: z.boolean().default(false),
        phonepeConfig: z
          .object({
            merchantId: z.string().trim().min(1).max(80),
            credentialsRef: z.string().min(1),
            mode: z.enum(["test", "live"]).default("test"),
          })
          .optional(),
        cashOnDelivery: z.boolean().default(false),
      })
      .default({
        stripe: true,
        razorpay: false,
        phonepe: false,
        cashOnDelivery: false,
      }),
    discounts: TenantDiscountsSchema.default([]),
  })
  .superRefine((settings, context) => {
    if (!settings.locale.locales.includes(settings.locale.defaultLocale)) {
      context.addIssue({
        code: "custom",
        path: ["locale", "defaultLocale"],
        message: "Default locale must be included in supported locales",
      });
    }
    if (!settings.locale.currencies.includes(settings.locale.currency)) {
      context.addIssue({
        code: "custom",
        path: ["locale", "currency"],
        message: "Default currency must be included in supported currencies",
      });
    }
  });

export type TenantStoreSettings = z.infer<typeof TenantStoreSettingsSchema>;

export function createDefaultTenantStoreSettings(
  tenantName: string,
): TenantStoreSettings {
  return {
    branding: {
      name: tenantName,
      description: "",
      primaryColor: "#4338CA",
      accentColor: "#0F766E",
    },
    locale: {
      defaultLocale: "en",
      locales: ["en"],
      currency: "USD",
      currencies: ["USD"],
    },
    shipping: { flatRate: 0 },
    tax: { rateBasisPoints: 0, jurisdictions: [] },
    payments: {
      stripe: true,
      razorpay: false,
      phonepe: false,
      cashOnDelivery: false,
    },
    discounts: [],
  };
}
