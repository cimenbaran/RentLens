import { normalizePostcode } from "./postcodes";

const defaultPostcodes = [
  "NW5 2DU", "N7 8DB", "N17 6QN", "E17 7LP", "E3 4PE",
  "SE8 4NS", "SE15 5DQ", "SW9 8HE", "SW17 9AE", "W14 9JH",
];

const maximumAreas = 10;
const pointsPerArea = 25;
const requestConcurrency = 3;
const endpoint = "https://api.propertydata.co.uk/rents";

interface AskingRentRow {
  address?: unknown;
  price?: unknown;
  lat?: unknown;
  lng?: unknown;
  bedrooms?: unknown;
  type?: unknown;
  sstc?: unknown;
  url?: unknown;
}

interface PropertyDataResult {
  status?: string;
  data?: {
    long_let?: {
      unit?: string;
      raw_data?: AskingRentRow[];
    };
  };
}

export class PropertyDataError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
  }
}

function searchPostcodes(): string[] {
  const setting = process.env.PROPERTYDATA_POSTCODES?.trim();
  if (!setting) return defaultPostcodes;
  const postcodes = setting.split(",").filter((value) => value.trim()).map(normalizePostcode);
  if (!postcodes.length || postcodes.some((value) => value === null)) {
    throw new PropertyDataError("Set PROPERTYDATA_POSTCODES to comma-separated full London postcodes.", 400);
  }
  const unique = [...new Set(postcodes as string[])];
  if (unique.length > maximumAreas) {
    throw new PropertyDataError("Use up to 10 PropertyData postcode areas per refresh.", 400);
  }
  return unique;
}

function importRow(row: AskingRentRow) {
  if (!row || typeof row !== "object" || row.sstc === true || row.sstc === "true" || row.sstc === 1 || row.sstc === "1") return null;
  const url = typeof row.url === "string" ? row.url : null;
  const type = typeof row.type === "string" ? row.type.replace(/[_-]+/g, " ") : undefined;
  return {
    address: row.address,
    weeklyRent: row.price,
    latitude: row.lat,
    longitude: row.lng,
    bedrooms: row.bedrooms,
    propertyType: type,
    url,
    source: "PropertyData",
  };
}

async function requestArea(postcode: string, key: string) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({ postcode, points: String(pointsPerArea) }).toString();
  try {
    const response = await fetch(url, {
      headers: { "X-API-Key": key, Accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
      redirect: "error",
    });
    if (!response.ok) return { status: response.status };
    const payload = await response.json() as PropertyDataResult;
    const result = payload?.data?.long_let;
    if (payload?.status !== "success" || result?.unit !== "gbp_per_week" || !Array.isArray(result.raw_data)) {
      return { status: 502 };
    }
    return { rows: result.raw_data.slice(0, pointsPerArea).flatMap((row) => {
      const mapped = importRow(row);
      return mapped ? [mapped] : [];
    }) };
  } catch {
    return { status: 502 };
  }
}

export async function fetchPropertyDataListings() {
  const key = process.env.PROPERTYDATA_API_KEY?.trim();
  if (!key) {
    throw new PropertyDataError("Set PROPERTYDATA_API_KEY in .env.local and restart RentLens to load PropertyData listings.", 409);
  }

  const postcodes = searchPostcodes();
  const rows: unknown[] = [];
  const failures: number[] = [];
  let sampledAreas = 0;
  for (let offset = 0; offset < postcodes.length; offset += requestConcurrency) {
    const batch = await Promise.all(postcodes.slice(offset, offset + requestConcurrency)
      .map((postcode) => requestArea(postcode, key)));
    for (const result of batch) {
      if (result.rows) {
        sampledAreas++;
        rows.push(...result.rows);
      } else {
        failures.push(result.status);
      }
    }

    if (batch.every((result) => result.status === 401 || result.status === 403 || result.status === 429)) break;
  }

  if (!rows.length && failures.length) {
    if (failures.some((status) => status === 401 || status === 403)) {
      throw new PropertyDataError("PropertyData rejected the API access. Check the key, plan access and credit balance.");
    }
    if (failures.includes(429)) {
      throw new PropertyDataError("PropertyData is rate limiting requests. Wait at least 30 seconds before refreshing again.", 429);
    }
    throw new PropertyDataError("PropertyData did not return usable weekly rental records. The current dataset is still available.");
  }
  if (!rows.length) throw new PropertyDataError("PropertyData returned no available rentals for the configured postcodes.", 422);
  return { rows, skippedAreas: postcodes.length - sampledAreas };
}
