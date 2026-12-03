export type RentalType = "entire-property" | "room" | "unknown";
export type DataMode = "demo" | "live" | "imported";
export type Confidence = "high" | "medium" | "low" | "unavailable";

export interface IncludedBills {
  electricity: boolean | null;
  heating: boolean | null;
  water: boolean | null;
  broadband: boolean | null;
  councilTax: boolean | null;
}

export interface SafetyData {
  score: number | null;
  annualCrimeRate: number | null;
  crimeRateUnit: string | null;
  relativeRating: number | null;
  source: string | null;
  granularity: string | null;
  dataDate: string | null;
  confidence?: Confidence;
  methodology?: string;
  scoreBasis?: string;
  crimeBreakdown?: Record<string, number>;
  recordedCount?: number | null;
  sourceUrl?: string;
}

export interface PmiListingDetails {
  portal: string | null;
  firstSeenAt: string | null;
  lastCheckedAt: string | null;
  updatedAt: string | null;
  reportedFloorArea: string | null;
  uprn: string | null;
  priceHistory: Array<{ date: string; type: string; price: number | null; status: string | null }>;
}

export interface RentalProperty {
  id: string;
  title: string;
  description: string | null;
  address: string | null;
  postcode: string | null;
  borough: string | null;
  lsoa: string | null;
  latitude: number | null;
  longitude: number | null;
  locationPrecision?: "address" | "postcode" | "area" | "unknown";
  area?: string | null;
  ward?: string | null;
  msoa?: string | null;
  wardCode?: string | null;
  lsoaCode?: string | null;
  msoaCode?: string | null;
  localAuthorityCode?: string | null;
  propertyType: string;
  rentalType: RentalType;
  monthlyRent: number;
  bedrooms: number | null;
  bathrooms: number | null;
  floorAreaM2: number | null;
  furnished: boolean | null;
  epcRating: string | null;
  heatingType: string | null;
  amenities: string[];
  amenitiesKnown?: boolean;
  includedBills: IncludedBills;
  marketRent: number | null;
  marketBenchmarkSource: string | null;
  comparableCount: number | null;
  councilTaxBand: string | null;
  annualCouncilTax: number | null;
  councilTaxSource: string | null;
  councilTaxYear?: string | null;
  councilTaxMatchedAddress?: string | null;
  safety: SafetyData;
  boroughSafety?: SafetyData;
  imageUrls: string[];
  listingUrl: string | null;
  source: string;
  fetchedAt: string;
  listedAt?: string | null;
  availableAt?: string | null;
  isSynthetic?: boolean;
  pmi?: PmiListingDetails;
}

export interface PropertyDataset {
  properties: RentalProperty[];
  mode: DataMode;
  updatedAt: string;
  provider?: "propertydata" | "pmi";
  expiresAt?: string;
}

export interface CommuteOrigin {
  id: string;
  postcode: string | null;
  latitude: number | null;
  longitude: number | null;
  locationPrecision?: RentalProperty["locationPrecision"];
}

export interface CommuteData {
  minutes: number | null;
  source: string;
  method: "tfl" | "distance" | "unavailable";
  confidence?: Confidence;
  destination?: string;
  station?: string | null;
  walkingDistanceM?: number | null;
  changes?: number | null;
  modes?: string[];
  distanceKm?: number | null;
  dataDate?: string;
  notes?: string;
}

export type Commutes = Record<string, CommuteData>;
export type ScoreFactor = "marketValue" | "commute" | "safety" | "space" | "additionalCosts" | "amenities";
export type ScoreWeights = Record<ScoreFactor, number>;
export type Scores = Record<ScoreFactor, number | null>;
export type CouncilTaxStatus = "exempt" | "discount-25" | "discount-50" | "full" | "included";
export type SortOrder = "value" | "cost" | "safety" | "commute" | "space";
export type BudgetType = "rent" | "total";

export interface Preferences {
  budgetType: BudgetType;
  maxRent: number | null;
  maxTotal: number | null;
  minBedrooms: number | null;
  minFloorArea: number | null;
  propertyType: string;
  rentalType: RentalType | "any";
  boroughs: string[];
  destination: string;
  maxCommute: number | null;
  minSafety: number | null;
  occupants: number;
  councilTaxStatus: CouncilTaxStatus;
  furnished: "any" | "furnished" | "unfurnished";
  billsIncluded: "any" | "some" | "all";
  requiredAmenities: string[];
  weights: ScoreWeights;
  sort: SortOrder;
}

export interface CostItem {
  amount: number | null;
  status: "included" | "exempt" | "reported" | "verified" | "estimated" | "unavailable";
  source: string;
  sourceUrl?: string;
  note?: string;
}

export interface MarketBenchmark {
  rent: number;
  source: string;
  kind: "nearby" | "borough" | "official" | "provided";
  count: number | null;
  date?: string;
  sourceUrl?: string;
}

export interface RankedProperty {
  property: RentalProperty;
  monthlyElectricity: number | null;
  monthlyHeating: number | null;
  monthlyWater: number | null;
  monthlyBroadband: number | null;
  monthlyCouncilTax: number | null;
  additionalMonthlyCosts: number | null;
  trueMonthlyCost: number | null;
  trueAnnualCost: number | null;
  costs: Record<keyof IncludedBills, CostItem>;
  commuteMinutes: number | null;
  commute: CommuteData | null;
  safetyUsed: SafetyData | null;
  marketBenchmark: MarketBenchmark | null;
  marketDiscountPercent: number | null;
  potentialAnnualRentSaving: number | null;
  pricePerSquareMeter: number | null;
  scores: Scores;
  finalScore: number | null;
  dataConfidence: number;
  dataCoverage: number;
  explanations: string[];
}
