import {CoreError} from './errors.js';

/** A failed website link as one of Usage's listed codes; null when nothing is broken (consent off, settings changed). */
export function linkFailureCode(error: unknown): 'NETWORK' | 'PERMISSION' | 'UNKNOWN' | null {
  if (!(error instanceof CoreError)) return 'UNKNOWN';
  if (['CORE_CONSENT_REQUIRED', 'CORE_CONFIGURATION_CHANGED', 'CORE_WEBSITE_CONFIGURATION_REQUIRED', 'CORE_URL_NOT_ALLOWED', 'CORE_DISPOSED'].includes(error.code)) return null;
  if (error.code === 'CORE_UPSTREAM_UNAVAILABLE' || [502, 503, 504].includes(error.upstreamStatus ?? 0)) return 'NETWORK';
  return error.upstreamStatus === 401 || error.upstreamStatus === 403 ? 'PERMISSION' : 'UNKNOWN';
}
/** Usage alone decides whether the code is kept or sent. Its absence or failure never changes the link's own answer. */
export function reportLinkFailure(usage: () => unknown, error: unknown): void {
  const errorCode = linkFailureCode(error);
  if (errorCode === null) return;
  try {
    const service = usage() as {reportPluginError?: (input: {errorCode: string; stage: string}) => Promise<unknown>} | undefined;
    void Promise.resolve(service?.reportPluginError?.({errorCode, stage: 'bind'})).catch(() => undefined);
  } catch { /* an unreadable service is the same as none */ }
}
