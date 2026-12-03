import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { getDemoListings, unknownBills, unknownSafety } from "./demo-listings";
import { londonBorough } from "./london-boroughs";
import { lookupPostcode, normalizePostcode } from "./providers/postcodes";
import { fetchPropertyDataListings, PropertyDataError } from "./providers/propertydata";
import { fetchLondonPmiPages, PmiError } from "./providers/pmi";
import type { PmiRecord } from "./providers/pmi";
import { normalizePmiListing } from "./providers/pmi-listing";
import type { GeocodedPostcode } from "./providers/postcodes";
import type { DataMode, IncludedBills, PropertyDataset, RentalProperty, RentalType } from "./types";

type Fields = Record<string, unknown>;
type ImportMode = Exclude<DataMode, "demo">;

export const MAX_IMPORT_ROWS = 5_000;
export const MAX_IMPORT_BYTES = 8 * 1024 * 1024;

export class ListingImportError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

type ImportSummary = {
  count: number;
  imported: number;
  rejected: number;
  duplicates: number;
  mode: ImportMode;
  updatedAt: string;
};

type PropertyDataRefresh = ImportSummary & { skippedAreas: number };
type PmiJobStatus = {
  status: "running" | "complete" | "failed";
  requests: number;
  rows: number;
  count?: number;
  remainingCredits?: number;
  error?: string;
};
const listingCache = globalThis as typeof globalThis & {
  rentLensListings?: {
    previousWrite: Promise<unknown>;
    propertyData?: { dataset: PropertyDataset; expiresAt: number; timer: ReturnType<typeof setTimeout> };
    propertyDataRefresh?: Promise<PropertyDataRefresh>;
    lastPropertyDataRequest?: number;
    pmiJob?: PmiJobStatus;
  };
};

const state = listingCache.rentLensListings ??= { previousWrite: Promise.resolve() };
const propertyDataLifetime = 24 * 60 * 60 * 1_000;

function clearPropertyData() {
  clearTimeout(state.propertyData?.timer);
  delete state.propertyData;
}

function scheduleListingUpdate<T>(update: () => Promise<T>): Promise<T> {
  const operation = state.previousWrite.then(update);
  state.previousWrite = operation.catch(() => undefined);
  return operation;
}

function listingsFile(): string {
  return process.env.RENTLENS_LISTINGS_FILE || join(process.cwd(), "data", "listings.json");
}

function record(value: unknown): Fields | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Fields;
}

function normalizedKeys(value: unknown): Fields {
  return Object.fromEntries(Object.entries(record(value) ?? {}).map(([key, data]) => [
    key.toLowerCase().replace(/[^a-z0-9]/g, ""), data,
  ]));
}

function pick(row: Fields, ...keys: string[]): unknown {
  for (const key of keys) {
    if (Object.hasOwn(row, key) && row[key] != null && row[key] !== "") return row[key];
  }
  return null;
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function stringList(value: unknown): string[] | null {
  if (Array.isArray(value)) return value.map(stringValue).filter((item): item is string => item !== null);
  const text = stringValue(value);
  if (!text) return null;
  if (text.startsWith("[")) {
    try {
      const items: unknown = JSON.parse(text);
      if (Array.isArray(items)) return stringList(items);
    } catch {
      // Keep CSV cells that happen to start with a bracket readable.
    }
  }
  return text.split(/[|;,]/).map((item) => item.trim()).filter(Boolean);
}

function numericValue(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = stringValue(value)?.replace(/,/g, "");
  const match = text?.match(/^\s*(?:£\s*|GBP\s*)?(-?\d+(?:\.\d+)?)(?![\d.])/i);
  return match && Number.isFinite(Number(match[1])) ? Number(match[1]) : null;
}

function nonnegative(value: unknown): number | null {
  const number = numericValue(value);
  return number !== null && number >= 0 ? number : null;
}

function positive(value: unknown): number | null {
  const number = numericValue(value);
  return number !== null && number > 0 ? number : null;
}

function proportionateCoordinate(value: unknown, min: number, max: number): number | null {
  const number = numericValue(value);
  return number !== null && number >= min && number <= max ? number : null;
}

function booleanValue(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  const text = typeof value === "number" ? String(value) : stringValue(value)?.toLowerCase();
  if (text && ["1", "true", "yes", "included", "furnished"].includes(text)) return true;
  if (text && ["0", "false", "no", "excluded", "not included", "unfurnished"].includes(text)) return false;
  return null;
}

function dateValue(value: unknown): string | null {
  const text = stringValue(value);
  return text && /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(text) && Number.isFinite(Date.parse(text)) ? text : null;
}

function httpUrl(value: unknown): string | null {
  const text = stringValue(value);
  if (!text) return null;
  try {
    const url = new URL(text.startsWith("//") ? `https:${text}` : text);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function postcodeFrom(address: string | null): string | null {
  const full = address?.match(/\b([A-Z]{1,2}\d[A-Z\d]?|GIR)\s*(\d[A-Z]{2})\b/i);
  if (full) return `${full[1]} ${full[2]}`.toUpperCase();
  const district = address?.match(/(?:^|,|\s)([A-Z]{1,2}\d[A-Z\d]?)\s*$/i);
  return district?.[1].toUpperCase() ?? null;
}

function rentFrom(row: Fields): number | null {
  const monthly = positive(pick(row, "monthlyrent", "rentpcm", "monthlyprice", "pricepcm", "pricegbp"));
  if (monthly !== null) return monthly;
  const weekly = positive(pick(row, "weeklyrent", "rentpw", "weeklyprice", "pricepw"));
  if (weekly !== null) return Math.round(weekly * 52 / 12 * 100) / 100;

  const value = pick(row, "rent", "price", "askingrent", "displayprice");
  const amount = positive(value);
  if (amount === null) return null;
  const cadence = `${stringValue(value) ?? ""} ${stringValue(pick(row, "rentperiod", "rentfrequency", "pricefrequency", "priceperiod", "frequency")) ?? ""}`;
  if (/\b(?:weekly|per\s+week|pw)\b|\bp\.w\.?|\/\s*(?:wk|week)\b/i.test(cadence)) {
    return Math.round(amount * 52 / 12 * 100) / 100;
  }
  if (/\b(?:daily|nightly|annual(?:ly)?|yearly|per\s+(?:year|day|night)|pa)\b|\bp\.a\.?/i.test(cadence)) return null;
  return amount;
}

function rentalTypeFrom(row: Fields, type: string, title: string): RentalType {
  const supplied = stringValue(pick(row, "rentaltype", "letstype", "lettype", "unittype"))?.toLowerCase().replace(/[_-]/g, " ");
  if (supplied && /^(?:entire|whole)(?:\s+(?:property|home|flat))?$/.test(supplied)) {
    return "entire-property";
  }
  if (supplied && /\b(?:room|share|hmo)\b/.test(supplied)) return "room";
  if (supplied === "unknown") return "unknown";
  if (/\b(?:room|house\s*share|flat\s*share|hmo)\b/i.test(type)) return "room";
  if (/\b(?:double room|single room|room to (?:rent|let)|room in (?:a )?|flat\s*share|house\s*share)\b/i.test(title)) return "room";
  if (/\b(?:flat|apartment|studio|maisonette|house|detached|terraced|bungalow|cottage|penthouse)\b/i.test(type)) return "entire-property";
  return "unknown";
}

function propertyTypeFrom(type: string, rentalType: RentalType): string {
  if (rentalType === "room") return "Room";
  if (/\b(?:flat|apartment|maisonette|penthouse)\b/i.test(type)) return /\bstudio\b/i.test(type) ? "Studio" : "Flat";
  if (/\b(?:house|detached|terraced|cottage|bungalow)\b/i.test(type)) return "House";
  return type[0].toUpperCase() + type.slice(1);
}

function floorAreaFrom(row: Fields): number | null {
  const metres = positive(pick(row, "flooraream2", "floorsqm", "areasqm", "sizesqm", "squaremetres"));
  if (metres !== null) return metres;
  const feet = positive(pick(row, "floorareasqft", "areasqft", "sizesqft", "squarefeet"));
  if (feet !== null) return Math.round(feet * 0.09290304 * 10) / 10;
  const description = stringValue(pick(row, "floorarea", "area", "size"));
  const size = positive(description);
  if (size !== null && description && /(?:sq\.?\s*ft|ft[²2])/i.test(description)) return Math.round(size * 0.09290304 * 10) / 10;
  if (size !== null && description && /(?:sq\.?\s*m|m[²2])/i.test(description)) return size;
  return null;
}

const billAliases: Record<keyof IncludedBills, string[]> = {
  electricity: ["electricity"],
  heating: ["heating", "gas"],
  water: ["water"],
  broadband: ["broadband", "internet", "wifi"],
  councilTax: ["counciltax"],
};

function includedBillsFrom(row: Fields): IncludedBills {
  let nestedValue = pick(row, "includedbills", "billsincluded");
  if (typeof nestedValue === "string" && nestedValue.trim().startsWith("{")) {
    try { nestedValue = JSON.parse(nestedValue); } catch { nestedValue = null; }
  }
  const nested = normalizedKeys(nestedValue);
  const listed = stringList(nestedValue)?.map((name) => name.toLowerCase().replace(/[^a-z]/g, "")) ?? [];
  const bills = { ...unknownBills };
  for (const key of Object.keys(billAliases) as (keyof IncludedBills)[]) {
    const names = billAliases[key];
    const flat = names.flatMap((name) => [`${name}included`, `included${name}`, `includes${name}`]);
    bills[key] = booleanValue(pick(nested, ...names))
      ?? booleanValue(pick(row, ...flat))
      ?? (names.some((name) => listed.includes(name)) ? true : null);
  }
  // "All bills included" can omit council tax, which needs its own explicit flag.
  if (booleanValue(pick(row, "allbillsincluded", "includesallbills")) === true) {
    for (const key of ["electricity", "heating", "water", "broadband"] as const) bills[key] ??= true;
  }
  return bills;
}

function normalizedText(value: string | null | undefined): string {
  return (value ?? "").normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function propertyFingerprint(property: RentalProperty): string | null {
  const address = normalizedText(property.address);
  let location = normalizedText(property.postcode).replace(/\s/g, "");
  if (!location) location = normalizedText(property.borough ?? property.area);
  if (!address || !location || property.rentalType !== "entire-property") return null;
  const hasUnit = /\b(?:apartment|flat|unit) [a-z0-9]*\d[a-z0-9]*\b/.test(address);
  const hasStreetNumber = /^(?:\d+[a-z]? )/.test(address);
  if (!hasUnit && !(hasStreetNumber && property.propertyType === "House")) return null;
  const candidate = address.replace(/\blondon\b/g, "").replace(/\b(?:united kingdom|uk)\b/g, "")
    .replace(/\b([a-z]{1,2}\d[a-z\d]?) (\d[a-z]{2})\b/g, "").replace(/\s+/g, " ").trim();
  return [candidate, location, property.propertyType, property.bedrooms, property.monthlyRent].join("|");
}

function listingImages(value: unknown): string[] {
  const values: unknown[] = Array.isArray(value) ? value : stringList(value) ?? [];
  const urls = values.map((item) => httpUrl(record(item)?.url ?? item)).filter((item): item is string => item !== null);
  return [...new Set(urls)].slice(0, 30);
}

function normalizeProperty(input: unknown, fetchedAt: string, defaultSource: string): RentalProperty | null {
  const row = normalizedKeys(input);
  const operation = stringValue(pick(row, "operation", "listingoperation", "transactiontype"));
  const status = stringValue(pick(row, "status", "displaystatus", "listingstatus"))?.replace(/[_-]/g, " ");
  if (operation && /^(?:sale|sell|for sale|buy)$/i.test(operation)) return null;
  if (status && /^(?:let agreed|let|rented|unavailable|withdrawn|archived|sold(?: stc)?|under offer|removed|off market|inactive)$/i.test(status)) return null;
  const currency = stringValue(pick(row, "currency", "currencycode"));
  if (currency && !/^(?:GBP|£)$/i.test(currency)) return null;
  const monthlyRent = rentFrom(row);
  if (monthlyRent === null) return null;

  const source = stringValue(pick(row, "source", "provider", "portal")) ?? defaultSource;
  const address = stringValue(pick(row, "address", "fulladdress", "displayaddress", "streetaddress"));
  const postcode = postcodeFrom(stringValue(pick(row, "postcode", "postalcode", "outcode", "postcodearea"))) ?? postcodeFrom(address);
  const area = stringValue(pick(row, "area", "neighbourhood", "neighborhood", "locality", "town"));
  const type = stringValue(pick(row, "propertytype", "propertysubtype", "type")) ?? "Unknown";
  const title = stringValue(pick(row, "title", "name", "heading")) ?? address ?? (area ? `${type} in ${area}` : `${type} rental`);
  const rentalType = rentalTypeFrom(row, type, title);
  const propertyType = propertyTypeFrom(type, rentalType);
  const coordinates = normalizedKeys(pick(row, "location", "coordinates"));
  const latitude = proportionateCoordinate(pick(row, "latitude", "lat") ?? pick(coordinates, "latitude", "lat"), -90, 90);
  const longitude = proportionateCoordinate(pick(row, "longitude", "lng", "lon") ?? pick(coordinates, "longitude", "lng", "lon"), -180, 180);
  const validCoordinates = latitude !== null && longitude !== null;
  const precision = stringValue(pick(row, "locationprecision", "geocodingprecision"))?.toLowerCase();
  const locationPrecision = validCoordinates
    ? precision === "address" || precision === "postcode" || precision === "area" ? precision : "unknown"
    : "unknown";
  const amenities = stringList(pick(row, "amenities", "features", "keyfeatures"));
  const listingUrl = httpUrl(pick(row, "listingurl", "url", "propertyurl", "detailurl", "link"));
  const rawId = pick(row, "id", "listingid", "propertyid", "listingkey", "sourceid");
  const providedId = stringValue(rawId) ?? (typeof rawId === "number" && Number.isFinite(rawId) ? String(rawId) : null);
  const annualCouncilTax = nonnegative(pick(row, "annualcounciltax", "counciltaxannual", "counciltaxamountannual"));
  const rating = stringValue(pick(row, "epcrating", "epc", "energyrating"))?.toUpperCase() ?? null;
  const band = stringValue(pick(row, "counciltaxband", "taxband"))?.match(/\b([A-H])\b/i)?.[1].toUpperCase() ?? null;
  const authority = londonBorough(
    stringValue(pick(row, "borough", "localauthority", "admindistrict")),
    stringValue(pick(row, "localauthoritycode", "admindistrictcode", "ladcode")),
  );

  const property: RentalProperty = {
    id: "",
    title,
    description: stringValue(pick(row, "description", "propertydescription", "summary")),
    address,
    postcode,
    borough: authority.name,
    lsoa: stringValue(pick(row, "lsoa")),
    latitude: validCoordinates ? latitude : null,
    longitude: validCoordinates ? longitude : null,
    locationPrecision,
    area: area && positive(area) === null ? area : null,
    ward: stringValue(pick(row, "ward", "adminward")),
    wardCode: stringValue(pick(row, "wardcode", "adminwardcode")),
    msoa: stringValue(pick(row, "msoa")),
    lsoaCode: stringValue(pick(row, "lsoacode", "lsoa21code")),
    msoaCode: stringValue(pick(row, "msoacode", "msoa21code")),
    localAuthorityCode: authority.code,
    propertyType,
    rentalType,
    monthlyRent,
    bedrooms: nonnegative(pick(row, "bedrooms", "beds", "bedroomcount")),
    bathrooms: nonnegative(pick(row, "bathrooms", "baths", "bathroomcount")),
    floorAreaM2: floorAreaFrom(row),
    furnished: booleanValue(pick(row, "furnished", "furnishing", "furnishedstatus")),
    epcRating: rating && /^[A-G]$/.test(rating) ? rating : null,
    heatingType: stringValue(pick(row, "heatingtype", "heating", "heatingsystem")),
    amenities: [...new Set(amenities ?? [])],
    amenitiesKnown: booleanValue(pick(row, "amenitiesknown")) ?? amenities !== null,
    includedBills: includedBillsFrom(row),
    marketRent: positive(pick(row, "marketrent", "benchmarkrent")),
    marketBenchmarkSource: stringValue(pick(row, "marketbenchmarksource", "benchmarksource")),
    comparableCount: nonnegative(pick(row, "comparablecount")),
    councilTaxBand: band,
    annualCouncilTax,
    councilTaxSource: stringValue(pick(row, "counciltaxsource")) ?? (annualCouncilTax === null ? null : "Listing import"),
    councilTaxYear: stringValue(pick(row, "counciltaxyear", "counciltaxfinancialyear")),
    safety: { ...unknownSafety },
    imageUrls: listingImages(pick(row, "imageurls", "images", "photos", "imageurl")),
    listingUrl,
    source,
    fetchedAt: dateValue(pick(row, "fetchedat", "scrapedat", "collectedat")) ?? fetchedAt,
    listedAt: dateValue(pick(row, "listedat", "listingdate", "firstseen", "firstlistedat")),
    availableAt: dateValue(pick(row, "availableat", "availabilitydate", "letavailabledate")),
    isSynthetic: booleanValue(pick(row, "issynthetic", "synthetic")) === true,
  };

  const identity = providedId ? `${normalizedText(source)}:${providedId}`
    : listingUrl ?? propertyFingerprint(property) ?? JSON.stringify(Object.entries(row).sort(([left], [right]) => left.localeCompare(right)));
  property.id = `listing-${createHash("sha256").update(identity).digest("hex").slice(0, 24)}`;
  return property;
}

function uniqueUrl(value: string | null): string | null {
  if (!value) return null;
  const url = new URL(value);
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(?:utm_.+|gclid|fbclid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return `${url.hostname.replace(/^www\./, "")}${url.pathname.replace(/\/$/, "")}${url.search}`;
}

function deduplicate(properties: RentalProperty[]): RentalProperty[] {
  const known = new Set<string>();
  const result: RentalProperty[] = [];
  for (const property of properties) {
    const keys = [`id:${property.id}`];
    const url = uniqueUrl(property.listingUrl);
    const fingerprint = propertyFingerprint(property);
    if (url) keys.push(`url:${url}`);
    if (fingerprint) keys.push(`address:${fingerprint}`);
    const duplicate = keys.some((key) => known.has(key));
    for (const key of keys) known.add(key);
    if (!duplicate) result.push(property);
  }
  return result;
}

export function extractRows(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const body = record(value);
  const rows = body?.properties ?? body?.listings ?? body?.items ?? body?.results;
  if (Array.isArray(rows)) return rows;
  throw new ListingImportError("Provide a JSON array of listings or an object with a properties array.");
}

export function parseCsv(input: string): unknown[] {
  const source = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === '"' && quoted && source[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (char === '"' && (quoted || cell.length === 0)) {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      row.push(cell);
      if (row.some((part) => part.trim())) rows.push(row);
      if (rows.length > MAX_IMPORT_ROWS + 1) throw new ListingImportError(`Import up to ${MAX_IMPORT_ROWS.toLocaleString("en-GB")} listings at a time.`, 413);
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  if (quoted) throw new ListingImportError("The CSV has an unterminated quoted field.");
  if (row.length || cell) rows.push([...row, cell]);
  const [headers, ...data] = rows;
  if (!headers || headers.length < 2) throw new ListingImportError("Provide a CSV with a header row and listing columns.");
  return data.map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""])));
}

async function readStored(): Promise<PropertyDataset | null> {
  try {
    const content: unknown = JSON.parse(await readFile(/* turbopackIgnore: true */ listingsFile(), "utf8"));
    const stored = record(content);
    if (stored && Array.isArray(stored.properties) && (stored.mode === "live" || stored.mode === "imported") && typeof stored.updatedAt === "string") {
      return stored as unknown as PropertyDataset;
    }
    return null;
  } catch (error) {
    if (record(error)?.code === "ENOENT" || error instanceof SyntaxError) return null;
    throw error;
  }
}

export async function getListings(): Promise<PropertyDataset> {
  if (state.propertyData) {
    if (state.propertyData.expiresAt > Date.now()) return state.propertyData.dataset;
    clearPropertyData();
  }
  return await readStored().catch(() => null) ?? getDemoListings();
}

async function initializePostcodes(properties: RentalProperty[]): Promise<RentalProperty[]> {
  const pendingPostcodes = new Set<string>();
  for (const property of properties) {
    const postcode = property.postcode ? normalizePostcode(property.postcode) : null;
    if (property.isSynthetic || !postcode || (property.latitude !== null && property.borough)) continue;
    pendingPostcodes.add(postcode);
    if (pendingPostcodes.size === 12) break;
  }
  if (!pendingPostcodes.size) return properties;

  // Initial map coverage should not depend on waiting for every external lookup.
  const locations = new Map<string, GeocodedPostcode>();
  const lookups = Promise.allSettled([...pendingPostcodes].map(async (postcode) => {
    const location = await lookupPostcode(postcode);
    if (location) locations.set(postcode, location);
  }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((resolve) => { timer = setTimeout(resolve, 1_500); });
  await Promise.race([lookups, deadline]);
  clearTimeout(timer);

  return properties.map((property) => {
    const location = property.postcode ? locations.get(property.postcode) : null;
    if (!location) return property;
    const hasCoordinates = property.latitude !== null && property.longitude !== null;
    return {
      ...property,
      borough: property.borough ?? location.borough,
      ward: property.ward ?? location.ward,
      wardCode: property.wardCode ?? location.codes.admin_ward ?? null,
      lsoa: property.lsoa ?? location.lsoa,
      lsoaCode: property.lsoaCode ?? location.lsoaCode,
      msoa: property.msoa ?? location.msoa,
      msoaCode: property.msoaCode ?? location.msoaCode,
      localAuthorityCode: property.localAuthorityCode ?? location.localAuthorityCode,
      latitude: hasCoordinates ? property.latitude : location.latitude,
      longitude: hasCoordinates ? property.longitude : location.longitude,
      locationPrecision: hasCoordinates ? property.locationPrecision : "postcode",
    };
  });
}

async function prepareListings(rows: unknown[], fetchedAt: string, source: string) {
  const valid = rows.map((row) => normalizeProperty(row, fetchedAt, source))
    .filter((property): property is RentalProperty => property !== null);
  const fresh = deduplicate(await initializePostcodes(deduplicate(valid)));
  if (!fresh.length) throw new ListingImportError("No valid rentals found. Include a positive monthlyRent or weeklyRent for each available rental.", 422);
  return { fresh, rejected: rows.length - valid.length, duplicates: valid.length - fresh.length };
}

async function writeDataset(dataset: PropertyDataset) {
  const target = listingsFile();
  await mkdir(dirname(target), { recursive: true });
  const temporary = target + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, JSON.stringify(dataset), { mode: 0o600 });
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
  clearPropertyData();
}

export function saveImportedListings(rows: unknown[], mode: ImportMode = "imported", append = false) {
  if (rows.length > MAX_IMPORT_ROWS) throw new ListingImportError(`Import up to ${MAX_IMPORT_ROWS.toLocaleString("en-GB")} listings at a time.`, 413);
  return scheduleListingUpdate(async () => {
    const now = new Date().toISOString();
    const { fresh, rejected, duplicates } = await prepareListings(rows, now, mode === "live" ? "Apify dataset" : "Listing import");

    const prior = append ? await readStored() : null;
    const properties = prior ? deduplicate([...fresh, ...prior.properties]) : fresh;
    const updatedMode = mode === "live" && (!prior || prior.mode === "live") ? "live" : "imported";
    const dataset: PropertyDataset = { properties, mode: updatedMode, updatedAt: now };
    await writeDataset(dataset);

    return {
      count: properties.length,
      imported: fresh.length,
      rejected,
      duplicates,
      mode: updatedMode,
      updatedAt: now,
    };
  });
}

export function savePmiListings(rows: PmiRecord[], updatedAt = new Date().toISOString()) {
  return scheduleListingUpdate(async () => {
    const valid = rows.flatMap((row) => {
      const listing = normalizePmiListing(row);
      if (!listing) return [];
      const property = normalizeProperty(listing.fields, updatedAt, "Property Market Intel");
      return property ? [{ ...property, pmi: listing.details }] : [];
    });
    const properties = deduplicate(valid);
    if (!properties.length) throw new ListingImportError("PMI returned no usable active Greater London rentals.", 422);
    await writeDataset({ properties, mode: "live", provider: "pmi", updatedAt });
    return {
      count: properties.length,
      imported: properties.length,
      rejected: rows.length - valid.length,
      duplicates: valid.length - properties.length,
      mode: "live" as const,
      updatedAt,
    };
  });
}

export function getPmiRefreshStatus() {
  return state.pmiJob ?? { status: "idle" as const, requests: 0, rows: 0 };
}

export function startPmiRefresh() {
  if (state.pmiJob?.status === "running") return state.pmiJob;
  if (!process.env.PMI_API_KEY?.trim()) {
    throw new ListingImportError("Set PMI_API_KEY in .env.local and restart RentLens to load PMI listings.", 409);
  }

  const job: PmiJobStatus = { status: "running", requests: 0, rows: 0 };
  state.pmiJob = job;
  const rows: PmiRecord[] = [];

  void (async () => {
    let issue: string | undefined;
    try {
      const summary = await fetchLondonPmiPages((page, progress) => {
        rows.push(...page.listings);
        job.requests = progress.requests;
        job.rows = progress.rows;
        job.remainingCredits = progress.remainingCredits;
      });
      job.remainingCredits = summary.remainingCredits;
    } catch (error) {
      issue = error instanceof PmiError ? error.message : "The PMI refresh could not finish.";
    }
    try {
      if (issue && !rows.length) throw new ListingImportError(issue);
      const result = await savePmiListings(rows);
      Object.assign(job, { status: "complete", count: result.count, error: issue });
    } catch (error) {
      Object.assign(job, {
        status: "failed",
        error: error instanceof ListingImportError ? error.message : "RentLens could not save the PMI listing snapshot.",
      });
    }
  })();

  return job;
}

export function refreshPropertyDataListings(): Promise<PropertyDataRefresh> {
  if (state.propertyDataRefresh) return state.propertyDataRefresh;
  const refresh = scheduleListingUpdate(async (): Promise<PropertyDataRefresh> => {
    if (process.env.PROPERTYDATA_API_KEY?.trim() && state.lastPropertyDataRequest !== undefined &&
      Date.now() - state.lastPropertyDataRequest < 30_000) {
      throw new ListingImportError("Wait 30 seconds between PropertyData refreshes.", 429);
    }

    let response: Awaited<ReturnType<typeof fetchPropertyDataListings>>;
    try {
      if (process.env.PROPERTYDATA_API_KEY?.trim()) state.lastPropertyDataRequest = Date.now();
      response = await fetchPropertyDataListings();
    } catch (error) {
      if (error instanceof PropertyDataError) throw new ListingImportError(error.message, error.status);
      throw error;
    }

    const updatedAt = new Date().toISOString();
    const { fresh, rejected, duplicates } = await prepareListings(response.rows, updatedAt, "PropertyData");
    const expiresAt = Date.now() + propertyDataLifetime;
    const dataset: PropertyDataset = {
      properties: fresh, mode: "live", provider: "propertydata", updatedAt,
      expiresAt: new Date(expiresAt).toISOString(),
    };

    clearPropertyData();
    const timer = setTimeout(clearPropertyData, propertyDataLifetime);
    timer.unref();
    state.propertyData = { dataset, expiresAt, timer };

    return {
      count: fresh.length, imported: fresh.length, rejected, duplicates, mode: "live", updatedAt,
      skippedAreas: response.skippedAreas,
    };
  });
  state.propertyDataRefresh = refresh.finally(() => { delete state.propertyDataRefresh; });
  return state.propertyDataRefresh;
}

export async function refreshApifyListings() {
  const token = process.env.APIFY_API_TOKEN?.trim();
  const id = process.env.APIFY_DATASET_ID?.trim();
  if (!token || !id) throw new ListingImportError("Set APIFY_API_TOKEN and APIFY_DATASET_ID for an existing dataset you have permission to use.", 409);

  const endpoint = new URL(`https://api.apify.com/v2/datasets/${encodeURIComponent(id)}/items`);
  endpoint.search = new URLSearchParams({ format: "json", clean: "true", limit: "500", desc: "true" }).toString();
  let payload: unknown;
  try {
    const response = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
      redirect: "error",
    });
    if (!response.ok) throw new ListingImportError(`Apify dataset request failed with HTTP ${response.status}.`, 502);
    payload = await response.json();
  } catch (error) {
    if (error instanceof ListingImportError) throw error;
    throw new ListingImportError("The Apify dataset request failed or timed out. The current listings are still available.", 502);
  }
  return saveImportedListings(extractRows(payload), "live");
}
