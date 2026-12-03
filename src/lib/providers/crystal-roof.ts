import { mkdir, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { RentalProperty, SafetyData } from "../types";
import { CACHE_DIR, DAY, cached, cacheHash, providerJson } from "./http-cache";
import { normalizePostcode } from "./postcodes";

interface CrystalCrimeResponse {
  data?: {
    rate?: Record<string, number>;
    rank?: Record<string, number>;
  };
  dataDate?: string;
}

interface CrystalTaxResponse {
  data?: {
    address?: string;
    taxBand?: string;
    taxRate?: number;
    financialYear?: string;
  };
}

export interface ExactCouncilTax {
  annualCouncilTax: number;
  councilTaxBand: string;
  councilTaxYear: string | null;
  councilTaxMatchedAddress: string;
  councilTaxSource: string;
}

async function reserveCredit(apiKey: string): Promise<boolean> {
  const configuredLimit = Number.parseInt(process.env.CRYSTALROOF_MAX_CREDITS ?? "100", 10);
  const limit = Number.isFinite(configuredLimit) ? Math.max(0, configuredLimit) : 100;
  const dir = join(CACHE_DIR, `crystal-credits-${cacheHash(apiKey)}`);
  await mkdir(dir, { recursive: true });
  const reservations = (await readdir(dir)).length;

  // Exclusive file creation prevents two requests from reserving the same credit.
  for (let index = reservations; index < limit; index++) {
    try {
      const receipt = await open(join(dir, String(index)), "wx", 0o600);
      await receipt.close();
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") return false;
    }
  }
  return false;
}

function keyForPostcode(postcode: string): string | null {
  const key = process.env.CRYSTALROOF_API_KEY?.trim();
  if (!key) return null;
  if (key.toUpperCase() !== "DEMO") return key;
  return postcode.startsWith("W6 0") ? "DEMO" : null;
}

async function requestCrystal<T>(path: string, params: Record<string, string>, apiKey: string): Promise<T | null> {
  const url = new URL(path, "https://crystalroof.co.uk");
  url.search = new URLSearchParams({ ...params, api_key: apiKey }).toString();
  return providerJson<T>("crystalroof", url, {
    concurrency: 2,
    spacingMs: 550,
    timeoutMs: 5500,
    beforeRequest: () => reserveCredit(apiKey),
  });
}

export class CrystalRoofProvider {
  async crimeByPostcode(input: string, lsoaCode?: string | null): Promise<SafetyData | null> {
    const postcode = normalizePostcode(input);
    if (!postcode) return null;
    const apiKey = keyForPostcode(postcode);
    if (!apiKey) return null;

    const key = cacheHash(apiKey);
    const loadCrime = async (): Promise<SafetyData | null> => {
      const path = `/customer-api/crime/crime-rate/postcode/v1/${encodeURIComponent(postcode)}`;
      const result = await requestCrystal<CrystalCrimeResponse>(path, { area_type: "lsoa" }, apiKey);
      const rate = result?.data?.rate?.Total;
      const rank = result?.data?.rank?.Total;
      const annualCrimeRate = typeof rate === "number" && Number.isFinite(rate) && rate >= 0 ? rate : null;
      const relativeRating = typeof rank === "number" && Number.isInteger(rank) && rank >= 1 && rank <= 10 ? rank : null;
      if (annualCrimeRate === null && relativeRating === null) return null;

      const entries = Object.entries(result?.data?.rate ?? {}).filter(([category, count]) =>
        category !== "Total" && Number.isFinite(count) && count >= 0,
      );
      return {
        score: relativeRating === null ? null : Math.round((10 - relativeRating) * 100 / 9),
        annualCrimeRate,
        relativeRating,
        crimeRateUnit: "per 1,000 residents per year",
        source: "Crystal Roof",
        sourceUrl: "https://crystalroof.co.uk/api-docs/method/crime-rate-by-postcode",
        granularity: "LSOA",
        dataDate: result?.dataDate ?? null,
        confidence: "high",
        scoreBasis: "crystal-roof-lsoa",
        crimeBreakdown: Object.fromEntries(entries),
        methodology: `Crystal Roof compares recorded crime across small areas in England and Wales. The 1–10 crime rating is inverted and scaled to 0–100.${result?.dataDate ? ` The reporting period is 12 months ending ${result.dataDate}.` : ""} Recorded crime cannot guarantee personal safety.`,
      };
    };

    return cached("crystal-crime-postcode", `${key}:${postcode}`, 14 * DAY, () =>
      lsoaCode ? cached("crystal-crime-lsoa", `${key}:${lsoaCode}`, 14 * DAY, loadCrime) : loadCrime(),
    );
  }

  async councilTaxByAddress(property: RentalProperty): Promise<ExactCouncilTax | null> {
    const address = property.address?.trim();
    const postcode = property.postcode && normalizePostcode(property.postcode);
    if (!address || !postcode || property.isSynthetic || property.rentalType === "room") return null;

    const compactAddress = address.replace(/\s/g, "").toUpperCase();
    if (!compactAddress.endsWith(postcode.replace(" ", ""))) return null;
    const hasBuildingNumber = /(?:^|[,\s])\d+[a-z]?\s+[a-z]/i.test(address);
    const hasUnit = /\b(?:flat|apartment|unit|suite)\s+(?:[a-z]?\d+[a-z]?|[a-z])\b/i.test(address);
    const potentiallyMultiUnit = /flat|apartment|maisonette|studio/i.test(property.propertyType);
    const segments = address.split(",").map((part) => part.trim());
    const hasNamedBuilding = segments.length >= (hasUnit ? 4 : 3)
      && segments.slice(1, -1).some((part) => /\b(?:avenue|close|court|crescent|drive|gardens|lane|mews|place|road|square|street|terrace|way)$/i.test(part));
    if ((!hasBuildingNumber && !hasNamedBuilding) || (potentiallyMultiUnit && !hasUnit)) return null;
    const apiKey = keyForPostcode(postcode);
    if (!apiKey) return null;

    const key = `${cacheHash(apiKey)}:${address.toUpperCase().replace(/\s+/g, " ")}`;
    return cached("crystal-tax", key, 14 * DAY, async () => {
      const path = `/customer-api/council-tax/address/v1/${encodeURIComponent(address)}`;
      const { data } = await requestCrystal<CrystalTaxResponse>(path, {}, apiKey) ?? {};
      if (!data?.taxBand || !/^[A-H]$/.test(data.taxBand) || typeof data.taxRate !== "number"
        || !Number.isFinite(data.taxRate) || data.taxRate < 0 || typeof data.address !== "string"
        || !data.address.replace(/\s/g, "").toUpperCase().endsWith(postcode.replace(" ", ""))) {
        return null;
      }

      return {
        annualCouncilTax: data.taxRate,
        councilTaxBand: data.taxBand,
        councilTaxYear: data.financialYear ?? null,
        councilTaxMatchedAddress: data.address,
        councilTaxSource: "Crystal Roof · matched property address",
      };
    });
  }
}
