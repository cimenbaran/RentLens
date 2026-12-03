import { defaultPreferences, rankingFactors } from "./ranking";
import type { Preferences } from "./types";

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function enumValue<T extends string>(input: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(input as T) ? input as T : fallback;
}

function range(input: unknown, min: number, max: number, fallback: number | null): number | null {
  if (input === null) return null;
  return typeof input === "number" && Number.isFinite(input) && input >= min && input <= max ? input : fallback;
}

function text(input: unknown, fallback: string, max = 120) {
  return typeof input === "string" ? input.trim().slice(0, max) || fallback : fallback;
}

function names(input: unknown) {
  return Array.isArray(input) ? input.slice(0, 40).map((name) => text(name, "", 100)).filter(Boolean) : [];
}

export function parsePreferences(payload: unknown): Preferences | null {
  const body = object(payload);
  if (!body) return null;
  const input = body.preferences === undefined ? body : object(body.preferences);
  if (!input) return null;

  const defaults = defaultPreferences;
  const rawWeights = object(input.weights);
  const weights = { ...defaults.weights };
  for (const factor of rankingFactors) {
    weights[factor] = range(rawWeights?.[factor], 0, 100, defaults.weights[factor]) ?? defaults.weights[factor];
  }
  return {
    budgetType: enumValue(input.budgetType, ["rent", "total"], defaults.budgetType),
    maxRent: range(input.maxRent, 0, 100_000, defaults.maxRent),
    maxTotal: range(input.maxTotal, 0, 100_000, defaults.maxTotal),
    minBedrooms: range(input.minBedrooms, 0, 25, defaults.minBedrooms),
    minFloorArea: range(input.minFloorArea, 0, 2_000, defaults.minFloorArea),
    propertyType: text(input.propertyType, defaults.propertyType),
    rentalType: enumValue(input.rentalType, ["entire-property", "room", "unknown", "any"], defaults.rentalType),
    boroughs: names(input.boroughs),
    destination: text(input.destination, defaults.destination),
    maxCommute: range(input.maxCommute, 0, 240, defaults.maxCommute),
    minSafety: range(input.minSafety, 0, 100, defaults.minSafety),
    occupants: range(input.occupants, 1, 12, defaults.occupants) ?? defaults.occupants,
    councilTaxStatus: enumValue(input.councilTaxStatus, ["exempt", "discount-25", "discount-50", "full", "included"], defaults.councilTaxStatus),
    furnished: enumValue(input.furnished, ["any", "furnished", "unfurnished"], defaults.furnished),
    billsIncluded: enumValue(input.billsIncluded, ["any", "some", "all"], defaults.billsIncluded),
    requiredAmenities: names(input.requiredAmenities),
    weights,
    sort: enumValue(input.sort, ["value", "cost", "safety", "commute", "space"], defaults.sort),
  };
}
