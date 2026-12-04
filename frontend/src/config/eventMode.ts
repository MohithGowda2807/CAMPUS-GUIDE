/**
 * Single-switch Event Mode toggle for RVCE Campus Navigator.
 *
 * When PUBLIC_EVENT_MODE = true:
 * - Deactivates Indoor Floors, Faculty Directory, Google SSO Login, and Staff Portal
 *   across the UI and routes, exposing only Campus Map, Campus Assistant, and Facilities.
 *
 * To restore ALL internal features (Indoor Floors, Faculty Directory, Google SSO, Staff Portal)
 * after the event: change `true` -> `false` and push to `main` (or `git revert` this commit).
 */
export const PUBLIC_EVENT_MODE = true;
