import { DEFAULT_DESTINATION, estimateCommute } from "./commute-estimate";
import { calculateCosts, money, officialRentBenchmark } from "./finance";
import type {
  Commutes, MarketBenchmark, Preferences, RankedProperty, RentalProperty, SafetyData,
  ScoreFactor, Scores, ScoreWeights, SortOrder,
} from "./types";

export const defaultWeights: ScoreWeights = {
  marketValue: 35, commute: 20, safety: 15, space: 15, additionalCosts: 10, amenities: 5,
};

export const defaultPreferences: Preferences = {
  budgetType: "total",
  maxRent: 1800,
  maxTotal: 1800,
  minBedrooms: 1,
  minFloorArea: null,
  propertyType: "flat",
  rentalType: "entire-property",
  boroughs: [],
  destination: DEFAULT_DESTINATION,
  maxCommute: 45,
  minSafety: null,
  occupants: 1,
  councilTaxStatus: "exempt",
  furnished: "any",
  billsIncluded: "any",
  requiredAmenities: [],
  weights: defaultWeights,
  sort: "value",
};

export const rankingFactors = Object.keys(defaultWeights) as ScoreFactor[];
const MIN_COMPARABLES = 4;
const MIN_FACTOR_COMPARABLES = 3;
const NEARBY_KM = 2.5;
const currency = new Intl.NumberFormat("en-GB", { currency: "GBP", style: "currency", maximumFractionDigits: 0 });
const eligibleAmenities = new Set([
  "balcony", "garden", "parking", "gym", "concierge", "modern kitchen", "storage", "lift",
  "accessibility", "accessible", "step-free access", "bike storage", "dishwasher", "washing machine",
]);
const reliability = { high: 0.98, medium: 0.78, low: 0.52, unavailable: 0 };

const clampScore = (value: number) => Math.max(0, Math.min(100, value));
const label = (value: string | null | undefined) => (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const amenities = (property: RentalProperty) => property.amenities.map(label);
const sqMeterPrice = (property: RentalProperty) =>
  property.floorAreaM2 !== null && property.floorAreaM2 > 0 ? property.monthlyRent / property.floorAreaM2 : null;

function propertyGroup(property: RentalProperty) {
  return [
    property.isSynthetic ? "demo" : "market", property.rentalType,
    label(property.propertyType), property.bedrooms ?? "unknown",
  ].join("|");
}

function district(postcode: string | null) {
  const clean = postcode?.toUpperCase().replace(/\s+/g, "") ?? "";
  return clean.match(/^[A-Z]{1,2}\d[A-Z\d]?(?=\d[A-Z]{2}$|$)/)?.[0] ?? null;
}

const comparableFields = [
  "id", "isSynthetic", "rentalType", "propertyType", "bedrooms", "borough", "area", "postcode",
  "latitude", "longitude", "floorAreaM2", "monthlyRent", "marketRent", "marketBenchmarkSource", "comparableCount",
] as const;

interface ComparableEntry {
  property: RentalProperty;
  revision: Array<RentalProperty[(typeof comparableFields)[number]]>;
  groupKey: string;
  outcode: string | null;
  borough: string;
  area: string;
  pricePerSquareMeter: number | null;
  marketBenchmark?: MarketBenchmark | null;
}

interface PeerValues {
  sorted: number[];
  positions: Map<string, number[]>;
}

interface ComparableGroup {
  byRent: ComparableEntry[];
  byBorough: Map<string, ComparableEntry[]>;
  spaceValues: PeerValues;
}

interface ComparableDataset {
  entries: ComparableEntry[];
  groups: Map<string, ComparableGroup>;
}

const comparableDatasets = new WeakMap<RentalProperty[], ComparableDataset>();

function indexPeerValues(entries: ComparableEntry[], getValue: (entry: ComparableEntry) => number | null): PeerValues {
  const values = entries.flatMap((entry) => {
    const value = getValue(entry);
    return value === null ? [] : [{ id: entry.property.id, value }];
  }).sort((a, b) => a.value - b.value);
  const positions = new Map<string, number[]>();
  const sorted = values.map(({ id, value }, index) => {
    const matches = positions.get(id);
    if (matches) matches.push(index);
    else positions.set(id, [index]);
    return value;
  });
  return { sorted, positions };
}

function peerMedian(values: PeerValues | undefined, excludedId: string): number | null {
  if (!values) return null;
  const excluded = values.positions.get(excludedId) ?? [];
  const count = values.sorted.length - excluded.length;
  if (count < MIN_FACTOR_COMPARABLES) return null;
  const valueAt = (position: number) => {
    for (const index of excluded) {
      if (index > position) break;
      position++;
    }
    return values.sorted[position];
  };
  const middle = Math.floor(count / 2);
  return count % 2 ? valueAt(middle) : (valueAt(middle - 1) + valueAt(middle)) / 2;
}

function comparableIndex(properties: RentalProperty[]): ComparableDataset {
  const cached = comparableDatasets.get(properties);
  if (cached?.entries.length === properties.length && cached.entries.every((entry, index) =>
    entry.property === properties[index] && comparableFields.every((field, i) => Object.is(entry.revision[i], entry.property[field])),
  )) return cached;

  const byGroup = new Map<string, ComparableEntry[]>();
  const entries = properties.map((property): ComparableEntry => {
    const entry = {
      property,
      revision: comparableFields.map((field) => property[field]),
      groupKey: propertyGroup(property),
      outcode: district(property.postcode),
      borough: label(property.borough),
      area: label(property.area),
      pricePerSquareMeter: sqMeterPrice(property),
    };
    if (property.rentalType !== "unknown") {
      const group = byGroup.get(entry.groupKey);
      if (group) group.push(entry);
      else byGroup.set(entry.groupKey, [entry]);
    }
    return entry;
  });
  const groups = new Map<string, ComparableGroup>();
  for (const [key, group] of byGroup) {
    // Filtering in rent order lets each local benchmark find its median without sorting again.
    const byRent = group.sort((a, b) => a.property.monthlyRent - b.property.monthlyRent);
    const byBorough = new Map<string, ComparableEntry[]>();
    for (const entry of byRent) {
      const borough = byBorough.get(entry.borough);
      if (borough) borough.push(entry);
      else byBorough.set(entry.borough, [entry]);
    }
    groups.set(key, { byRent, byBorough, spaceValues: indexPeerValues(group, (entry) => entry.pricePerSquareMeter) });
  }
  const dataset = { entries, groups };
  comparableDatasets.set(properties, dataset);
  return dataset;
}

function isNearby(entry: ComparableEntry, other: ComparableEntry): boolean {
  if (entry.outcode && entry.outcode === other.outcode) return true;
  const property = entry.property;
  const peer = other.property;
  if (property.latitude == null || property.longitude == null || peer.latitude == null || peer.longitude == null) {
    return !!property.area && entry.area === other.area && !!property.borough && entry.borough === other.borough;
  }
  const northKm = (property.latitude - peer.latitude) * 111.2;
  if (Math.abs(northKm) > NEARBY_KM) return false;
  const radians = Math.PI / 180;
  const eastKm = (property.longitude - peer.longitude) * 111.2 *
    Math.cos((property.latitude + peer.latitude) * radians / 2);
  return Math.hypot(northKm, eastKm) <= NEARBY_KM;
}

function comparableMarket(entry: ComparableEntry, group: ComparableGroup | undefined): MarketBenchmark | null {
  const property = entry.property;
  // Unknown bedrooms and let types can hide major differences in what the rent covers.
  const type = label(property.propertyType);
  if (group && property.bedrooms !== null && type && type !== "unknown") {
    const isPeer = (other: ComparableEntry) => other.property.id !== property.id;
    const nearby = group.byRent.filter((other) => isPeer(other) && isNearby(entry, other));
    const borough = property.borough ? (group.byBorough.get(entry.borough) ?? []).filter(isPeer) : [];
    const floor = property.floorAreaM2;
    const similarArea = (other: ComparableEntry) => !!floor && other.property.floorAreaM2 !== null &&
      Math.abs(other.property.floorAreaM2 / floor - 1) <= 0.3;
    const compatibleArea = (other: ComparableEntry) => other.property.floorAreaM2 === null || similarArea(other);
    const areas = [
      { kind: "nearby", candidates: nearby },
      { kind: "borough", candidates: borough },
    ] as const;
    const filters = floor ? [similarArea, compatibleArea] : [null];
    for (const filter of filters) {
      for (const { kind, candidates } of areas) {
        const matches = filter ? candidates.filter(filter) : candidates;
        if (matches.length < MIN_COMPARABLES) continue;
        const middle = Math.floor(matches.length / 2);
        const middleRent = matches[middle].property.monthlyRent;
        const rent = matches.length % 2 ? middleRent : (matches[middle - 1].property.monthlyRent + middleRent) / 2;
        return {
          rent: money(rent),
          source: property.isSynthetic
            ? `Simulated ${kind} asking-rent median`
            : `Median ${kind} asking rent in this dataset`,
          kind,
          count: matches.length,
        };
      }
    }
  }

  const official = officialRentBenchmark(property);
  if (official) return official;
  if (property.marketRent && property.marketRent > 0 && property.marketBenchmarkSource &&
    (property.comparableCount === null || property.comparableCount >= MIN_COMPARABLES)) {
    return {
      rent: property.marketRent, source: property.marketBenchmarkSource,
      kind: "provided", count: property.comparableCount,
    };
  }
  return null;
}

function benchmarkScore(value: number | null, compare: number | null, sensitivity: number) {
  if (value === null || compare === null) return null;
  if (compare === 0) return value === 0 ? 50 : clampScore(50 - value * 0.4);
  return clampScore(50 + (compare - value) / compare * sensitivity);
}

function meetsMin(value: number | null, limit: number | null) {
  return limit === null || (value !== null && value >= limit);
}

function meetsMax(value: number | null, limit: number | null) {
  return limit === null || (value !== null && value <= limit);
}

function matches(
  property: RentalProperty,
  preferences: Preferences,
  total: number | null,
  commute: number | null,
) {
  const allowedBoroughs = preferences.boroughs.map(label);
  const bills = Object.values(property.includedBills);
  const budgetMatch = preferences.budgetType === "total"
    ? meetsMax(total, preferences.maxTotal) : meetsMax(property.monthlyRent, preferences.maxRent);
  return budgetMatch
    && meetsMin(property.bedrooms, preferences.minBedrooms)
    && meetsMin(property.floorAreaM2, preferences.minFloorArea)
    && meetsMax(commute, preferences.maxCommute)
    && (!preferences.propertyType || preferences.propertyType === "any" || label(property.propertyType) === label(preferences.propertyType))
    && (preferences.rentalType === "any" || property.rentalType === preferences.rentalType)
    && (allowedBoroughs.length === 0 || allowedBoroughs.includes(label(property.borough)))
    && (preferences.furnished === "any" || property.furnished === (preferences.furnished === "furnished"))
    && (preferences.billsIncluded === "any" || (preferences.billsIncluded === "all"
      ? bills.every((bill) => bill === true) : bills.some((bill) => bill === true)))
    && preferences.requiredAmenities.every((name) => amenities(property).includes(label(name)));
}

function safetyBasis(safety: SafetyData) {
  if (safety.score === null) return null;
  return safety.scoreBasis ?? [safety.source, safety.granularity, safety.crimeRateUnit].join("|");
}

function compareBasis(properties: RentalProperty[]) {
  const counts = new Map<string, { coverage: number; primary: number }>();
  for (const property of properties) {
    const primary = safetyBasis(property.safety);
    const borough = property.boroughSafety && safetyBasis(property.boroughSafety);
    for (const basis of new Set([primary, borough])) {
      if (!basis) continue;
      const entry = counts.get(basis) ?? { coverage: 0, primary: 0 };
      entry.coverage++;
      if (basis === primary) entry.primary++;
      counts.set(basis, entry);
    }
  }
  return Array.from(counts).sort(([nameA, a], [nameB, b]) =>
    b.coverage - a.coverage || b.primary - a.primary || nameA.localeCompare(nameB))[0]?.[0];
}

function comparableSafetyData(property: RentalProperty, basis: string | undefined): SafetyData | null {
  if (safetyBasis(property.safety) === basis) return property.safety;
  if (property.boroughSafety && safetyBasis(property.boroughSafety) === basis) return property.boroughSafety;
  return null;
}

function explain(row: RankedProperty, preferences: Preferences): string[] {
  const messages: string[] = [];
  const { property, marketBenchmark, marketDiscountPercent, potentialAnnualRentSaving, scores, commute, safetyUsed } = row;
  if (marketBenchmark && marketDiscountPercent !== null) {
    const change = Math.abs(marketDiscountPercent).toFixed(1);
    const direction = marketDiscountPercent >= 0 ? "below" : "above";
    messages.push(`${change}% ${direction} the benchmark of ${currency.format(marketBenchmark.rent)} per month. ${marketBenchmark.source}.`);
    if (potentialAnnualRentSaving && potentialAnnualRentSaving > 0) {
      messages.push(`${currency.format(potentialAnnualRentSaving)} estimated annual rent difference against that benchmark.`);
    }
  } else {
    messages.push("A rent benchmark is unavailable for this property.");
  }
  if (commute?.minutes !== null && commute?.minutes !== undefined) {
    const wording = commute.method === "tfl" ? "TfL journey estimate" : "distance-based commute estimate";
    messages.push(`${commute.minutes}-minute ${wording} to ${commute.destination || preferences.destination}.`);
  }
  if (scores.safety !== null && safetyUsed) {
    messages.push(`Recorded-crime score of ${Math.round(scores.safety)}/100 using ${safetyUsed.granularity ?? "area"} data shared across comparable listings.`);
  } else if (property.safety.score !== null) {
    messages.push("The safety score uses a different source or geographical level from most listings and is excluded from this ranking.");
  }
  if (scores.space !== null && scores.space >= 55) {
    messages.push("Lower rent per square metre than comparable properties in this dataset.");
  }
  if (row.additionalMonthlyCosts !== null) {
    messages.push(`${currency.format(row.additionalMonthlyCosts)} per month in additional housing costs under your household settings.`);
  }
  if (row.costs.councilTax.status === "exempt") {
    messages.push("Your selected household exemption reduces council tax to £0.");
  }
  return messages;
}

function sortRows(a: RankedProperty, b: RankedProperty, sort: SortOrder, hasCoverage: (row: RankedProperty) => boolean) {
  switch (sort) {
    case "cost": return (a.trueMonthlyCost ?? Infinity) - (b.trueMonthlyCost ?? Infinity);
    case "commute": return (a.commuteMinutes ?? Infinity) - (b.commuteMinutes ?? Infinity);
    case "safety": return (b.scores.safety ?? -1) - (a.scores.safety ?? -1);
    case "space": return (b.property.floorAreaM2 ?? -1) - (a.property.floorAreaM2 ?? -1);
    case "value": {
      // A score with less than half the requested weight represented cannot outrank an adequately covered listing.
      const coverageDifference = Number(hasCoverage(b)) - Number(hasCoverage(a));
      if (coverageDifference) return coverageDifference;
      return (b.finalScore ?? -1) - (a.finalScore ?? -1) || b.dataConfidence - a.dataConfidence;
    }
  }
}

function propertyCosts(properties: RentalProperty[], preferences: Preferences) {
  return new Map(properties.map((property) => [property.id, calculateCosts(property, preferences)]));
}

export function selectCommuteCandidates(properties: RentalProperty[], preferences: Preferences): RentalProperty[] {
  const costs = propertyCosts(properties, preferences);
  const filters = { ...preferences, maxCommute: null };
  const candidates = properties.filter((property) =>
    matches(property, filters, costs.get(property.id)!.trueMonthlyCost, null),
  );
  const basis = compareBasis(candidates);
  return candidates.filter((property) => meetsMin(comparableSafetyData(property, basis)?.score ?? null, filters.minSafety));
}

export function rankProperties(
  properties: RentalProperty[],
  preferences: Preferences,
  commutes: Commutes = {},
): RankedProperty[] {
  const { entries, groups } = comparableIndex(properties);
  const costs = propertyCosts(properties, preferences);
  const groupCosts = new Map<string, PeerValues>();
  const candidates = entries.flatMap((entry) => {
    const property = entry.property;
    const cost = costs.get(property.id)!;
    const commute = Object.hasOwn(commutes, property.id)
      ? commutes[property.id]
      : estimateCommute(property, preferences.destination);
    return matches(property, preferences, cost.trueMonthlyCost, commute.minutes)
      ? [{ entry, property, cost, commute }] : [];
  });
  const rows: RankedProperty[] = [];
  const comparableSafety = compareBasis(candidates.map(({ property }) => property));
  const commuteLimit = Math.max(15, preferences.maxCommute ?? 60);
  const weight = (factor: ScoreFactor) => Math.max(0, Number(preferences.weights[factor]) || 0);
  const possibleWeight = rankingFactors.reduce((sum, factor) => sum + weight(factor), 0);
  const weightedFactors = rankingFactors.filter((factor) => weight(factor) > 0);
  const minimumFactors = Math.min(weightedFactors.length, 2);
  const hasCoverage = (row: RankedProperty) => row.dataCoverage >= 50 &&
    weightedFactors.filter((factor) => row.scores[factor] !== null).length >= minimumFactors;

  for (const { entry, property, cost, commute } of candidates) {
    const safetyUsed = comparableSafetyData(property, comparableSafety);
    const safetyScore = safetyUsed?.score ?? null;
    if (!meetsMin(safetyScore, preferences.minSafety)) continue;

    const group = groups.get(entry.groupKey);
    let costValues = groupCosts.get(entry.groupKey);
    if (!costValues && group) {
      costValues = indexPeerValues(group.byRent, ({ property: other }) => costs.get(other.id)!.additionalMonthlyCosts);
      groupCosts.set(entry.groupKey, costValues);
    }
    if (entry.marketBenchmark === undefined) entry.marketBenchmark = comparableMarket(entry, group);
    const marketBenchmark = entry.marketBenchmark ? { ...entry.marketBenchmark } : null;
    const marketDiscountPercent = marketBenchmark
      ? (marketBenchmark.rent - property.monthlyRent) / marketBenchmark.rent * 100 : null;
    const pricePerSquareMeter = entry.pricePerSquareMeter;
    const knownFeatures = new Set(amenities(property).filter((name) => eligibleAmenities.has(name)));
    const amenityCount = knownFeatures.size + Number(property.furnished === true);
    const scores: Scores = {
      marketValue: marketDiscountPercent === null ? null : clampScore(50 + marketDiscountPercent * 1.6),
      commute: commute.minutes === null ? null : clampScore(100 - commute.minutes / commuteLimit * 65),
      safety: safetyScore === null ? null : clampScore(safetyScore),
      space: benchmarkScore(pricePerSquareMeter, peerMedian(group?.spaceValues, property.id), 140),
      additionalCosts: benchmarkScore(cost.additionalMonthlyCosts, peerMedian(costValues, property.id), 100),
      amenities: property.amenitiesKnown || amenityCount > 0 ? clampScore(amenityCount * 16) : null,
    };

    const costTrust = { estimated: 0.67, reported: 0.84, unavailable: 0, included: 1, exempt: 1, verified: 1 };
    const costConfidence = Object.values(cost.costs).reduce((sum, item) => sum + costTrust[item.status], 0) / 5;
    const confidence: Record<ScoreFactor, number> = {
      marketValue: marketBenchmark?.kind === "official" ? 0.7 : property.isSynthetic ? 0.62 : marketBenchmark?.kind === "provided" ? 0.65 : 0.9,
      commute: reliability[commute.confidence ?? (commute.method === "tfl" ? "high" : "low")],
      safety: reliability[safetyUsed?.confidence ?? "medium"],
      space: property.isSynthetic ? 0.65 : 0.88,
      additionalCosts: costConfidence,
      amenities: property.amenitiesKnown ? 0.9 : 0.62,
    };
    let scoredWeight = 0;
    let scoreTotal = 0;
    let confidenceTotal = 0;
    for (const factor of rankingFactors) {
      const score = scores[factor];
      if (score === null) continue;
      scoredWeight += weight(factor);
      scoreTotal += weight(factor) * score;
      confidenceTotal += weight(factor) * confidence[factor];
    }
    const row: RankedProperty = {
      property,
      ...cost,
      commute,
      commuteMinutes: commute.minutes,
      safetyUsed,
      marketBenchmark,
      marketDiscountPercent,
      potentialAnnualRentSaving: marketBenchmark ? money((marketBenchmark.rent - property.monthlyRent) * 12) : null,
      pricePerSquareMeter,
      scores,
      finalScore: scoredWeight ? Math.round(scoreTotal / scoredWeight * 10) / 10 : null,
      dataConfidence: possibleWeight ? Math.round(confidenceTotal / possibleWeight * 100) : 0,
      dataCoverage: possibleWeight ? Math.round(scoredWeight / possibleWeight * 100) : 0,
      explanations: [],
    };
    row.explanations = explain(row, preferences);
    rows.push(row);
  }

  return rows.sort((a, b) => sortRows(a, b, preferences.sort, hasCoverage)
    || a.property.monthlyRent - b.property.monthlyRent
    || a.property.id.localeCompare(b.property.id));
}
