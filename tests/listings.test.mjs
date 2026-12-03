import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import next from "next";

test("listing snapshot, import prices and damaged storage", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "rentlens-listings-"));
  const file = join(directory, "listings.json");
  process.env.RENTLENS_LISTINGS_FILE = file;
  t.after(() => rm(directory, { recursive: true, force: true }));

  const app = next({ dev: false });
  await app.prepare();
  t.after(() => app.close());
  const server = createServer(app.getRequestHandler());
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const dataset = async () => (await fetch(`${base}/properties`)).json();
  const post = (route, body, type = "application/json") => fetch(`${base}/${route}`, {
    method: "POST", headers: { "content-type": type }, body,
  });

  assert.equal((await fetch(new URL("/favicon.ico", base))).status, 200);
  const snapshot = await dataset();
  assert.equal(snapshot.mode, "snapshot");
  assert.ok(snapshot.properties.length > 0);
  assert.ok(snapshot.properties.every((row) => !row.isSynthetic && row.listingUrl.startsWith("https://")));
  const ranked = await (await post("rank", "{}")).json();
  assert.ok(ranked.total > 0, "default preferences should surface real adverts");
  assert.ok(ranked.results.every((row) => row.marketBenchmark?.date === "October 2026"));

  const flaggedAdvert = { ...snapshot.properties[0], isSynthetic: true };
  const adverts = await post("ingest", JSON.stringify([...snapshot.properties, flaggedAdvert]));
  assert.equal(adverts.status, 200);
  assert.equal((await adverts.json()).rejected, 1);
  const imported = await dataset();
  assert.equal(imported.mode, "imported");
  assert.deepEqual(imported.properties.map((row) => row.listingUrl), snapshot.properties.map((row) => row.listingUrl));

  const malformed = await post("ingest", "price\n£1,375", "text/csv");
  assert.equal(malformed.status, 400);
  assert.deepEqual(await dataset(), imported);

  const saved = await post("ingest", 'price\n£350pw\n£150/night\n£12000pa\n"£1,375"', "text/csv");
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).rejected, 2);
  assert.deepEqual((await dataset()).properties.map((row) => row.monthlyRent), [1516.67, 1375]);

  const pricedFeed = await post("ingest", JSON.stringify([{ priceGbp: 1650, price: 1700 }]));
  assert.equal(pricedFeed.status, 200);
  assert.equal((await dataset()).properties[0].monthlyRent, 1650);

  // Append must preserve a file that cannot be parsed as a rental dataset.
  for (const damaged of ["{", "{}"]) {
    await writeFile(file, damaged);
    assert.equal((await fetch(`${base}/properties`)).status, 500);
    const append = await post("ingest", JSON.stringify({ mode: "append", properties: snapshot.properties }));
    assert.equal(append.status, 500);
    assert.equal(await readFile(file, "utf8"), damaged);
  }
});
