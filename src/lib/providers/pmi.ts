const endpoint = "https://api.propertymarketintel.com/v1";
export const PMI_PAGE_SIZE = 50;
const fallbackRequestsPerWindow = 2;
const frameMs = 10_200;

export type PmiRecord = Record<string, unknown>;

export interface PmiPage {
  as_of?: string;
  count: number;
  listings: PmiRecord[];
  location?: string;
  page: number;
  total_count: number;
  total_pages: number;
}

interface PmiAccount {
  credits_remaining: number;
  rate_limit_per_10s: number;
}

export interface PmiProgress {
  requests: number;
  rows: number;
  remainingCredits: number;
  lastCheckedAt?: string;
}

export class PmiError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
  }
}

const bounds = { west: -0.512, east: 0.336, south: 51.285, north: 51.694 };

function areasOfLondon() {
  const columns = 3;
  const rows = 3;
  const width = (bounds.east - bounds.west) / columns;
  const height = (bounds.north - bounds.south) / rows;
  return Array.from({ length: columns * rows }, (_, index) => {
    const minLng = bounds.west + (index % columns) * width;
    const minLat = bounds.south + Math.floor(index / columns) * height;
    const maxLng = minLng + width;
    const maxLat = minLat + height;
    const polygon = [[minLng, minLat], [maxLng, minLat], [maxLng, maxLat], [minLng, maxLat], [minLng, minLat]]
      .map(([lng, lat]) => `${lng.toFixed(6)},${lat.toFixed(6)}`).join(" ");
    return { polygon, page: 1, totalPages: Infinity };
  });
}

const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

function pageOf(payload: unknown, requestedPage: number): PmiPage | null {
  if (!payload || typeof payload !== "object") return null;
  const result = payload as Partial<PmiPage>;
  if (!Array.isArray(result.listings) || result.page !== requestedPage ||
    !Number.isInteger(result.total_pages) || typeof result.total_pages !== "number" ||
    result.total_pages < 0 || result.listings.length > PMI_PAGE_SIZE) return null;
  return {
    ...result,
    listings: result.listings.filter((row) => row && typeof row === "object" && !Array.isArray(row)),
  } as PmiPage;
}

function withinBalance(balance: number, header: string | null): number {
  if (header === null) return Math.max(0, balance - 1);
  const parsed = Number(header);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : Math.max(0, balance - 1);
}

function creditLimit() {
  const setting = process.env.PMI_MAX_CREDITS?.trim();
  const budget = setting ? Number(setting) : 100;
  if (!Number.isInteger(budget) || budget < 1 || budget > 100) {
    throw new PmiError("Set PMI_MAX_CREDITS to an integer from 1 to 100.", 400);
  }
  return budget;
}

export async function fetchLondonPmiPages(
  onPage: (page: PmiPage, progress: PmiProgress) => Promise<void> | void,
): Promise<PmiProgress> {
  const key = process.env.PMI_API_KEY?.trim();
  if (!key) throw new PmiError("Set PMI_API_KEY in .env.local and restart RentLens to load PMI listings.", 409);

  const budget = creditLimit();
  const headers = { Authorization: `Bearer ${key}`, Accept: "application/json" };
  let lastRequestAt = 0;
  let requestSpacing = frameMs / fallbackRequestsPerWindow;
  const request = async (url: string) => {
    for (let attempt = 0; ; attempt++) {
      await wait(Math.max(0, lastRequestAt + requestSpacing - Date.now()));
      lastRequestAt = Date.now();
      let response: Response;
      try {
        response = await fetch(url, {
          headers, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20_000),
        });
      } catch {
        throw new PmiError("PMI could not be reached. Pages already loaded are available.");
      }
      if (response.status !== 429 || attempt === 2) return response;
      const retryAfter = Number(response.headers.get("retry-after"));
      await response.body?.cancel().catch(() => undefined);
      await wait(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(60, retryAfter) * 1_000 : frameMs);
    }
  };

  const accountResponse = await request(`${endpoint}/account`);
  if (!accountResponse.ok) {
    throw new PmiError(accountResponse.status === 401 || accountResponse.status === 403
      ? "PMI rejected the API key. Check PMI_API_KEY in .env.local."
      : `PMI account information is unavailable (HTTP ${accountResponse.status}).`);
  }
  const account = await accountResponse.json().catch(() => null) as PmiAccount | null;
  if (!account || !Number.isInteger(account.credits_remaining) || account.credits_remaining < 0) {
    throw new PmiError("PMI did not return a usable credit balance.");
  }
  if (!account.credits_remaining) throw new PmiError("The PMI account has no listing credits remaining.", 402);

  const rate = Number.isInteger(account.rate_limit_per_10s) ? account.rate_limit_per_10s : fallbackRequestsPerWindow;
  requestSpacing = Math.max(500, Math.ceil(frameMs / Math.max(1, rate)));
  const progress: PmiProgress = { requests: 0, rows: 0, remainingCredits: account.credits_remaining };
  const areas = areasOfLondon();

  while (progress.requests < budget && progress.remainingCredits > 0) {
    let readAnArea = false;
    for (const area of areas) {
      if (area.page > area.totalPages) continue;
      if (progress.requests >= budget || progress.remainingCredits <= 0) return progress;
      readAnArea = true;
      const params = new URLSearchParams({
        type: "rent", polygon: area.polygon, page: String(area.page), per_page: String(PMI_PAGE_SIZE), sort: "date_desc",
      });
      const response = await request(`${endpoint}/listings?${params}`);
      if (response.status === 402) return { ...progress, remainingCredits: 0 };
      if (response.status === 404) {
        area.totalPages = 0;
        continue;
      }
      if (!response.ok) {
        throw new PmiError(`PMI listing search returned HTTP ${response.status}. Pages already loaded are available.`);
      }

      progress.requests++;
      progress.remainingCredits = withinBalance(progress.remainingCredits, response.headers.get("x-credits-remaining"));
      const result = pageOf(await response.json().catch(() => null), area.page);
      if (!result) throw new PmiError("PMI returned an unrecognized listing page. Pages already loaded are available.");
      progress.rows += result.listings.length;
      progress.lastCheckedAt = result.as_of;
      area.totalPages = result.listings.length ? result.total_pages : 0;
      area.page++;
      await onPage(result, { ...progress });
    }
    if (!readAnArea) break;
  }
  return progress;
}
