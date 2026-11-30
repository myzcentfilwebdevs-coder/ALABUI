"use client";

import { useState } from "react";
import { MapPinIcon } from "@/components/icons";
import { parseVenueLocation } from "@/lib/venueLocation";
import VenueMapNavigatorModal from "./VenueMapNavigatorModal";

interface VenueLocationLinkProps {
  venue?: string | null;
  variant?: "card" | "pill" | "inline";
  className?: string;
}

/**
 * Clickable Venue Location component for Parents & Coaches.
 * - Clicking opens ALAB FC's own built-in interactive Navigation Map modal (NO Google Maps required!)
 * - Auto-points directly to the exact venue pin and automatically draws the route from the Parent's GPS.
 */
export default function VenueLocationLink({
  venue,
  variant = "inline",
  className = "",
}: VenueLocationLinkProps) {
  const [mapOpen, setMapOpen] = useState(false);
  const parsed = parseVenueLocation(venue);
  const displayName = parsed.name || "TBA";
  const isClickable = Boolean(displayName) && displayName.toLowerCase() !== "tba";

  if (!isClickable) {
    return <span className={`font-bold text-white ${className}`}>{displayName}</span>;
  }

  return (
    <>
      {variant === "card" ? (
        <div className={`space-y-2 ${className}`}>
          <button
            type="button"
            onClick={() => setMapOpen(true)}
            title="Open ALAB FC interactive map & route to this venue"
            className="group inline-flex flex-wrap items-center gap-1.5 text-left font-bold text-white transition hover:text-sky-300"
          >
            <span className="underline decoration-sky-400/50 underline-offset-2 group-hover:decoration-sky-300">
              {displayName}
            </span>
            {parsed.hasCoords && (
              <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-bold text-emerald-300 no-underline">
                Exact Pin
              </span>
            )}
          </button>

          <div>
            <button
              type="button"
              onClick={() => setMapOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-sky-500 px-3 py-1.5 text-[11px] font-bold text-white shadow-[0_0_12px_rgba(56,189,248,0.45)] transition hover:from-blue-500 hover:to-sky-400"
            >
              <MapPinIcon className="h-3.5 w-3.5" />
              Open Map &amp; Navigate
            </button>
          </div>
        </div>
      ) : variant === "pill" ? (
        <button
          type="button"
          onClick={() => setMapOpen(true)}
          title="Tap to open ALAB FC map and auto-navigate to venue"
          className={`inline-flex items-center gap-1.5 rounded-full border border-sky-300/45 bg-[#051442]/85 px-3 py-1 text-[11px] font-bold text-sky-100 backdrop-blur-sm transition hover:border-sky-300 hover:bg-blue-600/60 hover:text-white ${className}`}
        >
          <MapPinIcon className="h-3.5 w-3.5 shrink-0 text-sky-300" />
          <span className="max-w-[220px] truncate">{displayName}</span>
          <span className="rounded-full bg-sky-500/30 px-1.5 py-0.5 text-[9.5px] font-extrabold text-sky-200">
            Open Map →
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setMapOpen(true);
          }}
          title="Tap to open ALAB FC map to this venue"
          className={`inline-flex items-center gap-1 text-left font-semibold text-sky-200 underline decoration-sky-400/45 underline-offset-2 transition hover:text-white hover:decoration-sky-300 ${className}`}
        >
          <MapPinIcon className="h-3 w-3 shrink-0 text-sky-400" />
          <span className="truncate">{displayName}</span>
          {parsed.hasCoords && (
            <span className="rounded bg-emerald-500/20 px-1 py-0.2 text-[9px] font-bold text-emerald-300 no-underline">
              Map
            </span>
          )}
        </button>
      )}

      <VenueMapNavigatorModal
        open={mapOpen}
        venue={parsed.raw || displayName}
        onClose={() => setMapOpen(false)}
      />
    </>
  );
}
