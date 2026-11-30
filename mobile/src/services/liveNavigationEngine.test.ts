/**
 * Automated Verification Suite for RVCE Campus Navigator Real-Time GPS Navigation Engine
 * (`mobile/src/services/liveNavigationEngine.ts`)
 *
 * Run with: npx tsx mobile/src/services/liveNavigationEngine.test.ts
 */

import assert from 'node:assert/strict';
import { computeCampusRouteOffline, haversineM } from './campusRouter';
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
} from './liveNavigationEngine';

function runTests() {
  console.log('=== RVCE Real-Time GPS Navigation Engine Verification Suite ===');

  // Compute a real multi-segment curved route on the 512-edge RVCE pathway graph:
  // Main Mysuru Road Gate (12.924631, 77.49904) -> EEE Block (12.924100, 77.499919)
  const route = computeCampusRouteOffline({
    fromLat: 12.924631,
    fromLng: 77.49904,
    toLat: 12.92252,
    toLng: 77.50051,
    mode: 'WALKING',
    fromLabel: 'Main Mysuru Road Gate',
    toLabel: 'CSE Block',
  });

  const straightLineDist = haversineM(
    route.from.lat,
    route.from.lng,
    route.to.lat,
    route.to.lng
  );
  assert.ok(
    route.total_distance_m > straightLineDist + 15,
    'Route distance must follow curved campus pathways, not straight-line distance'
  );
  console.log(
    `[PASS] 1. Pathway Graph Route: ${route.total_distance_m}m along pathways vs ${Math.round(straightLineDist)}m straight-line (${route.steps.length} steps)`
  );

  // Test 2: State Machine Lifecycle (IDLE -> ROUTE_PREVIEW -> NAVIGATING -> PAUSED -> NAVIGATING)
  const tracker = createNavigationTracker();
  assert.equal(tracker.state, 'IDLE');

  const previewSnap = loadRoutePreview(tracker, route, 1000);
  assert.equal(previewSnap.state, 'ROUTE_PREVIEW');
  assert.equal(previewSnap.travelledDistanceM, 0);
  assert.equal(previewSnap.remainingDistanceM, previewSnap.totalRouteDistanceM);

  const navStartSnap = startActiveNavigation(tracker, null, 2000);
  assert.equal(navStartSnap.state, 'NAVIGATING');

  const pausedSnap = pauseActiveNavigation(tracker, 3000);
  assert.equal(pausedSnap.state, 'PAUSED');

  const resumedSnap = resumeActiveNavigation(tracker, 4000);
  assert.equal(resumedSnap.state, 'NAVIGATING');
  console.log('[PASS] 2. Navigation State Machine Transitions (IDLE -> ROUTE_PREVIEW -> NAVIGATING -> PAUSED -> NAVIGATING)');

  // Collect real vertices along the compiled route
  const compiled = tracker.compiled!;
  assert.ok(compiled.segments.length >= 3, 'Compiled route must have multiple pathway segments');

  // Test 3: Moving along the route increases travelledDistanceM and decreases remainingDistanceM along route geometry
  let tNow = 10_000;
  const seg0 = compiled.segments[0];
  const segMid = compiled.segments[Math.floor(compiled.segments.length / 2)];

  const fixStart: GpsFix = {
    latitude: seg0.startLat,
    longitude: seg0.startLng,
    accuracy: 6,
    timestamp: tNow,
    speed: 1.3,
  };
  const snapAtStart = updateNavigationWithGpsFix(tracker, fixStart, tNow);
  assert.equal(snapAtStart.state, 'NAVIGATING');
  assert.ok(snapAtStart.travelledDistanceM <= 5);

  tNow += 45_000;
  const fixMid: GpsFix = {
    latitude: segMid.endLat,
    longitude: segMid.endLng,
    accuracy: 6,
    timestamp: tNow,
    speed: 1.3,
  };
  const snapAtMid = updateNavigationWithGpsFix(tracker, fixMid, tNow);
  assert.ok(
    snapAtMid.travelledDistanceM > 40,
    `Expected meaningful travelled distance > 40m, got ${snapAtMid.travelledDistanceM}m`
  );
  assert.equal(
    snapAtMid.travelledDistanceM + snapAtMid.remainingDistanceM,
    snapAtMid.totalRouteDistanceM,
    'Travelled + Remaining must equal Total Route Distance along pathway geometry'
  );
  const directMidToDest = haversineM(
    fixMid.latitude,
    fixMid.longitude,
    route.to.lat,
    route.to.lng
  );
  assert.ok(
    snapAtMid.remainingDistanceM >= Math.floor(directMidToDest),
    'Remaining distance must be along-route distance (>= straight-line distance)'
  );
  console.log(
    `[PASS] 3. Along-Route Progress: travelled=${snapAtMid.travelledDistanceM}m, remaining=${snapAtMid.remainingDistanceM}m (${snapAtMid.progressPercent}%), nextStepIn=${snapAtMid.distanceToNextStepM}m, ETA=${snapAtMid.etaFormatted}`
  );

  // Test 4: Stationary GPS Jitter Suppression (20 noisy readings while standing still)
  const establishedBeforeStationary = snapAtMid.travelledDistanceM;
  for (let i = 0; i < 20; i++) {
    tNow += 1500;
    const jitterLat = fixMid.latitude + (i % 2 === 0 ? 0.000012 : -0.000012); // ~1.3m jitter
    const jitterLng = fixMid.longitude + (i % 3 === 0 ? 0.00001 : -0.00001);
    const snapJitter = updateNavigationWithGpsFix(
      tracker,
      {
        latitude: jitterLat,
        longitude: jitterLng,
        accuracy: 10,
        timestamp: tNow,
        speed: 0.05,
      },
      tNow
    );
    assert.equal(
      snapJitter.travelledDistanceM,
      establishedBeforeStationary,
      'Stationary GPS jitter must NEVER accumulate false distance travelled'
    );
  }
  console.log(
    `[PASS] 4. Stationary Jitter Suppression: 20 noisy GPS fixes produced 0m false distance accumulation (held at ${establishedBeforeStationary}m)`
  );

  // Test 5: Monotonicity under backward GPS noise spike
  tNow += 2000;
  const noisyBackwardFix: GpsFix = {
    latitude: seg0.endLat,
    longitude: seg0.endLng,
    accuracy: 14,
    timestamp: tNow,
    speed: 1.1,
  };
  const snapBackSpike = updateNavigationWithGpsFix(tracker, noisyBackwardFix, tNow);
  assert.equal(
    snapBackSpike.travelledDistanceM,
    establishedBeforeStationary,
    'Single backward GPS spike must not cause progress to jump backward'
  );
  console.log('[PASS] 5. Monotonic Progress Protection: backward GPS noise spike rejected');

  // Test 6: Poor Accuracy & Stale Fix Rejection
  tNow += 2000;
  const poorAccSnap = updateNavigationWithGpsFix(
    tracker,
    {
      latitude: segMid.endLat + 0.0005,
      longitude: segMid.endLng + 0.0005,
      accuracy: 110, // > 65m threshold
      timestamp: tNow,
    },
    tNow
  );
  assert.equal(poorAccSnap.accuracyQuality, 'POOR');
  assert.equal(poorAccSnap.travelledDistanceM, establishedBeforeStationary);
  console.log('[PASS] 6. Poor Accuracy GPS Fix (±110m) safely held without corrupting route progress');

  // Test 7: Off-Route Persistence & Rerouting
  // 1st off-route fix (~55m away from route) should NOT trigger OFF_ROUTE yet
  tNow += 2000;
  const offLat = segMid.endLat + 0.00055; // ~61m North
  const offLng = segMid.endLng + 0.00055;
  const offSnap1 = updateNavigationWithGpsFix(
    tracker,
    { latitude: offLat, longitude: offLng, accuracy: 8, timestamp: tNow, speed: 1.3 },
    tNow
  );
  assert.equal(offSnap1.state, 'NAVIGATING', '1st off-route fix must not prematurely declare OFF_ROUTE');
  assert.equal(offSnap1.shouldTriggerReroute, false);

  // 2nd off-route fix
  tNow += 2000;
  const offSnap2 = updateNavigationWithGpsFix(
    tracker,
    { latitude: offLat + 0.00003, longitude: offLng, accuracy: 8, timestamp: tNow, speed: 1.3 },
    tNow
  );
  assert.equal(offSnap2.state, 'NAVIGATING');

  // 3rd consecutive off-route fix -> triggers OFF_ROUTE & shouldTriggerReroute
  tNow += 2000;
  const offSnap3 = updateNavigationWithGpsFix(
    tracker,
    { latitude: offLat + 0.00006, longitude: offLng, accuracy: 8, timestamp: tNow, speed: 1.3 },
    tNow
  );
  assert.equal(offSnap3.state, 'OFF_ROUTE');
  assert.equal(offSnap3.shouldTriggerReroute, true);

  // Transition to REROUTING and rebase with recalculated route from current off-route GPS position
  const reroutingSnap = beginReroutingState(tracker, tNow);
  assert.equal(reroutingSnap.state, 'REROUTING');

  const newRoute = computeCampusRouteOffline({
    fromLat: offLat + 0.00006,
    fromLng: offLng,
    toLat: route.to.lat,
    toLng: route.to.lng,
    mode: 'WALKING',
    fromLabel: 'Current GPS Position',
    toLabel: 'CSE Block',
  });
  tNow += 1000;
  const rebasedSnap = rebaseNavigationAfterReroute(
    tracker,
    newRoute,
    { latitude: offLat + 0.00006, longitude: offLng, accuracy: 8, timestamp: tNow },
    tNow
  );
  assert.equal(rebasedSnap.state, 'NAVIGATING');
  assert.equal(rebasedSnap.consecutiveOffRouteCount, 0);
  console.log(
    `[PASS] 7. Off-Route Persistence (3 fixes) & Reroute Rebase: new route length=${rebasedSnap.totalRouteDistanceM}m`
  );

  // Test 8: Location Unavailable & Recovery
  tNow += 2000;
  const unavailSnap = markLocationUnavailable(tracker, 'GPS disabled', tNow);
  assert.equal(unavailSnap.state, 'LOCATION_UNAVAILABLE');

  // Test 9: Persistent Arrival Detection (requires 2 consecutive fixes within arrival radius)
  tNow += 2000;
  const destFix1: GpsFix = {
    latitude: route.to.lat + 0.00003, // ~3.3m from destination
    longitude: route.to.lng,
    accuracy: 7,
    timestamp: tNow,
    speed: 1.1,
  };
  const arrSnap1 = updateNavigationWithGpsFix(tracker, destFix1, tNow);
  assert.equal(
    arrSnap1.state,
    'NAVIGATING',
    '1st arrival fix recovers from LOCATION_UNAVAILABLE and awaits 2nd confirmation fix'
  );

  tNow += 1500;
  const destFix2: GpsFix = {
    latitude: route.to.lat + 0.00001, // ~1.1m from destination
    longitude: route.to.lng,
    accuracy: 6,
    timestamp: tNow,
    speed: 0.4,
  };
  const arrSnap2 = updateNavigationWithGpsFix(tracker, destFix2, tNow);
  assert.equal(arrSnap2.state, 'ARRIVED');
  assert.equal(arrSnap2.remainingDistanceM, 0);
  assert.equal(arrSnap2.progressPercent, 100);
  console.log('[PASS] 8 & 9. Location Recovery & Persistent Arrival Confirmation (100% completed, 0m remaining)');

  const resetSnap = stopAndResetNavigation(tracker, tNow + 1000);
  assert.equal(resetSnap.state, 'IDLE');
  console.log('=== ALL 9 REAL-TIME GPS NAVIGATION ENGINE TESTS PASSED ===');
}

runTests();
