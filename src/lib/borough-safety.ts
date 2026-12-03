import type { RentalProperty, SafetyData } from "./types";
import official from "./providers/london-borough-crime.json";

const normalizeArea = (name: string) => name.toLowerCase().replace(/&/g, "and").replace(/[^a-z]/g, "");

const boroughs = Object.entries(official.boroughs);
export function boroughSafety(borough: string | null): SafetyData | null {
  if (!borough) return null;
  const key = normalizeArea(borough.replace(/^london borough of\s+/i, ""));
  const match = boroughs.find(([name]) => normalizeArea(name) === key);
  if (!match) return null;

  const [, entry] = match;
  const higher = boroughs.filter(([, item]) => item.rate > entry.rate).length;
  const equal = boroughs.filter(([, item]) => item.rate === entry.rate).length;
  return {
    score: Math.round((higher + equal / 2) / boroughs.length * 100),
    annualCrimeRate: entry.rate,
    crimeRateUnit: "per 1,000 residents per year",
    relativeRating: null,
    source: official.source,
    sourceUrl: official.sourceUrl,
    granularity: "Borough · community safety partnership",
    dataDate: official.dataDate,
    confidence: "medium",
    scoreBasis: "ons-london-borough-2026-06",
    crimeBreakdown: entry.breakdown,
    methodology: "Percentile of the 32 London boroughs with published rates (higher = lower crime). ONS counts recorded offences excluding fraud and uses mid-2024 resident population estimates. Visitors can affect city-centre rates. Recorded crime cannot guarantee personal safety.",
  };
}

export function withBoroughSafety(property: RentalProperty): RentalProperty {
  const official = boroughSafety(property.borough);
  if (!official) return property.boroughSafety ? { ...property, boroughSafety: undefined } : property;

  const hasSafety = property.safety.score !== null || property.safety.annualCrimeRate !== null;
  if (!hasSafety) return { ...property, safety: official, boroughSafety: undefined };
  if (property.safety.scoreBasis === official.scoreBasis) {
    return property.boroughSafety ? { ...property, boroughSafety: undefined } : property;
  }
  return { ...property, boroughSafety: official };
}
