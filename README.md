# RentLens

RentLens compares London rentals by estimated housing cost, commute, recorded crime, space and asking rent. It runs locally with Next.js and stores imported listings and provider caches as JSON.

## Run locally

Use Node.js 20.9 or later. From the RentLens directory, run:

```bash
npm ci && npm run dev
```

Open [localhost:3000](http://localhost:3000). The bundled listing snapshot works without provider keys. The OpenStreetMap basemap needs internet access. A bundled London borough outline keeps mapped results visible if map tiles fail. [GLA and Ordnance Survey borough boundaries](https://data.london.gov.uk/dataset/london-boroughs-e55pw)

## Rental listings

On first launch RentLens shows a dated snapshot of four London adverts checked on 3 December 2026. Each record links to its letting agent. The prices are asking rents, and availability can change after collection. Map pins use [Postcodes.io](https://postcodes.io/) postcode centroids. Missing details and photos remain unavailable.

| Advert | Monthly asking rent |
| --- | ---: |
| [Acacia Road, Leytonstone](https://www.theydons.com/property/acacia-road-leytonstone-e11-3/) | £1,375 |
| [Selwyn Avenue, Highams Park](https://www.theydons.com/property/selwyn-avenue-highams-park-e4/) | £1,550 |
| [Hoe Street, Walthamstow](https://www.stowbrothers.com/property/hoe-street-walthamstow-95/) | £1,600 |
| [Pembury Road, Tottenham](https://www.stowbrothers.com/property/pembury-road-tottenham-11/) | £1,650 |

The default search applies a £1,800 all-in monthly budget and a 45-minute commute limit to UCL. Adjust the preferences to see homes outside those limits.

## Bring listings and keys

Use **Import data** in the dashboard to upload CSV or JSON you have permission to use. CSV needs a header row. JSON can be an array of listings or an object with a `properties` array. The bundled [listing snapshot](src/data/listing-snapshot.json) is a working import example.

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

RentLens can refresh a configured Apify dataset without launching a scraping actor. To refresh, send `{"action":"refresh"}` as JSON to `POST /api/ingest`.

## Methods and data

- Asking-rent benchmarks use the median of at least four comparable listings, excluding the target. RentLens tries nearby comparables, then the borough, then the official borough and bedroom-size average for entire properties. The ONS measure covers the private rental stock. Annual rent differences are estimates against the selected benchmark. [ONS PIPR](https://www.ons.gov.uk/economy/inflationandpriceindices/datasets/priceindexofprivaterentsukmonthlypricestatistics) · [October 2026 borough and bedroom figures, Table 1, published 18 November](https://www.ons.gov.uk/releases/privaterentandhousepricesuknovember2026)
- Additional costs include electricity, heating, water, broadband and council tax. Energy estimates use household size, floor area, EPC and heating type with Ofgem's direct debit average rates for October–December 2026. Water and broadband use configurable allowances in `src/lib/finance.ts`. The borough council tax estimate uses the published Band D charge including precepts, scaled by a known band or explicitly assuming Band D. [Ofgem rates](https://www.ofgem.gov.uk/your-energy-supply/your-energy-bill/energy-price-cap-unit-rates-and-standing-charges) · [MHCLG 2026–27 Table 10](https://www.gov.uk/government/statistics/council-tax-levels-set-by-local-authorities-in-england-2026-to-2027)
- Safety uses recorded offences and reports the source, level and period. The bundled ONS comparison uses rates for July 2025 to June 2026 in Table C4. Rankings use a consistent source and geography, so a property may display an LSOA score and use its borough score for ranking. UK Police street counts have no population denominator and are displayed separately. Recorded crime cannot guarantee personal safety. [ONS Table C4](https://www.ons.gov.uk/peoplepopulationandcommunity/crimeandjustice/datasets/policeforceareadatatables) · [Crystal Roof crime API](https://crystalroof.co.uk/api-docs/method/crime-rate-by-postcode) · [UK Police API](https://data.police.uk/docs/)
- Commutes use TfL where available. The distance fallback models transit at 19 km/h with a 12-minute access allowance, or walking at 4.8 km/h with a 20% detour, whichever is shorter. It has no route, live disruption or station information. Free-text destination geocoding uses cached, rate-limited Nominatim requests after submission. Unresolved destinations show an unavailable commute. [TfL Unified API](https://api.tfl.gov.uk/) · [Postcodes.io](https://postcodes.io/) · [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/)
- Each factor is normalized to 0–100. The overall score averages the factors with available comparable data using the selected weights. Data coverage reflects how much requested weight could be scored. Data confidence also accounts for source and estimate quality. Active hard filters exclude properties missing the required value.

The ONS rent extract contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). Source: Office for National Statistics, Crown copyright 2026.

## Local endpoints

| Endpoint | Request |
| --- | --- |
| `GET /api/properties` | Current dataset, snapshot/live/import mode and update timestamp. |
| `POST /api/ingest` | CSV, JSON or multipart listing import, or authorized dataset refresh. |
| `POST /api/enrich` | Server-side geolocation and safety with optional exact council tax. |
| `POST /api/commute` | Destination and a batch of property origins. |
| `POST /api/rank` | Full or partial preferences. |

Run `npm run typecheck`, then `npm run build` and `node --test tests/listings.test.mjs`. The regression test uses a temporary listings file.
