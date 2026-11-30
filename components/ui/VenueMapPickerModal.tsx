"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import "leaflet/dist/leaflet.css";
import type LType from "leaflet";
import alabCrest from "@/app/logo/logoALAB.png";
import { ALAB_MAP_PIN_DATA_URI } from "@/lib/alabPinIcon";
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
  return L.icon({
    iconUrl: ALAB_MAP_PIN_DATA_URI,
    iconSize: [36, 42],
    iconAnchor: [18, 41],
    className: "alab-pin-marker",
  });
}

/**
 * Pure 100% Fullscreen ALAB FC Map Venue Picker for Admin (Phone, Tablet & Desktop).
 * - Map fills 100% of the screen edge-to-edge with compact floating search & save controls.
 * - Uses the ALAB FC shield logo as the draggable pin marker.
 */
export default function VenueMapPickerModal({
  open,
  initialValue = "",
  onClose,
  onConfirm,
}: VenueMapPickerModalProps) {
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <VenueMapPickerFullscreen
      initialValue={initialValue}
      onClose={onClose}
      onConfirm={onConfirm}
    />,
    document.body
  );
}

function VenueMapPickerFullscreen({
  initialValue,
  onClose,
  onConfirm,
}: {
  initialValue: string;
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
        zoomControl: false,
        attributionControl: false,
      });

      L.control.zoom({ position: "bottomright" }).addTo(map);

      const streetLayer = L.tileLayer(
        "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
        {
          subdomains: "abcd",
          maxZoom: 20,
        }
      );
      const esriStreetFallback = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 19 }
      );
      let streetErrors = 0;
      let switchedToFallback = false;
      streetLayer.on("tileerror", () => {
        streetErrors += 1;
        if (streetErrors >= 3 && !switchedToFallback && map.hasLayer(streetLayer)) {
          switchedToFallback = true;
          map.removeLayer(streetLayer);
          esriStreetFallback.addTo(map);
          streetLayerRef.current = esriStreetFallback;
        }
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
      setSearchError("No place found — tap directly on the map to drop the pin.");
    }
  }

  function handleSelectSearchResult(item: MapSearchPlace) {
    setVenueName(item.label);
    setSearchQuery(item.label);
    setSearchResults([]);
    setSearchError(null);
    placePin(item.lat, item.lng, 17, false);
  }

  function handleUseMyLocation() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setSearchError("GPS unavailable — tap directly on the map.");
      return;
    }
    setLocatingGps(true);
    setSearchError(null);

    let bestAcc = Infinity;
    let watchId: number | null = null;
    const stop = () => {
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
      }
      setLocatingGps(false);
    };

    const timer = window.setTimeout(stop, 8000);

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const acc = Math.round(pos.coords.accuracy || 9999);
        if (acc < bestAcc) {
          bestAcc = acc;
          placePin(pos.coords.latitude, pos.coords.longitude, 17, true);
        }
        if (acc <= 50) {
          window.clearTimeout(timer);
          stop();
        }
      },
      () => {
        window.clearTimeout(timer);
        stop();
        setSearchError("Location denied — search or tap directly on the map.");
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 }
    );
  }

  function handleConfirmSelection() {
    if (!coords) {
      setSearchError("Tap on the map to drop the ALAB pin first.");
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
    <div className="fixed inset-0 z-[80] h-dvh w-screen overflow-hidden bg-[#0b1938]">
      {/* 100% PURE FULLSCREEN MAP CANVAS */}
      <div ref={mapContainerRef} className="h-full w-full" />

      {/* Top Floating Search + Map Controls */}
      <div className="pointer-events-none absolute inset-x-3 top-[calc(0.75rem+env(safe-area-inset-top))] z-[450] space-y-1.5 sm:inset-x-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Floating Search Form */}
          <form
            onSubmit={handleSearchPlaces}
            className="pointer-events-auto flex w-full items-center gap-1.5 rounded-2xl border border-sky-400/50 bg-[#041034]/92 p-1.5 shadow-xl backdrop-blur-md sm:max-w-lg sm:flex-1"
          >
            <Image
              src={alabCrest}
              alt="ALAB FC"
              className="ml-1 h-6 w-auto shrink-0 object-contain"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search venue or tap map to pin..."
              className="min-w-0 flex-1 bg-transparent px-1.5 py-1 text-xs font-medium text-white placeholder:text-blue-200/60 focus:outline-none sm:text-sm"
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
                className="rounded-lg p-1 text-blue-300/75 hover:text-white"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="submit"
              disabled={searching || !searchQuery.trim()}
              aria-label="Search map"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-[0_0_12px_rgba(56,189,248,0.45)] disabled:opacity-45"
            >
              <SearchIcon className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleUseMyLocation}
              disabled={locatingGps}
              title="Use my GPS location"
              aria-label="Use my GPS location"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-sky-400/35 bg-[#06184c] text-sky-300 hover:border-sky-300 hover:text-white disabled:opacity-45"
            >
              <MapPinIcon className="h-3.5 w-3.5" />
            </button>
          </form>

          {/* Street / Satellite + Close */}
          <div className="pointer-events-auto ml-auto flex shrink-0 items-center gap-1.5">
            <div className="inline-flex rounded-xl border border-sky-400/45 bg-[#041034]/90 p-0.5 text-[11px] font-bold shadow-xl backdrop-blur-md sm:p-1">
              <button
                type="button"
                onClick={() => setMapStyle("street")}
                className={`rounded-lg px-2 py-1 transition sm:px-2.5 ${
                  mapStyle === "street"
                    ? "bg-sky-500 text-white shadow-[0_0_10px_rgba(56,189,248,0.5)]"
                    : "text-blue-200 hover:text-white"
                }`}
              >
                Street
              </button>
              <button
                type="button"
                onClick={() => setMapStyle("satellite")}
                className={`rounded-lg px-2 py-1 transition sm:px-2.5 ${
                  mapStyle === "satellite"
                    ? "bg-sky-500 text-white shadow-[0_0_10px_rgba(56,189,248,0.5)]"
                    : "text-blue-200 hover:text-white"
                }`}
              >
                Satellite
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close map picker"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-sky-400/45 bg-[#041034]/90 text-white shadow-xl backdrop-blur-md transition hover:border-sky-300 hover:bg-blue-700/80"
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          </div>
        </div>

        {searchError && (
          <div className="pointer-events-auto max-w-md rounded-xl border border-amber-400/45 bg-[#041034]/92 px-3 py-1.5 text-[11px] font-semibold text-amber-200 shadow-lg backdrop-blur-md">
            {searchError}
          </div>
        )}

        {searchResults.length > 0 && (
          <div className="sidebar-scroll pointer-events-auto max-h-56 w-full max-w-lg space-y-1 overflow-y-auto rounded-2xl border border-sky-400/45 bg-[#030c29]/95 p-1.5 shadow-2xl backdrop-blur-xl">
            {searchResults.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectSearchResult(item)}
                className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-blue-600/30"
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

      {/* Compact Floating Bottom Save Bar */}
      <div className="pointer-events-none absolute inset-x-3 bottom-[calc(0.85rem+env(safe-area-inset-bottom))] z-[450] flex justify-center pr-11 sm:inset-x-4">
        <div className="pointer-events-auto flex w-full max-w-xl flex-col gap-2 rounded-2xl border border-sky-400/50 bg-[#041034]/92 p-2 shadow-2xl backdrop-blur-md sm:flex-row sm:items-center">
          <input
            type="text"
            value={venueName}
            onChange={(e) => setVenueName(e.target.value)}
            placeholder={coords ? "Venue name (e.g. Vermosa Sports Hub)" : "Tap anywhere on map to pin..."}
            className="min-w-0 flex-1 rounded-xl border border-blue-400/30 bg-[#030b26]/90 px-3 py-2 text-xs font-semibold text-white placeholder:text-blue-200/55 focus:border-sky-400 focus:outline-none sm:text-sm"
          />
          <button
            type="button"
            onClick={handleConfirmSelection}
            disabled={!coords}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-4 py-2 text-xs font-bold text-white shadow-[0_0_16px_rgba(56,189,248,0.55)] transition hover:from-blue-500 hover:to-sky-400 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <CheckIcon className="h-4 w-4" />
            Save Pin
          </button>
        </div>
      </div>
    </div>
  );
}
