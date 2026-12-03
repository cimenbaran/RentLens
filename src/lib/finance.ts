import councilTaxRates from "@/data/council-tax-2026-27.json";
import onsRents from "@/data/ons-rents-2026-10.json";
import type { CostItem, IncludedBills, MarketBenchmark, Preferences, RentalProperty } from "./types";

export const COUNCIL_TAX_SOURCE = "MHCLG council tax 2026–27, Table 10";
export const COUNCIL_TAX_SOURCE_URL =
  "https://www.gov.uk/government/statistics/council-tax-levels-set-by-local-authorities-in-england-2026-to-2027";
export const ENERGY_SOURCE = "Ofgem Direct Debit average rates, Oct–Dec 2026";
export const ENERGY_SOURCE_URL =
  "https://www.ofgem.gov.uk/your-energy-supply/your-energy-bill/energy-price-cap-unit-rates-and-standing-charges";
export const ONS_RENT_SOURCE_URL =
  "https://www.ons.gov.uk/economy/inflationandpriceindices/datasets/priceindexofprivaterentsukmonthlypricestatistics";

const BAND_PARTS: Record<string, number> = { A: 6, B: 7, C: 8, D: 9, E: 11, F: 13, G: 15, H: 18 };
const TAX_MULTIPLIER = { exempt: 0, included: 0, "discount-25": 0.75, "discount-50": 0.5, full: 1 };
const DAYS_PER_MONTH = 365 / 12;

export const defaultUtilityAssumptions = {
  electricityKwh: 0.2632,
  electricityStandingDaily: 0.5483,
  gasKwh: 0.0797,
  gasStandingDaily: 0.2968,
  baseElectricKwhPerMonth: 55,
  electricKwhPerOccupant: 48,
  electricKwhPerBedroom: 9,
  heatKwhPerSquareMeterYear: 95,
  hotWaterKwhPerOccupantMonth: 75,
  waterBasePerMonth: 18,
  waterPerOccupantPerMonth: 12,
  broadbandPerMonth: 28,
};

function boroughKey(value: string | null): string {
  return (value ?? "").toLowerCase().replace(/&/g, "and").replace(/^london borough of\s+/, "").trim();
}

const bandDRates = new Map(Object.entries(councilTaxRates).map(([key, value]) => [boroughKey(key), value]));
const boroughRents = new Map(Object.entries(onsRents).map(([key, value]) => [boroughKey(key), value]));

export function officialRentBenchmark(property: RentalProperty): MarketBenchmark | null {
  if (property.rentalType !== "entire-property" || !property.bedrooms || property.bedrooms < 1) return null;
  const rent = boroughRents.get(boroughKey(property.borough))?.[Math.min(property.bedrooms, 4) - 1];
  return rent ? {
    rent,
    source: "ONS PIPR average private rent · borough and bedrooms",
    kind: "official",
    count: null,
    date: "October 2026",
    sourceUrl: ONS_RENT_SOURCE_URL,
  } : null;
}

function councilTax(property: RentalProperty, status: Preferences["councilTaxStatus"]): CostItem {
  if (property.includedBills.councilTax === true || status === "included") {
    return { amount: 0, status: "included", source: property.includedBills.councilTax === true ? "Listing" : "Your household settings" };
  }
  if (status === "exempt") return { amount: 0, status: "exempt", source: "Your household settings" };

  const multiplier = TAX_MULTIPLIER[status];
  const exactMatch = !!property.councilTaxMatchedAddress && /^Crystal Roof\b/.test(property.councilTaxSource ?? "");
  if (property.rentalType !== "entire-property" && (property.annualCouncilTax === null || exactMatch)) {
    return { amount: null, status: "unavailable", source: "Listing", note: "Your share of the dwelling's council tax is unknown." };
  }
  if (property.annualCouncilTax != null && property.annualCouncilTax >= 0) {
    return {
      amount: money(property.annualCouncilTax * multiplier / 12),
      status: property.isSynthetic ? "estimated" : exactMatch ? "verified" : "reported",
      source: property.councilTaxSource ?? "Listing-reported annual council tax",
      sourceUrl: exactMatch ? "https://crystalroof.co.uk/api-docs/method/council-tax-by-address" : undefined,
      note: [property.councilTaxYear, property.councilTaxMatchedAddress].filter(Boolean).join(" · ") || undefined,
    };
  }
  const bandD = bandDRates.get(boroughKey(property.borough));
  if (bandD === undefined) {
    return { amount: null, status: "unavailable", source: "Council tax", note: "No borough or property amount available." };
  }
  const band = property.councilTaxBand?.toUpperCase();
  const knownBand = band && BAND_PARTS[band] ? band : null;

  return {
    amount: money(bandD * (BAND_PARTS[knownBand ?? "D"] / 9) * multiplier / 12),
    status: "estimated",
    source: COUNCIL_TAX_SOURCE,
    sourceUrl: COUNCIL_TAX_SOURCE_URL,
    note: knownBand ? `Band ${knownBand} calculated from the published borough Band D rate.` : "Band D assumed because the listing does not give a band.",
  };
}

export const money = (amount: number) => Math.round(amount * 100) / 100;

function utility(inclusion: boolean | null, amount: number, source: string, note: string, room: boolean): CostItem {
  if (inclusion === true) return { amount: 0, status: "included", source: "Listing" };
  if (inclusion === null && room) {
    return { amount: null, status: "unavailable", source: "Listing", note: "Your share of household bills is unknown." };
  }
  return {
    amount: money(amount),
    status: "estimated",
    source,
    sourceUrl: source === ENERGY_SOURCE ? ENERGY_SOURCE_URL : undefined,
    note: inclusion === null ? `${note} Assumes this bill is paid separately.` : note,
  };
}

export function calculateCosts(
  property: RentalProperty,
  preferences: Pick<Preferences, "occupants" | "councilTaxStatus">,
  assumptions = defaultUtilityAssumptions,
) {
  const occupants = Math.max(1, Math.min(12, Math.round(preferences.occupants)));
  const room = property.rentalType === "room";
  const bedrooms = room ? 3 : property.bedrooms ?? 1;
  const area = room ? 75 : property.floorAreaM2 && property.floorAreaM2 > 0
    ? property.floorAreaM2
    : 35 + bedrooms * 12;
  const epcFactor = ({ A: 0.65, B: 0.75, C: 0.88, D: 1, E: 1.18, F: 1.35, G: 1.55 } as Record<string, number>)[
    property.epcRating?.trim().charAt(0).toUpperCase() ?? ""
  ] ?? 1;
  const heating = property.heatingType?.toLowerCase() ?? "";
  const electricHeat = /electric|heat pump|storage heater/.test(heating);
  const heatPump = heating.includes("heat pump");
  const otherHeating = /oil|biomass|lpg|district|communal|solid fuel/.test(heating);
  const uncertainShare = property.rentalType !== "entire-property";
  // For rooms known to have separate bills, estimate a per-occupant share of a three-person home.
  const share = room ? Math.min(1, occupants / 3) : 1;
  const modeledOccupants = room ? Math.max(3, occupants) : occupants;
  const electricUsage = assumptions.baseElectricKwhPerMonth
    + modeledOccupants * assumptions.electricKwhPerOccupant
    + bedrooms * assumptions.electricKwhPerBedroom;
  const heatingUsage = assumptions.heatKwhPerSquareMeterYear * area * epcFactor / 12
    + assumptions.hotWaterKwhPerOccupantMonth * modeledOccupants;
  const electricity = (electricUsage * assumptions.electricityKwh
    + DAYS_PER_MONTH * assumptions.electricityStandingDaily) * share;
  const gasHeating = (heatingUsage * assumptions.gasKwh
    + DAYS_PER_MONTH * assumptions.gasStandingDaily) * share;
  const electricHeating = heatingUsage * assumptions.electricityKwh * share / (heatPump ? 2.8 : 1);
  const water = (assumptions.waterBasePerMonth + modeledOccupants * assumptions.waterPerOccupantPerMonth) * share;
  const broadband = assumptions.broadbandPerMonth * share;
  const roomNote = room ? " Estimated share of a 75 m², three-bedroom dwelling with at least three occupants." : "";

  const heatingCovered = property.includedBills.heating === true || (electricHeat && property.includedBills.electricity === true);
  const heatingItem: CostItem = heatingCovered
    ? { amount: 0, status: "included", source: "Listing", note: electricHeat && property.includedBills.electricity === true ? "Electric heating is covered by included electricity." : undefined }
    : otherHeating
      ? { amount: null, status: "unavailable", source: "Heating type reported by listing", note: "A tariff is required to estimate this heating system." }
      : utility(
        property.includedBills.heating,
        electricHeat ? electricHeating : gasHeating,
        ENERGY_SOURCE,
        [electricHeat ? "Estimated electric heating. Standing charge is in electricity." :
          heating ? "Estimated gas heating, including a standing charge." : "Assumes mains gas heating, including a standing charge.",
        property.floorAreaM2 || room ? "" : "Floor area estimated from bedrooms.",
        property.epcRating ? "" : "Baseline energy efficiency assumed."].filter(Boolean).join(" ") + roomNote,
        uncertainShare,
      );

  const costs: Record<keyof IncludedBills, CostItem> = {
    electricity: utility(property.includedBills.electricity, electricity, ENERGY_SOURCE, "Estimated usage and standing charge for your household." + roomNote, uncertainShare),
    heating: heatingItem,
    water: utility(property.includedBills.water, water, "RentLens water allowance", "Monthly allowance based on household size." + roomNote, uncertainShare),
    broadband: utility(property.includedBills.broadband, broadband, "RentLens broadband allowance", "Monthly broadband allowance." + roomNote, uncertainShare),
    councilTax: councilTax(property, preferences.councilTaxStatus),
  };

  const amounts = Object.values(costs).map((item) => item.amount);
  const additionalMonthlyCosts = amounts.every((amount): amount is number => amount !== null)
    ? money(amounts.reduce((sum, amount) => sum + amount, 0))
    : null;
  const trueMonthlyCost = additionalMonthlyCosts === null ? null : money(property.monthlyRent + additionalMonthlyCosts);

  return {
    costs,
    monthlyElectricity: costs.electricity.amount,
    monthlyHeating: costs.heating.amount,
    monthlyWater: costs.water.amount,
    monthlyBroadband: costs.broadband.amount,
    monthlyCouncilTax: costs.councilTax.amount,
    additionalMonthlyCosts,
    trueMonthlyCost,
    trueAnnualCost: trueMonthlyCost === null ? null : money(trueMonthlyCost * 12),
  };
}
