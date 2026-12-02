// Public non-secret Cloud API base URL for TechLab (Vercel 24/7 unified backend).
// Mirrors `firebaseClientDefaults` in `src/services/firebase/app.ts`: keeps production,
// preview APK builds, and teammates' Expo Go sessions working out of the box without
// manually sharing `.env`, while allowing local overrides via `EXPO_PUBLIC_*_URL`.
export const DEFAULT_TECHLAB_CLOUD_API_URL = 'https://techlab-payment-sandbox.vercel.app';

export function resolveCloudApiBaseUrl(configured: string | undefined): string {
  const trimmed = configured?.trim();
  if (trimmed) return trimmed.replace(/\/+$/, '');
  return DEFAULT_TECHLAB_CLOUD_API_URL;
}

export function resolvePermissionAiEndpoint(configured: string | undefined): string {
  const trimmed = configured?.trim();
  if (trimmed) return trimmed;
  return `${DEFAULT_TECHLAB_CLOUD_API_URL}/permission/classify`;
}
