"use client";

import dynamic from "next/dynamic";
import { ArrowDownWideNarrow, ArrowRight, ArrowUpRight, Banknote, Building2, CircleHelp, DoorOpen, FlaskConical, MapPin, ScanSearch, SlidersHorizontal, Upload, Wallet } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { defaultPreferences, rankProperties } from "@/lib/ranking";
import type { Preferences, PropertyDataset, RentalProperty, SortOrder } from "@/lib/types";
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
const sortChoices: [SortOrder, string][] = [["value", "Overall value"], ["cost", "Lowest total cost"], ["safety", "Area safety"], ["commute", "Shortest commute"], ["space", "Largest floor area"]];
const clearedFilters: Partial<Preferences> = {
  maxRent: null, maxTotal: null, minBedrooms: null, minFloorArea: null,
  propertyType: "any", rentalType: "any", boroughs: [], maxCommute: null, minSafety: null,
  furnished: "any", billsIncluded: "any", requiredAmenities: [],
};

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
        <p>Demo prices and listings are synthetic. Photos are illustrative and map markers show approximate areas.</p>
      </div>
    </Modal>
  );
}

function ImportDialog({ onClose, onImported }: { onClose: () => void; onImported: (message: string) => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || loading) return;
    setLoading(true);
    setMessage(null);
    const data = new FormData();
    data.set("file", file);
    try {
      const response = await fetch("/api/ingest", { method: "POST", body: data });
      const result = await response.json() as { error?: string; count?: number; rejected?: number; duplicates?: number };
      if (!response.ok) throw new Error(result.error ?? "Unable to import this dataset.");
      const omitted = (result.rejected ?? 0) + (result.duplicates ?? 0);
      await onImported(`${result.count ?? 0} rentals imported${omitted ? ` · ${omitted} duplicate or invalid rows skipped` : ""}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to import this dataset.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal title="Import rental listings" onClose={() => { if (!loading) onClose(); }}>
      <form className="rl-standard-modal-body rl-import-form" onSubmit={submit}>
        <p>Upload a CSV or JSON export you have permission to use. The import replaces the active listing dataset.</p>
        <label className="rl-file-field"><span><Upload size={18} /> Listing file</span><input type="file" accept=".csv,.json,text/csv,application/json" onChange={(event) => setFile(event.currentTarget.files?.[0] ?? null)} required /></label>
        {message && <p className="rl-form-error" role="alert">{message}</p>}
        <div className="rl-modal-actions"><button type="button" className="rl-button" onClick={onClose} disabled={loading}>Cancel</button><button type="submit" className="rl-button rl-button-primary" disabled={!file || loading}>{loading ? "Importing…" : "Import dataset"}</button></div>
      </form>
    </Modal>
  );
}

export default function Page() {
  const [dataset, setDataset] = useState<PropertyDataset | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [preferences, setPreferences] = useState<Preferences>(defaultPreferences);
  const [destinationDraft, setDestinationDraft] = useState(defaultPreferences.destination);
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
    try {
      const response = await fetch("/api/properties", { cache: "no-store", signal });
      if (!response.ok) throw new Error("Unable to load the rental dataset.");
      const next = await response.json() as PropertyDataset;
      if (!Array.isArray(next.properties)) throw new Error("The rental dataset could not be read.");
      setDataset(next);
      setLoadError(null);
      return true;
    } catch (error) {
      if (!signal?.aborted) setLoadError(error instanceof Error ? error.message : "Unable to load rental listings.");
      return false;
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchProperties(controller.signal);
    return () => controller.abort();
  }, [fetchProperties]);

  const eligible = useMemo(() => rankProperties(properties, { ...preferences, maxCommute: null, sort: "value" }).map((row) => row.property), [properties, preferences]);
  const journeys = useJourneys(properties, eligible, preferences.destination, dataset?.updatedAt ?? "", visibleCount);
  const ranked = useMemo(() => rankProperties(properties, preferences, journeys.commutes), [properties, preferences, journeys.commutes]);
  const selected = useMemo(() => {
    if (!selectedId) return null;
    return ranked.find((row) => row.property.id === selectedId) ?? rankProperties(properties, { ...preferences, ...clearedFilters }, journeys.commutes).find((row) => row.property.id === selectedId) ?? null;
  }, [selectedId, ranked, properties, preferences, journeys.commutes]);

  const enrich = useCallback((id: string, version: string, exactCouncilTax: boolean) => {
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
    setPreferences(defaultPreferences);
    setDestinationDraft(defaultPreferences.destination);
    setVisibleCount(pageSize);
  }

  function openRental(id: string, fromMap = false) {
    setSelectedId(id);
    if (fromMap) {
      const index = ranked.findIndex((row) => row.property.id === id);
      if (index >= visibleCount) setVisibleCount(Math.ceil((index + 1) / pageSize) * pageSize);
      requestAnimationFrame(() => document.getElementById(`rental-${id}`)?.scrollIntoView({ block: "nearest" }));
    }
    const property = properties.find((row) => row.id === id);
    if (datasetVersion && dataMode !== "demo" && property && !property.isSynthetic) {
      setEnriching(id);
      void enrich(id, datasetVersion, Boolean(property.address)).finally(() => setEnriching((prior) => prior === id ? null : prior));
    }
  }

  const benchmarks = ranked.flatMap((row) => row.marketBenchmark ? [row.marketBenchmark.rent] : []);
  const averageMarket = benchmarks.length ? benchmarks.reduce((sum, value) => sum + value, 0) / benchmarks.length : null;
  const bestSaving = Math.max(0, ...ranked.map((row) => row.potentialAnnualRentSaving ?? 0));
  const locations = new Set(ranked.filter((row) => row.property.latitude !== null && row.property.longitude !== null).map((row) => `${row.property.latitude},${row.property.longitude}`)).size;
  const demo = dataMode === "demo";
  const loading = !dataset && !loadError;

  return (
    <div className="rl-app">
      <header className="rl-topbar">
        <div className="rl-topbar-inner">
          <a className="rl-wordmark" href="/" aria-label="RentLens home"><span className="rl-logo"><ScanSearch size={21} strokeWidth={2.2} /></span><span>Rent<span>Lens</span></span></a>
          <nav className="rl-top-nav" aria-label="Main navigation"><a href="#results" aria-current="page">Explore rentals</a><button type="button" onClick={() => setActiveDialog("methodology")}>How scoring works</button></nav>
          <button type="button" className="rl-button rl-import-button" onClick={() => setActiveDialog("import")}><Upload size={15} /><span>Import data</span></button>
        </div>
      </header>

      <main className="rl-main">
        <div className="rl-intro">
          <div><h1>Explore London rentals<span>.</span></h1><p>Compare the full cost of renting, your commute and value for money.</p></div>
          {dataMode && <div className="rl-dataset-label"><span className={`rl-mode-pill rl-mode-${dataMode}`}>{demo ? <FlaskConical size={14} /> : <span className="rl-confidence-dot" />}{demo ? "Demo dataset" : dataMode === "live" ? "Live listings" : "Imported listings"}</span><span>{demo ? "Synthetic listings · real area data" : `${whole(properties.length)} listings in dataset`}</span></div>}
        </div>
        {importMessage && <div className="rl-toast" role="status">{importMessage}<button type="button" onClick={() => setImportMessage(null)} aria-label="Dismiss import status">Dismiss</button></div>}
        <div className="rl-summary-grid" aria-label="Search summary" aria-live="polite">
          <Summary icon={<Building2 size={20} />} title="Matching rentals" value={loading ? "—" : whole(ranked.length)} caption={`Across ${whole(locations)} mapped ${locations === 1 ? "location" : "locations"}`} />
          <Summary icon={<Banknote size={20} />} title="Average market rent" value={money(averageMarket)} caption={demo ? "Monthly benchmark · demo listings" : "Monthly benchmark for matching rentals"} />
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
      {activeDialog === "import" && <ImportDialog onClose={() => setActiveDialog(null)} onImported={async (message) => {
        if (!await fetchProperties()) throw new Error("Import saved, but the refreshed dataset could not be loaded.");
        setImportMessage(message);
        setActiveDialog(null);
        setSelectedId(null);
        setVisibleCount(pageSize);
      }} />}
    </div>
  );
}
