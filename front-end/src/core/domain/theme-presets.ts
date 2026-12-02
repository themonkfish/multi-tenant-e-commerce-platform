export type TenantThemePreset = {
  id: "indigo" | "emerald" | "rose" | "amber" | "ocean";
  primaryColor: string;
  accentColor: string;
};

export const TENANT_THEME_PRESETS: readonly TenantThemePreset[] = [
  {
    id: "indigo",
    primaryColor: "#4338CA",
    accentColor: "#7C3AED",
  },
  {
    id: "emerald",
    primaryColor: "#047857",
    accentColor: "#0F766E",
  },
  {
    id: "rose",
    primaryColor: "#BE123C",
    accentColor: "#E11D48",
  },
  {
    id: "amber",
    primaryColor: "#B45309",
    accentColor: "#D97706",
  },
  {
    id: "ocean",
    primaryColor: "#075985",
    accentColor: "#0369A1",
  },
] as const;

export function findMatchingTenantThemePreset(
  primaryColor: string,
  accentColor: string,
): TenantThemePreset["id"] | "custom" {
  const normalizedPrimary = primaryColor.toUpperCase();
  const normalizedAccent = accentColor.toUpperCase();
  return (
    TENANT_THEME_PRESETS.find(
      (preset) =>
        preset.primaryColor.toUpperCase() === normalizedPrimary &&
        preset.accentColor.toUpperCase() === normalizedAccent,
    )?.id ?? "custom"
  );
}
