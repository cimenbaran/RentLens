import { validCoordinates } from "../commute-estimate";
import { cached, DAY, providerJson } from "./http-cache";

export interface GeocodedPostcode {
  postcode: string;
  latitude: number;
  longitude: number;
  borough: string | null;
  ward: string | null;
  lsoa: string | null;
  msoa: string | null;
  lsoaCode: string | null;
  msoaCode: string | null;
  localAuthorityCode: string | null;
  codes: Record<string, string | null>;
}

interface PostcodesResponse {
  result?: {
    postcode: string;
    latitude: number | null;
    longitude: number | null;
    admin_district?: string | null;
    admin_ward?: string | null;
    lsoa?: string | null;
    msoa?: string | null;
    lsoa21?: string | null;
    msoa21?: string | null;
    codes?: Record<string, string | null>;
  } | null;
}

export function normalizePostcode(value: string): string | null {
  const compact = value.replace(/\s/g, "").toUpperCase();
  return /^(?:[A-Z]{1,2}\d[A-Z\d]?|GIR)\d[A-Z]{2}$/.test(compact)
    ? `${compact.slice(0, -3)} ${compact.slice(-3)}`
    : null;
}

export async function lookupPostcode(input: string): Promise<GeocodedPostcode | null> {
  const normalized = normalizePostcode(input);
  if (!normalized) return null;
  return cached("postcode", normalized, 30 * DAY, async () => {
    const url = new URL(`https://api.postcodes.io/postcodes/${encodeURIComponent(normalized)}`);
    const result = (await providerJson<PostcodesResponse>("postcodes", url, { concurrency: 4 }))?.result;
    if (!result || !validCoordinates(result)) return null;

    const codes = result.codes ?? {};
    return {
      postcode: result.postcode,
      latitude: result.latitude,
      longitude: result.longitude,
      borough: result.admin_district ?? null,
      ward: result.admin_ward ?? null,
      lsoa: result.lsoa21 ?? result.lsoa ?? null,
      msoa: result.msoa21 ?? result.msoa ?? null,
      lsoaCode: codes.lsoa21 ?? codes.lsoa ?? null,
      msoaCode: codes.msoa21 ?? codes.msoa ?? null,
      localAuthorityCode: codes.admin_district ?? null,
      codes,
    };
  });
}
