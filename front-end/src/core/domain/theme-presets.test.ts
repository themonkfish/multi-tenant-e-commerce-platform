import { describe, expect, it } from "vitest";
import {
  findMatchingTenantThemePreset,
  TENANT_THEME_PRESETS,
} from "./theme-presets";

describe("tenant theme presets", () => {
  it("maps exact preset colors to their preset id", () => {
    const preset = TENANT_THEME_PRESETS[1];
    expect(
      findMatchingTenantThemePreset(preset.primaryColor, preset.accentColor),
    ).toBe(preset.id);
  });

  it("returns custom for unmatched colors", () => {
    expect(findMatchingTenantThemePreset("#123456", "#654321")).toBe("custom");
  });

  it("matches preset colors case-insensitively", () => {
    expect(findMatchingTenantThemePreset("#4338ca", "#7c3aed")).toBe("indigo");
  });
});
