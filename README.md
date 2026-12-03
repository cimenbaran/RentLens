# RentLens

RentLens compares London rentals by estimated housing cost, commute, recorded crime, space and asking rent. It runs locally with Next.js and stores imported listings and provider caches as JSON.

## Run locally

Use Node.js 20.9 or later. From the RentLens directory, run:

```bash
npm ci && npm run dev
```

Open [localhost:3000](http://localhost:3000). The demo works without provider keys. The OpenStreetMap basemap needs internet access. A bundled London borough outline keeps mapped results visible if map tiles fail. [GLA and Ordnance Survey borough boundaries](https://data.london.gov.uk/dataset/london-boroughs-e55pw)

## Try the hackathon demo

The default search is an entire flat with at least one bedroom, a £1,800 all-in monthly budget, UCL Main Campus, a 45-minute commute limit and a council-tax-exempt household.

1. Open a top-ranked property to inspect the total cost, benchmark, commute, safety data and individual score contributions.
2. Change **Council tax status** to **Full council tax**. The total and the set of properties within budget update.
3. Increase **Area safety** under **Ranking weights**. Compare the order and score explanations.
4. Change **Destination** to **Canary Wharf**. Then try **Rent only** to see which properties pass an advertised-rent budget.
5. Sort by **Total cost** and compare the cheapest result with the top result under **Overall value**.

The bundled 120 properties are fictional. Their map positions are real postcode district centroids, and the photos are generated illustrations. The properties have no advertising URLs. Borough crime data and council tax rates come from official publications. Demo comparable rents come from other fictional properties.

## Bring listings and keys

Use **Import data** in the dashboard to upload CSV or JSON you have permission to use. CSV needs a header row. JSON can be an array of listings or an object with a `properties` array. For example:

```json
[
  {
    "id": "authorized-feed-101",
    "title": "Rental from an authorized feed",
    "monthlyRent": 1650,
    "borough": "Camden",
    "propertyType": "Flat",
    "rentalType": "entire-property",
    "bedrooms": 1,
    "floorAreaM2": 49
  }
]
```

Include full postcodes or coordinates where known. Import accepts `weeklyRent` and converts it using × 52 ÷ 12. Unknown fields remain unknown. A successful import replaces the current dataset and persists to `data/listings.json`. An authorized feed can include `listingUrl` for the original advert.

Copy `.env.example` to `.env.local` for optional integrations.

| Setting | Purpose |
| --- | --- |
| `APIFY_API_TOKEN`, `APIFY_DATASET_ID` | Refresh from an existing Apify dataset you are authorized to use. |
| `CRYSTALROOF_API_KEY` | Server-side crime and address-level council tax. The `DEMO` key has limited W6 0 coverage. |
| `CRYSTALROOF_MAX_CREDITS` | RentLens budget for Crystal Roof requests, default 100. |
| `TFL_APP_KEY` | TfL Journey Planner and station lookup. |
| `RENTLENS_LISTINGS_FILE` | Optional path for the persisted listing dataset. |
| `NOMINATIM_BASE_URL` | Optional override for geocoding explicitly submitted destinations. |

No authorized rental feed or credentials were supplied. The built-in demo is the default until a dataset is imported. RentLens can refresh a configured Apify dataset without launching a scraping actor. To refresh, send `{"action":"refresh"}` as JSON to `POST /api/ingest`.

## Methods and data

- Asking-rent benchmarks use the median of at least four comparable listings, excluding the target. RentLens tries nearby comparables, then the borough, then the official borough and bedroom-size average for entire properties. The ONS measure covers the private rental stock. Annual rent differences are estimates against the selected benchmark. [ONS PIPR](https://www.ons.gov.uk/economy/inflationandpriceindices/datasets/priceindexofprivaterentsukmonthlypricestatistics) · [August 2026 borough extract](https://citycomb.app/open-data/)
- Additional costs include electricity, heating, water, broadband and council tax. Energy estimates use household size, floor area, EPC and heating type with Ofgem's direct debit average rates for October–December 2026. Water and broadband use configurable allowances in `src/lib/finance.ts`. The borough council tax estimate uses the published Band D charge including precepts, scaled by a known band or explicitly assuming Band D. [Ofgem rates](https://www.ofgem.gov.uk/your-energy-supply/your-energy-bill/energy-price-cap-unit-rates-and-standing-charges) · [MHCLG 2026–27 Table 10](https://www.gov.uk/government/statistics/council-tax-levels-set-by-local-authorities-in-england-2026-to-2027)
- Safety uses recorded offences and reports the source, level and period. The bundled ONS comparison uses rates for July 2025 to June 2026 in Table C4. Rankings use a consistent source and geography, so a property may display an LSOA score and use its borough score for ranking. UK Police street counts have no population denominator and are displayed separately. Recorded crime cannot guarantee personal safety. [ONS Table C4](https://www.ons.gov.uk/peoplepopulationandcommunity/crimeandjustice/datasets/policeforceareadatatables) · [Crystal Roof crime API](https://crystalroof.co.uk/api-docs/method/crime-rate-by-postcode) · [UK Police API](https://data.police.uk/docs/)
- Commutes use TfL where available. The distance fallback models transit at 19 km/h with a 12-minute access allowance, or walking at 4.8 km/h with a 20% detour, whichever is shorter. It has no route, live disruption or station information. Free-text destination geocoding uses cached, rate-limited Nominatim requests after submission. Unresolved destinations show an unavailable commute. [TfL Unified API](https://api.tfl.gov.uk/) · [Postcodes.io](https://postcodes.io/) · [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/)
- Each factor is normalized to 0–100. The overall score averages the factors with available comparable data using the selected weights. Data coverage reflects how much requested weight could be scored. Data confidence also accounts for source and estimate quality. Active hard filters exclude properties missing the required value.

## Local endpoints

| Endpoint | Request |
| --- | --- |
| `GET /api/properties` | Current dataset, demo/live/import mode and update timestamp. |
| `POST /api/ingest` | CSV, JSON or multipart listing import, or authorized dataset refresh. |
| `POST /api/enrich` | Server-side geolocation and safety with optional exact council tax. |
| `POST /api/commute` | Destination and a batch of property origins. |
| `POST /api/rank` | Full or partial preferences. |

Run `npm run typecheck` and `npm run build` to verify the project.
