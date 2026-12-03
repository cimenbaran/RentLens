import {
  extractRows,
  getPmiRefreshStatus,
  ListingImportError,
  MAX_IMPORT_BYTES,
  parseCsv,
  refreshApifyListings,
  refreshPropertyDataListings,
  saveImportedListings,
  startPmiRefresh,
} from "../../../lib/listings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  if (new URL(request.url).searchParams.get("provider") === "pmi") {
    return Response.json(getPmiRefreshStatus(), { headers: { "Cache-Control": "no-store" } });
  }
  return Response.json({ error: "Choose a supported provider." }, { status: 400 });
}

const sizeMessage = "Upload a CSV or JSON file smaller than 8 MB.";

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new ListingImportError("The upload is not valid JSON.");
  }
}

async function readBoundedBody(request: Request, limit: number): Promise<ArrayBuffer> {
  if (Number(request.headers.get("content-length")) > limit) throw new ListingImportError(sizeMessage, 413);
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    try {
      let chunk = await reader.read();
      while (!chunk.done) {
        size += chunk.value.byteLength;
        if (size > limit) {
          void reader.cancel().catch(() => undefined);
          throw new ListingImportError(sizeMessage, 413);
        }
        chunks.push(chunk.value);
        chunk = await reader.read();
      }
    } finally {
      reader.releaseLock();
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

function permitsImport(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return request.headers.get("sec-fetch-site") !== "cross-site";
  try {
    const browser = new URL(origin);
    const server = new URL(request.url);
    return browser.protocol === server.protocol && browser.host === (request.headers.get("host") ?? server.host);
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  try {
    if (!permitsImport(request)) throw new ListingImportError("Import files from the RentLens dashboard or local command line.", 403);
    const contentType = request.headers.get("content-type") ?? "";

    if (contentType.includes("multipart/form-data")) {
      const input = await readBoundedBody(request, MAX_IMPORT_BYTES + 16_384);
      const form = await new Response(input, { headers: { "Content-Type": contentType } }).formData().catch(() => null);
      const file = form?.get("file");
      if (!file || typeof file === "string") throw new ListingImportError("Choose a CSV or JSON file to upload.");
      if (file.size > MAX_IMPORT_BYTES) throw new ListingImportError(sizeMessage, 413);
      const text = await file.text();
      const isJson = file.name.toLowerCase().endsWith(".json") || file.type === "application/json";
      const rows = isJson ? extractRows(parseJson(text)) : parseCsv(text);
      const result = await saveImportedListings(rows, "imported", form?.get("mode") === "append");
      return Response.json(result);
    }

    const input = await readBoundedBody(request, MAX_IMPORT_BYTES);
    const text = new TextDecoder().decode(input);
    if (contentType.includes("application/json") || /^[\s\uFEFF]*[\[{]/.test(text)) {
      const body = parseJson(text);
      const options = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
      if (options.action === "refresh" || options.refresh === true) {
        if (options.provider === "pmi") return Response.json(startPmiRefresh(), { status: 202 });
        if (options.provider === "propertydata") return Response.json(await refreshPropertyDataListings());
        if (options.provider !== undefined && options.provider !== "apify") {
          throw new ListingImportError("Choose pmi, propertydata or apify as the listing provider.");
        }
        return Response.json(await refreshApifyListings());
      }
      return Response.json(await saveImportedListings(extractRows(body), "imported", options.mode === "append"));
    }

    if (!text.trim() && new URL(request.url).searchParams.get("action") === "refresh") {
      return Response.json(await refreshApifyListings());
    }
    return Response.json(await saveImportedListings(parseCsv(text)));
  } catch (error) {
    if (error instanceof ListingImportError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: "The listings could not be saved. The previous dataset is still available." }, { status: 500 });
  }
}
