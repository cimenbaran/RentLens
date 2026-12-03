import { readFileSync } from "node:fs";
import { join } from "node:path";

type Point = [longitude: number, latitude: number];
type Ring = Point[];

interface Borough {
  name: string;
  code: string;
}

interface BoroughPolygon extends Borough {
  rings: Ring[];
  west: number;
  east: number;
  south: number;
  north: number;
}

const boundaryEpsilon = 1e-10;
let boroughPolygons: BoroughPolygon[] | undefined;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function isPoint(value: unknown): value is Point {
  return Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
}

function isRing(value: unknown): value is Ring {
  if (!Array.isArray(value) || value.length < 4 || !value.every(isPoint)) return false;
  const first = value[0];
  const last = value[value.length - 1];
  return first[0] === last[0] && first[1] === last[1];
}

function readBoroughPolygons(): BoroughPolygon[] {
  const path = join(process.cwd(), "public", "london-boroughs.geojson");
  const dataset = record(JSON.parse(readFileSync(path, "utf8")));
  if (dataset?.type !== "FeatureCollection" || !Array.isArray(dataset.features)) {
    throw new Error("Invalid London borough boundary collection.");
  }

  return dataset.features.flatMap((item: unknown) => {
    const feature = record(item);
    const properties = record(feature?.properties);
    const geometry = record(feature?.geometry);
    const name = properties?.name;
    const code = properties?.gss_code;
    if (feature?.type !== "Feature" || typeof name !== "string" || !name.trim() ||
      typeof code !== "string" || !/^E090000(?:0[1-9]|[12]\d|3[0-3])$/.test(code) ||
      !Array.isArray(geometry?.coordinates)) {
      throw new Error("Invalid London borough boundary feature.");
    }

    const polygons = geometry.type === "Polygon" ? [geometry.coordinates]
      : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
    if (!polygons.length) throw new Error("Missing London borough polygon.");

    return polygons.map((rings: unknown): BoroughPolygon => {
      if (!Array.isArray(rings) || !rings.length || !rings.every(isRing)) {
        throw new Error("Invalid London borough boundary ring.");
      }
      const longitudes = rings[0].map(([longitude]) => longitude);
      const latitudes = rings[0].map(([, latitude]) => latitude);
      return {
        name,
        code,
        rings,
        west: Math.min(...longitudes),
        east: Math.max(...longitudes),
        south: Math.min(...latitudes),
        north: Math.max(...latitudes),
      };
    });
  });
}

function ringContains(ring: Ring, latitude: number, longitude: number): boolean {
  let inside = false;
  for (let index = 1; index < ring.length; index++) {
    const [startLongitude, startLatitude] = ring[index - 1];
    const [endLongitude, endLatitude] = ring[index];
    const longitudeDelta = endLongitude - startLongitude;
    const latitudeDelta = endLatitude - startLatitude;
    const crossProduct = (longitude - startLongitude) * latitudeDelta - (latitude - startLatitude) * longitudeDelta;
    if (Math.abs(crossProduct) <= boundaryEpsilon * Math.hypot(longitudeDelta, latitudeDelta) &&
      longitude >= Math.min(startLongitude, endLongitude) - boundaryEpsilon &&
      longitude <= Math.max(startLongitude, endLongitude) + boundaryEpsilon &&
      latitude >= Math.min(startLatitude, endLatitude) - boundaryEpsilon &&
      latitude <= Math.max(startLatitude, endLatitude) + boundaryEpsilon) {
      return true;
    }
    if ((startLatitude > latitude) !== (endLatitude > latitude)) {
      const crossing = startLongitude + longitudeDelta * (latitude - startLatitude) / latitudeDelta;
      if (longitude < crossing) inside = !inside;
    }
  }
  return inside;
}

export function findLondonBorough(latitude: number, longitude: number): Borough | null {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  boroughPolygons ??= readBoroughPolygons();
  let result: Borough | null = null;
  for (const { name, code, west, east, south, north, rings } of boroughPolygons) {
    if (longitude < west || longitude > east || latitude < south || latitude > north) continue;
    const [outline, ...holes] = rings;
    if (!ringContains(outline, latitude, longitude) || holes.some((hole) => ringContains(hole, latitude, longitude))) continue;
    // A point on a generalised shared edge needs another source to identify its borough.
    if (result && result.code !== code) return null;
    result = { name, code };
  }
  return result;
}
