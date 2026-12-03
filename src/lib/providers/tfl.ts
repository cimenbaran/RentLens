import {
  distanceCommute,
  knownDestination,
  type ResolvedDestination,
  unavailableCommute,
  validCoordinates,
} from "../commute-estimate";
import type { CommuteData, CommuteOrigin } from "../types";
import { cached, DAY, providerJson } from "./http-cache";
import { lookupPostcode, normalizePostcode } from "./postcodes";

interface TfLStopMatches {
  matches?: Array<{ id?: string; name?: string; lat?: number; lon?: number }>;
}

interface Nomination {
  lat?: string;
  lon?: string;
  name?: string;
  display_name?: string;
}

interface TfLLeg {
  mode?: { id?: string; name?: string };
  distance?: number;
  departurePoint?: { commonName?: string; name?: string };
}

interface TfLItinerary {
  journeys?: Array<{ duration?: number; legs?: TfLLeg[] }>;
}

const TFL_API = "https://api.tfl.gov.uk";
const TFL_MODES = "national-rail,tube,overground,elizabeth-line,dlr,tram";
const APP_NAME = "RentLens/0.1 (local London rental commute planner)";

type Destination = { label: string; plannerInput: string; location: ResolvedDestination | null };

function normalizeStationName(input: string): string {
  return input.toLowerCase()
    .replace(/\b(railway|rail|tube|overground|underground|station|dlr|elizabeth line|international)\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

async function findTfLStation(input: string, appKey: string): Promise<Destination | null> {
  return cached("tfl-station", input.toLowerCase(), 21 * DAY, async () => {
    const url = new URL(`/StopPoint/Search/${encodeURIComponent(input)}`, TFL_API);
    url.search = new URLSearchParams({ app_key: appKey, modes: TFL_MODES }).toString();
    const result = await providerJson<TfLStopMatches>("tfl", url, { concurrency: 3, spacingMs: 120 });
    const match = Array.isArray(result?.matches)
      ? result.matches.find(({ name }) => name && normalizeStationName(name) === normalizeStationName(input))
      : null;
    if (!match?.name || !match.id) return null;

    const location = { latitude: match.lat, longitude: match.lon };
    return {
      label: match.name,
      plannerInput: match.id,
      location: validCoordinates(location)
        ? { ...location, label: match.name, geocoder: "Transport for London station search" }
        : null,
    };
  });
}

async function geocodeDestination(input: string): Promise<ResolvedDestination | null> {
  // Only invoked by a submitted destination search, never by autocomplete or listing ingestion.
  const configured = process.env.NOMINATIM_BASE_URL?.trim() || "https://nominatim.openstreetmap.org";
  return cached("destination-geocode", `${configured}:${input.toLowerCase()}`, 30 * DAY, async () => {
    try {
      const url = new URL("search", configured.endsWith("/") ? configured : `${configured}/`);
      url.search = new URLSearchParams({
        q: input,
        format: "jsonv2",
        limit: "1",
        countrycodes: "gb",
        viewbox: "-0.56,51.73,0.34,51.25",
        bounded: "1",
      }).toString();
      const response = await providerJson<Nomination[]>("nominatim", url, {
        concurrency: 1,
        spacingMs: 1100,
        timeoutMs: 4200,
        headers: { "User-Agent": APP_NAME, "Accept-Language": "en-GB" },
      });
      const first = Array.isArray(response) ? response[0] : null;
      if (typeof first?.lat !== "string" || typeof first.lon !== "string" || !first.lat || !first.lon) return null;
      const position = { latitude: Number(first.lat), longitude: Number(first.lon) };
      if (!validCoordinates(position)) return null;

      const place = first.display_name?.split(", ").slice(0, 3).join(", ");
      return { ...position, label: place || first.name || input, geocoder: "© OpenStreetMap contributors" };
    } catch {
      return null;
    }
  }, 15 * 60 * 1000);
}

export async function resolveDestination(input: string): Promise<Destination> {
  const known = knownDestination(input);
  if (known) return { label: known.label, plannerInput: coordinateInput(known), location: known };

  const postcode = normalizePostcode(input) ?? embeddedPostcode(input);
  if (postcode) {
    const location = await lookupPostcode(postcode);
    if (location) {
      const label = input === postcode ? location.postcode : input;
      return {
        label,
        plannerInput: postcode,
        location: { ...location, label, geocoder: "Postcodes.io" },
      };
    }
  }

  const appKey = process.env.TFL_APP_KEY?.trim();
  if (appKey) {
    const station = await findTfLStation(input, appKey);
    if (station) return station;
  }

  const place = await geocodeDestination(input);
  return place
    ? { label: place.label, plannerInput: coordinateInput(place), location: place }
    : { label: input, plannerInput: input, location: null };
}

function embeddedPostcode(input: string): string | null {
  const match = input.match(/\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b/i);
  return match ? normalizePostcode(match[0]) : null;
}

function coordinateInput(position: { latitude: number; longitude: number }): string {
  return `${position.latitude.toFixed(5)},${position.longitude.toFixed(5)}`;
}

function nextMorningTravel(now = new Date()): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(now);
  const extract = (field: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === field)?.value);
  const day = new Date(Date.UTC(extract("year"), extract("month") - 1, extract("day")));
  if (extract("hour") * 60 + extract("minute") >= 8 * 60 + 30) day.setUTCDate(day.getUTCDate() + 1);
  while ([0, 6].includes(day.getUTCDay())) day.setUTCDate(day.getUTCDate() + 1);
  const date = day.toISOString().slice(0, 10);
  return { date, time: "0830" };
}

function travelMode(leg: TfLLeg): string {
  return leg.mode?.id ?? leg.mode?.name?.toLowerCase() ?? "";
}

function normalizeItinerary(response: TfLItinerary | null, destination: string, date: string): CommuteData | null {
  if (!Array.isArray(response?.journeys)) return null;
  const candidate = response.journeys
    .filter((journey): journey is { duration: number; legs?: TfLLeg[] } =>
      typeof journey.duration === "number" && Number.isFinite(journey.duration) && journey.duration >= 0,
    ).sort((a, b) => a.duration - b.duration)[0];
  if (!candidate) return null;
  const legs = Array.isArray(candidate.legs) ? candidate.legs : [];
  const nonTransit = ["", "walking", "walk", "interchange", "transfer"];
  const firstRide = legs.findIndex((leg) => !nonTransit.includes(travelMode(leg)));
  const accessLegs = firstRide >= 0 ? legs.slice(0, firstRide) : [];
  const boardingPoint = firstRide >= 0 ? legs[firstRide].departurePoint : undefined;
  const walkingDistanceM = firstRide >= 0 && accessLegs.every(({ distance }) => typeof distance === "number")
    ? Math.round(accessLegs.reduce((total, { distance }) => total + distance!, 0))
    : null;

  return {
    minutes: candidate.duration,
    source: "Transport for London Journey Planner",
    method: "tfl",
    confidence: "high",
    destination,
    station: boardingPoint?.commonName ?? boardingPoint?.name ?? null,
    walkingDistanceM,
    changes: legs.length ? Math.max(legs.filter((leg) => !nonTransit.includes(travelMode(leg))).length - 1, 0) : null,
    modes: [...new Set(legs.map(travelMode).filter((mode) => mode && mode !== "interchange" && mode !== "transfer"))],
    dataDate: date,
    notes: "Fastest result returned for 08:30 London time. Boarding point and walk distance refer to that planned route.",
  };
}

async function planWithTfL(
  origin: string,
  destination: Destination,
  appKey: string,
): Promise<CommuteData | null> {
  const schedule = nextMorningTravel();
  return cached(
    "tfl-journey",
    `${origin}:${destination.plannerInput}:${schedule.date}:${schedule.time}`,
    12 * 60 * 60 * 1000,
    async () => {
      const path = `/Journey/JourneyResults/${encodeURIComponent(origin)}/to/${encodeURIComponent(destination.plannerInput)}`;
      const url = new URL(path, TFL_API);
      url.search = new URLSearchParams({
        app_key: appKey,
        date: schedule.date.replace(/-/g, ""),
        time: schedule.time,
        timeIs: "Departing",
        journeyPreference: "LeastTime",
        calcOneDirection: "true",
      }).toString();
      const result = await providerJson<TfLItinerary>("tfl", url, { concurrency: 3, spacingMs: 120, timeoutMs: 5600 });
      return normalizeItinerary(result, destination.label, schedule.date);
    },
  );
}

export async function findCommute(origin: CommuteOrigin, destination: Destination): Promise<CommuteData> {
  const postcode = origin.postcode ? normalizePostcode(origin.postcode) : null;
  let position = validCoordinates(origin) ? origin : null;
  const exactOrigin = origin.locationPrecision === "address" && position;
  const from = (exactOrigin ? coordinateInput(exactOrigin) : postcode)
    ?? (position ? coordinateInput(position) : null);

  const appKey = process.env.TFL_APP_KEY?.trim();
  if (appKey && from) {
    const planned = await planWithTfL(from, destination, appKey);
    if (planned) {
      if (!exactOrigin) {
        return { ...planned, confidence: "medium", notes: `${planned.notes} Origin is approximate.` };
      }
      return { ...planned, destination: destination.label };
    }
  }

  if (!position && postcode) {
    const geocoded = await lookupPostcode(postcode);
    if (geocoded) position = { ...origin, latitude: geocoded.latitude, longitude: geocoded.longitude };
  }

  return position && destination.location
    ? distanceCommute(position, destination.location)
    : unavailableCommute(destination.label);
}
