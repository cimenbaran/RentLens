import { rankProperties } from "@/lib/ranking";
import { getPropertyDataset } from "@/lib/property-dataset";
import { parsePreferences } from "@/lib/preferences";
import { distanceCommute, knownDestination, validCoordinates } from "@/lib/commute-estimate";
import { resolveDestination } from "@/lib/providers/tfl";
import type { Commutes } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
    return Response.json({ error: "Submit ranking requests from RentLens." }, { status: 403 });
  }
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "Send a JSON preferences object." }, { status: 400 });
  }
  const preferences = parsePreferences(payload);
  if (!preferences) return Response.json({ error: "Send a JSON preferences object." }, { status: 400 });
  try {
    const dataset = await getPropertyDataset();
    const commutes: Commutes = Object.create(null);
    if (!knownDestination(preferences.destination)) {
      const { location } = await resolveDestination(preferences.destination);
      if (location) {
        for (const property of dataset.properties) {
          if (validCoordinates(property)) commutes[property.id] = distanceCommute(property, location);
        }
      }
    }
    const results = rankProperties(dataset.properties, preferences, commutes);
    return Response.json({ results, total: results.length, mode: dataset.mode, updatedAt: dataset.updatedAt });
  } catch {
    return Response.json({ error: "RentLens could not rank the local listing dataset." }, { status: 500 });
  }
}
