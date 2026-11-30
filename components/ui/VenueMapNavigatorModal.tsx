"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import "leaflet/dist/leaflet.css";
import type LType from "leaflet";
import alabCrest from "@/app/logo/logoALAB.png";
import { ALAB_MAP_PIN_DATA_URI } from "@/lib/alabPinIcon";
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
  return L.icon({
    iconUrl: ALAB_MAP_PIN_DATA_URI,
    iconSize: [36, 42],
    iconAnchor: [18, 41],
    tooltipAnchor: [0, -40],
    className: "alab-pin-marker",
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
 * - Uses continuous high-accuracy GPS refinement (maximumAge: 0) so mobile phones lock onto real
 *   GPS satellites instead of stale/inaccurate cell-tower/ISP locations.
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
  const accuracyCircleRef = useRef<LType.Circle | null>(null);
  const routeLineRef = useRef<LType.Polyline | null>(null);
  const routeGlowRef = useRef<LType.Polyline | null>(null);
  const streetLayerRef = useRef<LType.TileLayer | null>(null);
  const satLayerRef = useRef<LType.TileLayer | null>(null);
  const satLabelsRef = useRef<LType.TileLayer | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const initialLockTimerRef = useRef<number | null>(null);
  const bestAccuracyRef = useRef<number>(Infinity);
  const lastRoutedOriginRef = useRef<{ lat: number; lng: number } | null>(null);
  const liveTrackingRef = useRef<boolean>(false);
  const pickingStartRef = useRef<boolean>(false);

  const [destCoords, setDestCoords] = useState<{ lat: number; lng: number } | null>(
    parsed.hasCoords && parsed.lat !== null && parsed.lng !== null
      ? { lat: parsed.lat, lng: parsed.lng }
      : null
  );
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [gpsWarning, setGpsWarning] = useState<string | null>(null);
  const [pickingStart, setPickingStart] = useState(false);
  const [route, setRoute] = useState<DrivingRouteResult | null>(null);
  const [liveTracking, setLiveTracking] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const [mapStyle, setMapStyle] = useState<"street" | "satellite">("street");

  const destCoordsRef = useRef(destCoords);
  useEffect(() => {
    destCoordsRef.current = destCoords;
  }, [destCoords]);

  useEffect(() => {
    liveTrackingRef.current = liveTracking;
  }, [liveTracking]);

  useEffect(() => {
    pickingStartRef.current = pickingStart;
    if (mapContainerRef.current) {
      mapContainerRef.current.style.cursor = pickingStart ? "crosshair" : "";
    }
  }, [pickingStart]);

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

  const stopGpsWatch = useCallback(() => {
    if (initialLockTimerRef.current !== null) {
      window.clearTimeout(initialLockTimerRef.current);
      initialLockTimerRef.current = null;
    }
    if (watchIdRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  const drawRouteOnMap = useCallback(
    (
      origin: { lat: number; lng: number },
      dest: { lat: number; lng: number },
      routeData: DrivingRouteResult | null,
      fitToRoute: boolean,
      accuracyMeters?: number | null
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

      // Draw translucent accuracy radius circle when accuracy is known and reasonable
      if (accuracyCircleRef.current) {
        map.removeLayer(accuracyCircleRef.current);
        accuracyCircleRef.current = null;
      }
      if (accuracyMeters && accuracyMeters > 15 && accuracyMeters <= 2500) {
        accuracyCircleRef.current = L.circle([origin.lat, origin.lng], {
          radius: accuracyMeters,
          color: "#38bdf8",
          weight: 1,
          fillColor: "#38bdf8",
          fillOpacity: 0.12,
        }).addTo(map);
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
      fitToRoute = true,
      accuracyMeters?: number | null
    ) => {
      setUserCoords(origin);
      lastRoutedOriginRef.current = origin;
      const routeRes = await fetchDrivingRoute(origin, dest);
      setRoute(routeRes);
      drawRouteOnMap(origin, dest, routeRes, fitToRoute, accuracyMeters);
    },
    [drawRouteOnMap]
  );

  /**
   * Starts high-accuracy GPS watching (maximumAge: 0).
   * - Filters out terrible cell-tower/IP jumps when a better GPS fix already exists.
   * - In one-shot auto mode (continuous = false), keeps refining up to 15s until GPS locks <= 80m,
   *   preventing phones from getting stuck on a rough 10km cell-tower fallback.
   */
  const startAccurateGps = useCallback(
    (continuous: boolean) => {
      if (typeof navigator === "undefined" || !navigator.geolocation) {
        setGpsWarning("GPS unavailable — tap Set Start to mark your location.");
        return;
      }

      stopGpsWatch();
      bestAccuracyRef.current = Infinity;
      setGpsWarning(null);
      if (continuous) {
        setLiveTracking(true);
        liveTrackingRef.current = true;
      }

      let hasFittedOnce = false;

      watchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          const current = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          const acc = Math.round(pos.coords.accuracy || 9999);
          const dest = destCoordsRef.current;

          // Reject wildly coarse readings if we already obtained a much tighter GPS lock
          if (bestAccuracyRef.current < 150 && acc > bestAccuracyRef.current * 4 && acc > 500) {
            return;
          }

          if (acc < bestAccuracyRef.current) {
            bestAccuracyRef.current = acc;
          }

          setGpsAccuracy(acc);

          // If browser only gave an approximate cell-tower/ISP fix (> 800m off), warn user
          // and keep waiting for the real satellite GPS lock!
          if (acc > 800) {
            setGpsWarning(
              `Approximate GPS (±${formatRouteDistance(acc)}). Turn on Precise Location or tap "Set Start".`
            );
            // If we don't have any route yet and accuracy is still somewhat local (< 3km), draw preview
            // but DO NOT snap across provinces on a 20km+ ISP IP guess!
            if (acc > 3000 && !lastRoutedOriginRef.current) {
              return;
            }
          } else {
            setGpsWarning(null);
          }

          if (userMarkerRef.current) {
            userMarkerRef.current.setLatLng([current.lat, current.lng]);
          }

          const prev = lastRoutedOriginRef.current;
          const accuracyImprovedMuch = acc < bestAccuracyRef.current + 1 && acc <= 150 && !hasFittedOnce;
          const movedEnough =
            !prev ||
            accuracyImprovedMuch ||
            Math.abs(prev.lat - current.lat) > 0.00025 ||
            Math.abs(prev.lng - current.lng) > 0.00025;

          if (dest && movedEnough) {
            const shouldFit = !hasFittedOnce || (acc <= 100 && !liveTrackingRef.current);
            hasFittedOnce = true;
            void calculateAndRenderRoute(current, dest, shouldFit, acc);
          } else if (liveTrackingRef.current && mapRef.current) {
            mapRef.current.panTo([current.lat, current.lng], { animate: true });
          }

          // Once initial auto-lock reaches real satellite precision (<= 80m), stop draining battery unless Live GPS is on
          if (!continuous && !liveTrackingRef.current && acc <= 80) {
            stopGpsWatch();
          }
        },
        (err) => {
          if (continuous) {
            setLiveTracking(false);
            liveTrackingRef.current = false;
          }
          if (err.code === err.PERMISSION_DENIED) {
            setGpsWarning("Location permission denied — tap \"Set Start\" on the map.");
          } else {
            setGpsWarning("Weak GPS signal — tap \"Set Start\" to pick your exact spot.");
          }
        },
        {
          enableHighAccuracy: true,
          maximumAge: 0,
          timeout: 20000,
        }
      );

      // For initial auto-lock, stop watching after 18s if user didn't turn on continuous Live GPS
      if (!continuous) {
        initialLockTimerRef.current = window.setTimeout(() => {
          if (!liveTrackingRef.current) {
            stopGpsWatch();
          }
        }, 18000);
      }
    },
    [calculateAndRenderRoute, stopGpsWatch]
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

      const streetLayer = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
        { maxNativeZoom: 18, maxZoom: 19 }
      );
      const osmFallback = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxNativeZoom: 18,
        maxZoom: 19,
      });
      let streetErrors = 0;
      let switchedToFallback = false;
      streetLayer.on("tileerror", () => {
        streetErrors += 1;
        if (streetErrors >= 3 && !switchedToFallback && map.hasLayer(streetLayer)) {
          switchedToFallback = true;
          map.removeLayer(streetLayer);
          osmFallback.addTo(map);
          streetLayerRef.current = osmFallback;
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
      mapRef.current = map;

      // Manual tap-to-set starting point when "Set Start" mode is active
      map.on("click", (ev: LType.LeafletMouseEvent) => {
        if (!pickingStartRef.current) return;
        const dest = destCoordsRef.current;
        if (!dest) return;
        stopGpsWatch();
        setLiveTracking(false);
        liveTrackingRef.current = false;
        setPickingStart(false);
        setGpsAccuracy(null);
        setGpsWarning(null);
        void calculateAndRenderRoute({ lat: ev.latlng.lat, lng: ev.latlng.lng }, dest, true, null);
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
          })
          .addTo(map);

        map.setView([target.lat, target.lng], 17);
        startAccurateGps(false);
      }
    }

    void bootNavigator();

    return () => {
      cancelled = true;
      resizeObs?.disconnect();
      stopGpsWatch();
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      destMarkerRef.current = null;
      userMarkerRef.current = null;
      accuracyCircleRef.current = null;
      routeLineRef.current = null;
      routeGlowRef.current = null;
      streetLayerRef.current = null;
      satLayerRef.current = null;
      satLabelsRef.current = null;
    };
  }, [displayName, calculateAndRenderRoute, startAccurateGps, stopGpsWatch]);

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
      stopGpsWatch();
      setLiveTracking(false);
      liveTrackingRef.current = false;
      return;
    }
    setPickingStart(false);
    startAccurateGps(true);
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
      {/* 100% PURE FULLSCREEN MAP CANVAS — keep className static so React never wipes Leaflet's classes! */}
      <div ref={mapContainerRef} className="h-full w-full" />

      {/* Top Floating Overlay: Compact Venue Pill (Left) + Street/Satellite & Close (Right) */}
      <div className="pointer-events-none absolute inset-x-3 top-[calc(0.75rem+env(safe-area-inset-top))] z-[450] space-y-1.5 sm:inset-x-4">
        <div className="flex items-start justify-between gap-2">
          {/* Compact ALAB Venue Pill */}
          <button
            type="button"
            onClick={handleCenterOnVenue}
            className="pointer-events-auto flex max-w-[60vw] items-center gap-2 rounded-2xl border border-sky-400/50 bg-[#041034]/88 px-2.5 py-1.5 text-left shadow-xl backdrop-blur-md transition hover:border-sky-300 sm:max-w-sm sm:px-3 sm:py-2"
          >
            <Image src={alabCrest} alt="ALAB FC" className="h-6 w-auto shrink-0 object-contain sm:h-7" />
            <div className="min-w-0 leading-tight">
              <p className="truncate text-xs font-extrabold text-white sm:text-sm">{displayName}</p>
              <div className="flex flex-wrap items-center gap-1.5">
                {route && (
                  <span className="truncate text-[10.5px] font-bold text-emerald-300">
                    {formatRouteDuration(route.durationSeconds)} • {formatRouteDistance(route.distanceMeters)}
                  </span>
                )}
                {gpsAccuracy !== null && gpsAccuracy <= 200 && (
                  <span className="rounded bg-emerald-500/20 px-1 text-[9.5px] font-bold text-emerald-200">
                    GPS ±{gpsAccuracy}m
                  </span>
                )}
              </div>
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

        {/* Helpful Floating Hint when GPS is coarse OR in "Set Start" tap mode */}
        {pickingStart ? (
          <div className="pointer-events-auto inline-flex items-center gap-2 rounded-xl border border-sky-300/70 bg-[#041034]/95 px-3 py-1.5 text-[11px] font-bold text-sky-100 shadow-xl backdrop-blur-md">
            <span>Tap your real location on the map</span>
            <button
              type="button"
              onClick={() => setPickingStart(false)}
              className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-white hover:bg-white/20"
            >
              Cancel
            </button>
          </div>
        ) : gpsWarning ? (
          <div className="pointer-events-auto inline-flex max-w-md items-center gap-2 rounded-xl border border-amber-400/50 bg-[#041034]/92 px-3 py-1.5 text-[11px] font-semibold text-amber-200 shadow-xl backdrop-blur-md">
            <span className="min-w-0 flex-1">{gpsWarning}</span>
            <button
              type="button"
              onClick={() => setGpsWarning(null)}
              aria-label="Dismiss GPS notice"
              className="shrink-0 rounded p-0.5 text-amber-200/80 hover:bg-white/10 hover:text-white"
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}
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
          className={`pointer-events-auto inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-bold shadow-xl backdrop-blur-md transition disabled:opacity-45 sm:px-3 sm:py-2 ${
            liveTracking
              ? "border border-emerald-300 bg-emerald-500 text-slate-950 shadow-[0_0_16px_rgba(16,185,129,0.6)]"
              : "border border-sky-300/60 bg-gradient-to-r from-blue-600/95 to-sky-500/95 text-white shadow-[0_0_16px_rgba(56,189,248,0.5)]"
          }`}
        >
          <MapPinIcon className="h-3.5 w-3.5" />
          {liveTracking ? "GPS On" : "GPS"}
        </button>

        {destCoords && (
          <button
            type="button"
            onClick={() => setPickingStart((v) => !v)}
            className={`pointer-events-auto rounded-xl border px-2.5 py-1.5 text-[11px] font-bold shadow-xl backdrop-blur-md transition sm:px-3 sm:py-2 ${
              pickingStart
                ? "border-amber-300 bg-amber-500 text-slate-950"
                : "border-sky-400/50 bg-[#041034]/90 text-sky-100 hover:border-sky-300 hover:bg-blue-700/80 hover:text-white"
            }`}
          >
            {pickingStart ? "Tap Map..." : "Set Start"}
          </button>
        )}

        {destCoords && (
          <button
            type="button"
            onClick={handleCenterOnVenue}
            className="pointer-events-auto rounded-xl border border-sky-400/50 bg-[#041034]/90 px-2.5 py-1.5 text-[11px] font-bold text-sky-100 shadow-xl backdrop-blur-md transition hover:border-sky-300 hover:bg-blue-700/80 hover:text-white sm:px-3 sm:py-2"
          >
            Venue
          </button>
        )}

        {userCoords && destCoords && (
          <button
            type="button"
            onClick={handleFitFullRoute}
            className="pointer-events-auto rounded-xl border border-sky-400/50 bg-[#041034]/90 px-2.5 py-1.5 text-[11px] font-bold text-sky-100 shadow-xl backdrop-blur-md transition hover:border-sky-300 hover:bg-blue-700/80 hover:text-white sm:px-3 sm:py-2"
          >
            Route
          </button>
        )}

        {route && route.steps.length > 0 && (
          <button
            type="button"
            onClick={() => setShowSteps((s) => !s)}
            className="pointer-events-auto inline-flex items-center gap-1 rounded-xl border border-sky-400/50 bg-[#041034]/90 px-2.5 py-1.5 text-[11px] font-bold text-sky-100 shadow-xl backdrop-blur-md transition hover:border-sky-300 hover:text-white sm:px-3 sm:py-2"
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
