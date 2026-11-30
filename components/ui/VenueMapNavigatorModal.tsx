"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import "leaflet/dist/leaflet.css";
import type LType from "leaflet";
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

function createVenueDestIcon(L: typeof LType) {
  return L.divIcon({
    className: "alab-dest-pin-wrapper",
    html: `
      <div style="position:relative;width:42px;height:52px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 6px 16px rgba(14,165,233,0.9));">
        <svg width="42" height="52" viewBox="0 0 38 48" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M19 2C9.611 2 2 9.611 2 19C2 31.25 19 46 19 46C19 46 36 31.25 36 19C36 9.611 28.389 2 19 2Z" fill="url(#alabDestGrad)" stroke="#E0F2FE" stroke-width="2.5"/>
          <circle cx="19" cy="18.5" r="7.2" fill="#FFFFFF"/>
          <circle cx="19" cy="18.5" r="3.6" fill="#EF4444"/>
          <defs>
            <linearGradient id="alabDestGrad" x1="19" y1="2" x2="19" y2="46" gradientUnits="userSpaceOnUse">
              <stop stop-color="#38BDF8"/>
              <stop offset="1" stop-color="#1D4ED8"/>
            </linearGradient>
          </defs>
        </svg>
      </div>
    `,
    iconSize: [42, 52],
    iconAnchor: [21, 50],
  });
}

function createUserGpsIcon(L: typeof LType) {
  return L.divIcon({
    className: "alab-gps-dot-wrapper",
    html: `
      <div style="position:relative;width:24px;height:24px;display:flex;align-items:center;justify-content:center;">
        <span style="position:absolute;inset:0;border-radius:9999px;background:rgba(56,189,248,0.35);animation:ping 1.8s cubic-bezier(0,0,0.2,1) infinite;"></span>
        <span style="position:relative;width:14px;height:14px;border-radius:9999px;background:#0ea5e9;border:3px solid #ffffff;box-shadow:0 0 12px rgba(14,165,233,0.9);"></span>
      </div>
    `,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });
}

/**
 * 100% Built-In ALAB FC In-App Navigation Map Modal (No Google Maps required!).
 * - Auto-points straight to the exact venue pin set by Admin.
 * - Automatically detects Parent's live GPS & draws the driving route + ETA + Turn-by-Turn directions right on our own map.
 * - Supports live GPS tracking, Street/Satellite view, and manual starting point search if GPS is unavailable.
 */
export default function VenueMapNavigatorModal({
  open,
  venue,
  onClose,
}: VenueMapNavigatorModalProps) {
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <VenueMapNavigatorDialog venue={venue} onClose={onClose} />,
    document.body
  );
}

function VenueMapNavigatorDialog({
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
  const [mapStyle, setMapStyle] = useState<"street" | "satellite">("street");

  // Manual start-point search (for desktop or when GPS permission is off)
  const [originQuery, setOriginQuery] = useState("");
  const [originResults, setOriginResults] = useState<MapSearchPlace[]>([]);
  const [searchingOrigin, setSearchingOrigin] = useState(false);

  const destCoordsRef = useRef(destCoords);
  useEffect(() => {
    destCoordsRef.current = destCoords;
  }, [destCoords]);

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

      // Update / add pulsing "You are here" marker
      if (userMarkerRef.current) {
        userMarkerRef.current.setLatLng([origin.lat, origin.lng]);
      } else {
        userMarkerRef.current = L.marker([origin.lat, origin.lng], {
          icon: createUserGpsIcon(L),
          zIndexOffset: 500,
        })
          .bindTooltip("Your Location", { direction: "top", offset: [0, -10] })
          .addTo(map);
      }

      // Remove previous route layers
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
        opacity: 0.28,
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
        map.fitBounds(bounds, { padding: [46, 46], maxZoom: 16 });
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
        setGpsStatus("Showing direct line to venue pin");
      }
    },
    [drawRouteOnMap]
  );

  // Mount Leaflet map, point straight to venue pin, and auto-detect GPS for instant route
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
      });

      const streetLayer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap",
      });
      const satLayer = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 19, attribution: "&copy; Esri World Imagery" }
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

      // If venue was saved as text-only without coords, auto-geocode it once!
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
          icon: createVenueDestIcon(L),
          zIndexOffset: 600,
        })
          .bindTooltip(displayName, {
            permanent: true,
            direction: "top",
            offset: [0, -48],
          })
          .addTo(map);

        map.setView([target.lat, target.lng], 17);
        setGpsStatus("Pinned exact venue — checking your GPS for automatic route...");

        // Auto-request Parent's GPS to draw automatic route right on our map!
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
                setGpsStatus(
                  "Pointed directly to venue! Allow GPS or enter your starting point below for route directions."
                );
              }
            },
            { enableHighAccuracy: true, timeout: 8000 }
          );
        } else {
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

  // Switch Street / Satellite layers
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
    setGpsStatus("Live GPS navigation active — following your movement...");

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
        // Recalculate route if moved > ~45 meters since last route call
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
        setGpsStatus("Unable to read live GPS. Make sure Location Services are turned on.");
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
      map.fitBounds(L.latLngBounds(route.coordinates), { padding: [46, 46], maxZoom: 16 });
    } else if (userCoords && destCoords) {
      map.fitBounds(
        L.latLngBounds([
          [userCoords.lat, userCoords.lng],
          [destCoords.lat, destCoords.lng],
        ]),
        { padding: [46, 46], maxZoom: 16 }
      );
    } else if (destCoords) {
      map.flyTo([destCoords.lat, destCoords.lng], 17, { duration: 0.6 });
    }
  }

  function handleFocusStep(loc: [number, number]) {
    const map = mapRef.current;
    if (map) {
      map.flyTo(loc, 17, { duration: 0.5 });
    }
  }

  const nextStep = route?.steps.find((s) => s.distanceMeters > 0) ?? route?.steps[0] ?? null;

  return (
    <div className="fixed inset-0 z-[85] flex items-center justify-center p-2.5 sm:p-4">
      <div className="fixed inset-0 bg-slate-950/85 backdrop-blur-xs" onClick={onClose} />

      <div className="dash-card relative z-10 flex max-h-[94dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-sky-400/45 shadow-[0_24px_64px_rgba(2,8,28,0.95)]">
        {/* Top Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-blue-400/20 bg-gradient-to-r from-[#0a2670] via-[#081d5c] to-[#061544] px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/45 shadow-[0_0_16px_rgba(56,189,248,0.45)]">
              <MapPinIcon className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="truncate text-sm font-extrabold text-white sm:text-base">
                  {displayName}
                </h3>
                {destCoords && (
                  <span className="rounded-full border border-emerald-400/45 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                    Exact Pin
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-blue-200/80">{gpsStatus}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close ALAB navigation map"
            className="shrink-0 rounded-lg p-1.5 text-blue-200 transition hover:bg-white/10 hover:text-white"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Inner Content */}
        <div className="sidebar-scroll flex-1 overflow-y-auto">
          {/* Live Route Summary & Next Turn HUD */}
          {route && (
            <div className="border-b border-sky-400/25 bg-gradient-to-r from-[#061d58] via-[#072368] to-[#05184a] px-4 py-3 sm:px-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3 py-1.5 text-center">
                    <p className="text-base font-extrabold leading-none text-emerald-300">
                      {formatRouteDuration(route.durationSeconds)}
                    </p>
                    <p className="mt-0.5 text-[10px] font-semibold text-emerald-100/80">
                      {formatRouteDistance(route.distanceMeters)}
                    </p>
                  </div>

                  {nextStep && (
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-sky-300">
                        Next Direction
                      </p>
                      <p className="text-xs font-bold text-white sm:text-sm">
                        {nextStep.instruction}
                        {nextStep.distanceMeters > 0
                          ? ` (${formatRouteDistance(nextStep.distanceMeters)})`
                          : ""}
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleLiveTracking}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                      liveTracking
                        ? "border border-emerald-400/60 bg-emerald-500 text-slate-950 shadow-[0_0_18px_rgba(16,185,129,0.55)]"
                        : "bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-[0_0_16px_rgba(56,189,248,0.5)] hover:from-blue-500 hover:to-sky-400"
                    }`}
                  >
                    <MapPinIcon className="h-3.5 w-3.5" />
                    {liveTracking ? "Live GPS On" : "Start Live GPS"}
                  </button>

                  {route.steps.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowSteps((s) => !s)}
                      className="inline-flex items-center gap-1 rounded-xl border border-sky-400/35 bg-[#041034] px-3 py-2 text-xs font-bold text-sky-200 transition hover:border-sky-300 hover:text-white"
                    >
                      Directions ({route.steps.length})
                      <ChevronDownIcon
                        className={`h-3.5 w-3.5 transition-transform ${
                          showSteps ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                  )}
                </div>
              </div>

              {showSteps && route.steps.length > 0 && (
                <div className="sidebar-scroll mt-3 max-h-44 space-y-1 overflow-y-auto rounded-xl border border-sky-400/25 bg-[#030b26]/90 p-2">
                  {route.steps.map((st, idx) => (
                    <button
                      key={`${idx}-${st.instruction}`}
                      type="button"
                      onClick={() => handleFocusStep(st.location)}
                      className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-blue-600/25"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-500/20 text-[10px] font-bold text-sky-300">
                          {idx + 1}
                        </span>
                        <span className="truncate font-semibold text-white">{st.instruction}</span>
                      </span>
                      {st.distanceMeters > 0 && (
                        <span className="shrink-0 font-mono text-[10.5px] font-semibold text-blue-200/75">
                          {formatRouteDistance(st.distanceMeters)}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Optional Starting Point Search Bar (in case GPS is off or on desktop) */}
          <div className="border-b border-blue-400/20 bg-[#041034]/95 px-4 py-2.5 sm:px-5">
            <form onSubmit={handleSearchOrigin} className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[200px] flex-1">
                <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sky-300/80" />
                <input
                  type="text"
                  value={originQuery}
                  onChange={(e) => setOriginQuery(e.target.value)}
                  placeholder="Enter starting point (optional if GPS is on, e.g. Alabang, Bacoor)..."
                  className="w-full rounded-xl border border-blue-400/30 bg-[#030b26] py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-blue-300/50 focus:border-sky-400 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={searchingOrigin || !originQuery.trim() || !destCoords}
                className="inline-flex items-center gap-1 rounded-xl border border-sky-400/40 bg-blue-600/75 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-blue-500 disabled:opacity-45"
              >
                {searchingOrigin ? "Finding..." : "Get Route"}
              </button>
              {!route && (
                <button
                  type="button"
                  onClick={handleToggleLiveTracking}
                  disabled={routingBusy || !destCoords}
                  className="inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-3 py-1.5 text-xs font-bold text-white shadow-[0_0_14px_rgba(56,189,248,0.4)] transition hover:from-blue-500 hover:to-sky-400 disabled:opacity-45"
                >
                  <MapPinIcon className="h-3.5 w-3.5" />
                  {routingBusy ? "Routing..." : "Use My GPS"}
                </button>
              )}
            </form>

            {originResults.length > 0 && (
              <div className="sidebar-scroll mt-2 max-h-36 space-y-1 overflow-y-auto rounded-xl border border-sky-400/35 bg-[#030c29] p-1.5">
                {originResults.map((place) => (
                  <button
                    key={place.id}
                    type="button"
                    onClick={() => handlePickOrigin(place)}
                    className="flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left transition hover:bg-blue-600/30"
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

          {/* Explicit Fixed-Height In-App Interactive Map */}
          <div className="relative h-[360px] w-full shrink-0 bg-[#0b1938] sm:h-[430px]">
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

            {/* Map Quick Center Controls */}
            <div className="pointer-events-auto absolute bottom-3 left-3 z-[400] flex flex-wrap gap-1.5">
              {destCoords && (
                <button
                  type="button"
                  onClick={handleCenterOnVenue}
                  className="rounded-xl border border-sky-400/50 bg-[#041034]/92 px-3 py-1.5 text-[11px] font-bold text-sky-100 shadow-lg backdrop-blur-md transition hover:border-sky-300 hover:bg-blue-700/80 hover:text-white"
                >
                  Center on Venue
                </button>
              )}
              {userCoords && destCoords && (
                <button
                  type="button"
                  onClick={handleFitFullRoute}
                  className="rounded-xl border border-sky-400/50 bg-[#041034]/92 px-3 py-1.5 text-[11px] font-bold text-sky-100 shadow-lg backdrop-blur-md transition hover:border-sky-300 hover:bg-blue-700/80 hover:text-white"
                >
                  Show Full Route
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-blue-400/20 bg-[#051238] px-4 py-3 text-[11px] text-blue-200/80 sm:px-5">
          <span>
            {destCoords
              ? `Exact Venue Coordinates: ${destCoords.lat.toFixed(6)}, ${destCoords.lng.toFixed(6)}`
              : "ALAB FC Built-in Venue Map"}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-blue-400/30 bg-blue-950/70 px-4 py-1.5 text-xs font-bold text-blue-100 transition hover:bg-blue-900 hover:text-white"
          >
            Close Map
          </button>
        </div>
      </div>
    </div>
  );
}
