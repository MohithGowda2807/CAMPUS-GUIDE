import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Building2,
  Car,
  ChevronDown,
  ChevronUp,
  Clock,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  Footprints,
  Layers,
  LocateFixed,
  Lock,
  MapPin,
  Navigation,
  Search,
  X,
} from 'lucide-react';
import { CampusLeafletMap } from '../components/CampusLeafletMap';
import { Header } from '../components/Header';
import { AvailabilityBadge, VerificationBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { campusApi } from '../services/api';
import {
  beginReroutingState,
  createNavigationTracker,
  loadRoutePreview,
  markLocationUnavailable,
  pauseActiveNavigation,
  rebaseNavigationAfterReroute,
  resumeActiveNavigation,
  startActiveNavigation,
  stopAndResetNavigation,
  updateNavigationWithGpsFix,
  type GpsFix,
  type NavigationSnapshot,
} from '../services/liveNavigationEngine';
import type {
  Building,
  BuildingDetailResponse,
  CampusRouteResponse,
  FacilityItem,
  MapConfigResponse,
  NavigationPoint,
  RouteStep,
  SearchResultItem,
  TravelMode,
} from '../types/campus';

const DEFAULT_GATE_ORIGIN: NavigationPoint = {
  label: 'Main Mysuru Road Entrance Gate',
  lat: 12.924631,
  lng: 77.49904,
  source: 'BUILDING',
};

const CATEGORY_FILTERS = [
  { code: 'ALL', label: 'All' },
  { code: 'ACADEMIC_BLOCK', label: 'Academic' },
  { code: 'LABORATORY_COMPLEX', label: 'Labs' },
  { code: 'ADMINISTRATION', label: 'Admin' },
  { code: 'LIBRARY', label: 'Library' },
  { code: 'AMENITIES', label: 'Sports & Health' },
  { code: 'HOSTEL', label: 'Hostels' },
  { code: 'FACILITIES_ONLY', label: 'Food & ATM' },
];

function formatDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return '< 1 min';
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

function isInsideRvceCampus(lat: number, lng: number): boolean {
  return Math.abs(lat - 12.92355) < 0.025 && Math.abs(lng - 77.49985) < 0.025;
}

export function CampusMapPage() {
  const { hasRvceInternalAccess } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [mapConfig, setMapConfig] = useState<MapConfigResponse | null>(null);
  const [buildings, setBuildings] = useState<Building[]>([]);
  const [facilities, setFacilities] = useState<FacilityItem[]>([]);

  const [query, setQuery] = useState<string>(searchParams.get('q') || '');
  const [activeCategory, setActiveCategory] = useState<string>('ALL');
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [searching, setSearching] = useState<boolean>(false);

  const [selectedBuildingId, setSelectedBuildingId] = useState<number | null>(() => {
    const b = searchParams.get('building');
    return b ? Number(b) : null;
  });
  const [selectedFacilityId, setSelectedFacilityId] = useState<number | null>(() => {
    const f = searchParams.get('facility');
    return f ? Number(f) : null;
  });
  const [selectedBuildingDetail, setSelectedBuildingDetail] =
    useState<BuildingDetailResponse | null>(null);

  // Directions & Route State
  const [directionsOpen, setDirectionsOpen] = useState<boolean>(false);
  const [travelMode, setTravelMode] = useState<TravelMode>('WALKING');
  const [originPoint, setOriginPoint] = useState<NavigationPoint | null>(null);
  const [destinationPoint, setDestinationPoint] = useState<NavigationPoint | null>(null);
  const [pickingTarget, setPickingTarget] = useState<'ORIGIN' | 'DESTINATION' | null>(null);
  const [activeRoute, setActiveRoute] = useState<CampusRouteResponse | null>(null);
  const [routeLoading, setRouteLoading] = useState<boolean>(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [focusedStepCoord, setFocusedStepCoord] = useState<{ lat: number; lng: number } | null>(null);
  const [stepsExpanded, setStepsExpanded] = useState<boolean>(false);
  const [locatingGps, setLocatingGps] = useState<boolean>(false);

  // Real-Time GPS Navigation Engine (zero compass React state — compass rotates at 60fps in Leaflet DOM!)
  const navTrackerRef = useRef(createNavigationTracker());
  const [navSnapshot, setNavSnapshot] = useState<NavigationSnapshot>(
    () => navTrackerRef.current.lastSnapshot
  );
  const [liveNavCoord, setLiveNavCoord] = useState<{ lat: number; lng: number } | null>(null);
  const [followUser, setFollowUser] = useState<boolean>(true);

  const geoWatchIdRef = useRef<number | null>(null);
  const isReroutingRef = useRef<boolean>(false);
  const activeRouteRef = useRef<CampusRouteResponse | null>(null);
  activeRouteRef.current = activeRoute;
  const destinationPointRef = useRef<NavigationPoint | null>(null);
  destinationPointRef.current = destinationPoint;
  const travelModeRef = useRef<TravelMode>(travelMode);
  travelModeRef.current = travelMode;

  const liveNavActive =
    navSnapshot.state === 'NAVIGATING' ||
    navSnapshot.state === 'PAUSED' ||
    navSnapshot.state === 'OFF_ROUTE' ||
    navSnapshot.state === 'REROUTING' ||
    navSnapshot.state === 'ARRIVED' ||
    navSnapshot.state === 'LOCATION_UNAVAILABLE';
  const livePaused = navSnapshot.state === 'PAUSED';
  const isOriginCurrentGps = originPoint?.source === 'GPS';

  const stopLiveNavigation = useCallback(() => {
    if (geoWatchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(geoWatchIdRef.current);
      geoWatchIdRef.current = null;
    }
    isReroutingRef.current = false;
    setLiveNavCoord(null);
    setFollowUser(true);
    setStepsExpanded(false);
    if (activeRouteRef.current) {
      setNavSnapshot({ ...loadRoutePreview(navTrackerRef.current, activeRouteRef.current, Date.now()) });
    } else {
      setNavSnapshot({ ...stopAndResetNavigation(navTrackerRef.current, Date.now()) });
    }
  }, []);

  // Load route preview ONLY when not currently in an active automatic reroute
  useEffect(() => {
    if (isReroutingRef.current) return;
    if (!activeRoute) {
      if (geoWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(geoWatchIdRef.current);
        geoWatchIdRef.current = null;
      }
      setLiveNavCoord(null);
      setNavSnapshot({ ...stopAndResetNavigation(navTrackerRef.current, Date.now()) });
      return;
    }
    if (navTrackerRef.current.state === 'IDLE' || navTrackerRef.current.state === 'ROUTE_PREVIEW') {
      setNavSnapshot({ ...loadRoutePreview(navTrackerRef.current, activeRoute, Date.now()) });
    }
  }, [activeRoute]);

  useEffect(() => {
    return () => {
      if (geoWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(geoWatchIdRef.current);
      }
    };
  }, []);

  // Load initial map config, buildings & facilities
  useEffect(() => {
    Promise.all([
      campusApi.getMapConfig(),
      campusApi.getBuildings(),
      campusApi.getFacilities(),
    ])
      .then(([cfg, bldgs, facs]) => {
        setMapConfig(cfg);
        setBuildings(bldgs);
        setFacilities(facs);
      })
      .catch(() => {});
  }, []);

  const quickPlaceOptions = useMemo(() => {
    const opts: Array<{ key: string; point: NavigationPoint; group: 'Buildings' | 'Facilities' }> =
      [];
    for (const b of buildings) {
      opts.push({
        key: `B-${b.building_id}`,
        group: 'Buildings',
        point: {
          label: `${b.building_name} (${b.building_code})`,
          lat: b.latitude,
          lng: b.longitude,
          source: 'BUILDING',
          entityId: b.building_id,
        },
      });
    }
    for (const fc of facilities) {
      if (fc.latitude !== null && fc.longitude !== null) {
        opts.push({
          key: `F-${fc.facility_id}`,
          group: 'Facilities',
          point: {
            label: fc.facility_name,
            lat: fc.latitude,
            lng: fc.longitude,
            source: 'FACILITY',
            entityId: fc.facility_id,
          },
        });
      }
    }
    return opts;
  }, [buildings, facilities]);

  // Compute campus route whenever origin, destination, or travelMode changes (skipped during live reroute)
  useEffect(() => {
    if (isReroutingRef.current) return;
    if (!originPoint || !destinationPoint) {
      setActiveRoute(null);
      setRouteError(null);
      return;
    }

    let cancelled = false;
    setRouteLoading(true);
    setRouteError(null);

    campusApi
      .getCampusRoute({
        from_lat: originPoint.lat,
        from_lng: originPoint.lng,
        to_lat: destinationPoint.lat,
        to_lng: destinationPoint.lng,
        mode: travelMode,
        from_label: originPoint.label,
        to_label: destinationPoint.label,
      })
      .then((res) => {
        if (!cancelled) {
          setActiveRoute(res);
          setRouteError(null);
        }
      })
      .catch((err: Error) => {
        if (!cancelled) {
          setActiveRoute(null);
          setRouteError(err.message);
        }
      })
      .finally(() => {
        if (!cancelled) setRouteLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [originPoint, destinationPoint, travelMode]);

  // Debounced unified search (respects @rvce.edu.in gate)
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setSearchResults([]);
      return;
    }
    const timer = window.setTimeout(() => {
      setSearching(true);
      campusApi
        .search(trimmed)
        .then((res) => {
          const filtered = hasRvceInternalAccess
            ? res.results
            : res.results.filter((r) => r.entity_type !== 'FACULTY' && r.entity_type !== 'ROOM');
          setSearchResults(filtered);
        })
        .catch(() => setSearchResults([]))
        .finally(() => setSearching(false));
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query, hasRvceInternalAccess]);

  // Fetch building detail when selected
  useEffect(() => {
    if (!selectedBuildingId) {
      setSelectedBuildingDetail(null);
      return;
    }
    campusApi
      .getBuildingDetail(selectedBuildingId)
      .then(setSelectedBuildingDetail)
      .catch(() => setSelectedBuildingDetail(null));
  }, [selectedBuildingId]);

  const filteredBuildings = useMemo(() => {
    if (activeCategory === 'ALL' || directionsOpen) return buildings;
    if (activeCategory === 'FACILITIES_ONLY') return [];
    return buildings.filter((b) => b.building_type === activeCategory);
  }, [buildings, activeCategory, directionsOpen]);

  const selectedFacility = useMemo(
    () => facilities.find((f) => f.facility_id === selectedFacilityId) || null,
    [facilities, selectedFacilityId]
  );

  // Use Current Live GPS as Origin (A) — required before starting real-time turn-by-turn navigation
  const handleUseGpsOrigin = useCallback(() => {
    if (!navigator.geolocation) {
      setRouteError('Browser GPS is unavailable. Route preview is still available from any campus building.');
      return;
    }
    setLocatingGps(true);
    setRouteError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocatingGps(false);
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        if (!isInsideRvceCampus(lat, lng)) {
          setRouteError(
            'Your current GPS is outside RVCE campus. Live navigation is available when you are on campus; showing route preview instead.'
          );
          return;
        }
        setOriginPoint({
          label: 'Your Live GPS Location',
          lat,
          lng,
          source: 'GPS',
        });
        setPickingTarget(null);
      },
      () => {
        setLocatingGps(false);
        setRouteError('Location permission denied. Allow GPS in browser settings to start live navigation.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }, []);

  // Open Directions Planner for a destination (auto-uses Live GPS if on campus, else defaults to Main Gate preview)
  const startNavigationTo = useCallback((dest: NavigationPoint) => {
    setDirectionsOpen(true);
    setQuery('');
    setPickingTarget(null);
    setStepsExpanded(false);
    setDestinationPoint(dest);
    setOriginPoint((prev) => prev ?? DEFAULT_GATE_ORIGIN);

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          if (isInsideRvceCampus(lat, lng)) {
            setOriginPoint({
              label: 'Your Live GPS Location',
              lat,
              lng,
              source: 'GPS',
            });
          }
        },
        () => {},
        { enableHighAccuracy: true, timeout: 4000 }
      );
    }
  }, []);

  // Start Real-Time GPS Navigation (STRICTLY when origin is user's Current Live GPS!)
  const startLiveNavigation = async () => {
    if (!activeRoute) return;
    if (!isOriginCurrentGps) {
      handleUseGpsOrigin();
      return;
    }
    if (!navigator.geolocation) {
      setNavSnapshot({
        ...markLocationUnavailable(
          navTrackerRef.current,
          'Real-time GPS is not supported by this browser.'
        ),
      });
      return;
    }

    // Request iOS 13+ Safari compass sensor permission on this user tap
    const DOE = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof DOE?.requestPermission === 'function') {
      try {
        await DOE.requestPermission();
      } catch {
        // Proceed with GPS heading fallback
      }
    }

    setFollowUser(true);
    setStepsExpanded(false);
    if (navTrackerRef.current.compiled?.route !== activeRoute) {
      loadRoutePreview(navTrackerRef.current, activeRoute, Date.now());
    }
    setNavSnapshot({ ...startActiveNavigation(navTrackerRef.current, null, Date.now()) });

    if (geoWatchIdRef.current !== null) {
      navigator.geolocation.clearWatch(geoWatchIdRef.current);
    }

    geoWatchIdRef.current = navigator.geolocation.watchPosition(
      async (pos) => {
        const fix: GpsFix = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy ?? null,
          timestamp: pos.timestamp || Date.now(),
          speed: pos.coords.speed ?? null,
          heading: pos.coords.heading ?? null,
        };

        const snap = updateNavigationWithGpsFix(navTrackerRef.current, fix, Date.now());
        setNavSnapshot({ ...snap });

        const displayCoord =
          snap.state === 'NAVIGATING' && snap.snappedRouteCoord && snap.deviationFromRouteM <= 18
            ? snap.snappedRouteCoord
            : snap.rawUserCoord || { lat: fix.latitude, lng: fix.longitude };
        setLiveNavCoord(displayCoord);

        if (snap.state === 'ARRIVED' && geoWatchIdRef.current !== null) {
          navigator.geolocation.clearWatch(geoWatchIdRef.current);
          geoWatchIdRef.current = null;
          return;
        }

        // Fast, seamless off-route rerouting without interrupting active navigation
        if (snap.shouldTriggerReroute && destinationPointRef.current && !isReroutingRef.current) {
          isReroutingRef.current = true;
          setNavSnapshot({ ...beginReroutingState(navTrackerRef.current, Date.now()) });
          try {
            const dest = destinationPointRef.current;
            const newOrigin: NavigationPoint = {
              label: 'Your Live GPS Location',
              lat: Number(fix.latitude.toFixed(6)),
              lng: Number(fix.longitude.toFixed(6)),
              source: 'GPS',
            };
            const rerouted = await campusApi.getCampusRoute({
              from_lat: newOrigin.lat,
              from_lng: newOrigin.lng,
              to_lat: dest.lat,
              to_lng: dest.lng,
              mode: travelModeRef.current,
              from_label: newOrigin.label,
              to_label: dest.label,
            });
            setActiveRoute(rerouted);
            setOriginPoint(newOrigin);
            const rebased = rebaseNavigationAfterReroute(
              navTrackerRef.current,
              rerouted,
              fix,
              Date.now()
            );
            setNavSnapshot({ ...rebased });
          } catch {
            navTrackerRef.current.state = 'OFF_ROUTE';
            setNavSnapshot({ ...navTrackerRef.current.lastSnapshot });
          } finally {
            isReroutingRef.current = false;
          }
        }
      },
      () => {
        setNavSnapshot({
          ...markLocationUnavailable(
            navTrackerRef.current,
            'GPS signal temporarily unavailable. Move to an open area.'
          ),
        });
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 10000 }
    );
  };

  const togglePauseLiveNavigation = () => {
    if (navSnapshot.state === 'PAUSED') {
      setNavSnapshot({ ...resumeActiveNavigation(navTrackerRef.current, Date.now()) });
    } else if (navSnapshot.state === 'NAVIGATING' || navSnapshot.state === 'OFF_ROUTE') {
      setNavSnapshot({ ...pauseActiveNavigation(navTrackerRef.current, Date.now()) });
    }
  };

  const handlePickMapLocation = useCallback(
    (lat: number, lng: number, target: 'ORIGIN' | 'DESTINATION') => {
      const customPoint: NavigationPoint = {
        label:
          target === 'ORIGIN'
            ? `Pinned Spot (${lat.toFixed(4)}, ${lng.toFixed(4)})`
            : `Pinned Destination (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
        lat,
        lng,
        source: 'MAP_PIN',
      };
      setDirectionsOpen(true);
      setPickingTarget(null);
      if (target === 'ORIGIN') {
        setOriginPoint(customPoint);
      } else {
        setDestinationPoint(customPoint);
        setOriginPoint((prev) => prev ?? DEFAULT_GATE_ORIGIN);
      }
    },
    []
  );

  const handleSelectBuilding = useCallback(
    (b: Building) => {
      if (pickingTarget) {
        const pt: NavigationPoint = {
          label: `${b.building_name} (${b.building_code})`,
          lat: b.latitude,
          lng: b.longitude,
          source: 'BUILDING',
          entityId: b.building_id,
        };
        if (pickingTarget === 'ORIGIN') {
          setOriginPoint(pt);
        } else {
          setDestinationPoint(pt);
          setOriginPoint((prev) => prev ?? DEFAULT_GATE_ORIGIN);
        }
        setPickingTarget(null);
        setDirectionsOpen(true);
        return;
      }
      setSelectedFacilityId(null);
      setSelectedBuildingId(b.building_id);
      setSearchParams({ building: String(b.building_id) }, { replace: true });
    },
    [pickingTarget, setSearchParams]
  );

  const handleSelectFacilityPin = useCallback(
    (fc: FacilityItem) => {
      if (pickingTarget && fc.latitude !== null && fc.longitude !== null) {
        const pt: NavigationPoint = {
          label: fc.facility_name,
          lat: fc.latitude,
          lng: fc.longitude,
          source: 'FACILITY',
          entityId: fc.facility_id,
        };
        if (pickingTarget === 'ORIGIN') {
          setOriginPoint(pt);
        } else {
          setDestinationPoint(pt);
          setOriginPoint((prev) => prev ?? DEFAULT_GATE_ORIGIN);
        }
        setPickingTarget(null);
        setDirectionsOpen(true);
        return;
      }
      setSelectedBuildingId(null);
      setSelectedFacilityId(fc.facility_id);
    },
    [pickingTarget]
  );

  const handleSelectSearchResult = (item: SearchResultItem) => {
    setQuery('');
    if (item.entity_type === 'BUILDING' && item.building_id) {
      setActiveCategory('ALL');
      setSelectedFacilityId(null);
      setSelectedBuildingId(item.building_id);
      setSearchParams({ building: String(item.building_id) }, { replace: true });
    } else if (item.entity_type === 'ROOM' && item.building_id && hasRvceInternalAccess) {
      navigate(`/buildings/${item.building_id}?floor=${item.floor_id ?? ''}&room=${item.room_id ?? ''}`);
    } else if (item.entity_type === 'FACULTY' && hasRvceInternalAccess) {
      if (item.building_id && item.floor_id && item.room_id) {
        navigate(`/buildings/${item.building_id}?floor=${item.floor_id}&room=${item.room_id}`);
      } else if (item.building_id) {
        setSelectedFacilityId(null);
        setSelectedBuildingId(item.building_id);
      } else {
        navigate(`/directory?tab=faculty&q=${encodeURIComponent(item.title)}`);
      }
    } else if (item.entity_type === 'FACILITY') {
      if (item.building_id) {
        setSelectedBuildingId(item.building_id);
        setSelectedFacilityId(null);
      } else {
        setSelectedBuildingId(null);
        setSelectedFacilityId(item.id);
      }
    }
  };

  const closeDirections = () => {
    stopLiveNavigation();
    setDirectionsOpen(false);
    setPickingTarget(null);
    setActiveRoute(null);
    setOriginPoint(null);
    setDestinationPoint(null);
    setRouteError(null);
    setFocusedStepCoord(null);
  };

  const swapEndpoints = () => {
    setOriginPoint(destinationPoint);
    setDestinationPoint(originPoint);
  };

  const renderManeuverIcon = (maneuver: RouteStep['maneuver'], sizeClass = 'w-5 h-5') => {
    if (maneuver === 'ARRIVE') return <Flag className={sizeClass} />;
    if (maneuver === 'TURN_LEFT' || maneuver === 'SLIGHT_LEFT')
      return <CornerUpLeft className={sizeClass} />;
    if (maneuver === 'TURN_RIGHT' || maneuver === 'SLIGHT_RIGHT')
      return <CornerUpRight className={sizeClass} />;
    return <ArrowUp className={sizeClass} />;
  };

  return (
    <div className="h-[100dvh] flex flex-col bg-[#F5F7FA] overflow-hidden">
      {/* Hide top institutional header during active mobile navigation for clean Google Maps full-screen */}
      <div className={liveNavActive ? 'hidden lg:block' : 'block'}>
        <Header compact />
      </div>

      <div className="flex-1 flex relative overflow-hidden">
        {/* ==================== DESKTOP LEFT SIDEBAR (lg+ ONLY) ==================== */}
        <aside className="hidden lg:flex w-[400px] xl:w-[425px] bg-white border-r border-[#E2E8F0] flex-col z-[600] shrink-0">
          {!directionsOpen ? (
            <div className="p-4 border-b border-[#E2E8F0] space-y-3">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search RVCE buildings, Mingos, labs..."
                    className="w-full pl-9 pr-8 py-2 text-sm bg-[#F5F7FA] border border-[#E2E8F0] rounded-md focus:bg-white focus:border-[#27447E] outline-none"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDirectionsOpen(true);
                    setOriginPoint((prev) => prev ?? DEFAULT_GATE_ORIGIN);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-[#27447E] text-white text-xs font-semibold hover:bg-[#1E3666] cursor-pointer shrink-0"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  Directions
                </button>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {CATEGORY_FILTERS.map((cat) => (
                  <button
                    key={cat.code}
                    type="button"
                    onClick={() => setActiveCategory(cat.code)}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap border cursor-pointer ${
                      activeCategory === cat.code
                        ? 'bg-[#27447E] text-white border-[#27447E]'
                        : 'bg-white text-[#64748B] border-[#E2E8F0] hover:border-[#27447E]'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="p-4 border-b border-[#E2E8F0] bg-[#F8FAFC] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex rounded-md border border-[#E2E8F0] bg-white p-0.5">
                  <button
                    type="button"
                    onClick={() => setTravelMode('WALKING')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                      travelMode === 'WALKING' ? 'bg-[#27447E] text-white' : 'text-[#64748B]'
                    }`}
                  >
                    <Footprints className="w-3.5 h-3.5" />
                    Walking
                  </button>
                  <button
                    type="button"
                    onClick={() => setTravelMode('VEHICLE')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                      travelMode === 'VEHICLE' ? 'bg-[#27447E] text-white' : 'text-[#64748B]'
                    }`}
                  >
                    <Car className="w-3.5 h-3.5" />
                    Vehicle
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={swapEndpoints}
                    className="p-1.5 rounded border border-[#E2E8F0] bg-white text-[#64748B] hover:text-[#27447E] cursor-pointer"
                    title="Swap Start & Destination"
                  >
                    <ArrowUpDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={closeDirections}
                    className="p-1.5 rounded border border-[#E2E8F0] bg-white text-[#64748B] hover:text-[#202938] cursor-pointer"
                    title="Close Directions"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-[#15803D] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                  A
                </span>
                <select
                  aria-label="Starting Point"
                  value={
                    originPoint
                      ? quickPlaceOptions.find(
                          (o) =>
                            Math.abs(o.point.lat - originPoint.lat) < 1e-5 &&
                            Math.abs(o.point.lng - originPoint.lng) < 1e-5
                        )?.key ?? '__CUSTOM_ORIGIN__'
                      : ''
                  }
                  onChange={(e) => {
                    const found = quickPlaceOptions.find((o) => o.key === e.target.value);
                    if (found) setOriginPoint(found.point);
                  }}
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md font-medium outline-none"
                >
                  <option value="">Select starting point…</option>
                  {originPoint &&
                    !quickPlaceOptions.some(
                      (o) =>
                        Math.abs(o.point.lat - originPoint.lat) < 1e-5 &&
                        Math.abs(o.point.lng - originPoint.lng) < 1e-5
                    ) && <option value="__CUSTOM_ORIGIN__">{originPoint.label}</option>}
                  <optgroup label="Campus Buildings">
                    {quickPlaceOptions
                      .filter((o) => o.group === 'Buildings')
                      .map((o) => (
                        <option key={o.key} value={o.key}>
                          {o.point.label}
                        </option>
                      ))}
                  </optgroup>
                  <optgroup label="Amenities & Gates">
                    {quickPlaceOptions
                      .filter((o) => o.group === 'Facilities')
                      .map((o) => (
                        <option key={o.key} value={o.key}>
                          {o.point.label}
                        </option>
                      ))}
                  </optgroup>
                </select>
                <button
                  type="button"
                  onClick={handleUseGpsOrigin}
                  className="p-1.5 rounded border border-[#CBD5E1] bg-white text-[#27447E] hover:bg-[#EDF2FA] cursor-pointer shrink-0"
                  title="Use my live GPS as Start"
                >
                  <LocateFixed className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-[#DC2626] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                  B
                </span>
                <select
                  aria-label="Destination"
                  value={
                    destinationPoint
                      ? quickPlaceOptions.find(
                          (o) =>
                            Math.abs(o.point.lat - destinationPoint.lat) < 1e-5 &&
                            Math.abs(o.point.lng - destinationPoint.lng) < 1e-5
                        )?.key ?? '__CUSTOM_DEST__'
                      : ''
                  }
                  onChange={(e) => {
                    const found = quickPlaceOptions.find((o) => o.key === e.target.value);
                    if (found) setDestinationPoint(found.point);
                  }}
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md font-medium outline-none"
                >
                  <option value="">Choose destination…</option>
                  {destinationPoint &&
                    !quickPlaceOptions.some(
                      (o) =>
                        Math.abs(o.point.lat - destinationPoint.lat) < 1e-5 &&
                        Math.abs(o.point.lng - destinationPoint.lng) < 1e-5
                    ) && <option value="__CUSTOM_DEST__">{destinationPoint.label}</option>}
                  <optgroup label="Campus Buildings">
                    {quickPlaceOptions
                      .filter((o) => o.group === 'Buildings')
                      .map((o) => (
                        <option key={o.key} value={o.key}>
                          {o.point.label}
                        </option>
                      ))}
                  </optgroup>
                  <optgroup label="Amenities & Food">
                    {quickPlaceOptions
                      .filter((o) => o.group === 'Facilities')
                      .map((o) => (
                        <option key={o.key} value={o.key}>
                          {o.point.label}
                        </option>
                      ))}
                  </optgroup>
                </select>
              </div>
            </div>
          )}

          <div className="flex-1 overflow-y-auto">
            {directionsOpen ? (
              <div className="p-4 space-y-3">
                {routeError && (
                  <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    {routeError}
                  </div>
                )}
                {routeLoading ? (
                  <div className="p-6 text-center text-xs text-[#64748B]">
                    Calculating shortest campus route…
                  </div>
                ) : activeRoute ? (
                  <>
                    <div className="rounded-lg border border-[#CBD5E1] bg-[#EDF2FA]/65 p-3.5 space-y-2.5">
                      <div className="flex items-baseline justify-between">
                        <div className="text-lg font-bold text-[#1D3563]">
                          {formatDuration(
                            liveNavActive
                              ? navSnapshot.remainingTimeSeconds
                              : activeRoute.total_duration_seconds
                          )}
                          <span className="text-sm font-semibold text-[#202938] ml-2">
                            (
                            {formatDistance(
                              liveNavActive
                                ? navSnapshot.remainingDistanceM
                                : activeRoute.total_distance_m
                            )}
                            )
                          </span>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-white border border-[#CBD5E1] text-[11px] font-semibold text-[#27447E]">
                          {isOriginCurrentGps ? 'Live GPS Ready' : 'Route Preview'}
                        </span>
                      </div>

                      {!liveNavActive ? (
                        isOriginCurrentGps ? (
                          <button
                            type="button"
                            onClick={() => void startLiveNavigation()}
                            className="w-full py-2.5 px-3 rounded-md bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <Navigation className="w-3.5 h-3.5" />
                            START LIVE NAVIGATION
                          </button>
                        ) : (
                          <div className="space-y-1.5">
                            <div className="text-[11px] text-[#475569]">
                              Showing route preview from <strong>{originPoint?.label}</strong>.
                              Real-time GPS navigation activates when Start (A) is your current location.
                            </div>
                            <button
                              type="button"
                              disabled={locatingGps}
                              onClick={handleUseGpsOrigin}
                              className="w-full py-2 px-3 rounded-md bg-[#27447E] hover:bg-[#1E3666] text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                            >
                              <LocateFixed className="w-3.5 h-3.5" />
                              {locatingGps
                                ? 'Locating your GPS…'
                                : 'Use My Live GPS to Start Navigation'}
                            </button>
                          </div>
                        )
                      ) : (
                        <div className="space-y-2">
                          <div className="h-2 w-full bg-slate-200 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#0F766E]"
                              style={{ width: `${Math.round(navSnapshot.progressPercent)}%` }}
                            />
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={togglePauseLiveNavigation}
                              className="flex-1 py-1.5 rounded bg-white border border-[#CBD5E1] text-xs font-bold text-[#0F766E] cursor-pointer"
                            >
                              {livePaused ? 'Resume' : 'Pause'}
                            </button>
                            <button
                              type="button"
                              onClick={stopLiveNavigation}
                              className="px-3 py-1.5 rounded bg-red-50 border border-red-200 text-xs font-bold text-red-700 cursor-pointer"
                            >
                              End
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0] bg-white">
                      {activeRoute.steps.map((step, idx) => (
                        <button
                          key={`${idx}-${step.instruction}`}
                          type="button"
                          onClick={() => setFocusedStepCoord({ lat: step.lat, lng: step.lng })}
                          className="w-full text-left px-3 py-2.5 hover:bg-[#F5F7FA] flex items-start gap-2.5 cursor-pointer"
                        >
                          <div className="mt-0.5 text-[#27447E]">
                            {renderManeuverIcon(step.maneuver, 'w-4 h-4')}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-medium text-[#202938]">
                              {step.instruction}
                            </div>
                            {step.distance_m > 0 && (
                              <div className="text-[11px] text-[#64748B]">
                                {formatDistance(step.distance_m)}
                              </div>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="p-5 text-center text-xs text-[#64748B]">
                    Select a destination above or click any building on the campus map.
                  </div>
                )}
              </div>
            ) : query.trim() ? (
              <div className="divide-y divide-[#E2E8F0]">
                {searchResults.length === 0 && !searching ? (
                  <div className="p-6 text-center text-xs text-[#64748B]">
                    No matching campus locations found for &ldquo;{query}&rdquo;.
                  </div>
                ) : (
                  searchResults.map((item) => (
                    <div
                      key={`${item.entity_type}-${item.id}`}
                      className="px-4 py-3 hover:bg-[#EDF2FA]/60 flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectSearchResult(item)}
                        className="text-left flex-1 min-w-0 cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-bold uppercase text-[#27447E]">
                            {item.entity_type}
                          </span>
                          {item.availability && item.availability !== 'UNKNOWN' && (
                            <AvailabilityBadge state={item.availability} />
                          )}
                        </div>
                        <div className="text-sm font-semibold text-[#202938] truncate">
                          {item.title}
                        </div>
                        <div className="text-xs text-[#64748B] truncate">{item.subtitle}</div>
                      </button>
                      {item.latitude !== null && item.longitude !== null && (
                        <button
                          type="button"
                          onClick={() =>
                            startNavigationTo({
                              label: item.title,
                              lat: item.latitude!,
                              lng: item.longitude!,
                              source: item.entity_type === 'FACILITY' ? 'FACILITY' : 'BUILDING',
                              entityId: item.building_id ?? item.id,
                            })
                          }
                          className="px-2.5 py-1.5 rounded bg-[#EDF2FA] text-[#27447E] hover:bg-[#27447E] hover:text-white text-xs font-semibold cursor-pointer"
                        >
                          Go
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            ) : selectedBuildingDetail ? (
              <div className="p-4 space-y-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-[#EDF2FA] text-[#27447E] text-xs font-semibold">
                        {selectedBuildingDetail.building.building_code}
                      </span>
                      <VerificationBadge status={selectedBuildingDetail.building.verification_status} />
                    </div>
                    <h2 className="text-base font-bold text-[#202938] mt-1.5">
                      {selectedBuildingDetail.building.building_name}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBuildingId(null);
                      setSearchParams({}, { replace: true });
                    }}
                    className="p-1.5 rounded border border-[#E2E8F0] text-[#64748B] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      startNavigationTo({
                        label: `${selectedBuildingDetail.building.building_name} (${selectedBuildingDetail.building.building_code})`,
                        lat: selectedBuildingDetail.building.latitude,
                        lng: selectedBuildingDetail.building.longitude,
                        source: 'BUILDING',
                        entityId: selectedBuildingDetail.building.building_id,
                      })
                    }
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-md bg-[#27447E] text-white text-xs font-semibold hover:bg-[#1E3666] cursor-pointer"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    Directions
                  </button>
                  {hasRvceInternalAccess ? (
                    <Link
                      to={`/buildings/${selectedBuildingDetail.building.building_id}`}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-md border border-[#27447E] text-[#27447E] text-xs font-semibold hover:bg-[#EDF2FA]"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      Indoor Floors
                    </Link>
                  ) : (
                    <Link
                      to="/buildings"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-md border border-[#CBD5E1] text-[#64748B] text-xs font-semibold hover:bg-[#F8FAFC]"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      RVCE Indoor
                    </Link>
                  )}
                </div>
              </div>
            ) : (
              <div className="divide-y divide-[#E2E8F0]">
                {filteredBuildings.map((b) => (
                  <div
                    key={b.building_id}
                    className="px-4 py-3 hover:bg-[#EDF2FA]/50 flex items-center gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectBuilding(b)}
                      className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="w-8 h-8 rounded bg-[#EDF2FA] text-[#27447E] flex items-center justify-center shrink-0">
                        <Building2 className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-[#202938] truncate">
                          {b.building_name}
                        </div>
                        <div className="text-xs text-[#64748B]">
                          {b.building_code} • {b.total_floors} Floors
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        startNavigationTo({
                          label: `${b.building_name} (${b.building_code})`,
                          lat: b.latitude,
                          lng: b.longitude,
                          source: 'BUILDING',
                          entityId: b.building_id,
                        })
                      }
                      className="p-2 rounded bg-[#EDF2FA] text-[#27447E] hover:bg-[#27447E] hover:text-white cursor-pointer"
                    >
                      <Navigation className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>

        {/* ==================== FULL-SCREEN INTERACTIVE MAP + GOOGLE MAPS MOBILE OVERLAYS ==================== */}
        <main
          data-fullscreen-map="true"
          className={`flex-1 relative ${
            liveNavActive ? 'fixed inset-0 z-[1100] lg:static lg:z-auto' : 'h-full'
          }`}
        >
          <CampusLeafletMap
            center={mapConfig?.center}
            tileUrl={mapConfig?.tile_layer.url}
            buildings={filteredBuildings}
            facilities={facilities}
            geometries={mapConfig?.geometries}
            selectedBuildingId={!directionsOpen ? selectedBuildingId : null}
            selectedFacilityId={!directionsOpen ? selectedFacilityId : null}
            activeRoute={directionsOpen ? activeRoute : null}
            originPoint={directionsOpen ? originPoint : null}
            destinationPoint={directionsOpen ? destinationPoint : null}
            pickingTarget={pickingTarget}
            focusedStepCoord={focusedStepCoord}
            liveNavCoord={liveNavCoord}
            liveHeadingDeg={navSnapshot.headingDeg}
            travelledCoordinates={navSnapshot.travelledCoordinates}
            remainingLegs={navSnapshot.remainingLegs}
            isNavigating={liveNavActive}
            followUser={followUser}
            onUserPanMap={() => setFollowUser(false)}
            onRecenterFollow={() => setFollowUser(true)}
            onSelectBuilding={handleSelectBuilding}
            onSelectFacility={handleSelectFacilityPin}
            onPickMapLocation={handlePickMapLocation}
            onCancelPicking={() => setPickingTarget(null)}
            onUserGpsLocated={(lat, lng) => {
              if (directionsOpen && isInsideRvceCampus(lat, lng)) {
                setOriginPoint({
                  label: 'Your Live GPS Location',
                  lat: Number(lat.toFixed(6)),
                  lng: Number(lng.toFixed(6)),
                  source: 'GPS',
                });
              }
            }}
            controlsTopOffsetClass={
              liveNavActive
                ? 'bottom-52 lg:bottom-8'
                : directionsOpen
                  ? 'bottom-64 lg:bottom-8'
                  : selectedBuildingDetail || selectedFacility
                    ? 'bottom-56 lg:bottom-8'
                    : 'bottom-20 lg:bottom-8'
            }
          />

          {/* ==================== TOP FLOATING HUD: ACTIVE NAVIGATION (ALL SCREENS) ==================== */}
          {liveNavActive && activeRoute && (
            <div className="absolute top-3 left-3 right-3 lg:left-1/2 lg:-translate-x-1/2 lg:w-[460px] z-[700]">
              <div
                className={`rounded-2xl text-white p-3.5 shadow-xl ${
                  navSnapshot.state === 'OFF_ROUTE' || navSnapshot.state === 'REROUTING'
                    ? 'bg-amber-700'
                    : navSnapshot.state === 'ARRIVED'
                      ? 'bg-emerald-700'
                      : 'bg-[#0F766E]'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                    {renderManeuverIcon(navSnapshot.currentManeuver, 'w-6 h-6 text-white')}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-emerald-200">
                      <span className="truncate">TO: {destinationPoint?.label}</span>
                      <span className="text-white text-xs font-extrabold shrink-0">
                        {navSnapshot.state === 'ARRIVED'
                          ? 'ARRIVED'
                          : `${navSnapshot.distanceToNextStepM} m`}
                      </span>
                    </div>
                    <div className="text-sm sm:text-base font-extrabold leading-snug mt-0.5">
                      {navSnapshot.state === 'OFF_ROUTE' || navSnapshot.state === 'REROUTING'
                        ? "You're off route. Recalculating…"
                        : navSnapshot.currentInstruction}
                    </div>
                    {navSnapshot.nextInstruction && navSnapshot.state === 'NAVIGATING' && (
                      <div className="text-[11px] text-emerald-100 mt-0.5 truncate">
                        Then: {navSnapshot.nextInstruction}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ==================== MOBILE FLOATING TOP BAR (EXPLORE OR ROUTE PREVIEW) ==================== */}
          {!liveNavActive && (
            <div className="lg:hidden absolute top-2.5 left-2.5 right-2.5 z-[650] space-y-2 pointer-events-none">
              {!directionsOpen ? (
                <>
                  <div className="flex items-center gap-2 pointer-events-auto">
                    <div className="relative flex-1 bg-white rounded-full shadow-md border border-[#E2E8F0]">
                      <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="search"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search RVCE buildings, Mingos..."
                        className="w-full pl-9 pr-8 py-2.5 text-xs bg-transparent rounded-full outline-none font-medium text-[#202938]"
                      />
                      {query && (
                        <button
                          type="button"
                          onClick={() => setQuery('')}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B]"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDirectionsOpen(true);
                        setOriginPoint((prev) => prev ?? DEFAULT_GATE_ORIGIN);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-full bg-[#27447E] text-white text-xs font-bold shadow-md shrink-0"
                    >
                      <Navigation className="w-3.5 h-3.5" />
                      Route
                    </button>
                  </div>

                  {/* Mobile Search Results Dropdown */}
                  {query.trim() && (
                    <div className="pointer-events-auto bg-white rounded-xl shadow-lg border border-[#E2E8F0] max-h-60 overflow-y-auto divide-y divide-[#E2E8F0]">
                      {searchResults.length === 0 && !searching ? (
                        <div className="p-4 text-center text-xs text-[#64748B]">
                          No matching campus locations found.
                        </div>
                      ) : (
                        searchResults.slice(0, 8).map((item) => (
                          <div
                            key={`m-${item.entity_type}-${item.id}`}
                            className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                          >
                            <button
                              type="button"
                              onClick={() => handleSelectSearchResult(item)}
                              className="text-left flex-1 min-w-0"
                            >
                              <div className="text-xs font-bold text-[#202938] truncate">
                                {item.title}
                              </div>
                              <div className="text-[11px] text-[#64748B] truncate">
                                {item.subtitle}
                              </div>
                            </button>
                            {item.latitude !== null && item.longitude !== null && (
                              <button
                                type="button"
                                onClick={() =>
                                  startNavigationTo({
                                    label: item.title,
                                    lat: item.latitude!,
                                    lng: item.longitude!,
                                    source: item.entity_type === 'FACILITY' ? 'FACILITY' : 'BUILDING',
                                    entityId: item.building_id ?? item.id,
                                  })
                                }
                                className="px-2.5 py-1 rounded-full bg-[#27447E] text-white text-[11px] font-bold shrink-0"
                              >
                                Go
                              </button>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </>
              ) : (
                /* Compact Mobile A -> B Route Planner Card */
                <div className="pointer-events-auto bg-white rounded-2xl shadow-lg border border-[#E2E8F0] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={closeDirections}
                      className="p-1.5 rounded-full bg-[#F1F5F9] text-[#202938]"
                      aria-label="Back to map"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                    <div className="inline-flex rounded-full bg-[#F1F5F9] p-0.5">
                      <button
                        type="button"
                        onClick={() => setTravelMode('WALKING')}
                        className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold ${
                          travelMode === 'WALKING' ? 'bg-[#0F766E] text-white' : 'text-[#64748B]'
                        }`}
                      >
                        <Footprints className="w-3.5 h-3.5" />
                        Walk
                      </button>
                      <button
                        type="button"
                        onClick={() => setTravelMode('VEHICLE')}
                        className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold ${
                          travelMode === 'VEHICLE' ? 'bg-[#27447E] text-white' : 'text-[#64748B]'
                        }`}
                      >
                        <Car className="w-3.5 h-3.5" />
                        Drive
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={swapEndpoints}
                      className="p-1.5 rounded-full bg-[#EDF2FA] text-[#27447E]"
                      aria-label="Swap start and destination"
                    >
                      <ArrowUpDown className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="w-5 h-5 rounded-full bg-[#15803D] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                      A
                    </span>
                    <select
                      aria-label="Start location"
                      value={
                        originPoint
                          ? quickPlaceOptions.find(
                              (o) =>
                                Math.abs(o.point.lat - originPoint.lat) < 1e-5 &&
                                Math.abs(o.point.lng - originPoint.lng) < 1e-5
                            )?.key ?? '__CUSTOM_ORIGIN__'
                          : ''
                      }
                      onChange={(e) => {
                        const found = quickPlaceOptions.find((o) => o.key === e.target.value);
                        if (found) setOriginPoint(found.point);
                      }}
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg font-medium outline-none"
                    >
                      <option value="">Select Start (A)…</option>
                      {originPoint &&
                        !quickPlaceOptions.some(
                          (o) =>
                            Math.abs(o.point.lat - originPoint.lat) < 1e-5 &&
                            Math.abs(o.point.lng - originPoint.lng) < 1e-5
                        ) && <option value="__CUSTOM_ORIGIN__">{originPoint.label}</option>}
                      {quickPlaceOptions.map((o) => (
                        <option key={`mo-${o.key}`} value={o.key}>
                          {o.point.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleUseGpsOrigin}
                      className="p-1.5 rounded-lg border border-[#CBD5E1] bg-[#EDF2FA] text-[#27447E] shrink-0"
                      title="Use My Live GPS"
                    >
                      <LocateFixed className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="w-5 h-5 rounded-full bg-[#DC2626] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                      B
                    </span>
                    <select
                      aria-label="Destination location"
                      value={
                        destinationPoint
                          ? quickPlaceOptions.find(
                              (o) =>
                                Math.abs(o.point.lat - destinationPoint.lat) < 1e-5 &&
                                Math.abs(o.point.lng - destinationPoint.lng) < 1e-5
                            )?.key ?? '__CUSTOM_DEST__'
                          : ''
                      }
                      onChange={(e) => {
                        const found = quickPlaceOptions.find((o) => o.key === e.target.value);
                        if (found) setDestinationPoint(found.point);
                      }}
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg font-medium outline-none"
                    >
                      <option value="">Choose Destination (B)…</option>
                      {destinationPoint &&
                        !quickPlaceOptions.some(
                          (o) =>
                            Math.abs(o.point.lat - destinationPoint.lat) < 1e-5 &&
                            Math.abs(o.point.lng - destinationPoint.lng) < 1e-5
                        ) && <option value="__CUSTOM_DEST__">{destinationPoint.label}</option>}
                      {quickPlaceOptions.map((o) => (
                        <option key={`md-${o.key}`} value={o.key}>
                          {o.point.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ==================== MOBILE FLOATING BOTTOM SHEET (EXPLORE BUILDING/FACILITY) ==================== */}
          {!directionsOpen && !liveNavActive && (selectedBuildingDetail || selectedFacility) && (
            <div className="lg:hidden absolute bottom-16 left-2.5 right-2.5 z-[650] bg-white rounded-2xl shadow-xl border border-[#E2E8F0] p-4 space-y-3">
              {selectedBuildingDetail ? (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="px-2 py-0.5 rounded bg-[#EDF2FA] text-[#27447E] text-[10px] font-bold">
                        {selectedBuildingDetail.building.building_code} •{' '}
                        {selectedBuildingDetail.building.total_floors} Floors
                      </span>
                      <h3 className="text-sm font-bold text-[#202938] mt-1 truncate">
                        {selectedBuildingDetail.building.building_name}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedBuildingId(null);
                        setSearchParams({}, { replace: true });
                      }}
                      className="p-1 rounded-full bg-[#F1F5F9] text-[#64748B]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        startNavigationTo({
                          label: `${selectedBuildingDetail.building.building_name} (${selectedBuildingDetail.building.building_code})`,
                          lat: selectedBuildingDetail.building.latitude,
                          lng: selectedBuildingDetail.building.longitude,
                          source: 'BUILDING',
                          entityId: selectedBuildingDetail.building.building_id,
                        })
                      }
                      className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#27447E] text-white text-xs font-bold"
                    >
                      <Navigation className="w-3.5 h-3.5" />
                      Directions
                    </button>
                    {hasRvceInternalAccess ? (
                      <Link
                        to={`/buildings/${selectedBuildingDetail.building.building_id}`}
                        className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-[#27447E] text-[#27447E] text-xs font-bold"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        Indoor Floors
                      </Link>
                    ) : (
                      <Link
                        to="/buildings"
                        className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-[#CBD5E1] text-[#64748B] text-xs font-semibold"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        RVCE Indoor
                      </Link>
                    )}
                  </div>
                </>
              ) : selectedFacility ? (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="px-2 py-0.5 rounded bg-[#EDF2FA] text-[#27447E] text-[10px] font-bold">
                        {selectedFacility.category.replace(/_/g, ' ')}
                      </span>
                      <h3 className="text-sm font-bold text-[#202938] mt-1">
                        {selectedFacility.facility_name}
                      </h3>
                      {selectedFacility.opening_hours && (
                        <div className="text-[11px] text-[#64748B] flex items-center gap-1 mt-0.5">
                          <Clock className="w-3 h-3" /> {selectedFacility.opening_hours}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedFacilityId(null)}
                      className="p-1 rounded-full bg-[#F1F5F9] text-[#64748B]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  {selectedFacility.latitude !== null && selectedFacility.longitude !== null && (
                    <button
                      type="button"
                      onClick={() =>
                        startNavigationTo({
                          label: selectedFacility.facility_name,
                          lat: selectedFacility.latitude!,
                          lng: selectedFacility.longitude!,
                          source: 'FACILITY',
                          entityId: selectedFacility.facility_id,
                        })
                      }
                      className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#27447E] text-white text-xs font-bold"
                    >
                      <Navigation className="w-3.5 h-3.5" />
                      Directions Here
                    </button>
                  )}
                </>
              ) : null}
            </div>
          )}

          {/* ==================== MOBILE BOTTOM CARD: ROUTE PREVIEW OR ACTIVE NAVIGATION ==================== */}
          {directionsOpen && (
            <div
              className={`lg:hidden absolute left-2.5 right-2.5 z-[700] bg-white rounded-2xl shadow-xl border border-[#E2E8F0] p-3.5 space-y-2.5 ${
                liveNavActive ? 'bottom-4' : 'bottom-16'
              }`}
            >
              {routeError && (
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                  {routeError}
                </div>
              )}

              {routeLoading ? (
                <div className="py-3 text-center text-xs text-[#64748B] font-medium">
                  Computing shortest campus route…
                </div>
              ) : activeRoute ? (
                <>
                  {/* Top Metric Row */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-baseline gap-2">
                      <span className="text-xl font-extrabold text-[#1D3563]">
                        {formatDuration(
                          liveNavActive
                            ? navSnapshot.remainingTimeSeconds
                            : activeRoute.total_duration_seconds
                        )}
                      </span>
                      <span className="text-sm font-bold text-[#475569]">
                        {formatDistance(
                          liveNavActive
                            ? navSnapshot.remainingDistanceM
                            : activeRoute.total_distance_m
                        )}
                      </span>
                      {liveNavActive && (
                        <span className="text-[11px] font-bold text-[#0F766E]">
                          • ETA {navSnapshot.etaFormatted}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setStepsExpanded((s) => !s)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F1F5F9] text-[11px] font-bold text-[#27447E]"
                    >
                      Steps ({activeRoute.steps.length})
                      {stepsExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronUp className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>

                  {/* Active Navigation Compact Metrics + Progress Bar + Controls */}
                  {liveNavActive ? (
                    <div className="space-y-2">
                      <div className="grid grid-cols-3 gap-1.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl py-1.5 px-2 text-center">
                        <div>
                          <div className="text-[9px] font-bold text-[#64748B]">ROUTE</div>
                          <div className="text-xs font-extrabold text-[#0F172A]">
                            {navSnapshot.totalRouteDistanceM} m
                          </div>
                        </div>
                        <div>
                          <div className="text-[9px] font-bold text-[#0F766E]">WALKED</div>
                          <div className="text-xs font-extrabold text-[#0F766E]">
                            {navSnapshot.travelledDistanceM} m
                          </div>
                        </div>
                        <div>
                          <div className="text-[9px] font-bold text-[#1D4ED8]">LEFT</div>
                          <div className="text-xs font-extrabold text-[#1D4ED8]">
                            {navSnapshot.remainingDistanceM} m
                          </div>
                        </div>
                      </div>

                      <div className="h-2 w-full bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#0F766E] transition-all duration-300"
                          style={{ width: `${Math.round(navSnapshot.progressPercent)}%` }}
                        />
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={togglePauseLiveNavigation}
                          className="flex-1 py-2 rounded-xl bg-[#FEF3C7] text-[#B45309] text-xs font-extrabold"
                        >
                          {livePaused ? 'Resume GPS' : 'Pause'}
                        </button>
                        <button
                          type="button"
                          onClick={stopLiveNavigation}
                          className="px-5 py-2 rounded-xl bg-red-600 text-white text-xs font-extrabold"
                        >
                          End
                        </button>
                      </div>
                    </div>
                  ) : isOriginCurrentGps ? (
                    /* Origin IS Current Live GPS -> Show Google Maps START NAVIGATION Button! */
                    <button
                      type="button"
                      onClick={() => void startLiveNavigation()}
                      className="w-full py-2.5 rounded-xl bg-[#0F766E] text-white text-sm font-extrabold flex items-center justify-center gap-2 shadow-sm"
                    >
                      <Navigation className="w-4 h-4" />
                      START NAVIGATION
                    </button>
                  ) : (
                    /* Origin is NOT Current GPS -> Route Preview Only + 1-Tap Switch to My GPS! */
                    <div className="space-y-2">
                      <div className="text-[11px] text-[#475569] leading-snug">
                        <strong>Route Preview</strong> (Start: {originPoint?.label}). Live
                        turn-by-turn GPS activates when starting from your current location.
                      </div>
                      <button
                        type="button"
                        disabled={locatingGps}
                        onClick={handleUseGpsOrigin}
                        className="w-full py-2.5 rounded-xl bg-[#27447E] text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-60"
                      >
                        <LocateFixed className="w-4 h-4" />
                        {locatingGps
                          ? 'Getting Your Live GPS…'
                          : 'Use My Live GPS to Start Navigation'}
                      </button>
                    </div>
                  )}

                  {/* Collapsible Step-by-Step Directions List */}
                  {stepsExpanded && (
                    <div className="max-h-40 overflow-y-auto border-t border-[#E2E8F0] pt-2 divide-y divide-[#F1F5F9]">
                      {activeRoute.steps.map((step, idx) => (
                        <button
                          key={`ms-${idx}`}
                          type="button"
                          onClick={() => {
                            setFollowUser(false);
                            setFocusedStepCoord({ lat: step.lat, lng: step.lng });
                            setStepsExpanded(false);
                          }}
                          className="w-full text-left py-2 flex items-center gap-2.5"
                        >
                          <span className="text-[#27447E] shrink-0">
                            {renderManeuverIcon(step.maneuver, 'w-4 h-4')}
                          </span>
                          <span className="text-xs font-medium text-[#202938] flex-1 truncate">
                            {step.instruction}
                          </span>
                          {step.distance_m > 0 && (
                            <span className="text-[11px] text-[#64748B] shrink-0">
                              {formatDistance(step.distance_m)}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="text-xs text-[#64748B] text-center py-1">
                  Pick a Destination (B) above or tap any building on the map.
                </div>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
