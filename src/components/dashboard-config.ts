export const staticPreview = process.env.NEXT_PUBLIC_RENTLENS_STATIC === "1";
export const publicSnapshot = staticPreview && process.env.NEXT_PUBLIC_RENTLENS_PAGES_SNAPSHOT === "1";

const basePath = process.env.NEXT_PUBLIC_RENTLENS_BASE_PATH ?? "";

export function dashboardPath(path: `/${string}`) {
  return `${basePath.replace(/\/+$/, "")}${path}`;
}

export const publicSnapshotPath = dashboardPath("/listing-snapshot.json");
