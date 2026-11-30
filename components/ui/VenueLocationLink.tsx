"use client";

import { MapPinIcon } from "@/components/icons";
import { parseVenueLocation } from "@/lib/venueLocation";

interface VenueLocationLinkProps {
  venue?: string | null;
  variant?: "card" | "pill" | "inline";
  className?: string;
}

/**
 * Clickable Venue Location component for Parents & Coaches.
 * - Clicking the location immediately launches Google Maps Directions (automatic navigation from current GPS).
 * - In "card" variant, also displays an Exact Pin indicator and a 1-tap Waze navigation button.
 */
export default function VenueLocationLink({
  venue,
  variant = "inline",
  className = "",
}: VenueLocationLinkProps) {
  const parsed = parseVenueLocation(venue);
  const displayName = parsed.name || "TBA";
  const isNavigable = Boolean(parsed.googleMapsNavUrl) && displayName.toLowerCase() !== "tba";

  if (!isNavigable) {
    return <span className={`font-bold text-white ${className}`}>{displayName}</span>;
  }

  if (variant === "card") {
    return (
      <div className={`space-y-2 ${className}`}>
        <a
          href={parsed.googleMapsNavUrl}
          target="_blank"
          rel="noopener noreferrer"
          title="Open Google Maps automatic navigation to this venue"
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
        </a>

        <div className="flex flex-wrap items-center gap-1.5">
          <a
            href={parsed.googleMapsNavUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-sky-500 px-2.5 py-1 text-[11px] font-bold text-white shadow-[0_0_12px_rgba(56,189,248,0.45)] transition hover:from-blue-500 hover:to-sky-400"
          >
            <MapPinIcon className="h-3 w-3" />
            Navigate (Google Maps)
          </a>

          <a
            href={parsed.wazeNavUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-sky-400/35 bg-[#06184c]/90 px-2.5 py-1 text-[11px] font-bold text-sky-200 transition hover:border-sky-300 hover:bg-blue-700/50 hover:text-white"
          >
            Waze
          </a>
        </div>
      </div>
    );
  }

  if (variant === "pill") {
    return (
      <a
        href={parsed.googleMapsNavUrl}
        target="_blank"
        rel="noopener noreferrer"
        title="Tap to start automatic navigation in Google Maps"
        className={`inline-flex items-center gap-1.5 rounded-full border border-sky-300/45 bg-[#051442]/85 px-3 py-1 text-[11px] font-bold text-sky-100 backdrop-blur-sm transition hover:border-sky-300 hover:bg-blue-600/60 hover:text-white ${className}`}
      >
        <MapPinIcon className="h-3.5 w-3.5 shrink-0 text-sky-300" />
        <span className="max-w-[220px] truncate">{displayName}</span>
        <span className="rounded-full bg-sky-500/30 px-1.5 py-0.5 text-[9.5px] font-extrabold text-sky-200">
          Navigate →
        </span>
      </a>
    );
  }

  return (
    <a
      href={parsed.googleMapsNavUrl}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      title="Tap to navigate in Google Maps"
      className={`inline-flex items-center gap-1 font-semibold text-sky-200 underline decoration-sky-400/45 underline-offset-2 transition hover:text-white hover:decoration-sky-300 ${className}`}
    >
      <MapPinIcon className="h-3 w-3 shrink-0 text-sky-400" />
      <span className="truncate">{displayName}</span>
    </a>
  );
}
