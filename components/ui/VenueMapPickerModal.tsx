"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import "leaflet/dist/leaflet.css";
import type LType from "leaflet";
import alabIcon from "@/app/icon.png";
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
  reverseGeocodeCoords,
  searchMapPlaces,
  type MapSearchPlace,
} from "@/lib/venueLocation";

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

const DEFAULT_CENTER: [number, number] = [14.5547, 121.0244];
const DEFAULT_ZOOM = 12;

function createAlabLogoPinIcon(L: typeof LType) {
  const logoSrc = alabIcon.src;
  return L.divIcon({
    className: "alab-map-pin-wrapper",
    html: `
      <div style="position:relative;width:54px;height:66px;display:flex;align-items:flex-start;justify-content:center;filter:drop-shadow(0 8px 18px rgba(14,165,233,0.9));">
        <svg width="54" height="66" viewBox="0 0 54 66" fill="none" xmlns="http://www.w3.org/2000/svg" style="position:absolute;inset:0;">
          <path d="M27 2C13.193 2 2 13.193 2 27C2 43.2 27 64 27 64C27 64 52 43.2 52 27C52 13.193 40.807 2 27 2Z" fill="url(#alabPickPinGrad)" stroke="#E0F2FE" stroke-width="2.5"/>
          <circle cx="27" cy="26" r="19" fill="#041038" stroke="#7DD3FC" stroke-width="1.5"/>
          <defs>
            <linearGradient id="alabPickPinGrad" x1="27" y1="2" x2="27" y2="64" gradientUnits="userSpaceOnUse">
              <stop stop-color="#38BDF8"/>
              <stop offset="1" stop-color="#1D4ED8"/>
            </linearGradient>
          </defs>
        </svg>
        <img src="${logoSrc}" alt="ALAB FC" style="position:relative;margin-top:9px;width:32px;height:32px;object-fit:contain;pointer-events:none;" />
      </div>
    `,
    iconSize: [54, 66],
    iconAnchor: [27, 64],
  });
}

export default function VenueMapPickerModal({
  open,
  initialValue = "",
  title = "Pin Exact Venue Location",
  onClose,
  onConfirm,
}: VenueMapPickerModalProps) {
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <VenueMapPickerFullscreen
      initialValue={initialValue}
      title={title}
      onClose={onClose}
      onConfirm={onConfirm}
    />,
    document.body
  );
}

function VenueMapPickerFullscreen({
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
  const [searchResults, setSearchResults] = useState<MapSearchPlace[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);

  const venueNameRef = useRef(venueName);
  useEffect(() => {
    venueNameRef.current = venueName;
  }, [venueName]);

  const initialCoordsRef = useRef(coords);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  async function lookupAddress(lat: number, lng: number, fillNameIfEmpty: boolean) {
    const info = await reverseGeocodeCoords(lat, lng);
    if (!info) return;
    setDetectedAddress(info.address);
    if (fillNameIfEmpty && !venueNameRef.current.trim()) {
      setVenueName(info.label);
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
        icon: createAlabLogoPinIcon(L),
      }).addTo(map);

      marker.on("dragend", () => {
        const pos = marker.getLatLng();
        setCoords({ lat: pos.lat, lng: pos.lng });
        void lookupAddress(pos.lat, pos.lng, true);
      });

      markerRef.current = marker;
    }

    if (zoom !== undefined) {
      map.flyTo([lat, lng], zoom, { duration: 0.65 });
    } else {
      map.panTo([lat, lng], { animate: true });
    }

    if (shouldReverse) {
      void lookupAddress(lat, lng, true);
    }
  }

  useEffect(() => {
    let cancelled = false;
    let resizeObs: ResizeObserver | null = null;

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
        attributionControl: false,
      });

      const streetLayer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
      });

      const satLayer = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 19 }
      );

      const satLabels = L.tileLayer(
        "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 19, opacity: 0.9 }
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
          icon: createAlabLogoPinIcon(L),
        }).addTo(map);

        marker.on("dragend", () => {
          const pos = marker.getLatLng();
          setCoords({ lat: pos.lat, lng: pos.lng });
          void lookupAddress(pos.lat, pos.lng, true);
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
        void lookupAddress(lat, lng, true);
      });

      if (typeof ResizeObserver !== "undefined" && mapContainerRef.current) {
        resizeObs = new ResizeObserver(() => {
          if (!cancelled) map.invalidateSize();
        });
        resizeObs.observe(mapContainerRef.current);
      }

      window.setTimeout(() => {
        if (!cancelled) map.invalidateSize();
      }, 120);
    }

    void initMap();

    return () => {
      cancelled = true;
      resizeObs?.disconnect();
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
    const list = await searchMapPlaces(q);
    setSearching(false);

    setSearchResults(list);
    if (list.length === 0) {
      setSearchError(
        "No matching place found. Try a nearby city/landmark, or zoom & click directly on the map."
      );
    }
  }

  function handleSelectSearchResult(item: MapSearchPlace) {
    setVenueName(item.label);
    setDetectedAddress(item.address);
    setSearchResults([]);
    setSearchError(null);
    placePin(item.lat, item.lng, 17, false);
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
        setSearchError("Location permission denied. Search or click directly on the map.");
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  function handleConfirmSelection() {
    if (!coords) {
      setSearchError("Tap anywhere on the map or select a place to drop the ALAB pin first.");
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

  return (
    <div className="fixed inset-0 z-[80] flex h-dvh w-screen flex-col overflow-hidden bg-[#041034] pt-[env(safe-area-inset-top)] text-white">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-blue-400/25 bg-gradient-to-r from-[#0a2670] via-[#081d5c] to-[#061544] px-3 py-2.5 sm:px-5 sm:py-3">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-400/45 bg-[#041038] p-1 shadow-[0_0_14px_rgba(56,189,248,0.4)]">
            <Image src={alabIcon} alt="ALAB FC" className="h-full w-full object-contain" />
          </div>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-extrabold text-white sm:text-base">{title}</h3>
            <p className="truncate text-[11px] text-blue-200/80">
              Search a place or tap &amp; drag the ALAB pin to the exact field.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close map picker"
          className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-blue-400/30 bg-blue-950/75 px-2.5 py-1.5 text-xs font-bold text-blue-100 transition hover:border-sky-400 hover:bg-blue-900 hover:text-white sm:px-3.5"
        >
          <CloseIcon className="h-4 w-4" />
          <span className="hidden sm:inline">Close</span>
        </button>
      </div>

      {/* Search & GPS Controls */}
      <div className="relative z-[450] shrink-0 space-y-2 border-b border-blue-400/20 bg-[#041034]/98 px-3 py-2.5 sm:px-5">
        <form onSubmit={handleSearchPlaces} className="flex flex-wrap gap-2">
          <div className="relative w-full sm:min-w-[220px] sm:flex-1">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sky-300/80" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search venue (e.g. Vermosa Sports Hub, Taguig, Alabang)..."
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

          <div className="flex w-full items-center gap-2 sm:w-auto">
            <button
              type="submit"
              disabled={searching || !searchQuery.trim()}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-4 py-2 text-xs font-bold text-white shadow-[0_0_16px_rgba(56,189,248,0.45)] transition hover:from-blue-500 hover:to-sky-400 disabled:opacity-50 sm:flex-none"
            >
              <SearchIcon className="h-3.5 w-3.5" />
              {searching ? "Searching..." : "Search Map"}
            </button>

            <button
              type="button"
              onClick={handleUseMyLocation}
              disabled={locatingGps}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-sky-400/35 bg-[#06184c] px-3 py-2 text-xs font-bold text-sky-200 transition hover:border-sky-300 hover:bg-blue-800/50 hover:text-white disabled:opacity-50 sm:flex-none"
            >
              <MapPinIcon className="h-3.5 w-3.5 text-sky-400" />
              {locatingGps ? "Locating..." : "My Location"}
            </button>
          </div>
        </form>

        {searchError && (
          <p className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 text-[11px] font-medium text-amber-200">
            {searchError}
          </p>
        )}

        {searchResults.length > 0 && (
          <div className="sidebar-scroll absolute inset-x-3 top-full z-[500] mt-1 max-h-56 space-y-1 overflow-y-auto rounded-xl border border-sky-400/45 bg-[#030c29]/98 p-1.5 shadow-2xl backdrop-blur-xl sm:inset-x-5">
            {searchResults.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectSearchResult(item)}
                className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-blue-600/30"
              >
                <MapPinIcon className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-white">{item.label}</p>
                  <p className="truncate text-[10.5px] text-blue-200/70">{item.address}</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* FULLSCREEN EDGE-TO-EDGE MAP CANVAS */}
      <div className="relative min-h-0 w-full flex-1 bg-[#0b1938]">
        <div ref={mapContainerRef} className="h-full w-full" />

        {/* Street / Satellite Switcher */}
        <div className="pointer-events-auto absolute right-3 top-3 z-[400] inline-flex rounded-xl border border-sky-400/45 bg-[#041034]/92 p-1 text-[11px] font-bold shadow-lg backdrop-blur-md">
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
          <div className="pointer-events-none absolute bottom-3 left-1/2 z-[400] w-max max-w-[90vw] -translate-x-1/2 rounded-full border border-sky-400/50 bg-[#041034]/92 px-3.5 py-1.5 text-center text-[11px] font-bold text-sky-100 shadow-lg backdrop-blur-md">
            Tap anywhere on the map to drop the ALAB venue pin
          </div>
        )}
      </div>

      {/* Bottom Save Bar (Safe Area Compatible for Phones & Tablets) */}
      <div className="shrink-0 border-t border-blue-400/25 bg-[#051238] px-3 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-5 sm:pt-3">
        <div className="grid gap-2.5 sm:grid-cols-12 sm:items-end sm:gap-3">
          <div className="sm:col-span-8">
            <div className="mb-1 flex items-center justify-between gap-2">
              <label className="text-[11px] font-semibold text-blue-200 sm:text-xs">
                Venue Display Name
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
              className="w-full rounded-xl border border-blue-400/30 bg-[#030b26] px-3.5 py-2 text-xs text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none sm:text-sm"
            />
            {detectedAddress && (
              <p className="mt-1 hidden truncate text-[10.5px] text-blue-200/70 sm:block" title={detectedAddress}>
                Pinned area: {detectedAddress}
              </p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 sm:col-span-4">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-xl border border-blue-400/25 bg-blue-950/60 px-3.5 py-2 text-xs font-semibold text-blue-200 hover:bg-blue-900/60 sm:flex-none"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmSelection}
              disabled={!coords}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-4 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.55)] transition hover:from-blue-500 hover:to-sky-400 disabled:cursor-not-allowed disabled:opacity-45 sm:flex-none"
            >
              <CheckIcon className="h-4 w-4" />
              Save Exact Pin
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
