"use client";

import { ArrowRight, BadgePoundSterling, ChevronDown, ChevronRight, Home, MapPin, RotateCcw, SlidersHorizontal, TrainFront, Wallet } from "lucide-react";
import { useState, type ReactNode } from "react";
import { COMMUTE_DESTINATIONS } from "@/lib/commute-estimate";
import type { Preferences, RentalProperty } from "@/lib/types";
import { staticPreview } from "./dashboard-config";
import { factors, taxOptions, titleCase } from "./presentation";

interface Props {
  value: Preferences;
  onChange: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
  onReset: () => void;
  properties: RentalProperty[];
  commuteLoading: boolean;
  destinationDraft: string;
  onDestinationDraft: (value: string) => void;
  onDestinationSubmit: (value: string) => void;
}

function NumberField({ label, value, onChange, min = 0, max, step, prefix, suffix, placeholder = "Any" }: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  prefix?: string;
  suffix?: string;
  placeholder?: string;
}) {
  return (
    <label className="rl-field">
      <span>{label}</span>
      <span className="rl-input-wrap">
        {prefix && <span className="rl-input-affix">{prefix}</span>}
        <input type="number" min={min} max={max} step={step} placeholder={placeholder} value={value ?? ""}
          onChange={(event) => {
            const next = event.currentTarget.valueAsNumber;
            onChange(Number.isFinite(next) ? Math.min(max ?? Infinity, Math.max(min, next)) : null);
          }} />
        {suffix && <span className="rl-input-affix">{suffix}</span>}
      </span>
    </label>
  );
}

function Section({ icon, title, children, open, toggle }: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
  open: boolean;
  toggle: () => void;
}) {
  return (
    <section className="rl-preference-section">
      <button type="button" className="rl-section-toggle" aria-expanded={open} onClick={toggle}>
        <span>{icon}{title}</span>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </button>
      {open && <div className="rl-section-content">{children}</div>}
    </section>
  );
}

export default function PreferencePanel({ value, onChange, onReset, properties, commuteLoading, destinationDraft, onDestinationDraft, onDestinationSubmit }: Props) {
  const [open, setOpen] = useState({ budget: true, home: true, commute: true, household: true, more: false, weights: false });
  const setSection = (section: keyof typeof open) => setOpen((prior) => ({ ...prior, [section]: !prior[section] }));
  const boroughs = [...new Set(properties.flatMap((property) => property.borough ? [property.borough] : []))].sort();
  const propertyTypes = [...new Set(["Flat", "House", "Room", ...properties.map((property) => property.propertyType)].map((value) => value.trim().toLowerCase()))].filter(Boolean).sort();
  const amenities = [...new Set(properties.flatMap((property) => property.amenities))].sort();
  const weightTotal = Object.values(value.weights).reduce((total, weight) => total + weight, 0);
  const toggleItem = (items: string[], item: string) => items.includes(item) ? items.filter((existing) => existing !== item) : [...items, item];

  return (
    <aside className="rl-preferences" aria-label="Rental preferences">
      <div className="rl-preference-header">
        <h2><SlidersHorizontal size={16} /> Preferences</h2>
        <button type="button" className="rl-text-button" onClick={onReset}><RotateCcw size={13} /> Reset</button>
      </div>
      <Section icon={<Wallet size={16} />} title="Budget" open={open.budget} toggle={() => setSection("budget")}>
        <div className="rl-segment" role="group" aria-label="Budget type">
          <button type="button" aria-pressed={value.budgetType === "total"} onClick={() => onChange("budgetType", "total")}>All-in cost</button>
          <button type="button" aria-pressed={value.budgetType === "rent"} onClick={() => onChange("budgetType", "rent")}>Rent only</button>
        </div>
        {value.budgetType === "total" ? (
          <NumberField label="Max monthly housing cost" value={value.maxTotal} onChange={(next) => onChange("maxTotal", next)} prefix="£" suffix="/ mo" />
        ) : (
          <NumberField label="Max monthly rent" value={value.maxRent} onChange={(next) => onChange("maxRent", next)} prefix="£" suffix="/ mo" />
        )}
      </Section>
      <Section icon={<Home size={16} />} title="Home" open={open.home} toggle={() => setSection("home")}>
        <label className="rl-field"><span>Rental type</span>
          <select value={value.rentalType} onChange={(event) => {
            const type = event.currentTarget.value as Preferences["rentalType"];
            onChange("rentalType", type);
            if ((type === "room" && value.propertyType.toLowerCase() !== "room") || (type === "entire-property" && value.propertyType.toLowerCase() === "room")) onChange("propertyType", "any");
          }}>
            <option value="any">Any rental</option><option value="entire-property">Entire property</option><option value="room">Room or house share</option><option value="unknown">Unspecified</option>
          </select>
        </label>
        <div className="rl-field-row">
          <label className="rl-field"><span>Property type</span>
            <select value={value.propertyType.toLowerCase()} onChange={(event) => onChange("propertyType", event.currentTarget.value)}>
              <option value="any">Any type</option>
              {propertyTypes.map((type) => <option key={type} value={type}>{titleCase(type)}</option>)}
            </select>
          </label>
          <NumberField label="Min bedrooms" value={value.minBedrooms} onChange={(next) => onChange("minBedrooms", next)} max={30} />
        </div>
      </Section>
      <Section icon={<TrainFront size={16} />} title="Commute" open={open.commute} toggle={() => setSection("commute")}>
        {staticPreview ? <label className="rl-field"><span>Destination preset</span>
          <select value={value.destination} onChange={(event) => onDestinationSubmit(event.currentTarget.value)}>
            {COMMUTE_DESTINATIONS.map((name) => <option value={name} key={name}>{name}</option>)}
          </select>
          <span className="rl-field-note">Commute times are distance-based estimates.</span>
        </label> : <form className="rl-destination-form" onSubmit={(event) => {
          event.preventDefault();
          onDestinationSubmit(destinationDraft);
        }}>
          <label className="rl-field"><span>Destination</span>
            <span className="rl-input-wrap">
              <MapPin size={14} className="rl-input-affix" />
              <input placeholder="Station or postcode" value={destinationDraft} maxLength={180} title={destinationDraft || undefined}
                onChange={(event) => onDestinationDraft(event.currentTarget.value)} list="rl-destinations" />
              <datalist id="rl-destinations">
                {COMMUTE_DESTINATIONS.map((name) => <option value={name} key={name} />)}
              </datalist>
              <button type="submit" className={`rl-destination-submit${destinationDraft.trim() === value.destination ? "" : " has-edit"}`} aria-label="Update commute destination" title="Update commute destination"><ArrowRight size={14} /></button>
            </span>
          </label>
        </form>}
        <NumberField label="Max commute" value={value.maxCommute} onChange={(next) => onChange("maxCommute", next)} max={240} suffix="min" />
        {commuteLoading && <span className="rl-field-note" role="status">Checking journey estimates…</span>}
      </Section>
      <Section icon={<BadgePoundSterling size={16} />} title="Household & costs" open={open.household} toggle={() => setSection("household")}>
        <label className="rl-field"><span>Council tax status</span>
          <select value={value.councilTaxStatus} onChange={(event) => onChange("councilTaxStatus", event.currentTarget.value as Preferences["councilTaxStatus"])}>
            {taxOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
          </select>
        </label>
        <label className="rl-field"><span>Occupants</span>
          <select value={value.occupants} onChange={(event) => onChange("occupants", Number(event.currentTarget.value))}>
            {Array.from({ length: 10 }, (_, index) => index + 1).map((count) => <option key={count} value={count}>{count}</option>)}
          </select>
        </label>
      </Section>
      <Section icon={<MapPin size={16} />} title="More filters" open={open.more} toggle={() => setSection("more")}>
        <NumberField label="Minimum floor area" value={value.minFloorArea} onChange={(next) => onChange("minFloorArea", next)} suffix="m²" />
        <NumberField label="Minimum safety score" value={value.minSafety} onChange={(next) => onChange("minSafety", next)} max={100} suffix="/ 100" />
        <label className="rl-field"><span>Furnishing</span>
          <select value={value.furnished} onChange={(event) => onChange("furnished", event.currentTarget.value as Preferences["furnished"])}>
            <option value="any">Any</option><option value="furnished">Furnished</option><option value="unfurnished">Unfurnished</option>
          </select>
        </label>
        <label className="rl-field"><span>Bills included</span>
          <select value={value.billsIncluded} onChange={(event) => onChange("billsIncluded", event.currentTarget.value as Preferences["billsIncluded"])}>
            <option value="any">Any</option><option value="some">At least one bill</option><option value="all">All listed bills</option>
          </select>
        </label>
        <fieldset className="rl-options"><legend>Preferred boroughs</legend>
          <div className="rl-checklist">
            {boroughs.length ? boroughs.map((borough) => <label key={borough}><input type="checkbox" checked={value.boroughs.includes(borough)} onChange={() => onChange("boroughs", toggleItem(value.boroughs, borough))} />{borough}</label>) : <span className="rl-field-note">No borough data available.</span>}
          </div>
        </fieldset>
        <fieldset className="rl-options"><legend>Required amenities</legend>
          <div className="rl-checklist">
            {amenities.length ? amenities.map((amenity) => <label key={amenity}><input type="checkbox" checked={value.requiredAmenities.includes(amenity)} onChange={() => onChange("requiredAmenities", toggleItem(value.requiredAmenities, amenity))} />{titleCase(amenity)}</label>) : <span className="rl-field-note">No amenity data available.</span>}
          </div>
        </fieldset>
        <p className="rl-field-note">A required filter excludes rentals with no value for that field.</p>
      </Section>
      <Section icon={<SlidersHorizontal size={16} />} title="Ranking weights" open={open.weights} toggle={() => setSection("weights")}>
        <div className="rl-field-note">Weights are relative. Increase a factor to give it more influence.</div>
        {factors.map((factor) => (
          <label className="rl-weight" key={factor.key} title={factor.description}>
            <span>{factor.label}<strong>{weightTotal > 0 ? Math.round(value.weights[factor.key] / weightTotal * 100) : 0}%</strong></span>
            <input type="range" min="0" max="100" step="1" value={value.weights[factor.key]} aria-valuetext={`${value.weights[factor.key]} weight points`} onChange={(event) => onChange("weights", { ...value.weights, [factor.key]: Number(event.currentTarget.value) })} />
          </label>
        ))}
      </Section>
    </aside>
  );
}
