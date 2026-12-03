import { validCoordinates } from "../commute-estimate";
import type { RentalProperty, SafetyData } from "../types";
import { CrystalRoofProvider } from "./crystal-roof";
import { boroughSafety, PoliceDataProvider } from "./police";
import { lookupPostcode } from "./postcodes";

const crystalRoof = new CrystalRoofProvider();
const policeData = new PoliceDataProvider();

const unavailableSafety: SafetyData = {
  score: null,
  annualCrimeRate: null,
  crimeRateUnit: null,
  relativeRating: null,
  source: null,
  granularity: null,
  dataDate: null,
  confidence: "unavailable",
};

export function withBoroughSafety(property: RentalProperty): RentalProperty {
  const official = boroughSafety(property.borough);
  if (!official) return property.boroughSafety ? { ...property, boroughSafety: undefined } : property;

  const hasSafety = property.safety.score !== null || property.safety.annualCrimeRate !== null;
  if (!hasSafety) return { ...property, safety: official, boroughSafety: undefined };
  if (property.safety.scoreBasis === official.scoreBasis) {
    return property.boroughSafety ? { ...property, boroughSafety: undefined } : property;
  }
  return { ...property, boroughSafety: official };
}

export async function enrichProperty(input: RentalProperty, exactCouncilTax = false): Promise<RentalProperty> {
  if (input.isSynthetic) return withBoroughSafety(input);

  const geocoded = input.postcode ? await lookupPostcode(input.postcode) : null;
  const property = { ...input };
  if (geocoded) {
    property.postcode = geocoded.postcode;
    property.borough = geocoded.borough ?? input.borough;
    property.lsoa = geocoded.lsoa ?? input.lsoa;
    property.ward = geocoded.ward ?? input.ward;
    property.msoa = geocoded.msoa ?? input.msoa;
    property.wardCode = geocoded.codes.admin_ward ?? input.wardCode;
    property.lsoaCode = geocoded.lsoaCode ?? input.lsoaCode;
    property.msoaCode = geocoded.msoaCode ?? input.msoaCode;
    property.localAuthorityCode = geocoded.localAuthorityCode ?? input.localAuthorityCode;
    if (!validCoordinates(input) || input.locationPrecision === "area" || input.locationPrecision === "unknown") {
      property.latitude = geocoded.latitude;
      property.longitude = geocoded.longitude;
      property.locationPrecision = "postcode";
    }
  }

  const crystal = property.postcode
    ? await crystalRoof.crimeByPostcode(property.postcode, property.lsoaCode)
    : null;

  const councilTax = exactCouncilTax && property.annualCouncilTax === null && property.includedBills.councilTax !== true
    ? await crystalRoof.councilTaxByAddress(property)
    : null;
  const provided = property.safety.source && (property.safety.score !== null || property.safety.annualCrimeRate !== null)
    ? property.safety
    : null;
  const areaSafety = crystal?.score != null ? crystal : (provided ?? boroughSafety(property.borough) ?? crystal);

  let safety = areaSafety;
  if (!safety && validCoordinates(property)) {
    safety = await policeData.localCrimeCount(property);
  }

  return withBoroughSafety({ ...property, ...councilTax, safety: safety ?? unavailableSafety });
}
