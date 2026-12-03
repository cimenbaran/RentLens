import { getPropertyDataset } from "@/lib/property-dataset";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(await getPropertyDataset());
  } catch {
    return Response.json({ error: "RentLens could not read the local listing dataset." }, { status: 500 });
  }
}
