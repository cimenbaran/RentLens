import areas from "../data/demo-areas.json";
import { londonBorough } from "./london-boroughs";
import type { IncludedBills, PropertyDataset, RentalProperty, SafetyData } from "./types";

export const unknownBills: IncludedBills = {
  electricity: null,
  heating: null,
  water: null,
  broadband: null,
  councilTax: null,
};

export const unknownSafety: SafetyData = {
  score: null,
  annualCrimeRate: null,
  crimeRateUnit: null,
  relativeRating: null,
  source: null,
  granularity: null,
  dataDate: null,
  confidence: "unavailable",
};

const demoSource = "RentLens synthetic demo";
const demoDate = "2026-12-03T00:00:00.000Z";

interface ListingExample {
  title: string;
  propertyType: string;
  rentalType?: RentalProperty["rentalType"];
  rentAdjustment: number;
  bedrooms: number;
  floorAreaM2: number | null;
  furnished: boolean | null;
  epcRating: string | null;
  heatingType: string | null;
  councilTaxBand: string | null;
  amenities: string[];
  includedBills?: Partial<IncludedBills>;
}

const examples: ListingExample[] = [
  {
    title: "One-bed conversion", propertyType: "Flat", rentAdjustment: -120, bedrooms: 1,
    floorAreaM2: 52, furnished: true, epcRating: "C", heatingType: "gas", councilTaxBand: "B",
    amenities: ["Storage", "Modern kitchen"],
  },
  {
    title: "Garden flat", propertyType: "Flat", rentAdjustment: 20, bedrooms: 1,
    floorAreaM2: 55, furnished: false, epcRating: "C", heatingType: "gas", councilTaxBand: "B",
    amenities: ["Garden", "Storage"], includedBills: { water: true },
  },
  {
    title: "Top-floor flat", propertyType: "Flat", rentAdjustment: -165, bedrooms: 1,
    floorAreaM2: 36, furnished: false, epcRating: "E", heatingType: "electric", councilTaxBand: "C",
    amenities: [],
  },
  {
    title: "Apartment with balcony", propertyType: "Flat", rentAdjustment: 115, bedrooms: 1,
    floorAreaM2: 48, furnished: true, epcRating: "B", heatingType: "electric", councilTaxBand: "C",
    amenities: ["Balcony", "Lift", "Modern kitchen"], includedBills: { broadband: true },
  },
  {
    title: "Courtyard apartment", propertyType: "Flat", rentAdjustment: 185, bedrooms: 1,
    floorAreaM2: 48, furnished: true, epcRating: "B", heatingType: "electric", councilTaxBand: "C",
    amenities: ["Gym", "Concierge", "Lift"],
  },
  {
    title: "Period flat", propertyType: "Flat", rentAdjustment: 60, bedrooms: 1,
    floorAreaM2: 51, furnished: false, epcRating: "D", heatingType: "gas", councilTaxBand: "B",
    amenities: ["Storage"],
  },
  {
    title: "Ground-floor flat", propertyType: "Flat", rentAdjustment: 45, bedrooms: 1,
    floorAreaM2: null, furnished: null, epcRating: null, heatingType: null, councilTaxBand: null,
    amenities: ["Step-free access"],
  },
  {
    title: "Two-bedroom apartment", propertyType: "Flat", rentAdjustment: 520, bedrooms: 2,
    floorAreaM2: 74, furnished: true, epcRating: "C", heatingType: "electric", councilTaxBand: "D",
    amenities: ["Balcony", "Lift", "Parking"],
  },
  {
    title: "Double room in a house share", propertyType: "Room", rentalType: "room", rentAdjustment: -725,
    bedrooms: 1, floorAreaM2: 16, furnished: true, epcRating: null, heatingType: "gas", councilTaxBand: null,
    amenities: ["Garden"], includedBills: { electricity: true, heating: true, water: true, broadband: true, councilTax: true },
  },
  {
    title: "Three-bedroom terrace", propertyType: "House", rentAdjustment: 1050, bedrooms: 3,
    floorAreaM2: 101, furnished: false, epcRating: "D", heatingType: "gas", councilTaxBand: "E",
    amenities: ["Garden", "Parking", "Storage"],
  },
];

export function getDemoListings(): PropertyDataset {
  // Area markers are postcode district centres from Postcodes.io, with no fictional street coordinates.
  const properties: RentalProperty[] = areas.flatMap((area, areaIndex) => examples.map((example, index) => {
    const layoutAdjustment = ((areaIndex * 3 + index * 7) % 9) - 4;
    return {
      id: `demo-${area.district.toLowerCase()}-${index + 1}`,
      title: `${example.title} in ${area.area}`,
      description: "Fictional rental for comparing costs and rankings. Map position represents the postcode district.",
      address: null,
      postcode: null,
      borough: area.borough,
      lsoa: null,
      latitude: area.latitude,
      longitude: area.longitude,
      locationPrecision: "area",
      area: area.area,
      localAuthorityCode: londonBorough(area.borough).code,
      propertyType: example.propertyType,
      rentalType: example.rentalType ?? "entire-property",
      monthlyRent: area.baseRent + example.rentAdjustment + layoutAdjustment * 5,
      bedrooms: example.bedrooms,
      bathrooms: example.rentalType === "room" ? null : example.bedrooms > 1 ? 2 : 1,
      floorAreaM2: example.floorAreaM2 === null ? null : example.floorAreaM2 + layoutAdjustment,
      furnished: example.furnished,
      epcRating: example.epcRating,
      heatingType: example.heatingType,
      amenities: [...example.amenities],
      amenitiesKnown: true,
      includedBills: { ...unknownBills, ...example.includedBills },
      marketRent: null,
      marketBenchmarkSource: null,
      comparableCount: null,
      councilTaxBand: example.councilTaxBand,
      annualCouncilTax: null,
      councilTaxSource: null,
      safety: { ...unknownSafety },
      imageUrls: [],
      listingUrl: null,
      source: demoSource,
      fetchedAt: demoDate,
      isSynthetic: true,
    };
  }));

  return { properties, mode: "demo", updatedAt: demoDate };
}
