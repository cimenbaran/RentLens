import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const staging = await mkdtemp(join(tmpdir(), "rentlens-pages-"));
const serverRoutes = join(root, "src", "app", "api");
const demoPhotos = join(root, "public", "demo-homes.png");
const output = join(root, "out");
const includeSnapshot = process.argv.includes("--snapshot");
const approvedSnapshotHash = "a865e26067a8c359dcbe02dbfa54bd9a40a2cd4c9bb094975cd2ae45f6d2afe4";
const snapshotAttribution = "© 2026 PMI. Redistributed by Baran Cimen with the permission of PMI. Not an official PMI release.";
const sources = ["package.json", "package-lock.json", "next.config.ts", "tsconfig.json", "postcss.config.mjs", "src", "public"];
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !/^(?:NEXT_PUBLIC_|PMI_|PROPERTYDATA_|CRYSTALROOF_|TFL_|APIFY_|NOMINATIM_|RENTLENS_)/.test(name),
));
Object.assign(environment, {
  NEXT_PUBLIC_RENTLENS_STATIC: "1",
  NEXT_PUBLIC_RENTLENS_BASE_PATH: "/RentLens",
  NEXT_PUBLIC_RENTLENS_PAGES_SNAPSHOT: includeSnapshot ? "1" : "0",
});

async function stageSnapshot() {
  const bytes = await readFile(join(root, "data", "listings.json"));
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (hash !== approvedSnapshotHash) {
    throw new Error("The snapshot does not match the approved 4,040-listing export from 3 December 2026.");
  }
  const snapshot = bytes.toString("utf8");
  // One downloadable file carries the notice and the exact snapshot, recoverable byte for byte.
  const attributedSnapshot = JSON.stringify({ attribution: snapshotAttribution, snapshot });
  await writeFile(join(staging, "public", "listing-snapshot.json"), attributedSnapshot);
}

function run(args) {
  const npm = process.env.npm_execpath;
  const command = npm ? process.execPath : "npm";
  const result = spawnSync(command, npm ? [npm, ...args] : args, {
    cwd: staging,
    env: environment,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("GitHub Pages build command failed: npm " + args.join(" "));
}

try {
  // Export only the app and public assets. Local configuration and datasets stay in the checkout.
  await Promise.all(sources.map((source) => cp(join(root, source), join(staging, source), {
    recursive: true,
    filter: (path) => path !== serverRoutes && (!includeSnapshot || path !== demoPhotos),
  })));
  if (includeSnapshot) await stageSnapshot();
  run(["ci", "--no-audit", "--no-fund"]);
  run(["run", "build"]);
  await writeFile(join(staging, "out", ".nojekyll"), "");
  await rm(output, { recursive: true, force: true });
  await cp(join(staging, "out"), output, { recursive: true });
  console.log("GitHub Pages files written to " + output);
} finally {
  await rm(staging, { recursive: true, force: true });
}
