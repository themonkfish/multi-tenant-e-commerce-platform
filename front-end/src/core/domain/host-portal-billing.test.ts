import { describe, expect, it } from "vitest";
import { isRestrictedBillingStatus } from "./host-portal";

describe("Host billing policy", () => {
  it("restricts delinquent and terminal subscription states", () => {
    expect(isRestrictedBillingStatus("past_due")).toBe(true);
    expect(isRestrictedBillingStatus("unpaid")).toBe(true);
    expect(isRestrictedBillingStatus("canceled")).toBe(true);
    expect(isRestrictedBillingStatus("incomplete_expired")).toBe(true);
  });

  it("allows none, trialing, active, paused, and incomplete states", () => {
    expect(isRestrictedBillingStatus("none")).toBe(false);
    expect(isRestrictedBillingStatus("trialing")).toBe(false);
    expect(isRestrictedBillingStatus("active")).toBe(false);
    expect(isRestrictedBillingStatus("paused")).toBe(false);
    expect(isRestrictedBillingStatus("incomplete")).toBe(false);
  });
});
