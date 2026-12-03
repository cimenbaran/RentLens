import type { CommuteData, CommuteOrigin } from "./types";

export const DEFAULT_DESTINATION = "UCL Main Campus, Bloomsbury";

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface ResolvedDestination extends Coordinates {
  label: string;
  geocoder?: string;
}

const presets: Array<ResolvedDestination & { aliases: string[] }> = [
  {
    label: DEFAULT_DESTINATION,
    latitude: 51.523571,
    longitude: -0.132398,
    aliases: ["ucl", "ucl main campus", "ucl bloomsbury", "university college london", "bloomsbury", "wc1e6bt"],
  },
  {
    label: "Imperial College London, South Kensington",
    latitude: 51.499334,
    longitude: -0.179178,
    aliases: ["imperial", "imperial college london", "imperial south kensington", "sw72az"],
  },
  {
    label: "King’s College London, Strand",
    latitude: 51.511613,
    longitude: -0.116228,
    aliases: ["kcl", "king's college london", "kings college london", "kcl strand", "wc2r2ls"],
  },
  {
    label: "Canary Wharf",
    latitude: 51.504938,
    longitude: -0.019496,
    aliases: ["canary wharf station", "e145ab"],
  },
  {
    label: "London Bridge",
    latitude: 51.504676,
    longitude: -0.08598,
    aliases: ["london bridge station", "se19sp"],
  },
];

export const COMMUTE_DESTINATIONS = presets.map(({ label }) => label);

function normalizeDestination(value: string): string {
  return value.toLowerCase().trim().replace(/[’']/g, "").replace(/[\s,]+/g, "");
}

export function knownDestination(input: string): ResolvedDestination | null {
  const normalized = normalizeDestination(input);
  const result = presets.find(({ label, aliases }) =>
    [label, ...aliases].some((alias) => normalizeDestination(alias) === normalized),
  );

  if (!result) return null;
  const { latitude, longitude, label } = result;
  return { latitude, longitude, label, geocoder: "Postcodes.io" };
}

export function validCoordinates(location: { latitude: unknown; longitude: unknown }): location is Coordinates {
  return typeof location.latitude === "number" && Number.isFinite(location.latitude)
    && typeof location.longitude === "number" && Number.isFinite(location.longitude)
    && Math.abs(location.latitude) <= 90 && Math.abs(location.longitude) <= 180;
}

export function straightLineDistanceKm(a: Coordinates, b: Coordinates): number {
  const radians = (value: number) => value * Math.PI / 180;
  const latitude = radians(b.latitude - a.latitude);
  const longitude = radians(b.longitude - a.longitude);
  const distance = Math.sin(latitude / 2) ** 2
    + Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(longitude / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(distance, 1)));
}

export function distanceCommute(origin: Coordinates, destination: ResolvedDestination): CommuteData {
  const km = straightLineDistanceKm(origin, destination);
  // The transit heuristic uses a 12-minute access/wait allowance and 19 km/h net progress.
  // For short trips, walking at 4.8 km/h with a 20% route detour can be faster.
  const minutes = Math.max(1, Math.round(Math.min((km * 1.2 / 4.8) * 60, 12 + (km / 19) * 60)));
  const source = destination.geocoder
    ? `RentLens distance model · ${destination.geocoder}`
    : "RentLens distance model";
  return {
    minutes,
    method: "distance",
    confidence: "low",
    source,
    destination: destination.label,
    distanceKm: Math.round(km * 10) / 10,
    notes: "Straight-line distance with typical walking or transit speeds and an access allowance. Route, transfers and disruptions are unknown.",
  };
}

export function unavailableCommute(destination: string): CommuteData {
  return {
    minutes: null,
    method: "unavailable",
    confidence: "unavailable",
    source: "Unavailable",
    destination,
    notes: "The origin or destination could not be located, or a journey estimate was unavailable.",
  };
}

export function estimateCommute(origin: CommuteOrigin, destination: string): CommuteData {
  const resolved = knownDestination(destination);
  if (!resolved || !validCoordinates(origin)) return unavailableCommute(destination);
  return distanceCommute(origin, resolved);
}
