"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import "leaflet/dist/leaflet.css";
import type LType from "leaflet";
import alabIcon from "@/app/icon.png";
import {
  ChevronDownIcon,
  CloseIcon,
  MapPinIcon,
  SearchIcon,
} from "@/components/icons";
import {
  fetchDrivingRoute,
  formatRouteDistance,
  formatRouteDuration,
  parseVenueLocation,
  searchMapPlaces,
  type DrivingRouteResult,
  type MapSearchPlace,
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
 * Fullscreen Built-In ALAB FC In-App Navigation Map (Phone, Tablet & Desktop).
 * - Uses the ALAB FC shield logo as the venue pin marker.
 * - Auto-points straight to the exact venue pin set by Admin.
 * - Automatically detects Parent's live GPS & draws the driving route + ETA + Turn-by-Turn directions.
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
  const [routingBusy, setRoutingBusy] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<string>("Locating venue...");
  const [liveTracking, setLiveTracking] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const [showOriginBar, setShowOriginBar] = useState(false);
  const [mapStyle, setMapStyle] = useState<"street" | "satellite">("street");

  const [originQuery, setOriginQuery] = useState("");
  const [originResults, setOriginResults] = useState<MapSearchPlace[]>([]);
  const [searchingOrigin, setSearchingOrigin] = useState(false);

  const destCoordsRef = useRef(destCoords);
  useEffect(() => {
    destCoordsRef.current = destCoords;
  }, [destCoords]);

  // Lock background page scroll + handle Escape key while fullscreen map is open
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
        map.fitBounds(bounds, { padding: [52, 52], maxZoom: 16 });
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
      setRoutingBusy(true);
      setGpsStatus("Calculating route to venue...");
      lastRoutedOriginRef.current = origin;

      const routeRes = await fetchDrivingRoute(origin, dest);
      setRoutingBusy(false);
      setRoute(routeRes);

      drawRouteOnMap(origin, dest, routeRes, fitToRoute);
      if (routeRes) {
        setGpsStatus("Route ready inside ALAB Map");
      } else {
        setGpsStatus("Showing direct path to venue pin");
      }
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
        setGpsStatus(`Finding "${displayName}" on map...`);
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
        setGpsStatus("Pointed to venue — checking GPS for automatic route...");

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
              if (!cancelled) {
                setShowOriginBar(true);
                setGpsStatus("Pointed directly to venue! Enable GPS or enter a starting point.");
              }
            },
            { enableHighAccuracy: true, timeout: 8000 }
          );
        } else {
          setShowOriginBar(true);
          setGpsStatus("Pointed directly to venue pin.");
        }
      } else {
        setGpsStatus("Venue has no exact pin yet. Ask an admin to pin it on the map.");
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
      setGpsStatus("Live GPS follow paused.");
      return;
    }

    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsStatus("GPS tracking is not supported on this device.");
      return;
    }

    setLiveTracking(true);
    setGpsStatus("Live GPS active — following your movement...");

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const current = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserCoords(current);
        const dest = destCoordsRef.current;
        const map = mapRef.current;
        if (map) {
          map.panTo([current.lat, current.lng], { animate: true });
        }
        if (userMarkerRef.current) {
          userMarkerRef.current.setLatLng([current.lat, current.lng]);
        }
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
        setShowOriginBar(true);
        setGpsStatus("Unable to read live GPS. Turn on Location Services or enter starting point.");
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 12000 }
    );
  }

  async function handleSearchOrigin(e: FormEvent) {
    e.preventDefault();
    const q = originQuery.trim();
    if (!q) return;
    setSearchingOrigin(true);
    const matches = await searchMapPlaces(q);
    setSearchingOrigin(false);
    setOriginResults(matches);
    if (matches.length === 0) {
      setGpsStatus(`Could not find "${q}". Try a nearby city or landmark.`);
    }
  }

  function handlePickOrigin(place: MapSearchPlace) {
    setOriginQuery(place.label);
    setOriginResults([]);
    setShowOriginBar(false);
    const dest = destCoordsRef.current;
    if (dest) {
      void calculateAndRenderRoute({ lat: place.lat, lng: place.lng }, dest, true);
    }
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
      map.fitBounds(L.latLngBounds(route.coordinates), { padding: [52, 52], maxZoom: 16 });
    } else if (userCoords && destCoords) {
      map.fitBounds(
        L.latLngBounds([
          [userCoords.lat, userCoords.lng],
          [destCoords.lat, destCoords.lng],
        ]),
        { padding: [52, 52], maxZoom: 16 }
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

  const nextStep = route?.steps.find((s) => s.distanceMeters > 0) ?? route?.steps[0] ?? null;

  return (
    <div className="fixed inset-0 z-[85] flex h-dvh w-screen flex-col overflow-hidden bg-[#041034] pt-[env(safe-area-inset-top)] text-white">
      {/* Compact Fullscreen Header Bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-blue-400/25 bg-gradient-to-r from-[#0a2670] via-[#081d5c] to-[#061544] px-3 py-2.5 sm:px-5 sm:py-3">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-400/45 bg-[#041038] p-1 shadow-[0_0_14px_rgba(56,189,248,0.4)]">
            <Image src={alabIcon} alt="ALAB FC" className="h-full w-full object-contain" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <h3 className="truncate text-sm font-extrabold text-white sm:text-base">
                {displayName}
              </h3>
              {destCoords && (
                <span className="shrink-0 rounded-full border border-emerald-400/45 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                  Exact Pin
                </span>
              )}
            </div>
            <p className="truncate text-[11px] text-blue-200/80">{gpsStatus}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setShowOriginBar((v) => !v)}
            title="Set or change starting point"
            className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-bold transition sm:px-3 ${
              showOriginBar
                ? "border-sky-300 bg-sky-500/25 text-white"
                : "border-blue-400/30 bg-[#051238]/90 text-sky-200 hover:border-sky-400 hover:text-white"
            }`}
          >
            <SearchIcon className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Start Point</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close fullscreen map"
            className="inline-flex items-center gap-1 rounded-xl border border-blue-400/30 bg-blue-950/75 px-2.5 py-1.5 text-xs font-bold text-blue-100 transition hover:border-sky-400 hover:bg-blue-900 hover:text-white sm:px-3.5"
          >
            <CloseIcon className="h-4 w-4" />
            <span className="hidden sm:inline">Close</span>
          </button>
        </div>
      </div>

      {/* Live Route Summary & Next Turn HUD (Compact for Phone & Tablet) */}
      {route && (
        <div className="shrink-0 border-b border-sky-400/25 bg-gradient-to-r from-[#061d58] via-[#072368] to-[#05184a] px-3 py-2 sm:px-5 sm:py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
              <div className="shrink-0 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 text-center sm:px-3 sm:py-1.5">
                <p className="text-sm font-extrabold leading-none text-emerald-300 sm:text-base">
                  {formatRouteDuration(route.durationSeconds)}
                </p>
                <p className="mt-0.5 text-[10px] font-semibold text-emerald-100/80">
                  {formatRouteDistance(route.distanceMeters)}
                </p>
              </div>

              {nextStep && (
                <div className="min-w-0 flex-1">
                  <p className="text-[9.5px] font-bold uppercase tracking-wider text-sky-300 sm:text-[10px]">
                    Next Direction
                  </p>
                  <p className="truncate text-xs font-bold text-white sm:text-sm">
                    {nextStep.instruction}
                    {nextStep.distanceMeters > 0
                      ? ` (${formatRouteDistance(nextStep.distanceMeters)})`
                      : ""}
                  </p>
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={handleToggleLiveTracking}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-bold transition sm:px-3.5 sm:py-2 sm:text-xs ${
                  liveTracking
                    ? "border border-emerald-400/60 bg-emerald-500 text-slate-950 shadow-[0_0_18px_rgba(16,185,129,0.55)]"
                    : "bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-[0_0_16px_rgba(56,189,248,0.5)] hover:from-blue-500 hover:to-sky-400"
                }`}
              >
                <MapPinIcon className="h-3.5 w-3.5" />
                {liveTracking ? "GPS On" : "Live GPS"}
              </button>

              {route.steps.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowSteps((s) => !s)}
                  className="inline-flex items-center gap-1 rounded-xl border border-sky-400/35 bg-[#041034] px-2.5 py-1.5 text-[11px] font-bold text-sky-200 transition hover:border-sky-300 hover:text-white sm:px-3 sm:py-2 sm:text-xs"
                >
                  Steps ({route.steps.length})
                  <ChevronDownIcon
                    className={`h-3.5 w-3.5 transition-transform ${showSteps ? "rotate-180" : ""}`}
                  />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Collapsible Starting Point Search Bar */}
      {(showOriginBar || !route) && (
        <div className="relative z-[450] shrink-0 border-b border-blue-400/20 bg-[#041034]/98 px-3 py-2 sm:px-5 sm:py-2.5">
          <form onSubmit={handleSearchOrigin} className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:min-w-[220px] sm:flex-1">
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sky-300/80" />
              <input
                type="text"
                value={originQuery}
                onChange={(e) => setOriginQuery(e.target.value)}
                placeholder="Enter starting point (e.g. Alabang, Bacoor, Taguig)..."
                className="w-full rounded-xl border border-blue-400/30 bg-[#030b26] py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-blue-300/50 focus:border-sky-400 focus:outline-none sm:py-2"
              />
            </div>
            <div className="flex w-full items-center gap-2 sm:w-auto">
              <button
                type="submit"
                disabled={searchingOrigin || !originQuery.trim() || !destCoords}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl border border-sky-400/40 bg-blue-600/80 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-blue-500 disabled:opacity-45 sm:flex-none sm:py-2"
              >
                {searchingOrigin ? "Finding..." : "Get Route"}
              </button>
              <button
                type="button"
                onClick={handleToggleLiveTracking}
                disabled={routingBusy || !destCoords}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-3 py-1.5 text-xs font-bold text-white shadow-[0_0_14px_rgba(56,189,248,0.4)] transition hover:from-blue-500 hover:to-sky-400 disabled:opacity-45 sm:flex-none sm:py-2"
              >
                <MapPinIcon className="h-3.5 w-3.5" />
                {routingBusy ? "Routing..." : "Use My GPS"}
              </button>
            </div>
          </form>

          {originResults.length > 0 && (
            <div className="sidebar-scroll absolute inset-x-3 top-full z-[500] mt-1 max-h-52 space-y-1 overflow-y-auto rounded-xl border border-sky-400/45 bg-[#030c29]/98 p-1.5 shadow-2xl backdrop-blur-xl sm:inset-x-5">
              {originResults.map((place) => (
                <button
                  key={place.id}
                  type="button"
                  onClick={() => handlePickOrigin(place)}
                  className="flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left transition hover:bg-blue-600/30"
                >
                  <MapPinIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-white">{place.label}</p>
                    <p className="truncate text-[10px] text-blue-200/70">{place.address}</p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* FULLSCREEN EDGE-TO-EDGE MAP CANVAS */}
      <div className="relative min-h-0 w-full flex-1 bg-[#0b1938]">
        <div ref={mapContainerRef} className="h-full w-full" />

        {/* Floating Street / Satellite Switcher */}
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

        {/* Floating Turn-by-Turn Steps Overlay (Bottom sheet on Phone, Side card on Tablet/Desktop) */}
        {showSteps && route && route.steps.length > 0 && (
          <div className="pointer-events-auto absolute inset-x-3 bottom-16 z-[420] flex max-h-[46%] flex-col overflow-hidden rounded-2xl border border-sky-400/50 bg-[#041034]/95 shadow-2xl backdrop-blur-xl sm:bottom-auto sm:left-auto sm:right-3 sm:top-14 sm:max-h-[calc(100%-5.5rem)] sm:w-80">
            <div className="flex shrink-0 items-center justify-between border-b border-blue-400/20 px-3.5 py-2.5">
              <p className="text-xs font-extrabold text-sky-200">
                Turn-by-Turn Directions ({route.steps.length})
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

        {/* Bottom Floating Controls (Safe Area Compatible for Phones & Tablets) */}
        <div className="pointer-events-none absolute inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-[400] flex flex-wrap items-end justify-between gap-2 sm:inset-x-4">
          <div className="pointer-events-auto flex flex-wrap gap-1.5">
            {destCoords && (
              <button
                type="button"
                onClick={handleCenterOnVenue}
                className="rounded-xl border border-sky-400/50 bg-[#041034]/92 px-3 py-2 text-[11px] font-bold text-sky-100 shadow-lg backdrop-blur-md transition hover:border-sky-300 hover:bg-blue-700/80 hover:text-white"
              >
                Center on Venue
              </button>
            )}
            {userCoords && destCoords && (
              <button
                type="button"
                onClick={handleFitFullRoute}
                className="rounded-xl border border-sky-400/50 bg-[#041034]/92 px-3 py-2 text-[11px] font-bold text-sky-100 shadow-lg backdrop-blur-md transition hover:border-sky-300 hover:bg-blue-700/80 hover:text-white"
              >
                Show Full Route
              </button>
            )}
          </div>

          {destCoords && (
            <div className="pointer-events-auto hidden rounded-xl border border-blue-400/35 bg-[#041034]/90 px-3 py-1.5 font-mono text-[10.5px] font-semibold text-blue-200/90 shadow-lg backdrop-blur-md sm:block">
              {destCoords.lat.toFixed(6)}, {destCoords.lng.toFixed(6)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
