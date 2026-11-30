"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import "leaflet/dist/leaflet.css";
import type LType from "leaflet";
import {
  CheckIcon,
  CloseIcon,
  MapPinIcon,
  SearchIcon,
} from "@/components/icons";
import {
  extractCoordsFromText,
  formatVenueLocation,
  parseVenueLocation,
} from "@/lib/venueLocation";

interface NominatimResult {
  place_id: number;
  display_name: string;
  name?: string;
  lat: string;
  lon: string;
  address?: {
    amenity?: string;
    leisure?: string;
    building?: string;
    road?: string;
    suburb?: string;
    city?: string;
    town?: string;
    municipality?: string;
    province?: string;
    state?: string;
  };
}

export interface VenueSelectionResult {
  name: string;
  lat: number;
  lng: number;
  formatted: string;
}

interface VenueMapPickerModalProps {
  open: boolean;
  initialValue?: string;
  title?: string;
  onClose: () => void;
  onConfirm: (result: VenueSelectionResult) => void;
}

// Default center: Metro Manila / Cavite corridor (Philippines)
const DEFAULT_CENTER: [number, number] = [14.5547, 121.0244];
const DEFAULT_ZOOM = 12;

function buildFriendlyPlaceLabel(item: NominatimResult): string {
  const addr = item.address;
  const primary =
    item.name?.trim() ||
    addr?.leisure ||
    addr?.amenity ||
    addr?.building ||
    item.display_name.split(",")[0]?.trim() ||
    "Pinned Venue";
  const locality = addr?.city || addr?.town || addr?.municipality || addr?.suburb || "";
  if (locality && !primary.toLowerCase().includes(locality.toLowerCase())) {
    return `${primary}, ${locality}`;
  }
  return primary;
}

function createAlabPinIcon(L: typeof LType) {
  return L.divIcon({
    className: "alab-map-pin-wrapper",
    html: `
      <div style="position:relative;width:38px;height:48px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 6px 14px rgba(14,165,233,0.75));">
        <svg width="38" height="48" viewBox="0 0 38 48" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M19 2C9.611 2 2 9.611 2 19C2 31.25 19 46 19 46C19 46 36 31.25 36 19C36 9.611 28.389 2 19 2Z" fill="url(#alabPinGrad)" stroke="#E0F2FE" stroke-width="2.5"/>
          <circle cx="19" cy="18.5" r="7" fill="#FFFFFF"/>
          <circle cx="19" cy="18.5" r="3.4" fill="#1D4ED8"/>
          <defs>
            <linearGradient id="alabPinGrad" x1="19" y1="2" x2="19" y2="46" gradientUnits="userSpaceOnUse">
              <stop stop-color="#38BDF8"/>
              <stop offset="1" stop-color="#1D4ED8"/>
            </linearGradient>
          </defs>
        </svg>
      </div>
    `,
    iconSize: [38, 48],
    iconAnchor: [19, 46],
  });
}

export default function VenueMapPickerModal({
  open,
  initialValue = "",
  title = "Pin Exact Venue Location",
  onClose,
  onConfirm,
}: VenueMapPickerModalProps) {
  if (!open) return null;
  return (
    <VenueMapPickerDialog
      initialValue={initialValue}
      title={title}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}

function VenueMapPickerDialog({
  initialValue,
  title,
  onClose,
  onConfirm,
}: {
  initialValue: string;
  title: string;
  onClose: () => void;
  onConfirm: (result: VenueSelectionResult) => void;
}) {
  const initialParsed = parseVenueLocation(initialValue);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<LType.Map | null>(null);
  const markerRef = useRef<LType.Marker | null>(null);
  const leafletRef = useRef<typeof LType | null>(null);
  const streetLayerRef = useRef<LType.TileLayer | null>(null);
  const satLayerRef = useRef<LType.TileLayer | null>(null);
  const satLabelsRef = useRef<LType.TileLayer | null>(null);

  const [venueName, setVenueName] = useState(initialParsed.name);
  const [detectedAddress, setDetectedAddress] = useState("");
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(
    initialParsed.hasCoords && initialParsed.lat !== null && initialParsed.lng !== null
      ? { lat: initialParsed.lat, lng: initialParsed.lng }
      : null
  );
  const [mapStyle, setMapStyle] = useState<"street" | "satellite">("street");

  const [searchQuery, setSearchQuery] = useState(initialParsed.name);
  const [searchResults, setSearchResults] = useState<NominatimResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);

  const venueNameRef = useRef(venueName);
  useEffect(() => {
    venueNameRef.current = venueName;
  }, [venueName]);

  const initialCoordsRef = useRef(coords);

  async function reverseGeocode(lat: number, lng: number, fillNameIfEmpty: boolean) {
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&addressdetails=1&lat=${lat}&lon=${lng}`,
        { headers: { Accept: "application/json" } }
      );
      if (!res.ok) return;
      const data = (await res.json()) as NominatimResult;
      if (data?.display_name) {
        setDetectedAddress(data.display_name);
        if (fillNameIfEmpty && !venueNameRef.current.trim()) {
          setVenueName(buildFriendlyPlaceLabel(data));
        }
      }
    } catch {
      // Non-fatal: exact coordinates still work cleanly without reverse-geocoded address
    }
  }

  function placePin(lat: number, lng: number, zoom?: number, shouldReverse = true) {
    const L = leafletRef.current;
    const map = mapInstanceRef.current;
    if (!L || !map) return;

    setCoords({ lat, lng });

    if (markerRef.current) {
      markerRef.current.setLatLng([lat, lng]);
    } else {
      const marker = L.marker([lat, lng], {
        draggable: true,
        icon: createAlabPinIcon(L),
      }).addTo(map);

      marker.on("dragend", () => {
        const pos = marker.getLatLng();
        setCoords({ lat: pos.lat, lng: pos.lng });
        void reverseGeocode(pos.lat, pos.lng, true);
      });

      markerRef.current = marker;
    }

    if (zoom !== undefined) {
      map.flyTo([lat, lng], zoom, { duration: 0.65 });
    } else {
      map.panTo([lat, lng], { animate: true });
    }

    if (shouldReverse) {
      void reverseGeocode(lat, lng, true);
    }
  }

  // Mount Leaflet map once on dialog open
  useEffect(() => {
    let cancelled = false;

    async function initMap() {
      const L = await import("leaflet");
      if (cancelled || !mapContainerRef.current) return;

      leafletRef.current = L;

      const startCoords = initialCoordsRef.current;
      const startCenter: [number, number] = startCoords
        ? [startCoords.lat, startCoords.lng]
        : DEFAULT_CENTER;
      const startZoom = startCoords ? 17 : DEFAULT_ZOOM;

      const map = L.map(mapContainerRef.current, {
        center: startCenter,
        zoom: startZoom,
        zoomControl: true,
      });

      const streetLayer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap",
      });

      const satLayer = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        {
          maxZoom: 19,
          attribution: "&copy; Esri World Imagery",
        }
      );

      const satLabels = L.tileLayer(
        "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
        {
          maxZoom: 19,
          opacity: 0.9,
        }
      );

      streetLayer.addTo(map);
      streetLayerRef.current = streetLayer;
      satLayerRef.current = satLayer;
      satLabelsRef.current = satLabels;
      mapInstanceRef.current = map;

      const bindMarker = (lat: number, lng: number) => {
        if (markerRef.current) {
          markerRef.current.setLatLng([lat, lng]);
          return;
        }
        const marker = L.marker([lat, lng], {
          draggable: true,
          icon: createAlabPinIcon(L),
        }).addTo(map);

        marker.on("dragend", () => {
          const pos = marker.getLatLng();
          setCoords({ lat: pos.lat, lng: pos.lng });
          void reverseGeocode(pos.lat, pos.lng, true);
        });
        markerRef.current = marker;
      };

      if (startCoords) {
        bindMarker(startCoords.lat, startCoords.lng);
      }

      map.on("click", (ev: LType.LeafletMouseEvent) => {
        const { lat, lng } = ev.latlng;
        setCoords({ lat, lng });
        bindMarker(lat, lng);
        void reverseGeocode(lat, lng, true);
      });

      window.setTimeout(() => {
        if (!cancelled) map.invalidateSize();
      }, 150);
    }

    void initMap();

    return () => {
      cancelled = true;
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
      markerRef.current = null;
      streetLayerRef.current = null;
      satLayerRef.current = null;
      satLabelsRef.current = null;
    };
  }, []);

  // Switch between Street and Satellite tiles
  useEffect(() => {
    const map = mapInstanceRef.current;
    const street = streetLayerRef.current;
    const sat = satLayerRef.current;
    const labels = satLabelsRef.current;
    if (!map || !street || !sat || !labels) return;

    if (mapStyle === "satellite") {
      if (map.hasLayer(street)) map.removeLayer(street);
      if (!map.hasLayer(sat)) sat.addTo(map);
      if (!map.hasLayer(labels)) labels.addTo(map);
    } else {
      if (map.hasLayer(sat)) map.removeLayer(sat);
      if (map.hasLayer(labels)) map.removeLayer(labels);
      if (!map.hasLayer(street)) street.addTo(map);
    }
  }, [mapStyle]);

  async function handleSearchPlaces(e?: FormEvent) {
    if (e) e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;

    setSearchError(null);

    const pastedCoords = extractCoordsFromText(q);
    if (pastedCoords) {
      setSearchResults([]);
      placePin(pastedCoords.lat, pastedCoords.lng, 17, true);
      return;
    }

    setSearching(true);
    try {
      const fetchNominatim = async (countryBias: boolean) => {
        const params = new URLSearchParams({
          format: "json",
          addressdetails: "1",
          limit: "6",
          q,
        });
        if (countryBias) params.set("countrycodes", "ph");
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?${params.toString()}`,
          { headers: { Accept: "application/json" } }
        );
        if (!res.ok) return [] as NominatimResult[];
        return (await res.json()) as NominatimResult[];
      };

      let list = await fetchNominatim(true);
      if (list.length === 0) {
        list = await fetchNominatim(false);
      }

      setSearchResults(list);
      if (list.length === 0) {
        setSearchError(
          "No place found. Try a nearby landmark/city, paste a Google Maps link, or click directly on the map."
        );
      }
    } catch {
      setSearchError(
        "Unable to search right now. You can still click directly on the map or paste coordinates."
      );
    } finally {
      setSearching(false);
    }
  }

  function handleSelectSearchResult(item: NominatimResult) {
    const lat = Number(item.lat);
    const lng = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

    const friendly = buildFriendlyPlaceLabel(item);
    setVenueName(friendly);
    setDetectedAddress(item.display_name);
    setSearchResults([]);
    setSearchError(null);
    placePin(lat, lng, 17, false);
  }

  function handleUseMyLocation() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setSearchError("GPS location is not available on this browser.");
      return;
    }
    setLocatingGps(true);
    setSearchError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocatingGps(false);
        placePin(pos.coords.latitude, pos.coords.longitude, 17, true);
      },
      () => {
        setLocatingGps(false);
        setSearchError("Location permission denied. Search for the venue or click directly on the map.");
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  function handleConfirmSelection() {
    if (!coords) {
      setSearchError("Click on the map or pick a search result to set the exact pin first.");
      return;
    }
    const cleanName = venueName.trim() || `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`;
    onConfirm({
      name: cleanName,
      lat: coords.lat,
      lng: coords.lng,
      formatted: formatVenueLocation(cleanName, coords.lat, coords.lng),
    });
    onClose();
  }

  const previewParsed = coords
    ? parseVenueLocation(formatVenueLocation(venueName || "Pinned Venue", coords.lat, coords.lng))
    : null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-2.5 sm:p-4">
      <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-xs" onClick={onClose} />

      <div className="dash-card relative z-10 flex max-h-[94dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-sky-400/45 shadow-[0_24px_64px_rgba(2,8,28,0.95)]">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-blue-400/20 bg-gradient-to-r from-[#0a2670] via-[#081d5c] to-[#061544] px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/45 shadow-[0_0_16px_rgba(56,189,248,0.4)]">
              <MapPinIcon className="h-5 w-5" />
            </span>
            <div>
              <h3 className="text-sm font-extrabold text-white sm:text-base">{title}</h3>
              <p className="text-[11px] text-blue-200/80">
                Search a place, paste a Google Maps link, or click &amp; drag the pin to the exact field.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close map picker"
            className="rounded-lg p-1.5 text-blue-200 transition hover:bg-white/10 hover:text-white"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>

        {/* Search & GPS Controls */}
        <div className="shrink-0 space-y-2 border-b border-blue-400/20 bg-[#041034]/95 px-4 py-3 sm:px-5">
          <form onSubmit={handleSearchPlaces} className="flex flex-wrap gap-2">
            <div className="relative min-w-[210px] flex-1">
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sky-300/80" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search venue (e.g. Vermosa Sports Hub) or paste Google Maps link..."
                className="w-full rounded-xl border border-sky-400/35 bg-[#030b26] py-2 pl-9 pr-8 text-xs text-white placeholder:text-blue-300/50 focus:border-sky-300 focus:outline-none sm:text-sm"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setSearchResults([]);
                    setSearchError(null);
                  }}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-blue-300/70 hover:text-white"
                >
                  <CloseIcon className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <button
              type="submit"
              disabled={searching || !searchQuery.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-4 py-2 text-xs font-bold text-white shadow-[0_0_16px_rgba(56,189,248,0.45)] transition hover:from-blue-500 hover:to-sky-400 disabled:opacity-50"
            >
              <SearchIcon className="h-3.5 w-3.5" />
              {searching ? "Searching..." : "Search Map"}
            </button>

            <button
              type="button"
              onClick={handleUseMyLocation}
              disabled={locatingGps}
              className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/35 bg-[#06184c] px-3 py-2 text-xs font-bold text-sky-200 transition hover:border-sky-300 hover:bg-blue-800/50 hover:text-white disabled:opacity-50"
            >
              <MapPinIcon className="h-3.5 w-3.5 text-sky-400" />
              {locatingGps ? "Locating..." : "My Location"}
            </button>
          </form>

          {searchError && (
            <p className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 text-[11px] font-medium text-amber-200">
              {searchError}
            </p>
          )}

          {searchResults.length > 0 && (
            <div className="sidebar-scroll max-h-40 space-y-1 overflow-y-auto rounded-xl border border-sky-400/35 bg-[#030c29] p-1.5 shadow-xl">
              {searchResults.map((item) => (
                <button
                  key={item.place_id}
                  type="button"
                  onClick={() => handleSelectSearchResult(item)}
                  className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-blue-600/30"
                >
                  <MapPinIcon className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-white">
                      {buildFriendlyPlaceLabel(item)}
                    </p>
                    <p className="truncate text-[10.5px] text-blue-200/70">{item.display_name}</p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Interactive Leaflet Map Canvas */}
        <div className="relative h-[300px] w-full flex-1 bg-[#030b24] sm:h-[360px]">
          <div ref={mapContainerRef} className="h-full w-full" />

          {/* Street / Satellite Switcher */}
          <div className="pointer-events-auto absolute right-3 top-3 z-[400] inline-flex rounded-xl border border-sky-400/45 bg-[#041034]/90 p-1 text-[11px] font-bold shadow-lg backdrop-blur-md">
            <button
              type="button"
              onClick={() => setMapStyle("street")}
              className={`rounded-lg px-2.5 py-1 transition ${
                mapStyle === "street"
                  ? "bg-sky-500 text-white shadow-[0_0_12px_rgba(56,189,248,0.5)]"
                  : "text-blue-200 hover:text-white"
              }`}
            >
              Street
            </button>
            <button
              type="button"
              onClick={() => setMapStyle("satellite")}
              className={`rounded-lg px-2.5 py-1 transition ${
                mapStyle === "satellite"
                  ? "bg-sky-500 text-white shadow-[0_0_12px_rgba(56,189,248,0.5)]"
                  : "text-blue-200 hover:text-white"
              }`}
            >
              Satellite
            </button>
          </div>

          {!coords && (
            <div className="pointer-events-none absolute bottom-3 left-1/2 z-[400] -translate-x-1/2 rounded-full border border-sky-400/50 bg-[#041034]/92 px-3.5 py-1.5 text-[11px] font-bold text-sky-100 shadow-lg backdrop-blur-md">
              Tap anywhere on the map to drop the exact venue pin
            </div>
          )}
        </div>

        {/* Footer: Editable Venue Name + Coords + Confirm */}
        <div className="shrink-0 space-y-3 border-t border-blue-400/20 bg-[#051238] px-4 py-3.5 sm:px-5">
          <div className="grid gap-3 sm:grid-cols-12 sm:items-end">
            <div className="sm:col-span-7">
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-blue-200">
                  Venue Display Name (shown to Parents)
                </label>
                {coords && (
                  <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-200">
                    {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
                  </span>
                )}
              </div>
              <input
                type="text"
                value={venueName}
                onChange={(e) => setVenueName(e.target.value)}
                placeholder="e.g. Vermosa Sports Hub — Imus, Cavite"
                className="w-full rounded-xl border border-blue-400/30 bg-[#030b26] px-3.5 py-2 text-sm text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
              />
              {detectedAddress && (
                <p className="mt-1 truncate text-[10.5px] text-blue-200/70" title={detectedAddress}>
                  Pinned area: {detectedAddress}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 sm:col-span-5">
              {previewParsed?.googleMapsNavUrl && (
                <a
                  href={previewParsed.googleMapsNavUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-xl border border-sky-400/35 bg-[#06184c] px-3 py-2 text-xs font-semibold text-sky-200 transition hover:border-sky-300 hover:text-white"
                >
                  <MapPinIcon className="h-3.5 w-3.5 text-sky-400" />
                  Test Route
                </a>
              )}
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-blue-400/25 bg-blue-950/60 px-3.5 py-2 text-xs font-semibold text-blue-200 hover:bg-blue-900/60"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSelection}
                disabled={!coords}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-4 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.55)] transition hover:from-blue-500 hover:to-sky-400 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <CheckIcon className="h-4 w-4" />
                Save Exact Pin
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
