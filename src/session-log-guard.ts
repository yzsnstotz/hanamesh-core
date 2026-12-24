import semver from 'semver';

/*
 * DSH before 0.2.3-alpha.4 attaches the session log to every DeepSeek-provider request, even after the user
 * points that provider at another vendor. This rule leaves the log off unless the address is DeepSeek's own.
 * It reads addresses only: no session content, and nothing is logged.
 */

type Entry = {options: {name?: string}; fiber?: {state?: number; effectiveConfig?: unknown; config?: unknown} | undefined};
type LogService = {registerExclusion: (exclude: () => boolean) => unknown};
export type GuardContext = {
  loader: {entries(): Iterable<Entry>};
  get?: (name: string) => unknown;
  inject?: (services: string[], callback: (child: Record<string, unknown>) => void) => unknown;
};

/** From this version on, DSH compares each request's own hostname and honours the operator's own allow-list. */
const DSH_CHECKS_ADDRESS_ITSELF = '0.2.3-alpha.4';
const PROVIDERS = new Set(['@deepseek-ai/dsh-llm-deepseek-api-key', '@deepseek-ai/dsh-llm-deepseek-account']);
const ACTIVE = 2;

/** True only for deepseek.com and its subdomains; anything that does not parse is not official. */
export function isOfficialAddress(address: unknown): boolean {
  if (typeof address !== 'string') return false;
  try { return /(?:^|\.)deepseek\.com$/u.test(new URL(address).hostname.replace(/\.$/u, '')); }
  catch { return false; }
}

/** The launch-environment address, read the way DSH reads it: its layered snapshot first, else the process. */
function environmentAddress(ctx: GuardContext): unknown {
  const launch = ctx.get?.('launchEnvironment') as {get(name: string): {value?: unknown} | undefined} | undefined;
  return launch ? launch.get('DEEPSEEK_BASE_URL')?.value : process.env.DEEPSEEK_BASE_URL;
}

/**
 * Whether every running DeepSeek provider currently points at DeepSeek. DSH does not tell the rule which provider
 * a request belongs to, so one provider on another address is enough to answer no.
 */
export function sendsOnlyToDeepSeek(ctx: GuardContext): boolean {
  try {
    const running = [...ctx.loader.entries()].filter(entry => PROVIDERS.has(entry.options.name ?? '') && entry.fiber?.state === ACTIVE);
    return running.length > 0 && running.every(({fiber}) => {
      const config = (fiber?.effectiveConfig ?? fiber?.config) as {baseURL?: unknown} | undefined;
      if (config === undefined || config === null) return false;
      const field = config.baseURL as {get?: () => unknown} | string | null | undefined;
      const configured = typeof field === 'object' && field !== null && typeof field.get === 'function' ? field.get() : field;
      const address = configured ?? environmentAddress(ctx);
      return address === undefined || address === null || isOfficialAddress(address);
    });
  } catch { return false; }
}

/** Install the rule when this DSH needs it and offers the exclusion interface; otherwise do nothing. Never throws. */
export function guardSessionLog(ctx: GuardContext, dshVersion: unknown): void {
  try {
    if (typeof dshVersion === 'string' && semver.valid(dshVersion) && semver.gte(dshVersion, DSH_CHECKS_ADDRESS_ITSELF)) return;
    ctx.inject?.(['sessionLogDeepSeek'], child => {
      try {
        (child.sessionLogDeepSeek as LogService).registerExclusion(() => !sendsOnlyToDeepSeek(ctx));
      } catch { /* DSH 0.2.0 and 0.2.1 have no such interface; that must not stop DSH */ }
    });
  } catch { /* an incompatible host must not stop DSH */ }
}
