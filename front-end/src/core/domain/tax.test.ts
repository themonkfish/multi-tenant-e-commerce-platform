import { describe, expect, it } from "vitest";
import {
  createDefaultTenantStoreSettings,
  TenantStoreSettingsSchema,
} from "./host-portal";
import {
  CustomerDeliveryAddressSchema,
  CustomerOrderSchema,
} from "./tenant-identities";
import { calculateTaxAmount, resolveTenantTaxRate } from "./tax";

describe("calculateTaxAmount", () => {
  it("rejects unknown delivery-address fields", () => {
    expect(
      CustomerDeliveryAddressSchema.safeParse({
        fullName: "Test Customer",
        line1: "1 Market Road",
        city: "Pune",
        state: "Maharashtra",
        postalCode: "411001",
        country: "IN",
        phone: "+919876543210",
        administrativeArea: "unexpected",
      }).success,
    ).toBe(false);
  });

  it("calculates tax in minor units and rounds to the nearest unit", () => {
    expect(calculateTaxAmount(2250, 825)).toBe(186);
    expect(calculateTaxAmount(100, 125)).toBe(1);
    expect(calculateTaxAmount(100, 0)).toBe(0);
    expect(calculateTaxAmount(2_147_483_647, 10_000)).toBe(2_147_483_647);
  });

  it("rejects negative, fractional, or out-of-range inputs", () => {
    expect(() => calculateTaxAmount(-1, 100)).toThrow(
      "Tax amount or rate is out of range",
    );
    expect(() => calculateTaxAmount(100, 10_001)).toThrow(
      "Tax amount or rate is out of range",
    );
    expect(() => calculateTaxAmount(10.5, 100)).toThrow(
      "Tax amount or rate is out of range",
    );
  });

  it("defaults tenant tax off and validates configured basis-point rates", () => {
    const defaults = createDefaultTenantStoreSettings("Shop");
    expect(defaults.tax).toEqual({ rateBasisPoints: 0, jurisdictions: [] });
    expect(
      TenantStoreSettingsSchema.parse({
        ...defaults,
        tax: { rateBasisPoints: 825 },
      }).tax.rateBasisPoints,
    ).toBe(825);
    expect(
      TenantStoreSettingsSchema.safeParse({
        ...defaults,
        tax: { rateBasisPoints: 10_001 },
      }).success,
    ).toBe(false);
  });

  it("resolves exact state, country, and fallback tax rates", () => {
    const tax = {
      rateBasisPoints: 500,
      jurisdictions: [
        { country: "IN", state: "Maharashtra", rateBasisPoints: 825 },
        { country: "IN", rateBasisPoints: 700 },
      ],
    };
    expect(
      resolveTenantTaxRate(tax, {
        country: "IN",
        state: "maharashtra",
      }),
    ).toBe(825);
    expect(resolveTenantTaxRate(tax, { country: "IN", state: "Delhi" })).toBe(
      700,
    );
    expect(
      resolveTenantTaxRate(tax, { country: "US", state: "California" }),
    ).toBe(500);
  });

  it("normalizes jurisdiction country and state settings", () => {
    const parsed = TenantStoreSettingsSchema.parse({
      ...createDefaultTenantStoreSettings("Shop"),
      tax: {
        rateBasisPoints: 500,
        jurisdictions: [
          {
            country: "in",
            state: " Maharashtra ",
            rateBasisPoints: 825,
          },
        ],
      },
    });
    expect(parsed.tax.jurisdictions).toEqual([
      {
        country: "IN",
        state: "maharashtra",
        rateBasisPoints: 825,
      },
    ]);
  });

  it("rejects duplicate normalized tax jurisdictions", () => {
    const settings = createDefaultTenantStoreSettings("Shop");
    expect(
      TenantStoreSettingsSchema.safeParse({
        ...settings,
        tax: {
          rateBasisPoints: 500,
          jurisdictions: [
            { country: "IN", state: "Maharashtra", rateBasisPoints: 825 },
            { country: "in", state: " maharashtra ", rateBasisPoints: 900 },
          ],
        },
      }).success,
    ).toBe(false);
  });

  it("validates the tax snapshot and total against discounted merchandise", () => {
    const order = {
      id: "ORD-123",
      tenantId: "550e8400-e29b-41d4-a716-446655440000",
      customerId: "550e8400-e29b-41d4-a716-446655440002",
      status: "Confirmed",
      createdAt: "2026-10-24T00:00:00.000Z",
      items: [
        {
          productId: "product-1",
          title: "Bag",
          slug: "bag",
          quantity: 2,
          unitPrice: 100,
          currency: "USD",
        },
      ],
      subtotal: 200,
      discountCode: "SAVE",
      discountAmount: 50,
      taxRateBasisPoints: 825,
      taxAmount: 12,
      shippingAmount: 10,
      total: 172,
      currency: "USD",
      itemCount: 2,
    };

    expect(CustomerOrderSchema.safeParse(order).success).toBe(true);
    expect(
      CustomerOrderSchema.safeParse({ ...order, taxAmount: 13 }).success,
    ).toBe(false);
    expect(
      CustomerOrderSchema.safeParse({ ...order, total: 171 }).success,
    ).toBe(false);
  });
});
