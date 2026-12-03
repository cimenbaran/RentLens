"use client";

import { ArrowUpRight, BadgePoundSterling, ChartNoAxesCombined, CircleHelp, Home, MapPin, ShieldCheck, TrainFront, X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import type { IncludedBills, Preferences, RankedProperty } from "@/lib/types";
import { publicSnapshot } from "./dashboard-config";
import { BenchmarkTag, RentalPhoto, safeLink, ValueScore } from "./rental-card";
import { factors, money, taxOptions, titleCase, whole } from "./presentation";

const billLabels: Record<keyof IncludedBills, string> = {
  electricity: "Electricity",
  heating: "Heating",
  water: "Water",
  broadband: "Broadband",
  councilTax: "Council tax",
};

function DetailSection({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return <section className="rl-detail-section"><h3>{icon}{title}</h3>{children}</section>;
}

function Info({ label, children }: { label: string; children: ReactNode }) {
  return <div className="rl-detail-info"><dt>{label}</dt><dd>{children}</dd></div>;
}

function SourceLink({ value, children }: { value?: string; children: ReactNode }) {
  const url = safeLink(value);
  return url ? <a className="rl-source-link" href={url} target="_blank" rel="noreferrer">{children} <ArrowUpRight size={12} /></a> : <>{children}</>;
}

export function Modal({ title, onClose, children, drawer = false }: { title: string; onClose: () => void; children: ReactNode; drawer?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    element.showModal();
    return () => {
      element.close();
      document.body.style.overflow = originalOverflow;
    };
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby={titleId} className={drawer ? "rl-modal rl-modal-drawer" : "rl-modal"}
      onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="rl-modal-content">
        <header className="rl-modal-header"><h2 id={titleId}>{title}</h2><button type="button" aria-label="Close" onClick={onClose}><X size={22} /></button></header>
        {children}
      </div>
    </dialog>
  );
}

export default function RentalDetails({ rental, preferences, onClose, demo, enriching }: {
  rental: RankedProperty;
  preferences: Preferences;
  onClose: () => void;
  demo: boolean;
  enriching: boolean;
}) {
  const { property, commute, marketBenchmark, scores } = rental;
  const { pmi, safety } = property;
  const rankingSafety = rental.safetyUsed && (rental.safetyUsed.source !== safety.source || rental.safetyUsed.granularity !== safety.granularity || rental.safetyUsed.score !== safety.score) ? rental.safetyUsed : null;
  const location = [...new Set([property.area, property.borough, property.postcode].filter(Boolean))].join(", ");
  const listing = safeLink(property.listingUrl);
  const verifiedDemo = property.isSynthetic ?? demo;
  return (
    <Modal title={property.title} onClose={onClose} drawer>
      <div className="rl-detail-body">
        <RentalPhoto property={property} large demo={demo} />
        <div className="rl-detail-heading">
          <div>
            <p><MapPin size={15} />{location || "Location unavailable"}</p>
            <p>{property.address ?? (property.locationPrecision === "area" ? "Approximate area location" : "Full address unavailable")}</p>
            {verifiedDemo && <span className="rl-mode-pill rl-mode-demo">Synthetic demo listing</span>}
            {enriching && <p className="rl-field-note" role="status">Checking property sources…</p>}
          </div>
          <ValueScore score={rental.finalScore} />
        </div>
        {property.description && !pmi && <p className="rl-detail-description">{property.description}</p>}
        <DetailSection icon={<CircleHelp size={18} />} title={publicSnapshot ? "RentLens score and factors" : "Why it ranks here"}>
          {rental.explanations.length ? <ul className="rl-explanations">{rental.explanations.map((text, index) => <li key={index}>{text}</li>)}</ul> : <p className="rl-field-note">More data is needed for a recommendation.</p>}
          <div className="rl-data-indicators"><span>{whole(rental.dataConfidence)}% data confidence</span><span>{whole(rental.dataCoverage)}% weighted data coverage</span></div>
          <div className="rl-score-breakdown">
            {factors.map((factor) => {
              const score = scores[factor.key];
              return <div title={factor.description} key={factor.key}>
                <span>{factor.label}</span>{score === null ? <span className="rl-score-empty" aria-hidden="true" /> : <progress value={score} max={100} aria-label={factor.label} />}
                <strong>{score === null ? "Unavailable" : `${whole(score)}/100`}</strong>
              </div>;
            })}
          </div>
        </DetailSection>
        <DetailSection icon={<BadgePoundSterling size={18} />} title={publicSnapshot ? "RentLens monthly housing estimate" : "Monthly housing cost"}>
          <dl className="rl-cost-breakdown">
            <div><dt><strong>Advertised rent</strong><small>{verifiedDemo ? "Synthetic" : property.source}</small></dt><dd>{money(property.monthlyRent)}</dd></div>
            {(Object.keys(billLabels) as (keyof IncludedBills)[]).map((key) => {
              const item = rental.costs[key];
              return <div key={key}><dt><strong>{billLabels[key]} <span className={`rl-cost-status rl-status-${item.status}`}>{titleCase(item.status)}</span></strong><small><SourceLink value={item.sourceUrl}>{item.source}</SourceLink>{item.note ? ` · ${item.note}` : ""}</small></dt><dd>{money(item.amount)}</dd></div>;
            })}
            <div><dt><strong>Additional monthly costs</strong></dt><dd>{money(rental.additionalMonthlyCosts)}</dd></div>
            <div className="rl-cost-total"><dt><strong>True monthly cost</strong><small>{money(rental.trueAnnualCost)} estimated per year</small></dt><dd>{money(rental.trueMonthlyCost)}</dd></div>
          </dl>
          <dl className="rl-detail-grid">
            <Info label="Council tax band">{property.councilTaxBand ?? "Unavailable"}</Info>
            <Info label="Household council tax">{taxOptions.find((option) => option.value === preferences.councilTaxStatus)?.label}</Info>
            {property.councilTaxYear && <Info label="Council tax reporting year">{property.councilTaxYear}</Info>}
            {property.councilTaxMatchedAddress && <Info label="Matched council tax address">{property.councilTaxMatchedAddress}</Info>}
          </dl>
        </DetailSection>
        <DetailSection icon={<ChartNoAxesCombined size={18} />} title="Market comparison">
          <BenchmarkTag percent={rental.marketDiscountPercent} />
          <dl className="rl-detail-grid">
            <Info label="Benchmark rent">{marketBenchmark ? `${money(marketBenchmark.rent)} / mo` : "Unavailable"}</Info>
            <Info label="Comparable properties">{marketBenchmark?.count ?? "Unavailable"}</Info>
            <Info label="Rent per square metre">{rental.pricePerSquareMeter === null ? "Unavailable" : `${money(rental.pricePerSquareMeter)} / m² / mo`}</Info>
            <Info label="Estimated annual saving">{rental.potentialAnnualRentSaving === null ? "Unavailable" : rental.potentialAnnualRentSaving < 0 ? `${money(-rental.potentialAnnualRentSaving)} above benchmark` : money(rental.potentialAnnualRentSaving)}</Info>
          </dl>
          {marketBenchmark && <p className="rl-source-note"><SourceLink value={marketBenchmark.sourceUrl}>{marketBenchmark.source}</SourceLink>{marketBenchmark.date ? ` · ${marketBenchmark.date}` : ""}. Annual savings are estimates relative to this benchmark.</p>}
        </DetailSection>
        <DetailSection icon={<TrainFront size={18} />} title="Commute">
          <dl className="rl-detail-grid">
            <Info label="Destination">{commute?.destination || preferences.destination || "None selected"}</Info>
            <Info label="Journey time">{commute?.minutes === null || !commute ? "Unavailable" : `${whole(commute.minutes)} min${commute.method === "distance" ? " · distance estimate" : " · TfL journey"}`}</Info>
            <Info label="Relevant station">{commute?.station ?? "Unavailable"}</Info>
            <Info label="Walk to station">{commute?.walkingDistanceM != null ? `${whole(commute.walkingDistanceM)} m` : "Unavailable"}</Info>
            <Info label="Changes">{commute?.changes ?? "Unavailable"}</Info>
            <Info label="Transport modes">{commute?.modes?.length ? commute.modes.map(titleCase).join(", ") : "Unavailable"}</Info>
          </dl>
          <p className="rl-source-note">{commute?.source ?? "No transport source available"}{commute?.confidence ? ` · ${titleCase(commute.confidence)} confidence` : ""}{commute?.dataDate ? ` · ${commute.dataDate}` : ""}{commute?.notes ? `. ${commute.notes}` : ""}</p>
        </DetailSection>
        <DetailSection icon={<ShieldCheck size={18} />} title="Recorded crime and area safety">
          <dl className="rl-detail-grid">
            <Info label="Area safety score">{safety.score === null ? "Unavailable" : `${whole(safety.score)}/100`}</Info>
            <Info label="Geographical level">{safety.granularity ?? "Unavailable"}</Info>
            <Info label="Annual recorded crime rate">{safety.annualCrimeRate === null ? "Unavailable" : `${safety.annualCrimeRate.toLocaleString("en-GB")} ${safety.crimeRateUnit ?? ""}`}</Info>
            <Info label="Reporting period">{safety.dataDate ?? "Unavailable"}</Info>
            {safety.recordedCount != null && <Info label="Local recorded incidents">{whole(safety.recordedCount)}</Info>}
            {safety.relativeRating != null && <Info label="Provider relative rating">{safety.relativeRating}</Info>}
          </dl>
          {safety.crimeBreakdown && Object.keys(safety.crimeBreakdown).length > 0 && (
            <dl className="rl-detail-grid rl-crime-breakdown">
              {Object.entries(safety.crimeBreakdown).map(([name, value]) => <Info label={titleCase(name)} key={name}>{value.toLocaleString("en-GB")}</Info>)}
            </dl>
          )}
          <p className="rl-source-note"><SourceLink value={safety.sourceUrl}>{safety.source ?? "No crime source available"}</SourceLink>{safety.confidence ? ` · ${titleCase(safety.confidence)} confidence` : ""}{safety.methodology ? `. ${safety.methodology}` : ""}</p>
          {rankingSafety && rankingSafety.score !== null && <p className="rl-source-note">Ranking uses the comparable {rankingSafety.granularity ?? "area"} score of {whole(rankingSafety.score)}/100 from <SourceLink value={rankingSafety.sourceUrl}>{rankingSafety.source ?? "the fallback dataset"}</SourceLink>.</p>}
          <p className="rl-source-note">The score uses reported crime and cannot guarantee personal safety.</p>
        </DetailSection>
        <DetailSection icon={<Home size={18} />} title="Property and listing source">
          <dl className="rl-detail-grid">
            <Info label="Property type">{titleCase(property.propertyType)}</Info>
            <Info label="Rental type">{titleCase(property.rentalType)}</Info>
            <Info label="Bedrooms">{property.bedrooms ?? "Unavailable"}</Info>
            <Info label="Bathrooms">{property.bathrooms ?? "Unavailable"}</Info>
            <Info label="Floor area">{property.floorAreaM2 === null ? "Unavailable" : `${whole(property.floorAreaM2)} m²`}</Info>
            <Info label="Furnishing">{property.furnished === null ? "Unavailable" : property.furnished ? "Furnished" : "Unfurnished"}</Info>
            <Info label="EPC rating">{property.epcRating ?? "Unavailable"}</Info>
            <Info label="Heating type">{property.heatingType ? titleCase(property.heatingType) : "Unavailable"}</Info>
            <Info label="Listing source">{property.source}</Info>
            {pmi?.portal && <Info label="Original portal">{pmi.portal}</Info>}
            {pmi?.uprn && <Info label="UPRN">{pmi.uprn}</Info>}
            {pmi?.reportedFloorArea && <Info label={publicSnapshot ? "Reported floor area" : "Floor area as reported by PMI"}>{pmi.reportedFloorArea}</Info>}
            {pmi?.firstSeenAt && <Info label={publicSnapshot ? "First observed" : "First seen by PMI"}>{pmi.firstSeenAt.slice(0, 10)}</Info>}
            {pmi?.lastCheckedAt && <Info label={publicSnapshot ? "Last checked before capture" : "Last checked by PMI"}>{pmi.lastCheckedAt.slice(0, 10)}</Info>}
            {pmi?.updatedAt && <Info label={publicSnapshot ? "Last source update" : "PMI last updated"}>{pmi.updatedAt.slice(0, 10)}</Info>}
            {property.listedAt && <Info label="Listed">{property.listedAt}</Info>}
            {property.availableAt && <Info label="Availability date">{property.availableAt}</Info>}
            <Info label="Dataset retrieved">{property.fetchedAt?.slice(0, 10) || "Unavailable"}</Info>
          </dl>
          <div className="rl-amenities">
            {property.amenities.length ? property.amenities.map((amenity) => <span key={amenity}>{titleCase(amenity)}</span>) : <p className="rl-source-note">{property.amenitiesKnown ? "No amenities recorded." : "Amenity information unavailable."}</p>}
          </div>
          {listing && <a href={listing} target="_blank" rel="noreferrer" className="rl-button rl-button-primary">Open original listing <ArrowUpRight size={16} /></a>}
        </DetailSection>
        {pmi && pmi.priceHistory.length > 0 && <DetailSection icon={<ChartNoAxesCombined size={18} />} title={publicSnapshot ? "Listing events recorded in the snapshot" : "Listing events observed by PMI"}>
          <dl className="rl-methodology-factors">
            {pmi.priceHistory.map((event, index) => <div key={`${event.date}-${event.type}-${index}`}>
              <dt><time dateTime={event.date}>{event.date.slice(0, 10)}</time></dt>
              <dd>{titleCase(event.type)}{event.price === null ? "" : ` · ${money(event.price)}`}{event.status ? ` · ${titleCase(event.status)}` : ""}</dd>
            </div>)}
          </dl>
        </DetailSection>}
      </div>
    </Modal>
  );
}
