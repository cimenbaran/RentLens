# RentLens

**Find London rentals that fit your real monthly budget.** RentLens estimates bills and council tax, then compares homes on total cost, commute, recorded crime, space and asking rent.

## See it in action

1. Start with a £1,800 all-in budget and a 45-minute commute to UCL.
2. Open a ranked home to see its rent, estimated bills, score and source data.
3. Change council tax status or your commute destination and watch the shortlist update on the map.

The GitHub Pages site displays an attributed snapshot of 4,040 London rentals from 3 December 2026. RentLens calculates the rankings, housing costs and preset commute estimates from that snapshot and public borough data. The local Next.js app also supports file imports and live provider connections. [Open RentLens](https://cimenbaran.github.io/RentLens/)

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
| `PMI_API_KEY` | Load live Greater London rentals from Property Market Intel. |
| `PMI_MAX_CREDITS` | Cap each PMI refresh at 1–100 listing requests, default 100. RentLens also checks the remaining account balance. |
| `PROPERTYDATA_API_KEY` | Load a sample of current asking-rent listings through PropertyData's `/rents` API. |
| `PROPERTYDATA_POSTCODES` | Optional override of the default sample using up to 10 comma-separated full London postcodes. |
| `CRYSTALROOF_API_KEY` | Server-side crime and address-level council tax. The `DEMO` key has limited W6 0 coverage. |
| `CRYSTALROOF_MAX_CREDITS` | RentLens budget for Crystal Roof requests, default 100. |
| `TFL_APP_KEY` | TfL Journey Planner and station lookup. |
| `RENTLENS_LISTINGS_FILE` | Optional path for the persisted listing dataset. |
| `NOMINATIM_BASE_URL` | Optional override for geocoding explicitly submitted destinations. |

The built-in demo is the default until listings are loaded. With a PropertyData key configured, restart RentLens and choose **Import data → Load PropertyData listings**. RentLens samples up to 25 rows per postcode area, converts weekly asking rents to monthly rent, and retains the provider's original advert forwarding links when supplied. The snapshot stays in memory for up to 24 hours or until a restart. The provider offers a 14-day trial for development and testing. The trial requires a card and rolls into a paid plan unless cancelled. [PropertyData rental API](https://propertydata.co.uk/api/documentation/rents) · [API licence](https://propertydata.co.uk/api/documentation/licensing) · [Trial terms](https://propertydata.co.uk/terms)

With `PMI_API_KEY` set in `.env.local`, restart RentLens and choose **Import data → Load PMI listings**. A refresh runs in the background and shows progress. It samples recent listings across London, requests up to 50 rows per page and filters coordinates against the borough boundaries. The refreshed snapshot is saved locally. PMI supplies monthly rents, listing links, coordinates, and provider observation dates where available. Floor area only affects rankings when its unit is known. Missing fields remain unavailable. [PMI listings API](https://www.propertymarketintel.com/api-docs/reference/listings)

RentLens can also refresh an authorized Apify dataset. Send `{"action":"refresh"}` as JSON to `POST /api/ingest` for Apify, or `{"action":"refresh","provider":"propertydata"}` for PropertyData.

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
| `GET /api/ingest?provider=pmi` | Status of a PMI refresh started with `{"action":"refresh","provider":"pmi"}`. |
| `POST /api/enrich` | Server-side geolocation and safety with optional exact council tax. |
| `POST /api/commute` | Destination and a batch of property origins. |
| `POST /api/rank` | Full or partial preferences. |

Run `npm run typecheck` and `npm run build` to verify the project.

Run `npm run build:pages -- --snapshot` to generate the attributed GitHub Pages release in `out/` from the approved `data/listings.json` export. The build checks the file hash and packages the original JSON with its attribution notice. Run `npm run build:pages` for the bundled fictional demo.
