"use client";

import L from "leaflet";
import { LocateFixed } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { RankedProperty } from "@/lib/types";
import { dashboardPath } from "./dashboard-config";
import { scoreBand, whole } from "./presentation";

interface Props {
  rentals: RankedProperty[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

const centre: L.LatLngTuple = [51.505, -0.12];
const osmAttribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const boroughAttribution = '<a href="https://data.london.gov.uk/dataset/london-boroughs-e55pw">GLA / Ordnance Survey</a> &middot; <a href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/">OGL v3.0</a>';

function point(rental: RankedProperty): L.LatLngTuple | null {
  const { latitude, longitude } = rental.property;
  return latitude !== null && longitude !== null && Number.isFinite(latitude) && Number.isFinite(longitude) ? [latitude, longitude] : null;
}

function fitPoints(map: L.Map, rentals: RankedProperty[]) {
  const points = rentals.flatMap((rental) => {
    const location = point(rental);
    return location ? [location] : [];
  });
  if (points.length) {
    const padding = map.getSize().y < 340 ? 30 : 58;
    map.fitBounds(L.latLngBounds(points), { padding: [padding, padding], maxZoom: 12, animate: false });
    return;
  }
  map.setView(centre, 11, { animate: false });
}

export default function RentalMap({ rentals, selectedId, onSelect }: Props) {
  const node = useRef<HTMLDivElement | null>(null);
  const map = useRef<L.Map | null>(null);
  const markers = useRef<L.LayerGroup | null>(null);
  const onSelectRef = useRef(onSelect);
  const rentalsRef = useRef(rentals);
  const fitted = useRef(false);
  const fitting = useRef(false);
  const manualView = useRef(false);
  const [fallback, setFallback] = useState(false);
  const [loadedFallback, setLoadedFallback] = useState(false);

  useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);
  useEffect(() => { rentalsRef.current = rentals; }, [rentals]);

  function fitMap(instance: L.Map, rows: RankedProperty[]) {
    fitting.current = true;
    fitPoints(instance, rows);
    fitting.current = false;
  }

  useEffect(() => {
    if (!node.current) return;
    const instance = L.map(node.current, { scrollWheelZoom: false, zoomControl: false, minZoom: 8, maxZoom: 19 }).setView(centre, 11);
    instance.attributionControl.setPrefix(false);
    L.control.zoom({ position: "bottomright" }).addTo(instance);
    instance.on("dragstart zoomstart", () => { if (!fitting.current) manualView.current = true; });
    map.current = instance;
    markers.current = L.layerGroup().addTo(instance);
    const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: osmAttribution });
    const controller = new AbortController();
    let tileCount = 0;
    let failures = 0;
    let usingFallback = false;

    function showBoundaries() {
      if (usingFallback || controller.signal.aborted) return;
      usingFallback = true;
      setFallback(true);
      if (instance.hasLayer(tiles)) instance.removeLayer(tiles);
      void fetch(dashboardPath("/london-boroughs.geojson"), { signal: controller.signal }).then(async (response) => {
        if (!response.ok) return;
        const boundaries = await response.json();
        if (controller.signal.aborted) return;
        L.geoJSON(boundaries, {
          attribution: boroughAttribution,
          interactive: false,
          style: { color: "#98ac9b", weight: 1, fillColor: "#edf1e6", fillOpacity: 1 },
        }).addTo(instance);
        for (const boundary of boundaries.features) {
          const name = boundary.properties?.name;
          if (typeof name !== "string") continue;
          const position = L.geoJSON(boundary).getBounds().getCenter();
          const label = document.createElement("span");
          label.textContent = name;
          L.marker(position, { interactive: false, keyboard: false, icon: L.divIcon({ className: "rl-borough-label", html: label, iconSize: [76, 18], iconAnchor: [38, 9] }) }).addTo(instance);
        }
        setLoadedFallback(true);
      }).catch(() => {});
    }

    tiles.on("tileload", () => { tileCount += 1; });
    tiles.on("tileerror", () => { if (++failures >= 4 && !tileCount) showBoundaries(); });
    tiles.addTo(instance);
    const tileTimeout = setTimeout(() => { if (!tileCount) showBoundaries(); }, 5500);
    const resize = new ResizeObserver(() => {
      const size = instance.getSize();
      instance.invalidateSize({ animate: false });
      if (!size.equals(instance.getSize()) && fitted.current && !manualView.current) fitMap(instance, rentalsRef.current);
    });
    resize.observe(node.current);
    return () => {
      clearTimeout(tileTimeout);
      controller.abort();
      resize.disconnect();
      instance.remove();
      map.current = null;
      markers.current = null;
      fitted.current = false;
      manualView.current = false;
    };
  }, []);

  useEffect(() => {
    const layer = markers.current;
    const instance = map.current;
    if (!layer || !instance) return;
    layer.clearLayers();
    const groups = new Map<string, { position: L.LatLngTuple; rentals: RankedProperty[] }>();
    for (const rental of rentals) {
      const location = point(rental);
      if (!location) continue;
      const key = location.join(",");
      const group = groups.get(key) ?? { position: location, rentals: [] };
      group.rentals.push(rental);
      groups.set(key, group);
    }
    for (const group of groups.values()) {
      const selected = group.rentals.find((rental) => rental.property.id === selectedId);
      const best = selected ?? group.rentals.reduce((highest, next) => (next.finalScore ?? -1) > (highest.finalScore ?? -1) ? next : highest);
      const value = best.finalScore === null ? "–" : whole(best.finalScore);
      const location = best.property.area ?? best.property.borough ?? best.property.title;
      const count = group.rentals.length;
      const label = `${location}, ${count === 1 ? best.property.title : `${count} rentals, highest value ${best.property.title}`}, ${value === "–" ? "value unavailable" : `value score ${value} out of 100`}`;
      const pin = document.createElement("span");
      pin.className = `rl-map-pin rl-score-${scoreBand(best.finalScore)}${selected ? " is-selected" : ""}`;
      pin.textContent = value;
      if (count > 1) {
        const badge = document.createElement("small");
        badge.textContent = String(count);
        pin.append(badge);
      }
      const marker = L.marker(group.position, {
        icon: L.divIcon({ className: "rl-pin-icon", html: pin, iconSize: [38, 31], iconAnchor: [19, 29] }),
        title: label,
        alt: label,
        zIndexOffset: selected ? 1000 : 0,
      }).on("click", () => onSelectRef.current(best.property.id)).addTo(layer);
      marker.getElement()?.setAttribute("aria-label", label);
    }
    if (!fitted.current && groups.size) {
      fitMap(instance, rentals);
      fitted.current = true;
    }
  }, [rentals, selectedId]);

  useEffect(() => {
    const instance = map.current;
    const selected = rentals.find((rental) => rental.property.id === selectedId);
    const position = selected ? point(selected) : null;
    if (instance && position && !instance.getBounds().pad(-0.1).contains(position)) instance.panTo(position, { animate: false });
  }, [rentals, selectedId]);

  return (
    <div className="rl-map-body">
      <div className="rl-map-canvas" ref={node} aria-label="Interactive London rental map" />
      <button type="button" className="rl-map-fit" aria-label="Fit map to matching rentals" title="Fit to matching rentals" onClick={() => {
        if (map.current) {
          manualView.current = false;
          fitMap(map.current, rentals);
        }
      }}><LocateFixed size={17} /></button>
      {fallback && <span className="rl-map-status" role="status">{loadedFallback ? "Borough map" : "Street tiles unavailable"}</span>}
    </div>
  );
}
