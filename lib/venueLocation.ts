export interface ParsedVenueLocation {
  /** Clean venue display name (never contains internal [geo:...] tags). */
  name: string;
  /** Exact pinned latitude, or null if text-only venue. */
  lat: number | null;
  /** Exact pinned longitude, or null if text-only venue. */
  lng: number | null;
  /** True when exact coordinates are available. */
  hasCoords: boolean;
  /** Direct Google Maps turn-by-turn navigation / directions URL (auto-navigates from current GPS). */
  googleMapsNavUrl: string;
  /** Direct Waze turn-by-turn navigation URL (auto-navigates on mobile/Waze app). */
  wazeNavUrl: string;
  /** Direct Google Maps pin view URL. */
  googleMapsViewUrl: string;
  /** Original raw string stored by backend. */
  raw: string;
}

const GEO_SUFFIX_RE = /\s*\[geo:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]\s*$/i;

function isValidCoords(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Extracts latitude/longitude if user pastes raw coordinates ("14.3765, 120.9612")
 * or a Google Maps link (containing @lat,lng, ?q=lat,lng, destination=lat,lng, or !3dLAT!4dLNG).
 */
export function extractCoordsFromText(input: string): { lat: number; lng: number } | null {
  const s = input.trim();
  if (!s) return null;

  // 1. Google Maps !3dLAT!4dLNG (most accurate pin coordinate inside Google Maps place URLs)
  const bangMatch = /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/.exec(s);
  if (bangMatch) {
    const lat = Number(bangMatch[1]);
    const lng = Number(bangMatch[2]);
    if (isValidCoords(lat, lng)) return { lat, lng };
  }

  // 2. Query params: q=lat,lng | query=lat,lng | destination=lat,lng | ll=lat,lng
  const queryMatch = /[?&](?:q|query|destination|ll)=(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i.exec(s);
  if (queryMatch) {
    const lat = Number(queryMatch[1]);
    const lng = Number(queryMatch[2]);
    if (isValidCoords(lat, lng)) return { lat, lng };
  }

  // 3. Google Maps viewport URL: @lat,lng,17z
  const atMatch = /@(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/.exec(s);
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lng = Number(atMatch[2]);
    if (isValidCoords(lat, lng)) return { lat, lng };
  }

  // 4. Plain coordinates: "14.37652, 120.96123"
  const plainMatch = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(s);
  if (plainMatch) {
    const lat = Number(plainMatch[1]);
    const lng = Number(plainMatch[2]);
    if (isValidCoords(lat, lng)) return { lat, lng };
  }

  return null;
}

/**
 * Parses a venue string (including optional [geo:lat,lng] exact pin) into clean display name
 * + exact coordinates + 1-tap Google Maps & Waze automatic navigation URLs.
 */
export function parseVenueLocation(
  rawVenue?: string | null,
  explicitLat?: number | null,
  explicitLng?: number | null
): ParsedVenueLocation {
  const raw = String(rawVenue ?? "").trim();
  let name = raw;
  let lat: number | null =
    explicitLat !== null && explicitLat !== undefined && Number.isFinite(Number(explicitLat))
      ? Number(explicitLat)
      : null;
  let lng: number | null =
    explicitLng !== null && explicitLng !== undefined && Number.isFinite(Number(explicitLng))
      ? Number(explicitLng)
      : null;

  const geoMatch = GEO_SUFFIX_RE.exec(raw);
  if (geoMatch) {
    name = raw.slice(0, geoMatch.index).trim();
    const parsedLat = Number(geoMatch[1]);
    const parsedLng = Number(geoMatch[2]);
    if (lat === null && lng === null && isValidCoords(parsedLat, parsedLng)) {
      lat = parsedLat;
      lng = parsedLng;
    }
  } else if (lat === null && lng === null) {
    const inlineCoords = extractCoordsFromText(raw);
    if (inlineCoords) {
      lat = inlineCoords.lat;
      lng = inlineCoords.lng;
    }
  }

  const hasCoords = lat !== null && lng !== null && isValidCoords(lat, lng);
  const cleanName = name || (hasCoords ? `${lat!.toFixed(5)}, ${lng!.toFixed(5)}` : "");

  const destinationParam = hasCoords
    ? `${lat!.toFixed(6)},${lng!.toFixed(6)}`
    : cleanName;

  const googleMapsNavUrl = destinationParam
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destinationParam)}&travelmode=driving`
    : "";

  const googleMapsViewUrl = hasCoords
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat!.toFixed(6)},${lng!.toFixed(6)}`)}`
    : cleanName
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(cleanName)}`
    : "";

  const wazeNavUrl = hasCoords
    ? `https://waze.com/ul?ll=${lat!.toFixed(6)},${lng!.toFixed(6)}&navigate=yes`
    : cleanName
    ? `https://waze.com/ul?q=${encodeURIComponent(cleanName)}&navigate=yes`
    : "";

  return {
    name: cleanName,
    lat: hasCoords ? lat : null,
    lng: hasCoords ? lng : null,
    hasCoords,
    googleMapsNavUrl,
    wazeNavUrl,
    googleMapsViewUrl,
    raw,
  };
}

/**
 * Serializes venue name + optional exact coordinates into a backend-compatible string
 * so coordinates persist even without extra database columns.
 */
export function formatVenueLocation(
  name: string,
  lat?: number | null,
  lng?: number | null
): string {
  const clean = name.replace(GEO_SUFFIX_RE, "").trim();
  if (
    lat !== null &&
    lat !== undefined &&
    lng !== null &&
    lng !== undefined &&
    isValidCoords(lat, lng)
  ) {
    const label = clean || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    return `${label} [geo:${lat.toFixed(6)},${lng.toFixed(6)}]`;
  }
  return clean;
}
