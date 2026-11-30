"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import "leaflet/dist/leaflet.css";
import type LType from "leaflet";
import alabIcon from "@/app/icon.png";
import {
  ChevronDownIcon,
  CloseIcon,
  MapPinIcon,
} from "@/components/icons";
import {
  fetchDrivingRoute,
  formatRouteDistance,
  formatRouteDuration,
  parseVenueLocation,
  searchMapPlaces,
  type DrivingRouteResult,
} from "@/lib/venueLocation";

interface VenueMapNavigatorModalProps {
  open: boolean;
  venue: string;
  onClose: () => void;
}

const DEFAULT_CENTER: [number, number] = [14.5547, 121.0244];

function createAlabLogoVenuePin(L: typeof LType) {
  const logoSrc = alabIcon.src;
  return L.divIcon({
    className: "alab-dest-pin-wrapper",
    html: `
      <div style="position:relative;width:54px;height:66px;display:flex;align-items:flex-start;justify-content:center;filter:drop-shadow(0 8px 18px rgba(14,165,233,0.9));">
        <svg width="54" height="66" viewBox="0 0 54 66" fill="none" xmlns="http://www.w3.org/2000/svg" style="position:absolute;inset:0;">
          <path d="M27 2C13.193 2 2 13.193 2 27C2 43.2 27 64 27 64C27 64 52 43.2 52 27C52 13.193 40.807 2 27 2Z" fill="url(#alabNavPinGrad)" stroke="#E0F2FE" stroke-width="2.5"/>
          <circle cx="27" cy="26" r="19" fill="#041038" stroke="#7DD3FC" stroke-width="1.5"/>
          <defs>
            <linearGradient id="alabNavPinGrad" x1="27" y1="2" x2="27" y2="64" gradientUnits="userSpaceOnUse">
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

function createUserGpsIcon(L: typeof LType) {
  return L.divIcon({
    className: "alab-gps-dot-wrapper",
    html: `
      <div style="position:relative;width:26px;height:26px;display:flex;align-items:center;justify-content:center;">
        <span style="position:absolute;inset:0;border-radius:9999px;background:rgba(56,189,248,0.4);animation:ping 1.8s cubic-bezier(0,0,0.2,1) infinite;"></span>
        <span style="position:relative;width:15px;height:15px;border-radius:9999px;background:#0ea5e9;border:3px solid #ffffff;box-shadow:0 0 14px rgba(14,165,233,0.95);"></span>
      </div>
    `,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
}

/**
 * Pure 100% Fullscreen ALAB FC Map (Phone, Tablet & Desktop).
 * - Map fills 100% of the screen edge-to-edge with minimal floating glass controls.
 * - Uses the ALAB FC shield logo as the venue pin marker.
 * - Auto-points straight to the exact venue pin and automatically draws the route from live GPS.
 */
export default function VenueMapNavigatorModal({
  open,
  venue,
  onClose,
}: VenueMapNavigatorModalProps) {
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <VenueMapNavigatorFullscreen venue={venue} onClose={onClose} />,
    document.body
  );
}

function VenueMapNavigatorFullscreen({
  venue,
  onClose,
}: {
  venue: string;
  onClose: () => void;
}) {
  const parsed = parseVenueLocation(venue);
  const displayName = parsed.name || "ALAB FC Venue";

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LType.Map | null>(null);
  const leafletRef = useRef<typeof LType | null>(null);
  const destMarkerRef = useRef<LType.Marker | null>(null);
  const userMarkerRef = useRef<LType.Marker | null>(null);
  const routeLineRef = useRef<LType.Polyline | null>(null);
  const routeGlowRef = useRef<LType.Polyline | null>(null);
  const streetLayerRef = useRef<LType.TileLayer | null>(null);
  const satLayerRef = useRef<LType.TileLayer | null>(null);
  const satLabelsRef = useRef<LType.TileLayer | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const lastRoutedOriginRef = useRef<{ lat: number; lng: number } | null>(null);

  const [destCoords, setDestCoords] = useState<{ lat: number; lng: number } | null>(
    parsed.hasCoords && parsed.lat !== null && parsed.lng !== null
      ? { lat: parsed.lat, lng: parsed.lng }
      : null
  );
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [route, setRoute] = useState<DrivingRouteResult | null>(null);
  const [liveTracking, setLiveTracking] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const [mapStyle, setMapStyle] = useState<"street" | "satellite">("street");

  const destCoordsRef = useRef(destCoords);
  useEffect(() => {
    destCoordsRef.current = destCoords;
  }, [destCoords]);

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

  const drawRouteOnMap = useCallback(
    (
      origin: { lat: number; lng: number },
      dest: { lat: number; lng: number },
      routeData: DrivingRouteResult | null,
      fitToRoute: boolean
    ) => {
      const L = leafletRef.current;
      const map = mapRef.current;
      if (!L || !map) return;

      if (userMarkerRef.current) {
        userMarkerRef.current.setLatLng([origin.lat, origin.lng]);
      } else {
        userMarkerRef.current = L.marker([origin.lat, origin.lng], {
          icon: createUserGpsIcon(L),
          zIndexOffset: 500,
        })
          .bindTooltip("Your Location", { direction: "top", offset: [0, -12] })
          .addTo(map);
      }

      if (routeGlowRef.current) {
        map.removeLayer(routeGlowRef.current);
        routeGlowRef.current = null;
      }
      if (routeLineRef.current) {
        map.removeLayer(routeLineRef.current);
        routeLineRef.current = null;
      }

      const points: Array<[number, number]> =
        routeData && routeData.coordinates.length > 1
          ? routeData.coordinates
          : [
              [origin.lat, origin.lng],
              [dest.lat, dest.lng],
            ];

      routeGlowRef.current = L.polyline(points, {
        color: "#38bdf8",
        weight: 10,
        opacity: 0.3,
        lineCap: "round",
        lineJoin: "round",
      }).addTo(map);

      routeLineRef.current = L.polyline(points, {
        color: "#2563eb",
        weight: 5,
        opacity: 0.95,
        dashArray: routeData ? undefined : "8 8",
        lineCap: "round",
        lineJoin: "round",
      }).addTo(map);

      if (fitToRoute) {
        const bounds = L.latLngBounds(points);
        map.fitBounds(bounds, { padding: [64, 64], maxZoom: 16 });
      }
    },
    []
  );

  const calculateAndRenderRoute = useCallback(
    async (
      origin: { lat: number; lng: number },
      dest: { lat: number; lng: number },
      fitToRoute = true
    ) => {
      setUserCoords(origin);
      lastRoutedOriginRef.current = origin;
      const routeRes = await fetchDrivingRoute(origin, dest);
      setRoute(routeRes);
      drawRouteOnMap(origin, dest, routeRes, fitToRoute);
    },
    [drawRouteOnMap]
  );

  useEffect(() => {
    let cancelled = false;
    let resizeObs: ResizeObserver | null = null;

    async function bootNavigator() {
      const L = await import("leaflet");
      if (cancelled || !mapContainerRef.current) return;
      leafletRef.current = L;

      let target = destCoordsRef.current;

      const map = L.map(mapContainerRef.current, {
        center: target ? [target.lat, target.lng] : DEFAULT_CENTER,
        zoom: target ? 17 : 12,
        zoomControl: false,
        attributionControl: false,
      });

      L.control.zoom({ position: "bottomright" }).addTo(map);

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
      mapRef.current = map;

      if (typeof ResizeObserver !== "undefined" && mapContainerRef.current) {
        resizeObs = new ResizeObserver(() => {
          if (!cancelled) map.invalidateSize();
        });
        resizeObs.observe(mapContainerRef.current);
      }

      window.setTimeout(() => {
        if (!cancelled) map.invalidateSize();
      }, 120);

      if (!target && displayName && displayName.toLowerCase() !== "tba") {
        const matches = await searchMapPlaces(displayName);
        if (!cancelled && matches.length > 0) {
          target = { lat: matches[0].lat, lng: matches[0].lng };
          setDestCoords(target);
          destCoordsRef.current = target;
        }
      }

      if (cancelled) return;

      if (target) {
        destMarkerRef.current = L.marker([target.lat, target.lng], {
          icon: createAlabLogoVenuePin(L),
          zIndexOffset: 600,
        })
          .bindTooltip(displayName, {
            permanent: true,
            direction: "top",
            offset: [0, -64],
          })
          .addTo(map);

        map.setView([target.lat, target.lng], 17);

        if (typeof navigator !== "undefined" && navigator.geolocation) {
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              if (cancelled || !target) return;
              void calculateAndRenderRoute(
                { lat: pos.coords.latitude, lng: pos.coords.longitude },
                target,
                true
              );
            },
            () => {
              // Keep map cleanly focused on the exact ALAB venue pin
            },
            { enableHighAccuracy: true, timeout: 8000 }
          );
        }
      }
    }

    void bootNavigator();

    return () => {
      cancelled = true;
      resizeObs?.disconnect();
      if (watchIdRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      destMarkerRef.current = null;
      userMarkerRef.current = null;
      routeLineRef.current = null;
      routeGlowRef.current = null;
      streetLayerRef.current = null;
      satLayerRef.current = null;
      satLabelsRef.current = null;
    };
  }, [displayName, calculateAndRenderRoute]);

  useEffect(() => {
    const map = mapRef.current;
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

  function handleToggleLiveTracking() {
    if (liveTracking) {
      if (watchIdRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setLiveTracking(false);
      return;
    }

    if (typeof navigator === "undefined" || !navigator.geolocation) return;

    setLiveTracking(true);
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const current = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserCoords(current);
        const dest = destCoordsRef.current;
        const map = mapRef.current;
        if (map) map.panTo([current.lat, current.lng], { animate: true });
        if (userMarkerRef.current) userMarkerRef.current.setLatLng([current.lat, current.lng]);

        const prev = lastRoutedOriginRef.current;
        const movedEnough =
          !prev ||
          Math.abs(prev.lat - current.lat) > 0.0004 ||
          Math.abs(prev.lng - current.lng) > 0.0004;
        if (dest && movedEnough) {
          void calculateAndRenderRoute(current, dest, false);
        }
      },
      () => {
        setLiveTracking(false);
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 12000 }
    );
  }

  function handleCenterOnVenue() {
    const map = mapRef.current;
    const dest = destCoordsRef.current;
    if (map && dest) {
      map.flyTo([dest.lat, dest.lng], 17, { duration: 0.6 });
    }
  }

  function handleFitFullRoute() {
    const map = mapRef.current;
    const L = leafletRef.current;
    if (!map || !L) return;
    if (route && route.coordinates.length > 1) {
      map.fitBounds(L.latLngBounds(route.coordinates), { padding: [64, 64], maxZoom: 16 });
    } else if (userCoords && destCoords) {
      map.fitBounds(
        L.latLngBounds([
          [userCoords.lat, userCoords.lng],
          [destCoords.lat, destCoords.lng],
        ]),
        { padding: [64, 64], maxZoom: 16 }
      );
    } else if (destCoords) {
      map.flyTo([destCoords.lat, destCoords.lng], 17, { duration: 0.6 });
    }
  }

  function handleFocusStep(loc: [number, number]) {
    const map = mapRef.current;
    if (map) {
      map.flyTo(loc, 17, { duration: 0.5 });
      setShowSteps(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[85] h-dvh w-screen overflow-hidden bg-[#0b1938]">
      {/* 100% PURE FULLSCREEN MAP CANVAS */}
      <div ref={mapContainerRef} className="h-full w-full" />

      {/* Top Floating Overlay: Compact Venue Pill (Left) + Street/Satellite & Close (Right) */}
      <div className="pointer-events-none absolute inset-x-3 top-[calc(0.75rem+env(safe-area-inset-top))] z-[450] flex items-start justify-between gap-2 sm:inset-x-4">
        {/* Compact ALAB Venue Pill */}
        <button
          type="button"
          onClick={handleCenterOnVenue}
          className="pointer-events-auto flex max-w-[62vw] items-center gap-2 rounded-2xl border border-sky-400/50 bg-[#041034]/88 px-2.5 py-1.5 text-left shadow-xl backdrop-blur-md transition hover:border-sky-300 sm:max-w-sm sm:px-3 sm:py-2"
        >
          <Image src={alabIcon} alt="ALAB FC" className="h-6 w-6 shrink-0 object-contain sm:h-7 sm:w-7" />
          <div className="min-w-0 leading-tight">
            <p className="truncate text-xs font-extrabold text-white sm:text-sm">{displayName}</p>
            {route && (
              <p className="truncate text-[10.5px] font-bold text-emerald-300">
                {formatRouteDuration(route.durationSeconds)} • {formatRouteDistance(route.distanceMeters)}
              </p>
            )}
          </div>
        </button>

        {/* Street / Satellite + Close Button */}
        <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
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
            aria-label="Close map"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-sky-400/45 bg-[#041034]/90 text-white shadow-xl backdrop-blur-md transition hover:border-sky-300 hover:bg-blue-700/80"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Floating Turn-by-Turn Steps Sheet (Only when user taps Steps) */}
      {showSteps && route && route.steps.length > 0 && (
        <div className="pointer-events-auto absolute inset-x-3 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-[460] flex max-h-[45dvh] flex-col overflow-hidden rounded-2xl border border-sky-400/50 bg-[#041034]/95 shadow-2xl backdrop-blur-xl sm:bottom-[calc(4.5rem+env(safe-area-inset-bottom))] sm:left-4 sm:right-auto sm:w-80">
          <div className="flex shrink-0 items-center justify-between border-b border-blue-400/20 px-3.5 py-2.5">
            <p className="text-xs font-extrabold text-sky-200">
              Directions ({route.steps.length})
            </p>
            <button
              type="button"
              onClick={() => setShowSteps(false)}
              aria-label="Hide directions"
              className="rounded-lg p-1 text-blue-200 hover:bg-white/10 hover:text-white"
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="sidebar-scroll flex-1 space-y-1 overflow-y-auto p-2">
            {route.steps.map((st, idx) => (
              <button
                key={`${idx}-${st.instruction}`}
                type="button"
                onClick={() => handleFocusStep(st.location)}
                className="flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition hover:bg-blue-600/30"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-500/25 text-[10px] font-bold text-sky-300">
                    {idx + 1}
                  </span>
                  <span className="truncate font-semibold text-white">{st.instruction}</span>
                </span>
                {st.distanceMeters > 0 && (
                  <span className="shrink-0 font-mono text-[10.5px] font-semibold text-blue-200/80">
                    {formatRouteDistance(st.distanceMeters)}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Minimal Floating Bottom-Left Action Pills */}
      <div className="pointer-events-none absolute bottom-[calc(0.85rem+env(safe-area-inset-bottom))] left-3 right-14 z-[450] flex flex-wrap items-center gap-1.5 sm:left-4">
        <button
          type="button"
          onClick={handleToggleLiveTracking}
          disabled={!destCoords}
          className={`pointer-events-auto inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-bold shadow-xl backdrop-blur-md transition disabled:opacity-45 ${
            liveTracking
              ? "border border-emerald-300 bg-emerald-500 text-slate-950 shadow-[0_0_16px_rgba(16,185,129,0.6)]"
              : "border border-sky-300/60 bg-gradient-to-r from-blue-600/95 to-sky-500/95 text-white shadow-[0_0_16px_rgba(56,189,248,0.5)]"
          }`}
        >
          <MapPinIcon className="h-3.5 w-3.5" />
          {liveTracking ? "GPS On" : "Live GPS"}
        </button>

        {destCoords && (
          <button
            type="button"
            onClick={handleCenterOnVenue}
            className="pointer-events-auto rounded-xl border border-sky-400/50 bg-[#041034]/90 px-3 py-2 text-[11px] font-bold text-sky-100 shadow-xl backdrop-blur-md transition hover:border-sky-300 hover:bg-blue-700/80 hover:text-white"
          >
            Venue
          </button>
        )}

        {userCoords && destCoords && (
          <button
            type="button"
            onClick={handleFitFullRoute}
            className="pointer-events-auto rounded-xl border border-sky-400/50 bg-[#041034]/90 px-3 py-2 text-[11px] font-bold text-sky-100 shadow-xl backdrop-blur-md transition hover:border-sky-300 hover:bg-blue-700/80 hover:text-white"
          >
            Route
          </button>
        )}

        {route && route.steps.length > 0 && (
          <button
            type="button"
            onClick={() => setShowSteps((s) => !s)}
            className="pointer-events-auto inline-flex items-center gap-1 rounded-xl border border-sky-400/50 bg-[#041034]/90 px-3 py-2 text-[11px] font-bold text-sky-100 shadow-xl backdrop-blur-md transition hover:border-sky-300 hover:text-white"
          >
            Steps
            <ChevronDownIcon
              className={`h-3.5 w-3.5 transition-transform ${showSteps ? "rotate-180" : ""}`}
            />
          </button>
        )}
      </div>
    </div>
  );
}
