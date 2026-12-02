import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertTriangle,
  Compass,
  LocateFixed,
  Minus,
  MousePointerClick,
  Navigation,
  Plus,
} from 'lucide-react';
import { smoothHeadingDegrees } from '../services/liveNavigationEngine';
import type {
  Building,
  CampusRouteResponse,
  FacilityItem,
  GeoGeometry,
  NavigationPoint,
  RouteLeg,
} from '../types/campus';

const DEFAULT_RVCE_LAT = 12.92355;
const DEFAULT_RVCE_LNG = 77.49985;
const DEFAULT_ZOOM = 17;
const DEFAULT_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

interface CampusLeafletMapProps {
  center?: { lat: number; lng: number; zoom: number };
  tileUrl?: string;
  attribution?: string;
  buildings: Building[];
  facilities?: FacilityItem[];
  geometries?: GeoGeometry[];
  selectedBuildingId?: number | null;
  selectedFacilityId?: number | null;
  activeRoute?: CampusRouteResponse | null;
  originPoint?: NavigationPoint | null;
  destinationPoint?: NavigationPoint | null;
  pickingTarget?: 'ORIGIN' | 'DESTINATION' | null;
  focusedStepCoord?: { lat: number; lng: number } | null;
  liveNavCoord?: { lat: number; lng: number } | null;
  liveHeadingDeg?: number | null;
  travelledCoordinates?: Array<[number, number]>;
  remainingLegs?: RouteLeg[];
  isNavigating?: boolean;
  followUser?: boolean;
  onUserPanMap?: () => void;
  onRecenterFollow?: () => void;
  onSelectBuilding?: (building: Building) => void;
  onSelectFacility?: (facility: FacilityItem) => void;
  onPickMapLocation?: (
    lat: number,
    lng: number,
    target: 'ORIGIN' | 'DESTINATION'
  ) => void;
  onCancelPicking?: () => void;
  onUserGpsLocated?: (lat: number, lng: number) => void;
  previewMode?: boolean;
  controlsTopOffsetClass?: string;
  className?: string;
}

function createPinIcon(selected: boolean, kind: 'BUILDING' | 'FACILITY'): L.DivIcon {
  const fill = selected ? '#D97706' : kind === 'BUILDING' ? '#8C1D40' : '#0F766E';
  const size = selected ? 30 : 20;
  const ring = selected
    ? `<circle cx="18" cy="18" r="16" fill="none" stroke="#DC2626" stroke-width="2" stroke-opacity="0.35"/>`
    : '';
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 36 36">
      ${ring}
      <path d="M18 4C11.9 4 7 8.9 7 15c0 8.2 11 17 11 17s11-8.8 11-17c0-6.1-4.9-11-11-11z"
            fill="${fill}" stroke="#FFFFFF" stroke-width="2.2"/>
      <circle cx="18" cy="15" r="4.2" fill="#FFFFFF"/>
    </svg>
  `;
  return L.divIcon({
    html: svg,
    className: 'rvce-custom-pin',
    iconSize: [size, size],
    iconAnchor: [size / 2, size - 2],
    popupAnchor: [0, -size + 6],
  });
}

function createEndpointIcon(kind: 'ORIGIN' | 'DESTINATION'): L.DivIcon {
  const bg = kind === 'ORIGIN' ? '#15803D' : '#DC2626';
  const badge = kind === 'ORIGIN' ? 'A' : 'B';
  const html = `
    <div style="
      width: 28px;
      height: 28px;
      border-radius: 9999px;
      background: ${bg};
      color: #FFFFFF;
      border: 2.5px solid #FFFFFF;
      box-shadow: 0 2px 6px rgba(15, 23, 42, 0.35);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
      font-weight: 800;
      font-family: Inter, system-ui, sans-serif;
    ">${badge}</div>
  `;
  return L.divIcon({
    html,
    className: 'rvce-endpoint-pin',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

/**
 * Created ONCE per navigation session — rotated purely via GPU CSS transform on the inner
 * `.rvce-arrow-rotator` element (zero DOM recreation, zero React re-renders, zero flicker!).
 */
function createStaticCompassArrowIcon(): L.DivIcon {
  const html = `
    <div class="rvce-arrow-rotator" style="
      width: 64px;
      height: 64px;
      display: flex;
      align-items: center;
      justify-content: center;
      transform: rotate(0deg);
      will-change: transform;
      pointer-events: none;
    ">
      <svg width="64" height="64" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="rvceConeGrad" cx="50%" cy="62%" r="50%">
            <stop offset="0%" stop-color="#2563EB" stop-opacity="0.46"/>
            <stop offset="100%" stop-color="#2563EB" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <path d="M32 32 L14 6 A28 28 0 0 1 50 6 Z" fill="url(#rvceConeGrad)"/>
        <circle cx="32" cy="32" r="14" fill="rgba(37, 99, 235, 0.22)"/>
        <circle cx="32" cy="32" r="10.5" fill="#2563EB" stroke="#FFFFFF" stroke-width="2.5"/>
        <path d="M32 23.5 L36.8 35.5 L32 33.2 L27.2 35.5 Z" fill="#FFFFFF"/>
      </svg>
    </div>
  `;
  return L.divIcon({
    html,
    className: 'rvce-gmaps-nav-arrow',
    iconSize: [64, 64],
    iconAnchor: [32, 32],
  });
}

export function CampusLeafletMap({
  center,
  tileUrl = DEFAULT_TILE_URL,
  buildings,
  facilities = [],
  geometries = [],
  selectedBuildingId = null,
  selectedFacilityId = null,
  activeRoute = null,
  originPoint = null,
  destinationPoint = null,
  pickingTarget = null,
  focusedStepCoord = null,
  liveNavCoord = null,
  liveHeadingDeg = null,
  travelledCoordinates = [],
  remainingLegs = [],
  isNavigating = false,
  followUser = true,
  onUserPanMap,
  onRecenterFollow,
  onSelectBuilding,
  onSelectFacility,
  onPickMapLocation,
  onCancelPicking,
  onUserGpsLocated,
  previewMode = false,
  controlsTopOffsetClass = 'top-3',
  className = 'h-full w-full',
}: CampusLeafletMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rotateWrapperRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const geoLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const userLocationMarkerRef = useRef<L.Marker | L.CircleMarker | null>(null);
  const syncedCenterRef = useRef<boolean>(false);
  const lastFittedRouteKeyRef = useRef<string | null>(null);
  const smoothHeadingRef = useRef<number | null>(null);

  // Smooth two-finger map rotation state (stored in ref for 60fps DOM updates + state for compass needle)
  const mapBearingRef = useRef<number>(0);
  const [mapBearingDeg, setMapBearingDeg] = useState<number>(0);

  const pickingTargetRef = useRef(pickingTarget);
  pickingTargetRef.current = pickingTarget;
  const onPickMapLocationRef = useRef(onPickMapLocation);
  onPickMapLocationRef.current = onPickMapLocation;
  const isNavigatingRef = useRef(isNavigating);
  isNavigatingRef.current = isNavigating;
  const followUserRef = useRef(followUser);
  followUserRef.current = followUser;
  const onUserPanMapRef = useRef(onUserPanMap);
  onUserPanMapRef.current = onUserPanMap;

  const [tileError, setTileError] = useState(false);
  const [geoNotice, setGeoNotice] = useState<string | null>(null);

  const initLat = center?.lat ?? DEFAULT_RVCE_LAT;
  const initLng = center?.lng ?? DEFAULT_RVCE_LNG;
  const initZoom = center?.zoom ?? DEFAULT_ZOOM;

  const applyMapBearingDom = (deg: number) => {
    const normalized = ((deg % 360) + 360) % 360;
    mapBearingRef.current = normalized;
    const wrapper = rotateWrapperRef.current;
    if (wrapper) {
      wrapper.style.transform = `rotate(${normalized.toFixed(1)}deg)`;
      wrapper.style.setProperty('--map-bearing', `${normalized.toFixed(1)}deg`);
    }
  };

  // Helper to rotate the existing SVG compass arrow directly on the GPU without touching React state
  const applyArrowRotationDom = (deg: number) => {
    const marker = userLocationMarkerRef.current;
    if (!marker || !(marker instanceof L.Marker)) return;
    const rootEl = marker.getElement();
    const rotator = rootEl?.querySelector('.rvce-arrow-rotator') as HTMLElement | null;
    if (rotator) {
      rotator.style.transform = `rotate(${deg.toFixed(1)}deg)`;
    }
  };

  // Initialize Leaflet map instance ONCE with smooth fractional pinch-zoom + two-finger twist rotation
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [initLat, initLng],
      zoom: initZoom,
      minZoom: 14,
      maxZoom: 20,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 90,
      touchZoom: !previewMode,
      doubleClickZoom: !previewMode,
      dragging: !previewMode,
      bounceAtZoomLimits: false,
      inertia: true,
      inertiaDeceleration: 2400,
      zoomControl: false,
      attributionControl: false,
      scrollWheelZoom: !previewMode,
    });

    const tiles = L.tileLayer(tileUrl, {
      maxZoom: 20,
      crossOrigin: true,
    });

    let errorCount = 0;
    tiles.on('tileerror', () => {
      errorCount += 1;
      if (errorCount >= 4) setTileError(true);
    });
    tiles.on('tileload', () => setTileError(false));
    tiles.addTo(map);

    geoLayerRef.current = L.layerGroup().addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);
    markersLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    // Pause auto-follow cleanly whenever the user manually drags the map
    map.on('dragstart', () => {
      if (isNavigatingRef.current && followUserRef.current) {
        onUserPanMapRef.current?.();
      }
    });

    if (!previewMode) {
      map.on('click', (ev: L.LeafletMouseEvent) => {
        const lat = Number(ev.latlng.lat.toFixed(6));
        const lng = Number(ev.latlng.lng.toFixed(6));

        if (pickingTargetRef.current && onPickMapLocationRef.current) {
          onPickMapLocationRef.current(lat, lng, pickingTargetRef.current);
          return;
        }
        if (isNavigatingRef.current || !onPickMapLocationRef.current) return;

        const popupContainer = document.createElement('div');
        popupContainer.style.fontFamily = 'Inter, system-ui, sans-serif';
        popupContainer.style.minWidth = '175px';
        popupContainer.innerHTML = `
          <div style="font-size:11px;font-weight:600;color:#64748B;margin-bottom:6px;">
            Selected Campus Spot
          </div>
          <div style="display:flex;flex-direction:column;gap:5px;">
            <button type="button" data-nav-action="ORIGIN" style="
              padding:6px 10px;border-radius:6px;border:1px solid #CBD5E1;
              background:#F8FAFC;color:#202938;font-size:12px;font-weight:600;
              cursor:pointer;text-align:left;
            ">Set as Start (A)</button>
            <button type="button" data-nav-action="DESTINATION" style="
              padding:6px 10px;border-radius:6px;border:none;
              background:#27447E;color:#FFFFFF;font-size:12px;font-weight:600;
              cursor:pointer;text-align:left;
            ">Navigate Here (B)</button>
          </div>
        `;

        const popup = L.popup({ closeButton: true, offset: [0, -4] })
          .setLatLng(ev.latlng)
          .setContent(popupContainer)
          .openOn(map);

        popupContainer.querySelectorAll('button[data-nav-action]').forEach((btn) => {
          btn.addEventListener('click', (clickEv) => {
            clickEv.stopPropagation();
            const role = (btn as HTMLButtonElement).dataset.navAction as 'ORIGIN' | 'DESTINATION';
            map.closePopup(popup);
            onPickMapLocationRef.current?.(lat, lng, role);
          });
        });
      });
    }

    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 150);
    const onResize = () => map.invalidateSize();
    window.addEventListener('resize', onResize);

    return () => {
      window.clearTimeout(resizeTimer);
      window.removeEventListener('resize', onResize);
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Direct-DOM 60fps Phone Compass Rotation during active navigation (ZERO React re-renders, ZERO flicker!)
  useEffect(() => {
    if (!isNavigating) return;

    let rafId: number | null = null;
    let pendingRaw: number | null = null;

    const flushFrame = () => {
      rafId = null;
      if (pendingRaw === null) return;
      const smoothed = smoothHeadingDegrees(smoothHeadingRef.current, pendingRaw, 0.25);
      smoothHeadingRef.current = smoothed;
      applyArrowRotationDom(smoothed);
    };

    const handleOrientation = (ev: DeviceOrientationEvent) => {
      const webkitHeading = (ev as DeviceOrientationEvent & { webkitCompassHeading?: number })
        .webkitCompassHeading;
      let raw: number | null = null;
      if (typeof webkitHeading === 'number' && !Number.isNaN(webkitHeading)) {
        raw = webkitHeading;
      } else if (typeof ev.alpha === 'number' && !Number.isNaN(ev.alpha)) {
        raw = (360 - ev.alpha) % 360;
      }
      if (raw !== null) {
        pendingRaw = raw;
        if (rafId === null) {
          rafId = window.requestAnimationFrame(flushFrame);
        }
      }
    };

    window.addEventListener('deviceorientationabsolute', handleOrientation as EventListener, true);
    window.addEventListener('deviceorientation', handleOrientation as EventListener, true);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('deviceorientationabsolute', handleOrientation as EventListener, true);
      window.removeEventListener('deviceorientation', handleOrientation as EventListener, true);
    };
  }, [isNavigating]);

  // Apply GPS course heading when magnetometer isn't active
  useEffect(() => {
    if (typeof liveHeadingDeg === 'number' && !Number.isNaN(liveHeadingDeg)) {
      const smoothed = smoothHeadingDegrees(smoothHeadingRef.current, liveHeadingDeg, 0.35);
      smoothHeadingRef.current = smoothed;
      applyArrowRotationDom(smoothed);
    }
  }, [liveHeadingDeg]);

  // Update map cursor when picking a point on the map
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.style.cursor = pickingTarget ? 'crosshair' : '';
  }, [pickingTarget]);

  // Sync map view once when backend campus center loads
  useEffect(() => {
    if (
      center &&
      mapRef.current &&
      !syncedCenterRef.current &&
      !selectedBuildingId &&
      !selectedFacilityId &&
      !activeRoute
    ) {
      syncedCenterRef.current = true;
      mapRef.current.setView([center.lat, center.lng], center.zoom);
    }
  }, [center, selectedBuildingId, selectedFacilityId, activeRoute]);

  // Fly to a specific turn-by-turn step when tapped
  useEffect(() => {
    if (focusedStepCoord && mapRef.current) {
      mapRef.current.flyTo([focusedStepCoord.lat, focusedStepCoord.lng], 19, { duration: 0.4 });
    }
  }, [focusedStepCoord]);

  // Smoothly move the live GPS arrow marker ONLY when GPS coordinates actually update
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!liveNavCoord) {
      if (userLocationMarkerRef.current) {
        userLocationMarkerRef.current.remove();
        userLocationMarkerRef.current = null;
      }
      return;
    }

    if (!userLocationMarkerRef.current || !(userLocationMarkerRef.current instanceof L.Marker)) {
      if (userLocationMarkerRef.current) userLocationMarkerRef.current.remove();
      userLocationMarkerRef.current = L.marker([liveNavCoord.lat, liveNavCoord.lng], {
        icon: createStaticCompassArrowIcon(),
        zIndexOffset: 1500,
        interactive: false,
      }).addTo(map);
      if (smoothHeadingRef.current !== null) {
        applyArrowRotationDom(smoothHeadingRef.current);
      }
    } else {
      userLocationMarkerRef.current.setLatLng([liveNavCoord.lat, liveNavCoord.lng]);
    }

    if (followUser) {
      map.panTo([liveNavCoord.lat, liveNavCoord.lng], { animate: true, duration: 0.45 });
    }
  }, [liveNavCoord, followUser]);

  // Render verified GeoJSON campus perimeter & clickable building footprints
  useEffect(() => {
    const geoGroup = geoLayerRef.current;
    if (!geoGroup) return;
    geoGroup.clearLayers();

    const buildingById = new Map<number, Building>();
    for (const b of buildings) buildingById.set(b.building_id, b);

    for (const item of geometries) {
      if (!item.geometry) continue;
      const isCampus = item.entity_type === 'CAMPUS_BOUNDARY';
      const matchedBuilding =
        item.entity_type === 'BUILDING_FOOTPRINT' ? buildingById.get(item.mysql_id) : undefined;
      if (!isCampus && buildings.length > 0 && !matchedBuilding) continue;

      const isSelectedFootprint =
        item.entity_type === 'BUILDING_FOOTPRINT' && item.mysql_id === selectedBuildingId;

      try {
        const layer = L.geoJSON(
          {
            type: 'Feature',
            properties: { name: item.name },
            geometry: item.geometry,
          } as never,
          {
            interactive: !isCampus && Boolean(matchedBuilding) && !isNavigating,
            style: () =>
              isCampus
                ? {
                    color: '#27447E',
                    weight: 2,
                    dashArray: '6 5',
                    fillColor: '#EDF2FA',
                    fillOpacity: 0.03,
                  }
                : {
                    color: isSelectedFootprint ? '#1D3563' : '#27447E',
                    weight: isSelectedFootprint ? 2.5 : 1.25,
                    fillColor: isSelectedFootprint ? '#27447E' : '#3B5998',
                    fillOpacity: isSelectedFootprint ? 0.28 : 0.08,
                  },
          }
        );

        if (matchedBuilding && !isNavigating) {
          layer.on('click', (ev: L.LeafletEvent) => {
            L.DomEvent.stopPropagation(ev);
            onSelectBuilding?.(matchedBuilding);
          });
        }
        layer.addTo(geoGroup);
      } catch {
        // Ignore malformed geometry
      }
    }
  }, [geometries, buildings, selectedBuildingId, isNavigating, onSelectBuilding]);

  // Render Active Campus Navigation Route (Grey Walked Trail + Vivid Blue Remaining Route + A/B Pins)
  useEffect(() => {
    const rLayer = routeLayerRef.current;
    const map = mapRef.current;
    if (!rLayer || !map) return;

    rLayer.clearLayers();
    const boundsPoints: L.LatLngExpression[] = [];

    if (isNavigating && travelledCoordinates && travelledCoordinates.length >= 2) {
      L.polyline(travelledCoordinates, {
        color: '#94A3B8',
        weight: 6,
        opacity: 0.8,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      }).addTo(rLayer);
    }

    const legsToDraw =
      isNavigating && remainingLegs && remainingLegs.length > 0
        ? remainingLegs
        : activeRoute?.legs || [];

    if (activeRoute && legsToDraw.length > 0) {
      for (const leg of legsToDraw) {
        if (!leg.coordinates || leg.coordinates.length < 2) continue;
        for (const pt of leg.coordinates) boundsPoints.push([pt[0], pt[1]]);

        if (leg.leg_type === 'DRIVE') {
          L.polyline(leg.coordinates, {
            color: '#FFFFFF',
            weight: 9,
            opacity: 0.95,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }).addTo(rLayer);
          L.polyline(leg.coordinates, {
            color: '#1D4ED8',
            weight: 5.5,
            opacity: 0.96,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }).addTo(rLayer);
        } else if (leg.leg_type === 'WALK') {
          L.polyline(leg.coordinates, {
            color: '#FFFFFF',
            weight: 8.5,
            opacity: 0.94,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }).addTo(rLayer);
          L.polyline(leg.coordinates, {
            color: '#0284C7',
            weight: 5.2,
            opacity: 0.98,
            dashArray: '8 9',
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }).addTo(rLayer);
        } else {
          L.polyline(leg.coordinates, {
            color: '#475569',
            weight: 3.5,
            opacity: 0.85,
            dashArray: '3 7',
            lineCap: 'round',
            interactive: false,
          }).addTo(rLayer);
        }
      }
    }

    if (originPoint && !isNavigating) {
      L.marker([originPoint.lat, originPoint.lng], {
        icon: createEndpointIcon('ORIGIN'),
        zIndexOffset: 1100,
      }).addTo(rLayer);
      boundsPoints.push([originPoint.lat, originPoint.lng]);
    }

    if (destinationPoint) {
      L.marker([destinationPoint.lat, destinationPoint.lng], {
        icon: createEndpointIcon('DESTINATION'),
        zIndexOffset: 1120,
      }).addTo(rLayer);
      boundsPoints.push([destinationPoint.lat, destinationPoint.lng]);
    }

    const routeKey = activeRoute
      ? `${activeRoute.from.lat},${activeRoute.from.lng}-${activeRoute.to.lat},${activeRoute.to.lng}-${activeRoute.mode}`
      : null;

    if (activeRoute && !isNavigating && boundsPoints.length >= 2 && routeKey !== lastFittedRouteKeyRef.current) {
      lastFittedRouteKeyRef.current = routeKey;
      map.fitBounds(L.latLngBounds(boundsPoints), {
        paddingTopLeft: [36, 140],
        paddingBottomRight: [36, 180],
        maxZoom: 18,
      });
    }
    if (!activeRoute) {
      lastFittedRouteKeyRef.current = null;
    }
  }, [activeRoute, originPoint, destinationPoint, isNavigating, travelledCoordinates, remainingLegs]);

  // Render Building & Outdoor Facility Markers (hidden during active navigation for clean Google Maps look)
  useEffect(() => {
    const layer = markersLayerRef.current;
    const map = mapRef.current;
    if (!layer || !map) return;

    layer.clearLayers();
    if (isNavigating) return;

    for (const bldg of buildings) {
      const isSelected = bldg.building_id === selectedBuildingId;
      const marker = L.marker([bldg.latitude, bldg.longitude], {
        icon: createPinIcon(isSelected, 'BUILDING'),
        zIndexOffset: isSelected ? 900 : 100,
      });
      marker.bindTooltip(`${bldg.building_name} (${bldg.building_code})`, {
        direction: 'top',
        offset: [0, -20],
        className: 'rvce-map-tooltip',
      });
      marker.on('click', () => onSelectBuilding?.(bldg));
      marker.addTo(layer);

      if (isSelected && !activeRoute) {
        map.flyTo([bldg.latitude, bldg.longitude], Math.max(map.getZoom(), 18), { duration: 0.45 });
      }
    }

    for (const fac of facilities) {
      if (fac.latitude === null || fac.longitude === null) continue;
      if (fac.building_id && fac.facility_id !== selectedFacilityId) continue;

      const isSelected = fac.facility_id === selectedFacilityId;
      const marker = L.marker([fac.latitude, fac.longitude], {
        icon: createPinIcon(isSelected, 'FACILITY'),
        zIndexOffset: isSelected ? 850 : 50,
      });
      marker.bindTooltip(fac.facility_name, {
        direction: 'top',
        offset: [0, -20],
        className: 'rvce-map-tooltip',
      });
      marker.on('click', () => onSelectFacility?.(fac));
      marker.addTo(layer);

      if (isSelected && !activeRoute) {
        map.flyTo([fac.latitude, fac.longitude], Math.max(map.getZoom(), 18), { duration: 0.45 });
      }
    }
  }, [
    buildings,
    facilities,
    selectedBuildingId,
    selectedFacilityId,
    activeRoute,
    isNavigating,
    onSelectBuilding,
    onSelectFacility,
  ]);

  // Two-finger smooth twist-to-rotate gesture (works simultaneously with Leaflet's native pinch-to-zoom!)
  useEffect(() => {
    if (previewMode) return;
    const el = rotateWrapperRef.current;
    if (!el) return;

    let startAngle = 0;
    let startBearing = 0;
    let isRotating = false;
    let twistAccumulated = 0;

    const getTouchAngle = (t1: Touch, t2: Touch) =>
      (Math.atan2(t2.clientY - t1.clientY, t2.clientX - t1.clientX) * 180) / Math.PI;

    const onTouchStart = (ev: TouchEvent) => {
      if (ev.touches.length === 2) {
        startAngle = getTouchAngle(ev.touches[0], ev.touches[1]);
        startBearing = mapBearingRef.current;
        isRotating = true;
        twistAccumulated = 0;
      }
    };

    const onTouchMove = (ev: TouchEvent) => {
      if (!isRotating || ev.touches.length !== 2) return;
      const curAngle = getTouchAngle(ev.touches[0], ev.touches[1]);
      let delta = curAngle - startAngle;
      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;
      twistAccumulated = Math.max(twistAccumulated, Math.abs(delta));
      // Small 6-degree deadzone so pure pinch-to-zoom doesn't accidentally jitter rotation
      if (twistAccumulated >= 6) {
        applyMapBearingDom(startBearing + delta);
      }
    };

    const onTouchEnd = (ev: TouchEvent) => {
      if (isRotating && ev.touches.length < 2) {
        isRotating = false;
        setMapBearingDeg(Math.round(mapBearingRef.current));
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: true });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [previewMode]);

  const handleResetToCampus = () => {
    setGeoNotice(null);
    // If map is rotated, first snap bearing smoothly back to North (0°); if already North, fly to campus center
    if (Math.abs(mapBearingRef.current) > 2 && Math.abs(360 - mapBearingRef.current) > 2) {
      applyMapBearingDom(0);
      setMapBearingDeg(0);
      return;
    }
    applyMapBearingDom(0);
    setMapBearingDeg(0);
    mapRef.current?.flyTo([initLat, initLng], initZoom, { duration: 0.45 });
  };

  const handleZoomIn = () => {
    mapRef.current?.zoomIn(0.75, { animate: true });
  };

  const handleZoomOut = () => {
    mapRef.current?.zoomOut(0.75, { animate: true });
  };

  const handleLocateUser = () => {
    setGeoNotice(null);
    if (!navigator.geolocation) {
      setGeoNotice('Device location is not supported by this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        if (!mapRef.current) return;
        if (!isNavigating) {
          if (userLocationMarkerRef.current) userLocationMarkerRef.current.remove();
          userLocationMarkerRef.current = L.circleMarker([latitude, longitude], {
            radius: 8,
            color: '#FFFFFF',
            weight: 2.5,
            fillColor: '#8C1D40',
            fillOpacity: 1,
          }).addTo(mapRef.current);
        }
        mapRef.current.flyTo([latitude, longitude], 18, { duration: 0.5 });
        onUserGpsLocated?.(latitude, longitude);
      },
      () => {
        setGeoNotice('Location permission declined. Allow GPS in browser settings to locate yourself.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const isRotated = Math.abs(mapBearingDeg) > 2 && Math.abs(360 - mapBearingDeg) > 2;

  return (
    <div className={`relative overflow-hidden ${className}`}>
      {/* Oversized GPU-rotated map stage so 360° two-finger rotation never reveals empty corners */}
      <div
        ref={rotateWrapperRef}
        className="absolute inset-[-32%] z-0 origin-center will-change-transform"
        style={{ transition: isRotated ? 'none' : 'transform 0.25s ease-out' }}
      >
        <div ref={containerRef} className="h-full w-full" />
      </div>

      {/* Active Map Point-Picking Banner */}
      {pickingTarget && !previewMode && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[550] bg-[#1C1917] text-white px-4 py-2 rounded-full shadow-md text-xs font-semibold flex items-center gap-2">
          <MousePointerClick className="w-4 h-4 text-amber-300 shrink-0" />
          <span>
            Tap anywhere on map for {pickingTarget === 'ORIGIN' ? 'Start (A)' : 'Destination (B)'}
          </span>
          {onCancelPicking && (
            <button
              type="button"
              onClick={onCancelPicking}
              className="ml-1 px-2 py-0.5 rounded bg-white/15 hover:bg-white/25 text-[11px] cursor-pointer"
            >
              Cancel
            </button>
          )}
        </div>
      )}

      {/* Clean Minimal Floating Map Controls — Positioned at Bottom-Right */}
      {!previewMode && (
        <div className={`absolute ${controlsTopOffsetClass} right-3 z-[640] flex flex-col items-end gap-2`}>
          {isNavigating && !followUser && onRecenterFollow && (
            <button
              type="button"
              onClick={onRecenterFollow}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-full bg-[#0F766E] text-white text-xs font-bold shadow-lg active:scale-95 transition-transform cursor-pointer"
            >
              <Navigation className="w-3.5 h-3.5" />
              Re-center
            </button>
          )}
          <div className="flex flex-col rounded-full bg-[var(--rvce-surface)] border border-[var(--rvce-border)] shadow-lg overflow-hidden">
            <button
              type="button"
              onClick={handleZoomIn}
              className="w-10 h-10 text-[var(--rvce-primary)] hover:bg-[var(--rvce-primary-soft)] flex items-center justify-center active:scale-95 transition-colors cursor-pointer border-b border-[var(--rvce-border)]"
              title="Zoom in"
              aria-label="Zoom in"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleZoomOut}
              className="w-10 h-10 text-[var(--rvce-primary)] hover:bg-[var(--rvce-primary-soft)] flex items-center justify-center active:scale-95 transition-colors cursor-pointer"
              title="Zoom out"
              aria-label="Zoom out"
            >
              <Minus className="w-4 h-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={handleLocateUser}
            className="w-10 h-10 rounded-full bg-[var(--rvce-surface)] text-[var(--rvce-primary)] border border-[var(--rvce-border)] shadow-lg flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
            title="My Live GPS Location"
            aria-label="My Live GPS Location"
          >
            <LocateFixed className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={handleResetToCampus}
            className={`w-10 h-10 rounded-full border shadow-lg flex items-center justify-center active:scale-95 transition-transform cursor-pointer ${
              isRotated
                ? 'bg-[var(--rvce-primary)] text-white border-[var(--rvce-primary)]'
                : 'bg-[var(--rvce-surface)] text-[var(--rvce-primary)] border-[var(--rvce-border)]'
            }`}
            title={isRotated ? 'Reset map rotation to North Up' : 'Reset to RVCE Campus'}
            aria-label="Compass reset"
          >
            <Compass
              className="w-5 h-5 transition-transform"
              style={{ transform: `rotate(${-mapBearingDeg}deg)` }}
            />
          </button>
        </div>
      )}

      {/* Tile Provider Offline Notice */}
      {tileError && (
        <div className="absolute top-3 left-3 right-16 z-[500] bg-amber-50 border border-amber-200 rounded-md px-3 py-2 text-xs text-amber-900 flex items-center gap-2 shadow-sm">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>Map tiles temporarily unreachable. Campus routing remains available.</span>
        </div>
      )}

      {/* Geolocation Permission Notice */}
      {geoNotice && (
        <div className="absolute bottom-24 left-3 right-3 max-w-sm z-[550] bg-[var(--rvce-surface)] border border-[var(--rvce-border)] rounded-lg px-3.5 py-2.5 text-xs text-[var(--rvce-text)] shadow-md flex items-center justify-between gap-3">
          <span>{geoNotice}</span>
          <button
            type="button"
            onClick={() => setGeoNotice(null)}
            className="text-[var(--rvce-primary)] font-semibold shrink-0 cursor-pointer"
          >
            OK
          </button>
        </div>
      )}
    </div>
  );
}
