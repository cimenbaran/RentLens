import { spawnSync } from "node:child_process";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const staging = await mkdtemp(join(tmpdir(), "rentlens-pages-"));
const serverRoutes = join(root, "src", "app", "api");
const output = join(root, "out");
const sources = ["package.json", "package-lock.json", "next.config.ts", "tsconfig.json", "postcss.config.mjs", "src", "public"];
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !/^(?:NEXT_PUBLIC_|PMI_|PROPERTYDATA_|CRYSTALROOF_|TFL_|APIFY_|NOMINATIM_|RENTLENS_)/.test(name),
));
Object.assign(environment, {
  NEXT_PUBLIC_RENTLENS_STATIC: "1",
  NEXT_PUBLIC_RENTLENS_BASE_PATH: "/RentLens",
});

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
    filter: (path) => path !== serverRoutes,
  })));
  run(["ci", "--no-audit", "--no-fund"]);
  run(["run", "build"]);
  await writeFile(join(staging, "out", ".nojekyll"), "");
  await rm(output, { recursive: true, force: true });
  await cp(join(staging, "out"), output, { recursive: true });
  console.log("GitHub Pages files written to " + output);
} finally {
  await rm(staging, { recursive: true, force: true });
}
