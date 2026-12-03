import { findLondonBorough } from "./london-boundary";
import type { PmiRecord } from "./pmi";
import type { PmiListingDetails } from "../types";

const agentPortals: Record<string, string> = {
  otm: "OnTheMarket",
  onthemarket: "OnTheMarket",
  rightmove: "Rightmove",
  zoopla: "Zoopla",
};

const propertyTypes: Record<string, string> = {
  b: "Bungalow",
  bungalow: "Bungalow",
  d: "Detached house",
  detached: "Detached house",
  f: "Flat",
  flat: "Flat",
  apartment: "Flat",
  maisonette: "Flat",
  triplex: "Flat",
  s: "Semi-detached house",
  sd: "Semi-detached house",
  "semi-detached": "Semi-detached house",
  t: "Terraced house",
  terrace: "Terraced house",
  terraced: "Terraced house",
  mews: "House",
  studio: "Studio",
  room: "Room",
  "house share": "Room",
  "flat share": "Room",
};

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function number(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const numeric = text(value);
  return numeric && /^-?\d+(?:\.\d+)?$/.test(numeric) ? Number(numeric) : null;
}

function date(value: unknown): string | null {
  const input = text(value);
  if (!input || !/^\d{4}-\d{2}-\d{2}(?:$|T|\s)/.test(input)) return null;
  return Number.isFinite(Date.parse(input)) ? input.replace(" ", "T") : null;
}

function identifier(value: unknown): string | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  const input = text(value);
  return input && /^\d+$/.test(input) ? input : null;
}

function floorArea(row: PmiRecord, reported: string | null): number | null {
  const metres = number(row.floor_area_sqm) ?? number(row.floor_area_m2);
  if (metres !== null && metres > 0) return metres;
  const feet = number(row.floor_area_sqft);
  if (feet !== null && feet > 0) return Math.round(feet * 0.09290304 * 10) / 10;
  if (!reported) return null;
  const area = reported.match(/^(\d+(?:\.\d+)?)\s*(m²|m2|sqm|sq\.?\s*m|ft²|ft2|sqft|sq\.?\s*ft)$/i);
  if (!area) return null;
  const magnitude = Number(area[1]);
  if (magnitude <= 0) return null;
  return /ft/i.test(area[2]) ? Math.round(magnitude * 0.09290304 * 10) / 10 : magnitude;
}

function priceHistory(value: unknown): PmiListingDetails["priceHistory"] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const when = date(entry.observed_at) ?? date(entry.date);
    const type = text(entry.type);
    if (!when || !type) return [];
    return [{ date: when, type, price: number(entry.price), status: text(entry.status) }];
  }).sort((a, b) => b.date.localeCompare(a.date));
}

function unavailable(status: string | null) {
  return !!status && /^(?:let|(?:let|rent) agreed|rented|under offer|withdrawn|off market|unavailable|reserved)$/i
    .test(status.replace(/[_-]+/g, " "));
}

export function normalizePmiListing(row: PmiRecord) {
  const latitude = number(row.latitude);
  const longitude = number(row.longitude);
  const rent = number(row.price_pcm);
  if (latitude === null || longitude === null || rent === null || rent <= 0) return null;
  const borough = findLondonBorough(latitude, longitude);
  if (!borough) return null;

  const history = priceHistory(row.events);
  const latestEventStatus = history.find((event) => event.status)?.status ?? null;
  if (unavailable(text(row.listing_status) ?? text(row.status) ?? latestEventStatus)) return null;
  const url = text(row.url);
  const address = text(row.full_address) ?? text(row.address);
  const providedType = text(row.property_type)?.toLowerCase() ?? "";
  if (/\b(?:garages?|parking|commercial|storage|industrial|land)\b/.test(providedType)) return null;
  const propertyType = propertyTypes[providedType] ?? "Unknown";
  const portalCode = text(row.source);
  const portal = portalCode ? agentPortals[portalCode.toLowerCase()] ?? portalCode : null;
  const reportedArea = text(row.floor_area) ?? (typeof row.floor_area === "number" ? String(row.floor_area) : null);
  const reportedFloorArea = reportedArea && /\d/.test(reportedArea) ? reportedArea : null;
  const areaM2 = floorArea(row, reportedFloorArea);

  const details: PmiListingDetails = {
    portal,
    firstSeenAt: date(row.created_at),
    lastCheckedAt: date(row.last_checked_date) ?? date(row.date_crawled),
    updatedAt: date(row.updated_at),
    reportedFloorArea: areaM2 === null ? reportedFloorArea : null,
    uprn: identifier(row.uprn),
    priceHistory: history,
  };

  return {
    details,
    fields: {
      id: text(row.uuid) ?? identifier(row.id) ?? url,
      title: address ?? (propertyType === "Unknown" ? `Rental in ${borough.name}` : `${propertyType} in ${borough.name}`),
      address,
      postcode: text(row.postcode),
      borough: borough.name,
      localAuthorityCode: borough.code,
      latitude,
      longitude,
      propertyType,
      monthlyRent: rent,
      bedrooms: number(row.bedrooms),
      bathrooms: number(row.bathrooms),
      floorAreaM2: areaM2,
      furnished: row.furnished,
      availableAt: date(row.available_from),
      councilTaxBand: text(row.council_tax_band),
      epcRating: text(row.epc_rating),
      heatingType: text(row.heating_type),
      amenities: Array.isArray(row.amenities) ? row.amenities : undefined,
      includedBills: row.included_bills,
      listedAt: date(row.listed_date),
      listingUrl: url,
      status: text(row.listing_status) ?? text(row.status),
      source: "Property Market Intel",
    },
  };
}
