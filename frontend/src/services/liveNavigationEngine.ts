/**
 * RVCE Campus Navigator — Real-Time GPS Navigation, Map-Matching & Route Progress Engine
 *
 * Pure, deterministic on-device navigation module that processes real device GPS fixes
 * against the 512-edge campus pathway route geometry.
 *
 * Responsibilities:
 * 1. Explicit 9-state Navigation State Machine:
 *    IDLE | ROUTE_PREVIEW | NAVIGATING | PAUSED | OFF_ROUTE | REROUTING | ARRIVED | LOCATION_UNAVAILABLE | ERROR
 * 2. Real GPS validation, stale/invalid reading rejection, accuracy classification,
 *    and stationary jitter suppression (zero false distance accumulation while standing still).
 * 3. Forward-biased polyline map-matching with monotonic progress protection.
 * 4. Geodesic route progress metrics: total distance, distance travelled along route,
 *    distance remaining along route (never straight-line), progress percentage,
 *    distance to next turn step, current/next instruction, and dynamic speed-blended ETA.
 * 5. Persistent off-route detection (requiring N consecutive off-route fixes adjusted for GPS accuracy)
 *    and persistent arrival detection.
 */

import type { CampusRouteResponse, RouteLeg, RouteStep, TravelMode } from '../types/campus';
import { haversineM } from './campusRouter';

export type NavigationState =
  | 'IDLE'
  | 'ROUTE_PREVIEW'
  | 'NAVIGATING'
  | 'PAUSED'
  | 'OFF_ROUTE'
  | 'REROUTING'
  | 'ARRIVED'
  | 'LOCATION_UNAVAILABLE'
  | 'ERROR';

export type GpsAccuracyQuality = 'HIGH' | 'MODERATE' | 'LOW' | 'POOR';

export interface GpsFix {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  timestamp: number;
  speed?: number | null;
  heading?: number | null;
}

export interface NavigationConfig {
  /** Base walking speed in m/s (default 1.25 m/s = 4.5 km/h) */
  walkingSpeedMps: number;
  /** Base campus vehicle speed in m/s (default 4.45 m/s = 16 km/h) */
  vehicleSpeedMps: number;
  /** Base off-route perpendicular distance threshold in meters (default 28m walk, 40m vehicle) */
  offRouteThresholdM: number;
  /** Number of consecutive off-route GPS fixes required before declaring OFF_ROUTE (default 3) */
  offRoutePersistenceCount: number;
  /** Minimum cooldown between automatic reroutes in ms (default 8000ms) */
  rerouteCooldownMs: number;
  /** Destination arrival radius in meters (default 16m) */
  arrivalThresholdM: number;
  /** Consecutive arrival fixes required to confirm arrival (default 2) */
  arrivalPersistenceCount: number;
  /** Minimum physical displacement in meters required to count as movement (default 2.5m) */
  minMovementThresholdM: number;
  /** Maximum acceptable GPS horizontal accuracy radius in meters (default 65m) */
  maxAcceptableAccuracyM: number;
  /** Maximum age of a GPS fix before it is rejected as stale (default 20000ms) */
  maxStaleFixAgeMs: number;
}

export const DEFAULT_NAVIGATION_CONFIG: NavigationConfig = {
  walkingSpeedMps: 1.25,
  vehicleSpeedMps: 4.45,
  offRouteThresholdM: 16,
  offRoutePersistenceCount: 2,
  rerouteCooldownMs: 3500,
  arrivalThresholdM: 16,
  arrivalPersistenceCount: 2,
  minMovementThresholdM: 1.0,
  maxAcceptableAccuracyM: 65,
  maxStaleFixAgeMs: 20000,
};

export interface CompiledSegment {
  index: number;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  lengthM: number;
  cumStartM: number;
  cumEndM: number;
  bearingDeg: number;
  legType: RouteLeg['leg_type'];
  stepIndex: number;
}

export interface CompiledStep {
  index: number;
  step: RouteStep;
  startDistanceM: number;
  endDistanceM: number;
  maneuverLat: number;
  maneuverLng: number;
}

export interface CompiledRouteGeometry {
  route: CampusRouteResponse;
  segments: CompiledSegment[];
  steps: CompiledStep[];
  totalDistanceM: number;
  destinationLat: number;
  destinationLng: number;
  destinationEntrances: Array<[number, number]>;
}

export interface NavigationSnapshot {
  state: NavigationState;
  destinationName: string;
  travelMode: TravelMode;
  /** Raw device GPS coordinate (smoothed for display) */
  rawUserCoord: { lat: number; lng: number } | null;
  /** Snapped position along the active route polyline */
  snappedRouteCoord: { lat: number; lng: number } | null;
  /** Perpendicular distance from user GPS to nearest route segment in meters */
  deviationFromRouteM: number;
  /** Current GPS horizontal accuracy in meters */
  gpsAccuracyM: number | null;
  accuracyQuality: GpsAccuracyQuality;
  /** Compass heading in degrees (0..360) */
  headingDeg: number | null;
  /** True when user physical movement is below the noise threshold */
  isStationary: boolean;
  /** Total planned route length along pathway segments in meters */
  totalRouteDistanceM: number;
  /** Monotonically filtered distance travelled along the route geometry in meters */
  travelledDistanceM: number;
  /** Remaining distance along the route geometry from matched position to destination in meters */
  remainingDistanceM: number;
  /** Percentage of route completed (0..100) */
  progressPercent: number;
  /** Estimated remaining travel time in seconds */
  remainingTimeSeconds: number;
  /** Estimated arrival wall-clock timestamp (ms) */
  etaTimestampMs: number | null;
  /** Formatted ETA string (e.g., "4:18 PM") */
  etaFormatted: string;
  /** Effective speed in m/s used for ETA calculation */
  effectiveSpeedMps: number;
  /** Active step index in route.steps */
  currentStepIndex: number;
  /** Current navigation instruction */
  currentInstruction: string;
  /** Current step maneuver type */
  currentManeuver: RouteStep['maneuver'];
  /** Next upcoming navigation instruction (if any) */
  nextInstruction: string | null;
  /** Along-route distance in meters to the next step maneuver vertex */
  distanceToNextStepM: number;
  /** Number of consecutive off-route readings observed */
  consecutiveOffRouteCount: number;
  /** True when caller should trigger an automatic route recalculation */
  shouldTriggerReroute: boolean;
  /** Travelled polyline coordinates [[lat, lng], ...] from route start to matched point */
  travelledCoordinates: Array<[number, number]>;
  /** Remaining route legs from matched point to destination */
  remainingLegs: RouteLeg[];
  /** Human-readable status or warning message */
  statusMessage: string | null;
}

export interface NavigationSessionTracker {
  compiled: CompiledRouteGeometry | null;
  config: NavigationConfig;
  state: NavigationState;
  establishedProgressM: number;
  lastAcceptedFix: GpsFix | null;
  lastMovementAnchorFix: GpsFix | null;
  smoothedCoord: { lat: number; lng: number } | null;
  smoothedSpeedMps: number | null;
  smoothedHeadingDeg: number | null;
  consecutiveOffRouteCount: number;
  consecutiveArrivalCount: number;
  backwardConfirmCount: number;
  lastRerouteTimestampMs: number;
  lastSnapshot: NavigationSnapshot;
}

const REF_LAT = 12.92355;

export function computeBearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dl = ((lng2 - lng1) * Math.PI) / 180;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (((Math.atan2(y, x) * 180) / Math.PI) + 360.0) % 360.0;
}

/**
 * Circular low-pass filter for compass/GPS heading (handles 359° <-> 0° wraparound smoothly
 * so the Google Maps directional arrow glides cleanly when tilting or turning the phone).
 */
export function smoothHeadingDegrees(
  prevDeg: number | null,
  nextDeg: number,
  alpha = 0.35
): number {
  const normNext = ((nextDeg % 360) + 360) % 360;
  if (prevDeg === null || Number.isNaN(prevDeg)) return normNext;
  const normPrev = ((prevDeg % 360) + 360) % 360;
  let diff = normNext - normPrev;
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  return (((normPrev + alpha * diff) % 360) + 360) % 360;
}

export function projectToSegmentMeters(
  plat: number,
  plng: number,
  alat: number,
  alng: number,
  blat: number,
  blng: number
): { distM: number; t: number; snappedLat: number; snappedLng: number } {
  const cosLat = Math.cos((REF_LAT * Math.PI) / 180);
  const px = (plng - alng) * 111320.0 * cosLat;
  const py = (plat - alat) * 110540.0;
  const bx = (blng - alng) * 111320.0 * cosLat;
  const by = (blat - alat) * 110540.0;
  const l2 = bx * bx + by * by;
  const t = l2 < 1e-12 ? 0.0 : Math.max(0.0, Math.min(1.0, (px * bx + py * by) / l2));
  const qx = t * bx;
  const qy = t * by;
  const distM = Math.hypot(px - qx, py - qy);
  return {
    distM,
    t,
    snappedLat: alat + qy / 110540.0,
    snappedLng: alng + qx / (111320.0 * cosLat),
  };
}

export function classifyGpsAccuracy(accuracyM: number | null | undefined): GpsAccuracyQuality {
  if (accuracyM === null || accuracyM === undefined || Number.isNaN(accuracyM)) return 'MODERATE';
  if (accuracyM <= 12) return 'HIGH';
  if (accuracyM <= 28) return 'MODERATE';
  if (accuracyM <= 65) return 'LOW';
  return 'POOR';
}

export function formatEtaWallClock(etaTimestampMs: number | null): string {
  if (!etaTimestampMs) return '--:--';
  const d = new Date(etaTimestampMs);
  let hours = d.getHours();
  const minutes = d.getMinutes();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  if (hours === 0) hours = 12;
  const minStr = minutes < 10 ? `0${minutes}` : `${minutes}`;
  return `${hours}:${minStr} ${ampm}`;
}

/**
 * Compiles a CampusRouteResponse into geodesic segments and step arc-length boundaries.
 */
export function compileRouteGeometry(route: CampusRouteResponse): CompiledRouteGeometry {
  const segments: CompiledSegment[] = [];
  let cumDist = 0;
  const rawSteps = route.steps && route.steps.length > 0 ? route.steps : [];

  for (const leg of route.legs || []) {
    const coords = leg.coordinates || [];
    for (let i = 0; i < coords.length - 1; i++) {
      const [lat1, lng1] = coords[i];
      const [lat2, lng2] = coords[i + 1];
      const len = haversineM(lat1, lng1, lat2, lng2);
      if (len < 0.05) continue;
      const brg = computeBearingDeg(lat1, lng1, lat2, lng2);
      segments.push({
        index: segments.length,
        startLat: lat1,
        startLng: lng1,
        endLat: lat2,
        endLng: lng2,
        lengthM: len,
        cumStartM: cumDist,
        cumEndM: cumDist + len,
        bearingDeg: brg,
        legType: leg.leg_type,
        stepIndex: 0,
      });
      cumDist += len;
    }
  }

  const totalDistanceM = cumDist > 0 ? cumDist : Math.max(1, route.total_distance_m || 1);

  // Map each step's startcoordinate to its monotonically increasing arc distance along the route
  const stepStartArcs: number[] = [];
  let searchFloorS = 0;

  for (let sIdx = 0; sIdx < rawSteps.length; sIdx++) {
    const st = rawSteps[sIdx];
    if (sIdx === 0) {
      stepStartArcs.push(0);
      continue;
    }
    if (st.maneuver === 'ARRIVE' && sIdx === rawSteps.length - 1) {
      stepStartArcs.push(totalDistanceM);
      continue;
    }

    let bestS = searchFloorS;
    let bestD = Infinity;
    for (const seg of segments) {
      if (seg.cumEndM < searchFloorS - 5) continue;
      const proj = projectToSegmentMeters(
        st.lat,
        st.lng,
        seg.startLat,
        seg.startLng,
        seg.endLat,
        seg.endLng
      );
      const candidateS = seg.cumStartM + proj.t * seg.lengthM;
      if (candidateS >= searchFloorS - 2 && proj.distM < bestD) {
        bestD = proj.distM;
        bestS = Math.max(searchFloorS, candidateS);
      }
    }
    stepStartArcs.push(bestS);
    searchFloorS = bestS;
  }

  const compiledSteps: CompiledStep[] = rawSteps.map((st, idx) => {
    const startS = stepStartArcs[idx] ?? 0;
    const endS =
      idx + 1 < stepStartArcs.length ? Math.max(startS, stepStartArcs[idx + 1]) : totalDistanceM;
    const nextStep = rawSteps[idx + 1] ?? st;
    return {
      index: idx,
      step: st,
      startDistanceM: startS,
      endDistanceM: endS,
      maneuverLat: nextStep.lat,
      maneuverLng: nextStep.lng,
    };
  });

  // Assign each segment to its active stepIndex
  for (const seg of segments) {
    const midS = 0.5 * (seg.cumStartM + seg.cumEndM);
    let assigned = 0;
    for (let i = 0; i < compiledSteps.length; i++) {
      if (midS >= compiledSteps[i].startDistanceM) {
        assigned = i;
      }
    }
    seg.stepIndex = assigned;
  }

  const destEntrances: Array<[number, number]> =
    route.destination_entrances && route.destination_entrances.length > 0
      ? route.destination_entrances
      : [[route.to.lat, route.to.lng]];
  // Always also include the final vertex of the compiled route polyline (chosen entrance doorway)
  if (segments.length > 0) {
    const lastSeg = segments[segments.length - 1];
    destEntrances.push([lastSeg.endLat, lastSeg.endLng]);
  }

  return {
    route,
    segments,
    steps: compiledSteps,
    totalDistanceM,
    destinationLat: route.to.lat,
    destinationLng: route.to.lng,
    destinationEntrances: destEntrances,
  };
}

/**
 * Splits the compiled route at progress distance `progressM` into:
 * - `travelledCoordinates`: polyline from start to matched position
 * - `remainingLegs`: route legs from matched position to destination
 */
export function splitRouteAtProgress(
  compiled: CompiledRouteGeometry,
  progressM: number
): {
  matchedCoord: { lat: number; lng: number };
  travelledCoordinates: Array<[number, number]>;
  remainingLegs: RouteLeg[];
} {
  const { segments, route, totalDistanceM } = compiled;
  if (segments.length === 0) {
    const fallbackCoord = { lat: route.from.lat, lng: route.from.lng };
    return {
      matchedCoord: fallbackCoord,
      travelledCoordinates: [],
      remainingLegs: route.legs || [],
    };
  }

  const clampedS = Math.max(0, Math.min(totalDistanceM, progressM));
  const travelledCoordinates: Array<[number, number]> = [
    [segments[0].startLat, segments[0].startLng],
  ];

  let matchedCoord = { lat: segments[0].startLat, lng: segments[0].startLng };
  let splitSegIdx = 0;
  let splitT = 0;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (clampedS >= seg.cumEndM && i < segments.length - 1) {
      travelledCoordinates.push([seg.endLat, seg.endLng]);
    } else {
      splitSegIdx = i;
      splitT =
        seg.lengthM > 1e-6
          ? Math.max(0, Math.min(1, (clampedS - seg.cumStartM) / seg.lengthM))
          : 1;
      matchedCoord = {
        lat: seg.startLat + splitT * (seg.endLat - seg.startLat),
        lng: seg.startLng + splitT * (seg.endLng - seg.startLng),
      };
      if (splitT > 0.01) {
        travelledCoordinates.push([matchedCoord.lat, matchedCoord.lng]);
      }
      break;
    }
  }

  // Construct remaining legs starting from matchedCoord
  const remainingLegs: RouteLeg[] = [];
  for (let i = splitSegIdx; i < segments.length; i++) {
    const seg = segments[i];
    const startPt: [number, number] =
      i === splitSegIdx ? [matchedCoord.lat, matchedCoord.lng] : [seg.startLat, seg.startLng];
    const endPt: [number, number] = [seg.endLat, seg.endLng];
    const segRemLen = i === splitSegIdx ? (1 - splitT) * seg.lengthM : seg.lengthM;
    if (segRemLen < 0.1 && i < segments.length - 1) continue;

    const lastLeg = remainingLegs[remainingLegs.length - 1];
    if (lastLeg && lastLeg.leg_type === seg.legType) {
      lastLeg.coordinates.push(endPt);
      lastLeg.distance_m += segRemLen;
    } else {
      remainingLegs.push({
        leg_type: seg.legType,
        distance_m: segRemLen,
        duration_seconds: Math.round(segRemLen / 1.25),
        summary: seg.legType === 'DRIVE' ? 'Campus road' : 'Campus pathway',
        coordinates: [startPt, endPt],
      });
    }
  }

  return {
    matchedCoord,
    travelledCoordinates: travelledCoordinates.length >= 2 ? travelledCoordinates : [],
    remainingLegs: remainingLegs.length > 0 ? remainingLegs : route.legs,
  };
}

function buildSnapshotFromProgress(
  tracker: NavigationSessionTracker,
  progressM: number,
  deviationM: number,
  accuracyM: number | null,
  isStationary: boolean,
  shouldTriggerReroute: boolean,
  statusMessage: string | null,
  nowMs: number
): NavigationSnapshot {
  const compiled = tracker.compiled;
  const config = tracker.config;
  const mode: TravelMode = compiled?.route.mode || 'WALKING';
  const baseSpeed = mode === 'VEHICLE' ? config.vehicleSpeedMps : config.walkingSpeedMps;
  const effectiveSpeedMps =
    tracker.smoothedSpeedMps !== null
      ? 0.6 * baseSpeed + 0.4 * tracker.smoothedSpeedMps
      : baseSpeed;

  if (!compiled) {
    return {
      state: tracker.state,
      destinationName: '',
      travelMode: mode,
      rawUserCoord: tracker.smoothedCoord,
      snappedRouteCoord: null,
      deviationFromRouteM: 0,
      gpsAccuracyM: accuracyM,
      accuracyQuality: classifyGpsAccuracy(accuracyM),
      headingDeg: tracker.smoothedHeadingDeg,
      isStationary,
      totalRouteDistanceM: 0,
      travelledDistanceM: 0,
      remainingDistanceM: 0,
      progressPercent: 0,
      remainingTimeSeconds: 0,
      etaTimestampMs: null,
      etaFormatted: '--:--',
      effectiveSpeedMps,
      currentStepIndex: 0,
      currentInstruction: 'Select a destination to begin navigation',
      currentManeuver: 'DEPART',
      nextInstruction: null,
      distanceToNextStepM: 0,
      consecutiveOffRouteCount: tracker.consecutiveOffRouteCount,
      shouldTriggerReroute: false,
      travelledCoordinates: [],
      remainingLegs: [],
      statusMessage,
    };
  }

  const totalM = compiled.totalDistanceM;
  const travelledM = Math.max(0, Math.min(totalM, progressM));
  const remainingM =
    tracker.state === 'ARRIVED' ? 0 : Math.max(0, totalM - travelledM);
  const progressPercent =
    tracker.state === 'ARRIVED'
      ? 100
      : totalM > 0
      ? Math.max(0, Math.min(100, (travelledM / totalM) * 100))
      : 0;

  const remainingTimeSeconds =
    tracker.state === 'ARRIVED'
      ? 0
      : Math.max(0, Math.ceil(remainingM / Math.max(0.5, effectiveSpeedMps)));
  const etaTimestampMs =
    tracker.state === 'ARRIVED' ? nowMs : nowMs + remainingTimeSeconds * 1000;

  // Determine current active step and distance along route to the next turn
  let activeStepIdx = 0;
  for (let i = 0; i < compiled.steps.length; i++) {
    const st = compiled.steps[i];
    if (travelledM >= st.startDistanceM - 1.5 && i < compiled.steps.length - 1) {
      activeStepIdx = i;
    }
  }
  if (tracker.state === 'ARRIVED' && compiled.steps.length > 0) {
    activeStepIdx = compiled.steps.length - 1;
  }

  const currentCompiledStep = compiled.steps[activeStepIdx];
  const nextCompiledStep =
    activeStepIdx + 1 < compiled.steps.length ? compiled.steps[activeStepIdx + 1] : null;
  const afterNextCompiledStep =
    activeStepIdx + 2 < compiled.steps.length ? compiled.steps[activeStepIdx + 2] : null;

  const distPastCurrentStepStart = currentCompiledStep
    ? Math.max(0, travelledM - currentCompiledStep.startDistanceM)
    : 0;
  const rawDistToNextTurn = currentCompiledStep
    ? Math.max(0, Math.round(currentCompiledStep.endDistanceM - travelledM))
    : Math.round(remainingM);

  // Google Maps-style dynamic top banner logic:
  // 1. When within 35m of the upcoming turn (or after walking >15m past the previous turn),
  //    promote the UPCOMING maneuver to the primary top banner so it never feels static!
  const promoteUpcomingTurn =
    tracker.state !== 'ARRIVED' &&
    Boolean(nextCompiledStep) &&
    (rawDistToNextTurn <= 35 || (distPastCurrentStepStart >= 15 && activeStepIdx > 0));

  const primaryStep = promoteUpcomingTurn ? nextCompiledStep : currentCompiledStep;
  const secondaryStep = promoteUpcomingTurn ? afterNextCompiledStep : nextCompiledStep;

  let currentInstruction: string;
  if (tracker.state === 'ARRIVED') {
    currentInstruction = `Arrived at ${compiled.route.to.label}`;
  } else if (promoteUpcomingTurn && nextCompiledStep) {
    currentInstruction = nextCompiledStep.step.instruction;
  } else if (distPastCurrentStepStart >= 15 && currentCompiledStep && nextCompiledStep) {
    currentInstruction = `Continue straight toward ${nextCompiledStep.step.instruction.replace(
      /^(Turn (left|right)|Slight (left|right)|Continue|Head \w+)\s+(onto|on|toward)?\s*/i,
      ''
    )}`;
  } else {
    currentInstruction =
      currentCompiledStep?.step.instruction || `Continue toward ${compiled.route.to.label}`;
  }

  const currentManeuver: RouteStep['maneuver'] =
    tracker.state === 'ARRIVED'
      ? 'ARRIVE'
      : primaryStep?.step.maneuver || 'CONTINUE';
  const nextInstruction =
    tracker.state === 'ARRIVED' ? null : secondaryStep?.step.instruction || null;

  const distanceToNextStepM =
    tracker.state === 'ARRIVED' ? 0 : rawDistToNextTurn;

  const split = splitRouteAtProgress(compiled, travelledM);

  return {
    state: tracker.state,
    destinationName: compiled.route.to.label,
    travelMode: mode,
    rawUserCoord: tracker.smoothedCoord,
    snappedRouteCoord: split.matchedCoord,
    deviationFromRouteM: Math.round(deviationM * 10) / 10,
    gpsAccuracyM: accuracyM !== null ? Math.round(accuracyM) : null,
    accuracyQuality: classifyGpsAccuracy(accuracyM),
    headingDeg: tracker.smoothedHeadingDeg,
    isStationary,
    totalRouteDistanceM: Math.round(totalM),
    travelledDistanceM: Math.round(travelledM),
    remainingDistanceM: Math.round(remainingM),
    progressPercent: Math.round(progressPercent * 10) / 10,
    remainingTimeSeconds,
    etaTimestampMs,
    etaFormatted: formatEtaWallClock(etaTimestampMs),
    effectiveSpeedMps: Math.round(effectiveSpeedMps * 100) / 100,
    currentStepIndex: activeStepIdx,
    currentInstruction,
    currentManeuver,
    nextInstruction,
    distanceToNextStepM,
    consecutiveOffRouteCount: tracker.consecutiveOffRouteCount,
    shouldTriggerReroute,
    travelledCoordinates: split.travelledCoordinates,
    remainingLegs: split.remainingLegs,
    statusMessage,
  };
}

/**
 * Creates a new NavigationSessionTracker instance.
 */
export function createNavigationTracker(
  partialConfig?: Partial<NavigationConfig>
): NavigationSessionTracker {
  const config: NavigationConfig = { ...DEFAULT_NAVIGATION_CONFIG, ...partialConfig };
  const tracker: NavigationSessionTracker = {
    compiled: null,
    config,
    state: 'IDLE',
    establishedProgressM: 0,
    lastAcceptedFix: null,
    lastMovementAnchorFix: null,
    smoothedCoord: null,
    smoothedSpeedMps: null,
    smoothedHeadingDeg: null,
    consecutiveOffRouteCount: 0,
    consecutiveArrivalCount: 0,
    backwardConfirmCount: 0,
    lastRerouteTimestampMs: 0,
    lastSnapshot: null as unknown as NavigationSnapshot,
  };
  tracker.lastSnapshot = buildSnapshotFromProgress(
    tracker,
    0,
    0,
    null,
    true,
    false,
    null,
    Date.now()
  );
  return tracker;
}

/**
 * Loads a calculated route into ROUTE_PREVIEW state (before user taps Start Navigation).
 */
export function loadRoutePreview(
  tracker: NavigationSessionTracker,
  route: CampusRouteResponse,
  nowMs = Date.now()
): NavigationSnapshot {
  tracker.compiled = compileRouteGeometry(route);
  tracker.state = 'ROUTE_PREVIEW';
  tracker.establishedProgressM = 0;
  tracker.consecutiveOffRouteCount = 0;
  tracker.consecutiveArrivalCount = 0;
  tracker.backwardConfirmCount = 0;
  tracker.lastSnapshot = buildSnapshotFromProgress(
    tracker,
    0,
    0,
    tracker.lastAcceptedFix?.accuracy ?? null,
    true,
    false,
    'Route ready. Tap Start Navigation to begin real-time GPS tracking.',
    nowMs
  );
  return tracker.lastSnapshot;
}

/**
 * Transitions from ROUTE_PREVIEW (or PAUSED) into active NAVIGATING state.
 */
export function startActiveNavigation(
  tracker: NavigationSessionTracker,
  initialFix?: GpsFix | null,
  nowMs = Date.now()
): NavigationSnapshot {
  if (!tracker.compiled) {
    tracker.state = 'ERROR';
    tracker.lastSnapshot = buildSnapshotFromProgress(
      tracker,
      0,
      0,
      null,
      true,
      false,
      'Cannot start navigation without a valid campus route.',
      nowMs
    );
    return tracker.lastSnapshot;
  }

  tracker.state = 'NAVIGATING';
  tracker.consecutiveOffRouteCount = 0;
  tracker.consecutiveArrivalCount = 0;

  if (initialFix) {
    return updateNavigationWithGpsFix(tracker, initialFix, nowMs);
  }

  tracker.lastSnapshot = buildSnapshotFromProgress(
    tracker,
    tracker.establishedProgressM,
    0,
    null,
    true,
    false,
    'Waiting for live GPS signal…',
    nowMs
  );
  return tracker.lastSnapshot;
}

export function pauseActiveNavigation(
  tracker: NavigationSessionTracker,
  nowMs = Date.now()
): NavigationSnapshot {
  if (tracker.state === 'NAVIGATING' || tracker.state === 'OFF_ROUTE') {
    tracker.state = 'PAUSED';
    tracker.lastSnapshot = buildSnapshotFromProgress(
      tracker,
      tracker.establishedProgressM,
      tracker.lastSnapshot.deviationFromRouteM,
      tracker.lastSnapshot.gpsAccuracyM,
      true,
      false,
      'Navigation paused.',
      nowMs
    );
  }
  return tracker.lastSnapshot;
}

export function resumeActiveNavigation(
  tracker: NavigationSessionTracker,
  nowMs = Date.now()
): NavigationSnapshot {
  if (tracker.state === 'PAUSED' || tracker.state === 'LOCATION_UNAVAILABLE') {
    tracker.state = 'NAVIGATING';
    tracker.lastSnapshot = buildSnapshotFromProgress(
      tracker,
      tracker.establishedProgressM,
      tracker.lastSnapshot.deviationFromRouteM,
      tracker.lastSnapshot.gpsAccuracyM,
      false,
      false,
      'Navigation resumed.',
      nowMs
    );
  }
  return tracker.lastSnapshot;
}

export function markLocationUnavailable(
  tracker: NavigationSessionTracker,
  reason = 'GPS signal temporarily unavailable. Move to an open sky area.',
  nowMs = Date.now()
): NavigationSnapshot {
  if (
    tracker.state === 'NAVIGATING' ||
    tracker.state === 'OFF_ROUTE' ||
    tracker.state === 'ROUTE_PREVIEW'
  ) {
    tracker.state = 'LOCATION_UNAVAILABLE';
  }
  tracker.lastSnapshot = buildSnapshotFromProgress(
    tracker,
    tracker.establishedProgressM,
    tracker.lastSnapshot.deviationFromRouteM,
    null,
    true,
    false,
    reason,
    nowMs
  );
  return tracker.lastSnapshot;
}

export function beginReroutingState(
  tracker: NavigationSessionTracker,
  nowMs = Date.now()
): NavigationSnapshot {
  tracker.state = 'REROUTING';
  tracker.lastRerouteTimestampMs = nowMs;
  tracker.lastSnapshot = buildSnapshotFromProgress(
    tracker,
    tracker.establishedProgressM,
    tracker.lastSnapshot.deviationFromRouteM,
    tracker.lastSnapshot.gpsAccuracyM,
    false,
    false,
    "You're off route. Recalculating shortest campus pathway…",
    nowMs
  );
  return tracker.lastSnapshot;
}

/**
 * Rebases the navigation tracker after an off-route recalculation finishes.
 */
export function rebaseNavigationAfterReroute(
  tracker: NavigationSessionTracker,
  newRoute: CampusRouteResponse,
  currentFix?: GpsFix | null,
  nowMs = Date.now()
): NavigationSnapshot {
  tracker.compiled = compileRouteGeometry(newRoute);
  tracker.state = 'NAVIGATING';
  tracker.establishedProgressM = 0;
  tracker.consecutiveOffRouteCount = 0;
  tracker.consecutiveArrivalCount = 0;
  tracker.backwardConfirmCount = 0;
  tracker.lastRerouteTimestampMs = nowMs;

  if (currentFix) {
    return updateNavigationWithGpsFix(tracker, currentFix, nowMs);
  }

  tracker.lastSnapshot = buildSnapshotFromProgress(
    tracker,
    0,
    0,
    tracker.lastAcceptedFix?.accuracy ?? null,
    false,
    false,
    'Route updated from your current location.',
    nowMs
  );
  return tracker.lastSnapshot;
}

export function stopAndResetNavigation(
  tracker: NavigationSessionTracker,
  nowMs = Date.now()
): NavigationSnapshot {
  tracker.compiled = null;
  tracker.state = 'IDLE';
  tracker.establishedProgressM = 0;
  tracker.consecutiveOffRouteCount = 0;
  tracker.consecutiveArrivalCount = 0;
  tracker.backwardConfirmCount = 0;
  tracker.lastSnapshot = buildSnapshotFromProgress(
    tracker,
    0,
    0,
    null,
    true,
    false,
    null,
    nowMs
  );
  return tracker.lastSnapshot;
}

/**
 * Core real-time GPS processor:
 * Validates the GPS fix, suppresses stationary drift, matches the coordinate against
 * the active route polyline, updates monotonic travelled/remaining distance, checks
 * off-route persistence, and checks arrival persistence.
 */
export function updateNavigationWithGpsFix(
  tracker: NavigationSessionTracker,
  fix: GpsFix,
  nowMs = Date.now()
): NavigationSnapshot {
  const { config, compiled } = tracker;

  // 1. Validate geographic coordinates
  if (
    typeof fix.latitude !== 'number' ||
    typeof fix.longitude !== 'number' ||
    Number.isNaN(fix.latitude) ||
    Number.isNaN(fix.longitude) ||
    Math.abs(fix.latitude) > 90 ||
    Math.abs(fix.longitude) > 180
  ) {
    return tracker.lastSnapshot;
  }

  // 2. Reject stale or out-of-order timestamps
  if (
    tracker.lastAcceptedFix &&
    fix.timestamp > 0 &&
    fix.timestamp < tracker.lastAcceptedFix.timestamp
  ) {
    return tracker.lastSnapshot;
  }
  if (fix.timestamp > 0 && nowMs - fix.timestamp > config.maxStaleFixAgeMs) {
    return buildSnapshotFromProgress(
      tracker,
      tracker.establishedProgressM,
      tracker.lastSnapshot.deviationFromRouteM,
      fix.accuracy,
      true,
      false,
      'Ignoring stale GPS reading; waiting for fresh satellite fix…',
      nowMs
    );
  }

  const accuracyM =
    typeof fix.accuracy === 'number' && !Number.isNaN(fix.accuracy) && fix.accuracy > 0
      ? fix.accuracy
      : 10;

  // 3. Reject extremely poor accuracy fixes (> maxAcceptableAccuracyM) without corrupting progress
  if (accuracyM > config.maxAcceptableAccuracyM) {
    return buildSnapshotFromProgress(
      tracker,
      tracker.establishedProgressM,
      tracker.lastSnapshot.deviationFromRouteM,
      accuracyM,
      true,
      false,
      `Weak GPS accuracy (±${Math.round(accuracyM)} m). Holding route progress steady.`,
      nowMs
    );
  }

  //Recover automatically from LOCATION_UNAVAILABLE when a valid fix arrives
  if (tracker.state === 'LOCATION_UNAVAILABLE' && compiled) {
    tracker.state = 'NAVIGATING';
  }

  // 4. Smooth display coordinates so marker glides without jittering
  if (!tracker.smoothedCoord) {
    tracker.smoothedCoord = { lat: fix.latitude, lng: fix.longitude };
  } else {
    const alpha = accuracyM <= 12 ? 0.72 : accuracyM <= 25 ? 0.52 : 0.35;
    tracker.smoothedCoord = {
      lat: tracker.smoothedCoord.lat + alpha * (fix.latitude - tracker.smoothedCoord.lat),
      lng: tracker.smoothedCoord.lng + alpha * (fix.longitude - tracker.smoothedCoord.lng),
    };
  }

  // If not actively navigating (e.g. IDLE, PAUSED, ARRIVED, ROUTE_PREVIEW), only update raw user coordinate
  if (
    !compiled ||
    tracker.state === 'IDLE' ||
    tracker.state === 'PAUSED' ||
    tracker.state === 'ARRIVED' ||
    tracker.state === 'ROUTE_PREVIEW' ||
    tracker.state === 'REROUTING'
  ) {
    tracker.lastAcceptedFix = fix;
    if (!tracker.lastMovementAnchorFix) tracker.lastMovementAnchorFix = fix;
    tracker.lastSnapshot = buildSnapshotFromProgress(
      tracker,
      tracker.establishedProgressM,
      tracker.lastSnapshot.deviationFromRouteM,
      accuracyM,
      true,
      false,
      tracker.lastSnapshot.statusMessage,
      nowMs
    );
    return tracker.lastSnapshot;
  }

  // 5. Stationary & Jitter Detection
  let isStationary = false;
  if (!tracker.lastMovementAnchorFix) {
    tracker.lastMovementAnchorFix = fix;
  } else {
    const displacementFromAnchorM = haversineM(
      tracker.lastMovementAnchorFix.latitude,
      tracker.lastMovementAnchorFix.longitude,
      fix.latitude,
      fix.longitude
    );
    const dynamicMinMoveM = Math.max(
      config.minMovementThresholdM,
      Math.min(10.0, 0.32 * accuracyM)
    );
    const reportedSpeed =
      typeof fix.speed === 'number' && !Number.isNaN(fix.speed) && fix.speed >= 0
        ? fix.speed
        : null;

    if (
      displacementFromAnchorM < dynamicMinMoveM &&
      (reportedSpeed === null || reportedSpeed < 0.35)
    ) {
      isStationary = true;
    } else {
      // Update movement speed estimate from physical displacement or GPS Doppler speed
      const dtSec = Math.max(
        0.5,
        (fix.timestamp - tracker.lastMovementAnchorFix.timestamp) / 1000
      );
      const observedSpeed =
        reportedSpeed !== null && reportedSpeed > 0.4
          ? reportedSpeed
          : displacementFromAnchorM / dtSec;
      const maxPlausible = compiled.route.mode === 'VEHICLE' ? 14.0 : 2.6;
      const minPlausible = compiled.route.mode === 'VEHICLE' ? 1.2 : 0.55;
      if (observedSpeed >= minPlausible && observedSpeed <= maxPlausible) {
        tracker.smoothedSpeedMps =
          tracker.smoothedSpeedMps === null
            ? observedSpeed
            : 0.7 * tracker.smoothedSpeedMps + 0.3 * observedSpeed;
      }
      if (typeof fix.heading === 'number' && !Number.isNaN(fix.heading) && fix.heading >= 0) {
        tracker.smoothedHeadingDeg = fix.heading;
      } else if (displacementFromAnchorM >= 2.5) {
        tracker.smoothedHeadingDeg = computeBearingDeg(
          tracker.lastMovementAnchorFix.latitude,
          tracker.lastMovementAnchorFix.longitude,
          fix.latitude,
          fix.longitude
        );
      }
      tracker.lastMovementAnchorFix = fix;
    }
  }
  tracker.lastAcceptedFix = fix;

  // 6. Forward-Biased Map-Matching against Compiled Route Segments
  let bestSeg = compiled.segments[0];
  let bestProj = {
    distM: haversineM(fix.latitude, fix.longitude, compiled.route.from.lat, compiled.route.from.lng),
    t: 0,
    snappedLat: compiled.route.from.lat,
    snappedLng: compiled.route.from.lng,
  };
  let bestCandidateS = tracker.establishedProgressM;
  let bestScore = Infinity;

  for (const seg of compiled.segments) {
    const proj = projectToSegmentMeters(
      fix.latitude,
      fix.longitude,
      seg.startLat,
      seg.startLng,
      seg.endLat,
      seg.endLng
    );
    const candidateS = seg.cumStartM + proj.t * seg.lengthM;
    const deltaS = candidateS - tracker.establishedProgressM;

    // Forward continuity penalty prevents jumping backward or skipping across parallel campus paths
    let continuityPenalty = 0;
    if (deltaS >= 0) {
      continuityPenalty = deltaS <= 65 ? 0.06 * deltaS : 0.32 * deltaS;
    } else {
      continuityPenalty = 0.65 * Math.abs(deltaS) + 6.0;
    }

    const totalCost = proj.distM + continuityPenalty;
    if (totalCost < bestScore) {
      bestScore = totalCost;
      bestSeg = seg;
      bestProj = proj;
      bestCandidateS = candidateS;
    }
  }

  const deviationM = bestProj.distM;

  // 7. Fast & Accurate Off-Route Detection with Hysteresis (never gets stuck hovering at threshold)
  const modeBaseOffRoute =
    compiled.route.mode === 'VEHICLE'
      ? Math.max(26, config.offRouteThresholdM)
      : config.offRouteThresholdM;
  const effectiveOffRouteLimitM = Math.max(modeBaseOffRoute, 1.05 * accuracyM);
  const backOnRouteLimitM = Math.max(11, modeBaseOffRoute * 0.68);

  let shouldTriggerReroute = false;
  let statusMessage: string | null = null;

  if (deviationM > effectiveOffRouteLimitM) {
    // Severe clear deviation (> 24m with accurate GPS) counts double so reroute triggers almost immediately
    const increment = deviationM >= 24 && accuracyM <= 15 ? 2 : 1;
    tracker.consecutiveOffRouteCount += increment;
    if (tracker.consecutiveOffRouteCount >= config.offRoutePersistenceCount) {
      tracker.state = 'OFF_ROUTE';
      const cooldownElapsed = nowMs - tracker.lastRerouteTimestampMs >= config.rerouteCooldownMs;
      shouldTriggerReroute = cooldownElapsed;
      statusMessage = shouldTriggerReroute
        ? "You're off route. Recalculating fastest path…"
        : `Off route by ${Math.round(deviationM)} m. Recalculating shortly…`;
    } else {
      statusMessage = `Off route (${Math.round(deviationM)} m). Confirming reroute…`;
    }
  } else if (deviationM <= backOnRouteLimitM) {
    tracker.consecutiveOffRouteCount = 0;
    if (tracker.state === 'OFF_ROUTE') {
      tracker.state = 'NAVIGATING';
      statusMessage = 'Back on planned campus route.';
    }
  }

  // 8. Monotonic Route Progress Update (Never accumulate false distance when stationary or off-route)
  if (!isStationary && tracker.state === 'NAVIGATING') {
    if (bestCandidateS >= tracker.establishedProgressM) {
      tracker.establishedProgressM = bestCandidateS;
      tracker.backwardConfirmCount = 0;
    } else {
      // Only allow backward progress rebase if user genuinely walked backward > 15m for 3 consecutive high-accuracy fixes
      const backDelta = tracker.establishedProgressM - bestCandidateS;
      if (backDelta > 15 && accuracyM <= 18 && deviationM <= 18) {
        tracker.backwardConfirmCount += 1;
        if (tracker.backwardConfirmCount >= 3) {
          tracker.establishedProgressM = bestCandidateS;
          tracker.backwardConfirmCount = 0;
        }
      } else {
        tracker.backwardConfirmCount = 0;
      }
    }
  }

  if (bestSeg && tracker.smoothedHeadingDeg === null) {
    tracker.smoothedHeadingDeg = bestSeg.bearingDeg;
  }

  // 9. Multi-Entrance Persistent Arrival Detection (triggers at ANY valid red-dot entrance of destination!)
  let distToDestM = haversineM(
    fix.latitude,
    fix.longitude,
    compiled.destinationLat,
    compiled.destinationLng
  );
  for (const [elat, elng] of compiled.destinationEntrances) {
    const dEntr = haversineM(fix.latitude, fix.longitude, elat, elng);
    if (dEntr < distToDestM) {
      distToDestM = dEntr;
    }
  }
  const remainingAlongRouteM = Math.max(0, compiled.totalDistanceM - tracker.establishedProgressM);
  const effectiveArrivalRadiusM = Math.min(
    26,
    Math.max(config.arrivalThresholdM, 0.7 * accuracyM)
  );

  if (
    distToDestM <= effectiveArrivalRadiusM ||
    (remainingAlongRouteM <= 10 && distToDestM <= effectiveArrivalRadiusM + 8)
  ) {
    // Immediate arrival confirmation when standing right at an entrance doorway (<= 11m with good GPS)
    const arrivalInc = distToDestM <= 11 && accuracyM <= 18 ? 2 : 1;
    tracker.consecutiveArrivalCount += arrivalInc;
    if (tracker.consecutiveArrivalCount >= config.arrivalPersistenceCount) {
      tracker.state = 'ARRIVED';
      tracker.establishedProgressM = compiled.totalDistanceM;
      statusMessage = `You have arrived at ${compiled.route.to.label}.`;
    }
  } else {
    tracker.consecutiveArrivalCount = 0;
  }

  tracker.lastSnapshot = buildSnapshotFromProgress(
    tracker,
    tracker.establishedProgressM,
    deviationM,
    accuracyM,
    isStationary,
    shouldTriggerReroute,
    statusMessage,
    nowMs
  );
  return tracker.lastSnapshot;
}
