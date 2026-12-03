import { getListings } from "../../../lib/listings";
import { enrichProperty } from "../../../lib/providers/enrichment";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
    return Response.json({ error: "Submit enrichment requests from RentLens." }, { status: 403 });
  }

  const payload = await request.json().catch(() => null);
  if (typeof payload?.id !== "string" || !payload.id.trim() || payload.id.length > 160) {
    return Response.json({ error: "A property ID is required." }, { status: 400 });
  }

  const { properties } = await getListings();
  const property = properties.find(({ id }) => id === payload.id);
  if (!property) return Response.json({ error: "Property unavailable." }, { status: 404 });

  return Response.json({ property: await enrichProperty(property, payload.exactCouncilTax === true) });
}
