"use client";

import dynamic from "next/dynamic";
import { ArrowDownWideNarrow, ArrowRight, ArrowUpRight, Banknote, Building2, CircleHelp, DoorOpen, Download, FlaskConical, MapPin, ScanSearch, SlidersHorizontal, Upload, Wallet } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { withBoroughSafety } from "@/lib/borough-safety";
import { getDemoListings } from "@/lib/demo-listings";
import { defaultPreferences, rankProperties, selectCommuteCandidates } from "@/lib/ranking";
import type { Preferences, PropertyDataset, RentalProperty, SortOrder } from "@/lib/types";
import { dashboardPath, publicSnapshot, publicSnapshotPath, staticPreview } from "@/components/dashboard-config";
import PreferencePanel from "@/components/preferences";
import RentalCard from "@/components/rental-card";
import RentalDetails, { Modal } from "@/components/rental-details";
import { factors, money, whole } from "@/components/presentation";
import useJourneys from "@/components/use-journeys";

const RentalMap = dynamic(() => import("@/components/rental-map"), {
  ssr: false,
  loading: () => <div className="rl-map-body rl-map-loading"><MapPin size={23} /><span>Loading London map…</span></div>,
});

const emptyProperties: RentalProperty[] = [];
const pageSize = 10;
const providerNames = { pmi: "PMI", propertydata: "PropertyData" } as const;
type ImportSource = "file" | keyof typeof providerNames;
interface ImportResult {
  error?: string;
  count?: number;
  rejected?: number;
  duplicates?: number;
  skippedAreas?: number;
  status?: "idle" | "running" | "complete" | "failed";
  requests?: number;
  rows?: number;
  remainingCredits?: number;
}
const londonSnapshotDate = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London",
});
const sortChoices: [SortOrder, string][] = [["value", "Overall value"], ["cost", "Lowest total cost"], ["safety", "Area safety"], ["commute", "Shortest commute"], ["space", "Largest floor area"]];
const clearedFilters: Partial<Preferences> = {
  maxRent: null, maxTotal: null, minBedrooms: null, minFloorArea: null,
  propertyType: "any", rentalType: "any", boroughs: [], maxCommute: null, minSafety: null,
  furnished: "any", billsIncluded: "any", requiredAmenities: [],
};
const initialPreferences = publicSnapshot ? { ...defaultPreferences, ...clearedFilters } : defaultPreferences;

function displayArchivedListing(property: RentalProperty): RentalProperty {
  return withBoroughSafety({ ...property, source: "Archived listing snapshot" });
}

function firstEnrichmentIds(properties: RentalProperty[]) {
  const locations = new Set<string>();
  const ids: string[] = [];
  for (const property of properties) {
    if (property.isSynthetic) continue;
    const location = property.postcode ?? property.lsoa ?? (property.latitude !== null && property.longitude !== null ? `${property.latitude},${property.longitude}` : null);
    if (!location || locations.has(location)) continue;
    locations.add(location);
    ids.push(property.id);
    if (ids.length === 3) break;
  }
  return ids.join("|");
}

function Summary({ icon, title, value, caption }: { icon: ReactNode; title: string; value: string; caption: string }) {
  return <div className="rl-summary"><span className="rl-summary-icon">{icon}</span><div><h2>{title}</h2><strong>{value}</strong><p>{caption}</p></div></div>;
}

function Methodology({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="How RentLens scores rentals" onClose={onClose}>
      <div className="rl-standard-modal-body">
        <p>The value score is a weighted average of the available factors. Adjust the weights in Preferences to reflect your priorities.</p>
        <dl className="rl-methodology-factors">
          {factors.map((factor) => <div key={factor.key}><dt>{factor.label}</dt><dd>{factor.description}</dd></div>)}
        </dl>
        <p>Confidence reflects how much data is present and how reliable its sources are. Low-coverage results fall below adequately covered results when sorting by value.</p>
        <p>All-in costs combine rent and estimated household bills under your selected council tax status. Crime scores use reported incidents and cannot guarantee personal safety. Annual savings compare advertised rent with the available benchmark.</p>
        {publicSnapshot ? <p>Advertised rents and listing information were captured in a dated snapshot. RentLens calculates the rankings, all-in costs, comparison benchmarks and distance-based commute estimates.</p> : <p>Demo prices and listings are synthetic. Photos are illustrative and map markers show approximate areas.</p>}
      </div>
    </Modal>
  );
}

function ImportDialog({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: (message: string) => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState<ImportSource | null>(null);
  const [progress, setProgress] = useState<ImportResult | null>(null);
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => () => requestRef.current?.abort(), []);

  async function importListings(source: ImportSource, request: RequestInit) {
    if (loading) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(source);
    setMessage(null);
    setProgress(null);
    try {
      let response = await fetch("/api/ingest", { ...request, method: "POST", signal: controller.signal });
      let result: ImportResult = await response.json().catch(() => ({}));
      const startedJob = source === "pmi" && response.status === 202;
      if (startedJob) {
        while (result.status === "running") {
          setProgress(result);
          await new Promise((resolve) => setTimeout(resolve, 3000));
          if (controller.signal.aborted) return;
          response = await fetch("/api/ingest?provider=pmi", { cache: "no-store", signal: controller.signal });
          result = await response.json().catch(() => ({}));
          if (!response.ok) break;
        }
      }
      if (!response.ok || (startedJob && result.status !== "complete") || result.status === "failed" || typeof result.count !== "number") throw new Error(result.error ?? "Unable to import this dataset.");
      const omitted = (result.rejected ?? 0) + (result.duplicates ?? 0);
      const action = source === "file" ? "imported" : `loaded from ${providerNames[source]}`;
      const skipped = result.skippedAreas ? ` · ${result.skippedAreas} areas unavailable` : "";
      await onImported(`${result.count} rentals ${action}${omitted ? ` · ${omitted} duplicate or invalid rows skipped` : ""}${skipped}.`);
      setFile(null);
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "Unable to import this dataset.");
    } finally {
      if (!controller.signal.aborted) {
        setProgress(null);
        setLoading(null);
      }
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return;
    const data = new FormData();
    data.set("file", file);
    void importListings("file", { body: data });
  }

  function closeDialog() {
    if (loading && loading !== "pmi") return;
    setFile(null);
    setMessage(null);
    onClose();
  }

  if (!open) return null;

  return (
    <Modal title="Import rental listings" onClose={closeDialog}>
      <form className="rl-standard-modal-body rl-import-form" onSubmit={submit}>
        <p>Load rentals from a configured provider or upload a CSV or JSON export you have permission to use. Loading or importing replaces the active listing dataset.</p>
        {(Object.keys(providerNames) as (keyof typeof providerNames)[]).map((provider) => (
          <div className="rl-provider-import" key={provider}>
            <button type="button" className="rl-button" disabled={loading !== null} onClick={() => void importListings(provider, {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "refresh", provider }),
            })}>{loading === provider ? `Loading ${providerNames[provider]} listings…` : `Load ${providerNames[provider]} listings`}</button>
            <span className="rl-field-note">Requires a configured {providerNames[provider]} API key.</span>
          </div>
        ))}
        <label className="rl-file-field"><span><Upload size={18} /> Listing file</span><input type="file" accept=".csv,.json,text/csv,application/json" onChange={(event) => setFile(event.currentTarget.files?.[0] ?? null)} disabled={loading !== null} required /></label>
        {progress && <p className="rl-field-note" role="status">PMI import in progress. {whole(progress.requests ?? 0)} requests · {whole(progress.rows ?? 0)} rows received{typeof progress.remainingCredits === "number" ? ` · ${whole(progress.remainingCredits)} credits remaining` : ""}.</p>}
        {message && <p className="rl-form-error" role="alert">{message}</p>}
        <div className="rl-modal-actions"><button type="button" className="rl-button" onClick={closeDialog} disabled={loading !== null && loading !== "pmi"}>{loading === "pmi" ? "Keep browsing" : "Cancel"}</button><button type="submit" className="rl-button rl-button-primary" disabled={!file || loading !== null}>{loading === "file" ? "Importing…" : "Import dataset"}</button></div>
      </form>
    </Modal>
  );
}

export default function Page() {
  const [dataset, setDataset] = useState<PropertyDataset | null>(() => {
    if (!staticPreview || publicSnapshot) return null;
    const demo = getDemoListings();
    return { ...demo, properties: demo.properties.map(withBoroughSafety) };
  });
  const [attribution, setAttribution] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [preferences, setPreferences] = useState<Preferences>(initialPreferences);
  const [destinationDraft, setDestinationDraft] = useState(initialPreferences.destination);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(pageSize);
  const [activeDialog, setActiveDialog] = useState<"methodology" | "import" | null>(null);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [preferenceMobile, setPreferenceMobile] = useState(false);
  const [enriching, setEnriching] = useState<string | null>(null);
  const automaticallyEnriched = useRef(new Set<string>());
  const enrichRequests = useRef(new Map<string, Promise<void>>());
  const properties = dataset?.properties ?? emptyProperties;

  const fetchProperties = useCallback(async (signal?: AbortSignal) => {
    if (staticPreview && !publicSnapshot) return false;
    try {
      const response = await fetch(publicSnapshot ? publicSnapshotPath : "/api/properties", { cache: "no-store", signal });
      if (!response.ok) throw new Error("Unable to load the rental dataset.");
      if (publicSnapshot) {
        const bundle = await response.json() as { attribution?: unknown; snapshot?: unknown };
        if (typeof bundle.attribution !== "string" || !bundle.attribution.trim() || typeof bundle.snapshot !== "string") {
          throw new Error("The attributed listing snapshot could not be read.");
        }
        const archive = JSON.parse(bundle.snapshot) as PropertyDataset;
        if (!archive || !Array.isArray(archive.properties) || !Number.isFinite(Date.parse(archive.updatedAt))) {
          throw new Error("The listing snapshot is missing listing records or a capture date.");
        }
        const properties = archive.properties.map(displayArchivedListing);
        setAttribution(bundle.attribution);
        setDataset({ mode: "imported", updatedAt: archive.updatedAt, properties });
      } else {
        const next = await response.json() as PropertyDataset;
        if (!Array.isArray(next.properties)) throw new Error("The rental dataset could not be read.");
        setDataset(next);
      }
      setLoadError(null);
      return true;
    } catch (error) {
      if (!signal?.aborted) setLoadError(error instanceof Error ? error.message : "Unable to load rental listings.");
      return false;
    }
  }, []);

  useEffect(() => {
    if (staticPreview && !publicSnapshot) return;
    const controller = new AbortController();
    void fetchProperties(controller.signal);
    return () => controller.abort();
  }, [fetchProperties]);

  const datasetExpiry = dataset?.expiresAt;
  useEffect(() => {
    if (!datasetExpiry) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const loaded = await fetchProperties(controller.signal);
      if (!loaded && !controller.signal.aborted) {
        setDataset((current) => current?.expiresAt === datasetExpiry ? null : current);
      }
    }, Math.max(0, Date.parse(datasetExpiry) - Date.now()));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [datasetExpiry, fetchProperties]);

  const eligible = useMemo(() => staticPreview ? emptyProperties : selectCommuteCandidates(properties, preferences), [properties, preferences]);
  const journeys = useJourneys(properties, eligible, preferences.destination, dataset?.updatedAt ?? "", visibleCount);
  const ranked = useMemo(() => rankProperties(properties, preferences, journeys.commutes), [properties, preferences, journeys.commutes]);
  const selected = useMemo(() => {
    if (!selectedId) return null;
    return ranked.find((row) => row.property.id === selectedId) ?? rankProperties(properties, { ...preferences, ...clearedFilters }, journeys.commutes).find((row) => row.property.id === selectedId) ?? null;
  }, [selectedId, ranked, properties, preferences, journeys.commutes]);

  const enrich = useCallback((id: string, version: string, exactCouncilTax: boolean) => {
    if (staticPreview) return Promise.resolve();
    const key = `${version}|${id}|${exactCouncilTax}`;
    let request = enrichRequests.current.get(key);
    if (!request) {
      request = fetch("/api/enrich", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, exactCouncilTax }),
      }).then(async (response) => {
        if (!response.ok) {
          enrichRequests.current.delete(key);
          return;
        }
        const { property } = await response.json() as { property?: RentalProperty };
        if (!property || property.id !== id) return;
        setDataset((prior) => prior?.updatedAt === version ? {
          ...prior, properties: prior.properties.map((row) => {
            if (row.id !== id) return row;
            const preserveTax = row.councilTaxMatchedAddress && !property.councilTaxMatchedAddress;
            return preserveTax ? {
              ...property, annualCouncilTax: row.annualCouncilTax, councilTaxBand: row.councilTaxBand,
              councilTaxSource: row.councilTaxSource, councilTaxYear: row.councilTaxYear,
              councilTaxMatchedAddress: row.councilTaxMatchedAddress,
            } : property;
          }),
        } : prior);
      }).catch(() => { enrichRequests.current.delete(key); });
      enrichRequests.current.set(key, request);
    }
    return request;
  }, []);

  const enrichmentCandidateIds = firstEnrichmentIds(eligible);
  const datasetVersion = dataset?.updatedAt;
  const dataMode = dataset?.mode;
  useEffect(() => {
    if (!datasetVersion || dataMode === "demo" || !enrichmentCandidateIds || automaticallyEnriched.current.has(datasetVersion)) return;
    const timer = setTimeout(async () => {
      automaticallyEnriched.current.add(datasetVersion);
      for (const id of enrichmentCandidateIds.split("|")) await enrich(id, datasetVersion, false);
    }, 650);
    return () => clearTimeout(timer);
  }, [datasetVersion, dataMode, enrichmentCandidateIds, enrich]);

  function updatePreference<K extends keyof Preferences>(name: K, value: Preferences[K]) {
    setPreferences((prior) => ({ ...prior, [name]: value }));
    setVisibleCount(pageSize);
  }

  function reset() {
    setPreferences(initialPreferences);
    setDestinationDraft(initialPreferences.destination);
    setVisibleCount(pageSize);
  }

  function openRental(id: string, fromMap = false) {
    setSelectedId(id);
    if (fromMap) {
      const index = ranked.findIndex((row) => row.property.id === id);
      if (!publicSnapshot && index >= visibleCount) setVisibleCount(Math.ceil((index + 1) / pageSize) * pageSize);
      if (!publicSnapshot || index < visibleCount) requestAnimationFrame(() => document.getElementById(`rental-${id}`)?.scrollIntoView({ block: "nearest" }));
    }
    const property = properties.find((row) => row.id === id);
    if (!staticPreview && datasetVersion && dataMode !== "demo" && property && !property.isSynthetic) {
      setEnriching(id);
      void enrich(id, datasetVersion, Boolean(property.address)).finally(() => setEnriching((prior) => prior === id ? null : prior));
    }
  }

  const benchmarks = ranked.flatMap((row) => row.marketBenchmark ? [row.marketBenchmark.rent] : []);
  const averageMarket = benchmarks.length ? benchmarks.reduce((sum, value) => sum + value, 0) / benchmarks.length : null;
  const bestSaving = Math.max(0, ...ranked.map((row) => row.potentialAnnualRentSaving ?? 0));
  const locations = new Set(ranked.filter((row) => row.property.latitude !== null && row.property.longitude !== null).map((row) => `${row.property.latitude},${row.property.longitude}`)).size;
  const demo = dataMode === "demo";
  const datasetLabel = publicSnapshot ? "Archived rental snapshot" : staticPreview ? "Public demo" : demo ? "Demo dataset"
    : dataset?.provider === "pmi" ? "Live PMI listings"
      : dataset?.provider === "propertydata" ? "PropertyData sample"
        : dataMode === "live" ? "Live listings" : "Imported listings";
  const snapshotDate = dataset && (publicSnapshot || dataset.provider === "pmi") ? Date.parse(dataset.updatedAt) : NaN;
  const datasetCaption = publicSnapshot
    ? (Number.isFinite(snapshotDate) ? `${whole(properties.length)} listings · Captured ${londonSnapshotDate.format(snapshotDate)}` : "Dated listing data")
    : demo ? "Synthetic listings · official borough crime data"
    : `${whole(properties.length)} listings in dataset${Number.isFinite(snapshotDate) ? ` · Updated ${londonSnapshotDate.format(snapshotDate)}` : ""}`;
  const loading = !dataset && !loadError;

  return (
    <div className="rl-app">
      <header className="rl-topbar">
        <div className="rl-topbar-inner">
          <a className="rl-wordmark" href={dashboardPath("/")} aria-label="RentLens home"><span className="rl-logo"><ScanSearch size={21} strokeWidth={2.2} /></span><span>Rent<span>Lens</span></span></a>
          <nav className="rl-top-nav" aria-label="Main navigation"><a href="#results" aria-current="page">Explore rentals</a><button type="button" onClick={() => setActiveDialog("methodology")}>How scoring works</button></nav>
          {!staticPreview && <button type="button" className="rl-button rl-import-button" onClick={() => setActiveDialog("import")}><Upload size={15} /><span>Import data</span></button>}
        </div>
      </header>

      <main className="rl-main">
        <div className="rl-intro">
          <div><h1>Explore London rentals<span>.</span></h1><p>Compare the full cost of renting, your commute and value for money.</p></div>
          {(dataMode || publicSnapshot) && <div className="rl-dataset-label"><span className={`rl-mode-pill rl-mode-${dataMode ?? "imported"}`}>{demo ? <FlaskConical size={14} /> : <span className="rl-confidence-dot" />}{datasetLabel}</span><span>{datasetCaption}</span></div>}
        </div>
        {publicSnapshot && attribution && <section className="rl-snapshot-provenance" aria-label="Listing snapshot attribution">
          <div><p className="rl-snapshot-attribution">{attribution}</p><p>RentLens calculates the rankings, cost estimates and commutes. Listing availability may have changed since capture.</p></div>
          <a className="rl-button" href={publicSnapshotPath} download><Download size={15} />Download complete snapshot</a>
        </section>}
        {importMessage && <div className="rl-toast" role="status">{importMessage}<button type="button" onClick={() => setImportMessage(null)} aria-label="Dismiss import status">Dismiss</button></div>}
        <div className="rl-summary-grid" aria-label="Search summary" aria-live="polite">
          <Summary icon={<Building2 size={20} />} title="Matching rentals" value={loading ? "—" : whole(ranked.length)} caption={`Across ${whole(locations)} mapped ${locations === 1 ? "location" : "locations"}`} />
          <Summary icon={<Banknote size={20} />} title={publicSnapshot ? "Average RentLens benchmark" : "Average market rent"} value={money(averageMarket)} caption={demo ? "Monthly benchmark · demo listings" : "Monthly benchmark for matching rentals"} />
          <Summary icon={<Wallet size={20} />} title="Top potential saving" value={bestSaving > 0 ? money(bestSaving) : "—"} caption="Estimated annual difference from benchmark" />
        </div>

        <div className="rl-workspace">
          <button type="button" className="rl-button rl-mobile-filters" aria-expanded={preferenceMobile} onClick={() => setPreferenceMobile((open) => !open)}><SlidersHorizontal size={16} /> Preferences</button>
          <div className={`rl-preference-wrapper${preferenceMobile ? " is-open" : ""}`}>
            <PreferencePanel value={preferences} onChange={updatePreference} onReset={reset} properties={properties} commuteLoading={journeys.loading}
              destinationDraft={destinationDraft} onDestinationDraft={setDestinationDraft} onDestinationSubmit={(value) => {
                const next = value.trim();
                setDestinationDraft(next);
                updatePreference("destination", next);
                if (!next) updatePreference("maxCommute", null);
              }} />
          </div>

          <section className="rl-results" id="results" aria-labelledby="results-heading">
            <div className="rl-panel-heading rl-results-heading"><div><h2 id="results-heading">Ranked rentals</h2><p>{loading ? "Loading results…" : `${whole(ranked.length)} ${ranked.length === 1 ? "rental" : "rentals"} match your preferences`}</p></div>
              <label className="rl-sort"><ArrowDownWideNarrow size={15} /><span className="rl-sr-only">Sort rentals</span><select value={preferences.sort} onChange={(event) => updatePreference("sort", event.currentTarget.value as SortOrder)}>{sortChoices.map(([value, name]) => <option value={value} key={value}>{name}</option>)}</select></label>
            </div>
            {loadError && <div className="rl-empty" role="alert"><CircleHelp size={29} /><h3>Rental data unavailable</h3><p>{loadError}</p><button type="button" className="rl-button" onClick={() => { setLoadError(null); void fetchProperties(); }}>Retry</button></div>}
            {loading && <div className="rl-skeletons" aria-label="Loading rentals"><div /><div /><div /></div>}
            {!loading && !loadError && !ranked.length && <div className="rl-empty"><DoorOpen size={30} /><h3>No matching rentals</h3><p>Adjust your budget, commute or required features. A filter excludes properties with missing values for that field.</p>{journeys.loading && <p role="status">Checking routes for your destination…</p>}<button type="button" className="rl-button" onClick={() => { setPreferences((prior) => ({ ...prior, ...clearedFilters })); setVisibleCount(pageSize); }}>Clear filters</button></div>}
            <div className="rl-rental-feed">
              {ranked.slice(0, visibleCount).map((rental) => <RentalCard key={rental.property.id} rental={rental} onOpen={() => openRental(rental.property.id)} budgetType={preferences.budgetType} demo={demo} />)}
            </div>
            {ranked.length > visibleCount && <button type="button" className="rl-button rl-show-more" onClick={() => setVisibleCount((count) => count + pageSize)}>Show more rentals <ArrowRight size={15} /></button>}
          </section>

          <aside className="rl-map-panel" aria-label="Map of matching rentals">
            <div className="rl-panel-heading rl-map-heading"><div><h2>London map</h2><p>{locations ? `${whole(locations)} mapped ${locations === 1 ? "location" : "locations"}` : "Matching properties with locations"}</p></div><span className="rl-map-heading-icon"><MapPin size={18} /></span></div>
            <RentalMap rentals={ranked} selectedId={selectedId} onSelect={(id) => openRental(id, true)} />
            <div className="rl-map-legend"><span>Value score</span><span><i className="rl-legend-dot rl-legend-high" />75–100</span><span><i className="rl-legend-dot rl-legend-medium" />55–74</span><span><i className="rl-legend-dot rl-legend-low" />0–54</span><span><i className="rl-legend-dot rl-legend-unknown" />Unavailable</span></div>
          </aside>
        </div>
        <footer className="rl-footer"><span>RentLens · London rental intelligence</span><button type="button" onClick={() => setActiveDialog("methodology")}>Scoring and data sources <ArrowUpRight size={13} /></button></footer>
      </main>

      {selected && <RentalDetails key={selected.property.id} rental={selected} preferences={preferences} onClose={() => setSelectedId(null)} demo={demo} enriching={enriching === selectedId} />}
      {activeDialog === "methodology" && <Methodology onClose={() => setActiveDialog(null)} />}
      {!staticPreview && <ImportDialog open={activeDialog === "import"} onClose={() => setActiveDialog(null)} onImported={async (message) => {
        if (!await fetchProperties()) throw new Error("Import saved, but the refreshed dataset could not be loaded.");
        setImportMessage(message);
        setActiveDialog((current) => current === "import" ? null : current);
        setSelectedId(null);
        setVisibleCount(pageSize);
      }} />}
    </div>
  );
}
