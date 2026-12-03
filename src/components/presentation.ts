import type { CouncilTaxStatus, ScoreFactor } from "@/lib/types";

const pounds = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
  maximumFractionDigits: 0,
});

export const money = (value: number | null) => value === null ? "—" : pounds.format(value);
export const whole = (value: number) => Math.round(value).toLocaleString("en-GB");

export const factors: { key: ScoreFactor; label: string; description: string }[] = [
  { key: "marketValue", label: "Market value", description: "Asking rent compared with comparable homes." },
  { key: "commute", label: "Commute", description: "Journey time to your selected destination." },
  { key: "safety", label: "Area safety", description: "Available, comparable recorded-crime indicators." },
  { key: "space", label: "Space for money", description: "Rent per square metre compared with similar homes." },
  { key: "additionalCosts", label: "Additional costs", description: "Estimated monthly bills and council tax." },
  { key: "amenities", label: "Amenities", description: "Known features of the property." },
];

export const taxOptions: { value: CouncilTaxStatus; label: string }[] = [
  { value: "exempt", label: "Exempt household" },
  { value: "discount-25", label: "25% discount" },
  { value: "discount-50", label: "50% discount" },
  { value: "full", label: "Full council tax" },
  { value: "included", label: "Included in rent" },
];

export function titleCase(value: string) {
  const cleaned = value.replace(/[ _-]+/g, " ");
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function scoreBand(value: number | null) {
  if (value === null) return "unknown";
  const rounded = Math.round(value);
  if (rounded >= 75) return "high";
  if (rounded >= 55) return "medium";
  return "low";
}
