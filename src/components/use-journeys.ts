"use client";

import { useEffect, useRef, useState } from "react";
import type { CommuteData, CommuteOrigin, Commutes, RentalProperty } from "@/lib/types";
import { staticPreview } from "./dashboard-config";

function originKey(property: RentalProperty) {
  if (property.postcode && property.locationPrecision !== "area") return property.postcode.replace(/\s/g, "").toUpperCase();
  return property.latitude === null || property.longitude === null ? null : `${property.latitude},${property.longitude}`;
}

function originOf(property: RentalProperty): CommuteOrigin {
  const { id, postcode, latitude, longitude, locationPrecision } = property;
  return { id, postcode, latitude, longitude, locationPrecision };
}

export default function useJourneys(properties: RentalProperty[], eligible: RentalProperty[], destination: string, datasetVersion: string, visibleCount: number) {
  const key = `${datasetVersion}|${destination.toLowerCase()}`;
  const cache = useRef(new Map<string, Map<string, CommuteData>>());
  const [result, setResult] = useState<{ key: string; commutes: Commutes; loading: boolean }>({ key: "", commutes: {}, loading: false });
  const limit = Math.min(24, Math.max(12, visibleCount));
  const signature = [...new Set(eligible.flatMap((property) => {
    const origin = originKey(property);
    return origin ? [origin] : [];
  }))].slice(0, limit).join("|");

  useEffect(() => {
    if (staticPreview || !destination.trim() || !signature) return;
    const controller = new AbortController();
    const cached = cache.current.get(key) ?? new Map<string, CommuteData>();
    cache.current.set(key, cached);
    if (cache.current.size > 12) {
      const expired = cache.current.keys().next().value;
      if (expired !== undefined && expired !== key) cache.current.delete(expired);
    }
    const requested = new Set(signature.split("|"));
    const missing = new Map<string, RentalProperty>();
    for (const property of properties) {
      const origin = originKey(property);
      if (origin && requested.has(origin) && !missing.has(origin) && !cached.has(origin)) missing.set(origin, property);
    }

    function publish(loading: boolean) {
      if (controller.signal.aborted) return;
      const commutes: Commutes = {};
      for (const property of properties) {
        const origin = originKey(property);
        const commute = origin ? cached.get(origin) : undefined;
        if (commute) commutes[property.id] = commute;
      }
      setResult({ key, commutes, loading });
    }

    const timer = setTimeout(async () => {
      const records = [...missing];
      publish(records.length > 0);
      for (let offset = 0; offset < records.length && !controller.signal.aborted; offset += 6) {
        const page = records.slice(offset, offset + 6);
        try {
          const response = await fetch("/api/commute", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ destination, properties: page.map(([, property]) => originOf(property)) }),
            signal: controller.signal,
          });
          if (!response.ok) break;
          const { commutes } = await response.json() as { commutes: Commutes };
          for (const [origin, property] of page) {
            const commute = commutes[property.id];
            if (commute && (commute.method !== "unavailable" || commute.minutes !== null)) cached.set(origin, commute);
          }
          publish(offset + 6 < records.length);
        } catch {
          break;
        }
      }
      publish(false);
    }, missing.size > 0 ? 500 : 0);

    return () => { clearTimeout(timer); controller.abort(); };
  }, [destination, key, properties, signature]);

  return result.key === key ? result : { key, commutes: undefined, loading: false };
}
