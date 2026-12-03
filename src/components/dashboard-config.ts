export const staticPreview = process.env.NEXT_PUBLIC_RENTLENS_STATIC === "1";

const basePath = process.env.NEXT_PUBLIC_RENTLENS_BASE_PATH ?? "";

export function dashboardPath(path: `/${string}`) {
  return `${basePath.replace(/\/+$/, "")}${path}`;
}
