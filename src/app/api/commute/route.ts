import type { CommuteOrigin } from "../../../lib/types";
import { findCommute, resolveDestination } from "../../../lib/providers/tfl";

export const runtime = "nodejs";

function parseOrigin(input: unknown): CommuteOrigin | null {
  if (!input || typeof input !== "object" || !("id" in input)
    || typeof input.id !== "string" || !input.id.trim() || input.id.length > 160) return null;
  const property = input as Partial<CommuteOrigin>;
  const precision = property.locationPrecision;
  return {
    id: input.id,
    postcode: typeof property.postcode === "string" && property.postcode.length <= 10 ? property.postcode : null,
    latitude: typeof property.latitude === "number" ? property.latitude : null,
    longitude: typeof property.longitude === "number" ? property.longitude : null,
    locationPrecision: precision === "postcode" || precision === "area" || precision === "address" ? precision : "unknown",
  };
}

export async function POST(request: Request) {
  if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
    return Response.json({ error: "Submit commute requests from RentLens." }, { status: 403 });
  }

  const payload = await request.json().catch(() => null);
  if (typeof payload?.destination !== "string" || !payload.destination.trim() || payload.destination.length > 160
    || !Array.isArray(payload.properties) || payload.properties.length === 0 || payload.properties.length > 24) {
    return Response.json({ error: "Enter a destination and send 1–24 properties per request." }, { status: 400 });
  }

  const origins = payload.properties.map(parseOrigin) as Array<CommuteOrigin | null>;
  if (origins.some((origin) => origin === null)) {
    return Response.json({ error: "Every property needs an ID." }, { status: 400 });
  }

  const destinationInput = payload.destination.trim();
  const destination = await resolveDestination(destinationInput);
  const entries = await Promise.all((origins as CommuteOrigin[]).map(async (origin) =>
    [origin.id, await findCommute(origin, destination)] as const,
  ));
  return Response.json({ commutes: Object.fromEntries(entries), destination: destinationInput });
}
