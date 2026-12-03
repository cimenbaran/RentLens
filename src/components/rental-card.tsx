"use client";

import { ArrowRight, ArrowUpRight, BedDouble, Building2, MapPin, Ruler, ShieldCheck, TrainFront, TrendingDown, TrendingUp } from "lucide-react";
import { useState } from "react";
import type { BudgetType, RankedProperty, RentalProperty } from "@/lib/types";
import { dashboardPath, publicSnapshot } from "./dashboard-config";
import { money, scoreBand, whole } from "./presentation";

function safeLink(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export { safeLink };

export function RentalPhoto({ property, large = false, demo = false }: { property: RentalProperty; large?: boolean; demo?: boolean }) {
  const image = property.imageUrls.map(safeLink).find((url) => url !== null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const photoIndex = [...property.id].reduce((total, char) => ((total * 33) ^ char.charCodeAt(0)) >>> 0, 5381) % 4;
  const synthetic = property.isSynthetic ?? demo;
  return (
    <div className={`rl-photo${large ? " rl-photo-large" : ""}${synthetic ? ` rl-demo-photo rl-demo-photo-${photoIndex}` : ""}`}
      style={synthetic ? { backgroundImage: `url("${dashboardPath("/demo-homes.png")}")` } : undefined}>
      {synthetic ? <span className="rl-image-label">Illustrative photo</span> : image && failedUrl !== image ? (
        // Rental photos can originate from any permitted import, so Next's static host allowlist cannot be used.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt={property.title} loading={large ? "eager" : "lazy"} referrerPolicy="no-referrer" onError={() => setFailedUrl(image)} />
      ) : <span className="rl-photo-placeholder"><Building2 size={24} strokeWidth={1.5} /><span>Photo unavailable</span></span>}
    </div>
  );
}

export function ValueScore({ score, showLabel = true }: { score: number | null; showLabel?: boolean }) {
  return (
    <span className={`rl-value-score rl-score-${scoreBand(score)}`} aria-label={score === null ? "Value score unavailable" : `Value score ${whole(score)} out of 100`}>
      <span><strong>{score === null ? "–" : whole(score)}</strong><small>/100</small></span>
      {showLabel && <span className="rl-value-score-label">Value score</span>}
    </span>
  );
}

export function BenchmarkTag({ percent }: { percent: number | null }) {
  if (percent === null) return <span className="rl-benchmark-tag rl-benchmark-unknown">Benchmark unavailable</span>;
  const rounded = Math.round(Math.abs(percent));
  if (rounded === 0) return <span className="rl-benchmark-tag rl-benchmark-unknown">At benchmark</span>;
  return (
    <span className={`rl-benchmark-tag ${percent > 0 ? "rl-benchmark-positive" : "rl-benchmark-negative"}`}>
      {percent > 0 ? <TrendingDown size={12} /> : <TrendingUp size={12} />}{rounded}% {percent > 0 ? "below" : "above"} benchmark
    </span>
  );
}

export default function RentalCard({ rental, onOpen, budgetType, demo }: {
  rental: RankedProperty;
  onOpen: () => void;
  budgetType: BudgetType;
  demo: boolean;
}) {
  const { property, finalScore, trueMonthlyCost, commute, commuteMinutes, marketDiscountPercent, dataConfidence, potentialAnnualRentSaving } = rental;
  const location = [...new Set([property.area, property.borough, property.postcode].filter(Boolean))].join(", ");
  const listing = safeLink(property.listingUrl);
  const savings = potentialAnnualRentSaving !== null && potentialAnnualRentSaving > 0 ? potentialAnnualRentSaving : null;
  const safety = rental.safetyUsed ?? property.safety;
  return (
    <article className="rl-rental-card" id={`rental-${property.id}`}>
      <div className="rl-card-main">
        <RentalPhoto property={property} demo={demo} />
        <div className="rl-card-info">
          <div className="rl-card-heading">
            <div>
              <p className="rl-card-location"><MapPin size={13} />{location || "Location unavailable"}</p>
              <h3><button type="button" className="rl-card-open" onClick={onOpen}>{property.title}</button></h3>
            </div>
            <ValueScore score={finalScore} />
          </div>
          <div className="rl-card-specs">
            <span><BedDouble size={15} />{property.bedrooms === null ? "Beds unknown" : property.bedrooms === 0 ? "Studio" : `${property.bedrooms} ${property.bedrooms === 1 ? "bed" : "beds"}`}</span>
            <span><Ruler size={14} />{property.floorAreaM2 === null ? "Area unknown" : `${whole(property.floorAreaM2)} m²`}</span>
          </div>
          <div className="rl-card-costs">
            <div className={budgetType === "rent" ? "rl-primary-price" : ""}><strong>{money(property.monthlyRent)}</strong><span>{publicSnapshot ? "Snapshot rent / mo" : "Rent / mo"}</span></div>
            <div className={budgetType === "total" ? "rl-primary-price" : ""}><strong>{money(trueMonthlyCost)}</strong><span>All-in est. / mo</span></div>
          </div>
        </div>
      </div>
      <div className="rl-card-insights">
        <BenchmarkTag percent={marketDiscountPercent} />
        <span title={commute?.source ?? "Journey data unavailable"}><TrainFront size={14} />{commuteMinutes === null ? "Commute —" : `${whole(commuteMinutes)} min${commute?.method === "tfl" ? "" : " est."}`}</span>
        <span title={safety.source ?? "Safety data unavailable"}><ShieldCheck size={14} />Safety {safety.score === null ? "—" : whole(safety.score)}</span>
      </div>
      <div className="rl-card-footer">
        <span><span className="rl-confidence-dot" />{whole(dataConfidence)}% data confidence</span>
        <span>{savings === null ? "Savings —" : `${money(savings)} yearly saving est.`}</span>
        {listing ? <a href={listing} target="_blank" rel="noreferrer">Listing <ArrowUpRight size={13} /></a> : <span className="rl-card-next" aria-hidden="true"><ArrowRight size={16} /></span>}
      </div>
    </article>
  );
}
