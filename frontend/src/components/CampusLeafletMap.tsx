import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import {
  AlertTriangle,
  Compass,
  LocateFixed,
  Minus,
  MousePointerClick,
  Navigation,
  Plus,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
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
const DEFAULT_ZOOM = 16.6;
const LIGHT_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const DARK_TILE_URL = 'https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png';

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

function buildRasterStyle(tileUrl: string): maplibregl.StyleSpecification {
  return {
    version: 8,
    sources: {
      'campus-tiles': {
        type: 'raster',
        tiles: [tileUrl],
        tileSize: 256,
        maxzoom: 19,
      },
    },
    layers: [
      {
        id: 'campus-tiles-layer',
        type: 'raster',
        source: 'campus-tiles',
        minzoom: 0,
        maxzoom: 22,
      },
    ],
  };
}

function createPinElement(selected: boolean, kind: 'BUILDING' | 'FACILITY', title: string): HTMLDivElement {
  const fill = selected ? '#D97706' : kind === 'BUILDING' ? '#8C1D40' : '#0F766E';
  const size = selected ? 32 : 22;
  const el = document.createElement('div');
  el.style.width = `${size}px`;
  el.style.height = `${size}px`;
  el.style.cursor = 'pointer';
  el.title = title;
  el.innerHTML = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 36 36">
      ${
        selected
          ? `<circle cx="18" cy="18" r="16" fill="none" stroke="#D97706" stroke-width="2.2" stroke-opacity="0.45"/>`
          : ''
      }
      <path d="M18 4C11.9 4 7 8.9 7 15c0 8.2 11 17 11 17s11-8.8 11-17c0-6.1-4.9-11-11-11z"
            fill="${fill}" stroke="#FFFFFF" stroke-width="2.2"/>
      <circle cx="18" cy="15" r="4.2" fill="#FFFFFF"/>
    </svg>
  `;
  return el;
}

function createEndpointElement(kind: 'ORIGIN' | 'DESTINATION'): HTMLDivElement {
  const bg = kind === 'ORIGIN' ? '#15803D' : '#DC2626';
  const badge = kind === 'ORIGIN' ? 'A' : 'B';
  const el = document.createElement('div');
  el.style.cssText = `
    width: 28px;
    height: 28px;
    border-radius: 9999px;
    background: ${bg};
    color: #FFFFFF;
    border: 2.5px solid #FFFFFF;
    box-shadow: 0 2px 8px rgba(15, 23, 42, 0.38);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 12px;
    font-weight: 800;
    font-family: Inter, system-ui, sans-serif;
    pointer-events: none;
  `;
  el.textContent = badge;
  return el;
}

function createNavArrowElement(): HTMLDivElement {
  const el = document.createElement('div');
  el.style.cssText = `
    width: 64px;
    height: 64px;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  `;
  el.innerHTML = `
    <svg width="64" height="64" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="rvceConeGrad" cx="50%" cy="62%" r="50%">
          <stop offset="0%" stop-color="#0F766E" stop-opacity="0.48"/>
          <stop offset="100%" stop-color="#0F766E" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <path d="M32 32 L14 6 A28 28 0 0 1 50 6 Z" fill="url(#rvceConeGrad)"/>
      <circle cx="32" cy="32" r="14" fill="rgba(15, 118, 110, 0.22)"/>
      <circle cx="32" cy="32" r="10.5" fill="#0F766E" stroke="#FFFFFF" stroke-width="2.5"/>
      <path d="M32 23.5 L36.8 35.5 L32 33.2 L27.2 35.5 Z" fill="#FFFFFF"/>
    </svg>
  `;
  return el;
}

function createUserDotElement(): HTMLDivElement {
  const el = document.createElement('div');
  el.style.cssText = `
    width: 18px;
    height: 18px;
    border-radius: 9999px;
    background: #8C1D40;
    border: 3px solid #FFFFFF;
    box-shadow: 0 0 0 6px rgba(140, 29, 64, 0.22);
    pointer-events: none;
  `;
  return el;
}

function toLngLat(coord: [number, number]): [number, number] {
  return [coord[1], coord[0]];
}

function emptyFeatureCollection(): GeoJSON.FeatureCollection {
  return { type: 'FeatureCollection', features: [] };
}

function shortestAngularDelta(fromDeg: number, toDeg: number): number {
  return ((toDeg - fromDeg + 540) % 360) - 180;
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dp = ((lat2 - lat1) * Math.PI) / 180;
  const dl = ((lng2 - lng1) * Math.PI) / 180;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function computeBearingDegrees(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dl = ((lng2 - lng1) * Math.PI) / 180;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function CampusLeafletMap({
  center,
  tileUrl,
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
  controlsTopOffsetClass = 'bottom-20 lg:bottom-8',
  className = 'h-full w-full',
}: CampusLeafletMapProps) {
  const { theme } = useTheme();
  const resolvedTileUrl = theme === 'dark' ? DARK_TILE_URL : tileUrl || LIGHT_TILE_URL;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleLoadedRef = useRef<boolean>(false);

  const entityMarkersRef = useRef<maplibregl.Marker[]>([]);
  const endpointMarkersRef = useRef<maplibregl.Marker[]>([]);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const userMarkerIsArrowRef = useRef<boolean>(false);
  const clickPopupRef = useRef<maplibregl.Popup | null>(null);

  const syncedCenterRef = useRef<boolean>(false);
  const lastFittedRouteKeyRef = useRef<string | null>(null);

  // Rock-solid heading fusion state (GPS movement priority + Absolute True-North Compass fallback)
  const smoothHeadingRef = useRef<number | null>(null);
  const lastMovementAnchorRef = useRef<{ lat: number; lng: number } | null>(null);
  const lastGpsHeadingTimeRef = useRef<number>(0);

  const [mapBearingDeg, setMapBearingDeg] = useState<number>(0);
  const [tileError, setTileError] = useState(false);
  const [geoNotice, setGeoNotice] = useState<string | null>(null);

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
  const onSelectBuildingRef = useRef(onSelectBuilding);
  onSelectBuildingRef.current = onSelectBuilding;
  const buildingsRef = useRef(buildings);
  buildingsRef.current = buildings;

  const initLat = center?.lat ?? DEFAULT_RVCE_LAT;
  const initLng = center?.lng ?? DEFAULT_RVCE_LNG;
  const initZoom = center?.zoom ? Math.max(15, center.zoom - 0.3) : DEFAULT_ZOOM;

  // Apply smoothed heading with 5-degree deadband so the arrow NEVER shakes or flickers
  const applyHeadingDeg = (rawDeg: number, alpha: number) => {
    const prev = smoothHeadingRef.current;
    if (prev !== null && Math.abs(shortestAngularDelta(prev, rawDeg)) < 4.5) {
      return;
    }
    const next = smoothHeadingDegrees(prev, rawDeg, alpha);
    smoothHeadingRef.current = next;
    if (userMarkerRef.current && userMarkerIsArrowRef.current) {
      userMarkerRef.current.setRotation(next);
    }
  };

  // Helper to ensure all WebGL GeoJSON sources & layers exist on the current MapLibre style
  const ensureOverlayLayers = (map: maplibregl.Map) => {
    if (!map.getSource('campus-boundary')) {
      map.addSource('campus-boundary', { type: 'geojson', data: emptyFeatureCollection() });
      map.addLayer({
        id: 'campus-boundary-line',
        type: 'line',
        source: 'campus-boundary',
        paint: {
          'line-color': '#8C1D40',
          'line-width': 2.2,
          'line-dasharray': [4, 3],
          'line-opacity': 0.85,
        },
      });
    }

    if (!map.getSource('building-footprints')) {
      map.addSource('building-footprints', { type: 'geojson', data: emptyFeatureCollection() });
      map.addLayer({
        id: 'building-footprints-fill',
        type: 'fill',
        source: 'building-footprints',
        paint: {
          'fill-color': ['case', ['boolean', ['get', 'selected'], false], '#D97706', '#8C1D40'],
          'fill-opacity': ['case', ['boolean', ['get', 'selected'], false], 0.35, 0.14],
        },
      });
      map.addLayer({
        id: 'building-footprints-outline',
        type: 'line',
        source: 'building-footprints',
        paint: {
          'line-color': ['case', ['boolean', ['get', 'selected'], false], '#B45309', '#8C1D40'],
          'line-width': ['case', ['boolean', ['get', 'selected'], false], 2.5, 1.3],
        },
      });
    }

    if (!map.getSource('route-travelled')) {
      map.addSource('route-travelled', { type: 'geojson', data: emptyFeatureCollection() });
      map.addLayer({
        id: 'route-travelled-line',
        type: 'line',
        source: 'route-travelled',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#94A3B8',
          'line-width': 5,
          'line-opacity': 0.75,
        },
      });
    }

    if (!map.getSource('route-access')) {
      map.addSource('route-access', { type: 'geojson', data: emptyFeatureCollection() });
      map.addLayer({
        id: 'route-access-line',
        type: 'line',
        source: 'route-access',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#64748B',
          'line-width': 3.5,
          'line-dasharray': [2, 2],
        },
      });
    }

    if (!map.getSource('route-remaining')) {
      map.addSource('route-remaining', { type: 'geojson', data: emptyFeatureCollection() });
      // White outer halo casing for both Walk & Drive routes (razor sharp in Light & Dark modes)
      map.addLayer({
        id: 'route-remaining-casing',
        type: 'line',
        source: 'route-remaining',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#FFFFFF',
          'line-width': 10,
          'line-opacity': 0.92,
        },
      });
      // Bold Google-Maps-style Blue/Teal DOTTED line for Walking routes
      map.addLayer({
        id: 'route-walk-dots',
        type: 'line',
        source: 'route-remaining',
        filter: ['!=', ['get', 'legType'], 'DRIVE'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#2563EB',
          'line-width': 6.5,
          'line-dasharray': [0.15, 1.85],
          'line-opacity': 0.98,
        },
      });
      // Solid RVCE Crimson line for Driving routes
      map.addLayer({
        id: 'route-drive-line',
        type: 'line',
        source: 'route-remaining',
        filter: ['==', ['get', 'legType'], 'DRIVE'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#8C1D40',
          'line-width': 6,
          'line-opacity': 0.96,
        },
      });
    }
  };

  // Initialize MapLibre GL JS 60fps WebGL Map ONCE
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: buildRasterStyle(resolvedTileUrl),
      center: [initLng, initLat],
      zoom: initZoom,
      minZoom: 14,
      maxZoom: 20,
      attributionControl: false,
      interactive: !previewMode,
      dragPan: !previewMode,
      dragRotate: !previewMode,
      scrollZoom: !previewMode,
      touchZoomRotate: !previewMode,
      touchPitch: !previewMode,
      doubleClickZoom: !previewMode,
      pitchWithRotate: true,
    });

    map.on('load', () => {
      styleLoadedRef.current = true;
      ensureOverlayLayers(map);
    });

    map.on('error', (ev) => {
      if (ev?.error && String(ev.error).toLowerCase().includes('tile')) {
        setTileError(true);
      }
    });

    map.on('rotate', () => {
      setMapBearingDeg(Math.round(map.getBearing()));
    });

    map.on('dragstart', () => {
      if (isNavigatingRef.current && followUserRef.current) {
        onUserPanMapRef.current?.();
      }
    });

    if (!previewMode) {
      // Click on a building footprint polygon
      map.on('click', 'building-footprints-fill', (ev) => {
        const feat = ev.features?.[0];
        const bid = Number(feat?.properties?.building_id);
        const found = buildingsRef.current.find((b) => b.building_id === bid);
        if (found) {
          onSelectBuildingRef.current?.(found);
        }
      });

      map.on('click', (ev) => {
        // Ignore if user clicked directly on a building footprint
        const hitBldg =
          map.getLayer('building-footprints-fill') &&
          map.queryRenderedFeatures(ev.point, { layers: ['building-footprints-fill'] }).length > 0;
        if (hitBldg && !pickingTargetRef.current) return;

        const lat = Number(ev.lngLat.lat.toFixed(6));
        const lng = Number(ev.lngLat.lng.toFixed(6));

        if (pickingTargetRef.current && onPickMapLocationRef.current) {
          onPickMapLocationRef.current(lat, lng, pickingTargetRef.current);
          return;
        }
        if (isNavigatingRef.current || !onPickMapLocationRef.current) return;

        clickPopupRef.current?.remove();
        const popupEl = document.createElement('div');
        popupEl.style.minWidth = '175px';
        popupEl.innerHTML = `
          <div style="font-size:11px;font-weight:600;opacity:0.75;margin-bottom:6px;">
            Selected Campus Spot
          </div>
          <div style="display:flex;flex-direction:column;gap:5px;">
            <button type="button" data-nav-action="ORIGIN" style="
              padding:6px 10px;border-radius:6px;border:1px solid var(--rvce-border);
              background:var(--rvce-surface-subtle);color:var(--rvce-text);font-size:12px;font-weight:600;
              cursor:pointer;text-align:left;
            ">Set as Start (A)</button>
            <button type="button" data-nav-action="DESTINATION" style="
              padding:6px 10px;border-radius:6px;border:none;
              background:#8C1D40;color:#FFFFFF;font-size:12px;font-weight:600;
              cursor:pointer;text-align:left;
            ">Navigate Here (B)</button>
          </div>
        `;

        const popup = new maplibregl.Popup({ closeButton: true, offset: 8 })
          .setLngLat(ev.lngLat)
          .setDOMContent(popupEl)
          .addTo(map);
        clickPopupRef.current = popup;

        popupEl.querySelectorAll('button[data-nav-action]').forEach((btn) => {
          btn.addEventListener('click', (clickEv) => {
            clickEv.stopPropagation();
            const role = (btn as HTMLButtonElement).dataset.navAction as 'ORIGIN' | 'DESTINATION';
            popup.remove();
            onPickMapLocationRef.current?.(lat, lng, role);
          });
        });
      });
    }

    mapRef.current = map;

    const onResize = () => map.resize();
    window.addEventListener('resize', onResize);

    return () => {
      window.removeEventListener('resize', onResize);
      clickPopupRef.current?.remove();
      entityMarkersRef.current.forEach((m) => m.remove());
      endpointMarkersRef.current.forEach((m) => m.remove());
      userMarkerRef.current?.remove();
      map.remove();
      mapRef.current = null;
      styleLoadedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dynamically swap Light/Dark raster tiles cleanly without destroying the map or losing camera bearing!
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current) return;
    const src = map.getSource('campus-tiles') as maplibregl.RasterTileSource | undefined;
    if (src && typeof src.setTiles === 'function') {
      src.setTiles([resolvedTileUrl]);
    }
  }, [resolvedTileUrl]);

  // =========================================================================
  // ROCK-SOLID HEADING FUSION (ZERO FLICKER / ZERO RANDOM JUMPING):
  // 1. Walking GPS Movement Course takes priority whenever user moves >= 3.0m
  // 2. Stationary fallback uses ONLY True-North Absolute Compass:
  //    - iOS: `webkitCompassHeading`
  //    - Android: `deviceorientationabsolute` ONLY (NEVER relative `deviceorientation`!)
  // =========================================================================
  useEffect(() => {
    if (!isNavigating) return;

    let rafId: number | null = null;
    let pendingCompassDeg: number | null = null;

    const flushFrame = () => {
      rafId = null;
      if (pendingCompassDeg === null) return;
      // Ignore noisy magnetometer for 3.5s after a fresh GPS walking course update!
      if (Date.now() - lastGpsHeadingTimeRef.current < 3500) return;
      applyHeadingDeg(pendingCompassDeg, 0.16);
    };

    const handleAbsoluteOrientation = (ev: DeviceOrientationEvent) => {
      const webkitHeading = (ev as DeviceOrientationEvent & { webkitCompassHeading?: number })
        .webkitCompassHeading;
      let trueNorthDeg: number | null = null;

      if (typeof webkitHeading === 'number' && !Number.isNaN(webkitHeading)) {
        trueNorthDeg = webkitHeading;
      } else if (ev.absolute === true && typeof ev.alpha === 'number' && !Number.isNaN(ev.alpha)) {
        const screenAngle =
          typeof window.screen?.orientation?.angle === 'number'
            ? window.screen.orientation.angle
            : 0;
        trueNorthDeg = (360 - ev.alpha + screenAngle) % 360;
      }

      if (trueNorthDeg !== null) {
        pendingCompassDeg = (trueNorthDeg + 360) % 360;
        if (rafId === null) {
          rafId = window.requestAnimationFrame(flushFrame);
        }
      }
    };

    // Listen ONLY to absolute true-north events (fixes Android random-flipping bug!)
    window.addEventListener(
      'deviceorientationabsolute',
      handleAbsoluteOrientation as EventListener,
      true
    );
    // On iOS Safari, `webkitCompassHeading` arrives on `deviceorientation` — filter strictly inside handler
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
    if (isIOS) {
      window.addEventListener(
        'deviceorientation',
        handleAbsoluteOrientation as EventListener,
        true
      );
    }

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener(
        'deviceorientationabsolute',
        handleAbsoluteOrientation as EventListener,
        true
      );
      if (isIOS) {
        window.removeEventListener(
          'deviceorientation',
          handleAbsoluteOrientation as EventListener,
          true
        );
      }
    };
  }, [isNavigating]);

  // Apply explicit GPS course heading from navigation engine (highest priority when walking)
  useEffect(() => {
    if (typeof liveHeadingDeg === 'number' && !Number.isNaN(liveHeadingDeg)) {
      lastGpsHeadingTimeRef.current = Date.now();
      applyHeadingDeg(liveHeadingDeg, 0.32);
    }
  }, [liveHeadingDeg]);

  // Cursor hint during point picking
  useEffect(() => {
    const canvas = mapRef.current?.getCanvas();
    if (canvas) {
      canvas.style.cursor = pickingTarget ? 'crosshair' : '';
    }
  }, [pickingTarget]);

  // Sync map view once when backend campus center loads
  useEffect(() => {
    const map = mapRef.current;
    if (
      center &&
      map &&
      !syncedCenterRef.current &&
      !selectedBuildingId &&
      !selectedFacilityId &&
      !activeRoute
    ) {
      syncedCenterRef.current = true;
      map.jumpTo({ center: [center.lng, center.lat], zoom: Math.max(15, center.zoom - 0.3) });
    }
  }, [center, selectedBuildingId, selectedFacilityId, activeRoute]);

  // Fly to a specific turn-by-turn step when tapped
  useEffect(() => {
    if (focusedStepCoord && mapRef.current) {
      mapRef.current.flyTo({
        center: [focusedStepCoord.lng, focusedStepCoord.lat],
        zoom: 18.8,
        duration: 450,
      });
    }
  }, [focusedStepCoord]);

  // Update Live GPS Arrow Marker + derive rock-solid movement bearing from actual walking displacement
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!liveNavCoord) {
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      userMarkerIsArrowRef.current = false;
      lastMovementAnchorRef.current = null;
      return;
    }

    // Derive movement heading directly from >= 3.0m real GPS displacement
    if (lastMovementAnchorRef.current) {
      const movedM = haversineMeters(
        lastMovementAnchorRef.current.lat,
        lastMovementAnchorRef.current.lng,
        liveNavCoord.lat,
        liveNavCoord.lng
      );
      if (movedM >= 3.0) {
        const moveBrg = computeBearingDegrees(
          lastMovementAnchorRef.current.lat,
          lastMovementAnchorRef.current.lng,
          liveNavCoord.lat,
          liveNavCoord.lng
        );
        lastMovementAnchorRef.current = { lat: liveNavCoord.lat, lng: liveNavCoord.lng };
        lastGpsHeadingTimeRef.current = Date.now();
        applyHeadingDeg(moveBrg, 0.35);
      }
    } else {
      lastMovementAnchorRef.current = { lat: liveNavCoord.lat, lng: liveNavCoord.lng };
    }

    if (!userMarkerRef.current || !userMarkerIsArrowRef.current) {
      userMarkerRef.current?.remove();
      userMarkerRef.current = new maplibregl.Marker({
        element: createNavArrowElement(),
        rotationAlignment: 'map',
        pitchAlignment: 'map',
      })
        .setLngLat([liveNavCoord.lng, liveNavCoord.lat])
        .setRotation(smoothHeadingRef.current ?? 0)
        .addTo(map);
      userMarkerIsArrowRef.current = true;
    } else {
      userMarkerRef.current.setLngLat([liveNavCoord.lng, liveNavCoord.lat]);
    }

    if (followUser) {
      map.easeTo({
        center: [liveNavCoord.lng, liveNavCoord.lat],
        zoom: Math.max(map.getZoom(), 18.2),
        duration: 450,
      });
    }
  }, [liveNavCoord, followUser]);

  // Update GeoJSON Campus Perimeter & Building Footprints
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const applyGeo = () => {
      ensureOverlayLayers(map);
      const boundaryFeatures: GeoJSON.Feature[] = [];
      const bldgFeatures: GeoJSON.Feature[] = [];

      const buildingById = new Map<number, Building>();
      for (const b of buildings) buildingById.set(b.building_id, b);

      for (const item of geometries) {
        if (!item.geometry) continue;
        if (item.entity_type === 'CAMPUS_BOUNDARY') {
          boundaryFeatures.push({
            type: 'Feature',
            properties: {},
            geometry: item.geometry as unknown as GeoJSON.Geometry,
          });
        } else if (item.entity_type === 'BUILDING_FOOTPRINT') {
          const matched = buildingById.get(item.mysql_id);
          if (buildings.length > 0 && !matched) continue;
          bldgFeatures.push({
            type: 'Feature',
            properties: {
              building_id: item.mysql_id,
              selected: item.mysql_id === selectedBuildingId,
            },
            geometry: item.geometry as unknown as GeoJSON.Geometry,
          });
        }
      }

      const bSrc = map.getSource('campus-boundary') as maplibregl.GeoJSONSource | undefined;
      bSrc?.setData({ type: 'FeatureCollection', features: boundaryFeatures });

      const fSrc = map.getSource('building-footprints') as maplibregl.GeoJSONSource | undefined;
      fSrc?.setData({ type: 'FeatureCollection', features: bldgFeatures });
    };

    if (styleLoadedRef.current) applyGeo();
    else map.once('load', applyGeo);
  }, [geometries, buildings, selectedBuildingId]);

  // Update Route Polylines & Endpoint Pins (A / B)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const applyRoutes = () => {
      ensureOverlayLayers(map);
      const travelledFeatures: GeoJSON.Feature[] = [];
      const remainingFeatures: GeoJSON.Feature[] = [];
      const accessFeatures: GeoJSON.Feature[] = [];
      const boundsCoords: Array<[number, number]> = [];

      if (isNavigating && travelledCoordinates.length >= 2) {
        travelledFeatures.push({
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: travelledCoordinates.map(toLngLat),
          },
        });
      }

      const legsToDraw = isNavigating && remainingLegs.length > 0 ? remainingLegs : activeRoute?.legs ?? [];
      for (const leg of legsToDraw) {
        if (leg.coordinates.length < 2) continue;
        const lngLats = leg.coordinates.map(toLngLat);
        boundsCoords.push(...lngLats);
        const feat: GeoJSON.Feature = {
          type: 'Feature',
          properties: { legType: leg.leg_type },
          geometry: { type: 'LineString', coordinates: lngLats },
        };
        if (leg.leg_type === 'ACCESS_CONNECTOR') {
          accessFeatures.push(feat);
        } else {
          remainingFeatures.push(feat);
        }
      }

      (map.getSource('route-travelled') as maplibregl.GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: travelledFeatures,
      });
      (map.getSource('route-remaining') as maplibregl.GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: remainingFeatures,
      });
      (map.getSource('route-access') as maplibregl.GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: accessFeatures,
      });

      // Endpoint Markers (A / B)
      endpointMarkersRef.current.forEach((m) => m.remove());
      endpointMarkersRef.current = [];

      if (originPoint && !isNavigating) {
        const m = new maplibregl.Marker({ element: createEndpointElement('ORIGIN') })
          .setLngLat([originPoint.lng, originPoint.lat])
          .addTo(map);
        endpointMarkersRef.current.push(m);
        boundsCoords.push([originPoint.lng, originPoint.lat]);
      }

      if (destinationPoint) {
        const m = new maplibregl.Marker({ element: createEndpointElement('DESTINATION') })
          .setLngLat([destinationPoint.lng, destinationPoint.lat])
          .addTo(map);
        endpointMarkersRef.current.push(m);
        boundsCoords.push([destinationPoint.lng, destinationPoint.lat]);
      }

      const routeKey = activeRoute
        ? `${activeRoute.from.lat},${activeRoute.from.lng}-${activeRoute.to.lat},${activeRoute.to.lng}-${activeRoute.mode}`
        : null;

      if (activeRoute && !isNavigating && boundsCoords.length >= 2 && routeKey !== lastFittedRouteKeyRef.current) {
        lastFittedRouteKeyRef.current = routeKey;
        const bounds = new maplibregl.LngLatBounds(boundsCoords[0], boundsCoords[0]);
        for (const c of boundsCoords) bounds.extend(c);
        map.fitBounds(bounds, {
          padding: { top: 140, bottom: 200, left: 40, right: 40 },
          maxZoom: 18.2,
          duration: 500,
        });
      }
      if (!activeRoute) {
        lastFittedRouteKeyRef.current = null;
      }
    };

    if (styleLoadedRef.current || map.isStyleLoaded()) {
      styleLoadedRef.current = true;
      applyRoutes();
    } else {
      map.once('load', applyRoutes);
    }
  }, [activeRoute, originPoint, destinationPoint, isNavigating, travelledCoordinates, remainingLegs]);

  // Render Building & Outdoor Facility Markers (hidden during active navigation for clean Google Maps look)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    entityMarkersRef.current.forEach((m) => m.remove());
    entityMarkersRef.current = [];
    if (isNavigating) return;

    for (const bldg of buildings) {
      const isSelected = bldg.building_id === selectedBuildingId;
      const el = createPinElement(isSelected, 'BUILDING', `${bldg.building_name} (${bldg.building_code})`);
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onSelectBuilding?.(bldg);
      });
      const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([bldg.longitude, bldg.latitude])
        .addTo(map);
      entityMarkersRef.current.push(marker);

      if (isSelected && !activeRoute) {
        map.flyTo({
          center: [bldg.longitude, bldg.latitude],
          zoom: Math.max(map.getZoom(), 17.8),
          duration: 450,
        });
      }
    }

    for (const fac of facilities) {
      if (fac.latitude === null || fac.longitude === null) continue;
      if (fac.building_id && fac.facility_id !== selectedFacilityId) continue;

      const isSelected = fac.facility_id === selectedFacilityId;
      const el = createPinElement(isSelected, 'FACILITY', fac.facility_name);
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onSelectFacility?.(fac);
      });
      const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([fac.longitude, fac.latitude])
        .addTo(map);
      entityMarkersRef.current.push(marker);

      if (isSelected && !activeRoute) {
        map.flyTo({
          center: [fac.longitude, fac.latitude],
          zoom: Math.max(map.getZoom(), 17.8),
          duration: 450,
        });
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

  const isRotated = Math.abs(mapBearingDeg) > 2;

  const handleResetCompassOrCampus = () => {
    setGeoNotice(null);
    const map = mapRef.current;
    if (!map) return;
    if (isRotated || map.getPitch() > 2) {
      map.easeTo({ bearing: 0, pitch: 0, duration: 350 });
      return;
    }
    map.flyTo({
      center: [initLng, initLat],
      zoom: initZoom,
      bearing: 0,
      pitch: 0,
      duration: 500,
    });
  };

  const handleZoomIn = () => {
    mapRef.current?.zoomIn({ duration: 220 });
  };

  const handleZoomOut = () => {
    mapRef.current?.zoomOut({ duration: 220 });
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
        const map = mapRef.current;
        if (!map) return;
        if (!isNavigating) {
          userMarkerRef.current?.remove();
          userMarkerRef.current = new maplibregl.Marker({ element: createUserDotElement() })
            .setLngLat([longitude, latitude])
            .addTo(map);
          userMarkerIsArrowRef.current = false;
        }
        map.flyTo({ center: [longitude, latitude], zoom: 18, duration: 500 });
        onUserGpsLocated?.(latitude, longitude);
      },
      () => {
        setGeoNotice('Location permission declined. Allow GPS in browser settings to locate yourself.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  return (
    <div className={`relative overflow-hidden ${className}`}>
      <div ref={containerRef} className="h-full w-full z-0" />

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
            onClick={handleResetCompassOrCampus}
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
