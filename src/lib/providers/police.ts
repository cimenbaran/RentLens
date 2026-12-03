import type { Coordinates } from "../commute-estimate";
import type { SafetyData } from "../types";
import { DAY, cached, providerJson } from "./http-cache";
import official from "./london-borough-crime.json";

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

interface StreetCrime {
  category?: string;
}

export class PoliceDataProvider {
  async localCrimeCount(location: Coordinates): Promise<SafetyData | null> {
    const date = await cached("police-reporting-period", "current", DAY, async () => {
      const url = new URL("https://data.police.uk/api/crime-last-updated");
      const response = await providerJson<{ date?: string }>("police", url, { concurrency: 2, spacingMs: 250 });
      const reportingDate = response?.date;
      return reportingDate && /^\d{4}-\d{2}-\d{2}$/.test(reportingDate) ? reportingDate.slice(0, 7) : null;
    });
    if (!date) return null;

    const latitude = location.latitude.toFixed(3);
    const longitude = location.longitude.toFixed(3);
    return cached("police-count", `${latitude},${longitude}:${date}`, 14 * DAY, async () => {
      const url = new URL("https://data.police.uk/api/crimes-street/all-crime");
      url.search = new URLSearchParams({ lat: latitude, lng: longitude, date }).toString();
      const response = await providerJson<StreetCrime[]>("police", url, { concurrency: 2, spacingMs: 250 });
      if (!Array.isArray(response)) return null;

      const categories = new Map<string, number>();
      for (const crime of response) {
        if (typeof crime.category !== "string") continue;
        const category = crime.category.replace(/-/g, " ");
        const label = category.charAt(0).toUpperCase() + category.slice(1);
        categories.set(label, (categories.get(label) ?? 0) + 1);
      }

      return {
        score: null,
        annualCrimeRate: null,
        relativeRating: null,
        recordedCount: response.length,
        crimeRateUnit: "recorded incidents over one month",
        source: "UK Police street-level crime API",
        sourceUrl: "https://data.police.uk/docs/method/crime-street/",
        granularity: "1-mile radius · approximate street locations",
        dataDate: date,
        confidence: "low",
        crimeBreakdown: Object.fromEntries(categories),
        methodology: "Monthly count around the approximate location. The data uses anonymised street-level positions and provides no population denominator. It is shown independently of the safety score.",
      };
    });
  }
}
