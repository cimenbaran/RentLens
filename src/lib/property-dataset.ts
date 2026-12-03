import { getListings } from "./listings";
import { withBoroughSafety } from "./providers/enrichment";

export async function getPropertyDataset() {
  const dataset = await getListings();
  return {
    ...dataset,
    properties: dataset.properties.map(withBoroughSafety),
  };
}
