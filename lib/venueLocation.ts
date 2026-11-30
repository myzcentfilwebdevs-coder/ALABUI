export interface ParsedVenueLocation {
  /** Clean venue display name (never contains internal [geo:...] tags). */
  name: string;
  /** Exact pinned latitude, or null if text-only venue. */
  lat: number | null;
  /** Exact pinned longitude, or null if text-only venue. */
  lng: number | null;
  /** True when exact coordinates are available. */
  hasCoords: boolean;
  /** Original raw string stored by backend. */
  raw: string;
}

export interface MapSearchPlace {
  id: string;
  label: string;
  address: string;
  lat: number;
  lng: number;
}

export interface RouteStep {
  instruction: string;
  roadName: string;
  distanceMeters: number;
  location: [number, number]; // [lat, lng]
}

export interface DrivingRouteResult {
  coordinates: Array<[number, number]>; // Leaflet [lat, lng] polyline
  distanceMeters: number;
  durationSeconds: number;
  steps: RouteStep[];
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
 * Extracts latitude/longitude if admin pastes raw coordinates ("14.3765, 120.9612")
 * or a map link containing coordinates.
 */
export function extractCoordsFromText(input: string): { lat: number; lng: number } | null {
  const s = input.trim();
  if (!s) return null;

  const bangMatch = /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/.exec(s);
  if (bangMatch) {
    const lat = Number(bangMatch[1]);
    const lng = Number(bangMatch[2]);
    if (isValidCoords(lat, lng)) return { lat, lng };
  }

  const queryMatch = /[?&](?:q|query|destination|ll)=(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i.exec(s);
  if (queryMatch) {
    const lat = Number(queryMatch[1]);
    const lng = Number(queryMatch[2]);
    if (isValidCoords(lat, lng)) return { lat, lng };
  }

  const atMatch = /@(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/.exec(s);
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lng = Number(atMatch[2]);
    if (isValidCoords(lat, lng)) return { lat, lng };
  }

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
 * + exact coordinates.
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

  return {
    name: cleanName,
    lat: hasCoords ? lat : null,
    lng: hasCoords ? lng : null,
    hasCoords,
    raw,
  };
}

/**
 * Serializes venue name + optional exact coordinates into a backend-compatible string
 * so exact map pins persist without requiring extra database columns.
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

/**
 * Fast, free place search biased to the Philippines (Photon first, Nominatim fallback).
 */
export async function searchMapPlaces(query: string): Promise<MapSearchPlace[]> {
  const q = query.trim();
  if (!q) return [];

  // 1. Photon (Komoot OpenStreetMap search — fast, CORS-friendly, PH location bias)
  try {
    const photonUrl = new URL("https://photon.komoot.io/api/");
    photonUrl.searchParams.set("q", q);
    photonUrl.searchParams.set("lat", "14.5547");
    photonUrl.searchParams.set("lon", "121.0244");
    photonUrl.searchParams.set("limit", "6");

    const res = await fetch(photonUrl.toString(), { headers: { Accept: "application/json" } });
    if (res.ok) {
      const json = (await res.json()) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: {
            osm_id?: number;
            name?: string;
            street?: string;
            district?: string;
            locality?: string;
            city?: string;
            county?: string;
            state?: string;
            country?: string;
          };
        }>;
      };
      const results: MapSearchPlace[] = [];
      for (const feat of json.features ?? []) {
        const coords = feat.geometry?.coordinates;
        if (!coords || coords.length < 2) continue;
        const lng = Number(coords[0]);
        const lat = Number(coords[1]);
        if (!isValidCoords(lat, lng)) continue;

        const p = feat.properties ?? {};
        const primary = p.name || p.street || p.district || p.city || "Pinned Location";
        const city = p.city || p.locality || p.district || p.county || "";
        const label =
          city && !primary.toLowerCase().includes(city.toLowerCase())
            ? `${primary}, ${city}`
            : primary;
        const address = [p.name, p.street, p.district, p.city, p.state, p.country]
          .filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx)
          .join(", ");

        results.push({
          id: `photon-${p.osm_id ?? results.length}-${lat.toFixed(4)}`,
          label,
          address: address || label,
          lat,
          lng,
        });
      }
      if (results.length > 0) return results;
    }
  } catch {
    // Fall through to Nominatim
  }

  // 2. Fallback: Nominatim OpenStreetMap search
  try {
    const fetchNom = async (phOnly: boolean) => {
      const params = new URLSearchParams({
        format: "json",
        addressdetails: "1",
        limit: "6",
        q,
      });
      if (phOnly) params.set("countrycodes", "ph");
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?${params.toString()}`,
        { headers: { Accept: "application/json" } }
      );
      if (!res.ok) return [] as MapSearchPlace[];
      const items = (await res.json()) as Array<{
        place_id: number;
        display_name: string;
        name?: string;
        lat: string;
        lon: string;
        address?: Record<string, string | undefined>;
      }>;
      return items
        .map((it) => {
          const lat = Number(it.lat);
          const lng = Number(it.lon);
          if (!isValidCoords(lat, lng)) return null;
          const primary =
            it.name?.trim() ||
            it.address?.leisure ||
            it.address?.amenity ||
            it.display_name.split(",")[0]?.trim() ||
            "Pinned Location";
          const city = it.address?.city || it.address?.town || it.address?.municipality || "";
          const label =
            city && !primary.toLowerCase().includes(city.toLowerCase())
              ? `${primary}, ${city}`
              : primary;
          return {
            id: `nom-${it.place_id}`,
            label,
            address: it.display_name,
            lat,
            lng,
          };
        })
        .filter((x): x is MapSearchPlace => x !== null);
    };

    const phList = await fetchNom(true);
    if (phList.length > 0) return phList;
    return await fetchNom(false);
  } catch {
    return [];
  }
}

/**
 * Reverse geocodes coordinates into a friendly venue label + full address.
 */
export async function reverseGeocodeCoords(
  lat: number,
  lng: number
): Promise<{ label: string; address: string } | null> {
  try {
    const res = await fetch(
      `https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}`,
      { headers: { Accept: "application/json" } }
    );
    if (res.ok) {
      const json = (await res.json()) as {
        features?: Array<{
          properties?: {
            name?: string;
            street?: string;
            district?: string;
            locality?: string;
            city?: string;
            state?: string;
            country?: string;
          };
        }>;
      };
      const p = json.features?.[0]?.properties;
      if (p) {
        const primary = p.name || p.street || p.district || p.city || "";
        const city = p.city || p.locality || p.district || "";
        const label =
          primary && city && !primary.toLowerCase().includes(city.toLowerCase())
            ? `${primary}, ${city}`
            : primary || city;
        const address = [p.name, p.street, p.district, p.city, p.state, p.country]
          .filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx)
          .join(", ");
        if (label || address) {
          return { label: label || address, address: address || label };
        }
      }
    }
  } catch {
    // Fall through to Nominatim
  }

  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&addressdetails=1&lat=${lat}&lon=${lng}`,
      { headers: { Accept: "application/json" } }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      display_name?: string;
      name?: string;
      address?: Record<string, string | undefined>;
    };
    if (!data?.display_name) return null;
    const primary =
      data.name?.trim() ||
      data.address?.leisure ||
      data.address?.amenity ||
      data.display_name.split(",")[0]?.trim() ||
      "Pinned Venue";
    const city = data.address?.city || data.address?.town || data.address?.municipality || "";
    const label =
      city && !primary.toLowerCase().includes(city.toLowerCase())
        ? `${primary}, ${city}`
        : primary;
    return { label, address: data.display_name };
  } catch {
    return null;
  }
}

function buildStepInstruction(
  maneuverType: string,
  modifier: string | undefined,
  roadName: string
): string {
  const mod = (modifier ?? "").replace(/_/g, " ").trim();
  const onto = roadName ? ` onto ${roadName}` : "";

  switch (maneuverType) {
    case "depart":
      return roadName ? `Head ${mod || "straight"} on ${roadName}` : `Start heading ${mod || "straight"}`;
    case "arrive":
      return "Arrive at ALAB FC Venue";
    case "roundabout":
    case "rotary":
      return `Enter roundabout${onto}`;
    case "merge":
      return `Merge ${mod}${onto}`.trim();
    case "fork":
      return `Keep ${mod || "straight"} at fork${onto}`;
    case "on ramp":
    case "off ramp":
      return `Take the ramp ${mod}${onto}`.trim();
    case "continue":
      return roadName ? `Continue on ${roadName}` : "Continue straight";
    case "turn":
    case "end of road":
    case "new name":
    default:
      if (mod === "uturn") return `Make a U-turn${onto}`;
      if (mod) return `Turn ${mod}${onto}`;
      return roadName ? `Continue onto ${roadName}` : "Continue straight";
  }
}

/**
 * Calculates a real road driving route + turn-by-turn steps directly inside ALAB FC's own map
 * using the free public OSRM routing engine (no Google Maps / API key required).
 */
export async function fetchDrivingRoute(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number }
): Promise<DrivingRouteResult | null> {
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`;
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      code?: string;
      routes?: Array<{
        distance: number;
        duration: number;
        geometry?: { coordinates?: Array<[number, number]> };
        legs?: Array<{
          steps?: Array<{
            distance: number;
            name?: string;
            maneuver?: {
              type?: string;
              modifier?: string;
              location?: [number, number];
            };
          }>;
        }>;
      }>;
    };

    const route = data.routes?.[0];
    const geoCoords = route?.geometry?.coordinates;
    if (!route || !geoCoords || geoCoords.length === 0) return null;

    const coordinates: Array<[number, number]> = geoCoords.map(([lng, lat]) => [lat, lng]);
    const steps: RouteStep[] = [];

    for (const leg of route.legs ?? []) {
      for (const st of leg.steps ?? []) {
        const loc = st.maneuver?.location;
        const roadName = String(st.name ?? "").trim();
        steps.push({
          instruction: buildStepInstruction(
            String(st.maneuver?.type ?? "turn"),
            st.maneuver?.modifier,
            roadName
          ),
          roadName,
          distanceMeters: Math.round(st.distance ?? 0),
          location: loc && loc.length >= 2 ? [loc[1], loc[0]] : [to.lat, to.lng],
        });
      }
    }

    return {
      coordinates,
      distanceMeters: Math.round(route.distance ?? 0),
      durationSeconds: Math.round(route.duration ?? 0),
      steps,
    };
  } catch {
    return null;
  }
}

export function formatRouteDistance(meters: number): string {
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatRouteDuration(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min${mins === 1 ? "" : "s"}`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs} hr ${rem} min` : `${hrs} hr${hrs === 1 ? "" : "s"}`;
}
