import type {ManagedSuitePackageSource} from './suite/source.js';
import {SessionController} from './controller.js';
import {CoreError, safeError, upstreamFacts} from './errors.js';
import {USAGE_MAX_WINDOW_DAYS} from './validation.js';
import {CLIENT_PEER_FRAME, CLIENT_PEER_HEARTBEAT_MS, type ClientPeerLeases} from './suite/client-peers.js';

export const ROUTES = Object.freeze({
  state: '/api/hanamesh/core/state',
  suiteSource: '/api/hanamesh/core/suite-source',
  suiteDeclaration: '/api/hanamesh/core/suite-declaration',
  consent: '/api/hanamesh/core/consent',
  consentPromptShown: '/api/hanamesh/core/consent/prompt-shown',
  server: '/api/hanamesh/core/server',
  website: '/api/hanamesh/core/website',
  register: '/api/hanamesh/core/device/register',
  rebind: '/api/hanamesh/core/device/rebind',
  health: '/api/hanamesh/core/health',
  points: '/api/hanamesh/core/points',
  accountView: '/api/hanamesh/core/account-view',
  activity: '/api/hanamesh/core/activity',
  healthRecheck: '/api/hanamesh/core/health/recheck',
  refresh: '/api/hanamesh/core/refresh',
  openExternal: '/api/hanamesh/core/open-external',
  bindLink: '/api/hanamesh/core/bind-link',
  diagnostics: '/api/hanamesh/core/diagnostics',
  clientPeerLease: '/api/hanamesh/core/client-peer-lease',
});
const ROUTE_PATHS = new Set<string>(Object.values(ROUTES));

function activityQuery(url: URL): {from?: string; to?: string; after?: string} {
  if (!url.search) return {};
  const keys = [...url.searchParams.keys()];
  if (keys.length < 2 || keys.length > 3 || keys.some(key => !['from', 'to', 'after'].includes(key)) || new Set(keys).size !== keys.length) throw new CoreError('CORE_INPUT_INVALID', 400);
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const after = url.searchParams.get('after');
  const canonical = (value: string | null): value is string => value !== null && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value;
  if (!canonical(from) || !canonical(to) || Date.parse(to) <= Date.parse(from) || Date.parse(to) - Date.parse(from) > USAGE_MAX_WINDOW_DAYS * 86400000 || Date.parse(to) > Date.now() + 60_000 ||
      (after !== null && !/^[A-Za-z0-9_-]{1,512}$/u.test(after))) throw new CoreError('CORE_INPUT_INVALID', 400);
  return {...(after === null ? {} : {after}), from, to};
}

function response(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {status, headers: {'content-type': 'application/json', 'cache-control': 'no-store'}});
}

export function createRouteHandler(controller: SessionController, dshAdmitted = false, clientPeers?: Pick<ClientPeerLeases, 'open'>, suiteSource?:ManagedSuitePackageSource, clientPeerHeartbeatMs: number = CLIENT_PEER_HEARTBEAT_MS, onLinkFailure?: (error: unknown) => void): (request: Request) => Promise<Response> {
  return async request => {
    try {
      const url = new URL(request.url);
      if (url.hash || (url.search && url.pathname !== ROUTES.activity && url.pathname !== ROUTES.accountView)) return response({error: {code: 'CORE_NOT_FOUND'}}, 404);
      if (!ROUTE_PATHS.has(url.pathname)) return response({error: {code: 'CORE_NOT_FOUND'}}, 404);
      if(url.pathname===ROUTES.accountView&&request.method==='GET'){
        const section=url.searchParams.get('section');
        const keys=[...url.searchParams.keys()];
        if(!section||keys.some(key=>!['section','cursor','hanaId'].includes(key))||new Set(keys).size!==keys.length)throw new CoreError('CORE_INPUT_INVALID',400);
        return response(await controller.accountView(section,url.searchParams.get('cursor'),url.searchParams.get('hanaId')));
      }
      if (url.pathname === ROUTES.suiteDeclaration) {
        if (request.method !== 'GET') return response({error: {code: 'CORE_METHOD_NOT_ALLOWED'}}, 405);
        return response(await controller.service.getSuiteDeclaration!({registry: 'https://registry.npmjs.org/'}));
      }
      if(url.pathname===ROUTES.suiteSource&&request.method==='GET'){if(!suiteSource)throw new CoreError('CORE_SUITE_SOURCE_CAPABILITY_UNAVAILABLE',503);return response({...suiteSource.service.getState(),configuration:suiteSource.getConfiguration()});}
      if (url.pathname === ROUTES.state || url.pathname === ROUTES.diagnostics || url.pathname === ROUTES.health || url.pathname === ROUTES.points || url.pathname === ROUTES.activity) {
        if (request.method !== 'GET') return response({error: {code: 'CORE_METHOD_NOT_ALLOWED'}}, 405);
        if (url.pathname === ROUTES.state) return response(controller.state());
        if (url.pathname === ROUTES.health) return response(controller.service.getHealth());
        if (url.pathname === ROUTES.points) return response(await controller.points());
        if (url.pathname === ROUTES.activity) return response(await controller.activity(activityQuery(url)));
        return response(controller.diagnostics());
      }
      if (request.method !== 'POST') return response({error: {code: 'CORE_METHOD_NOT_ALLOWED'}}, 405);
      // Desktop validates its app origin then strips it before forwarding. Only a route
      // reached through DSH Connection's authenticated admission may accept that carrier.
      if (!dshAdmitted || request.headers.has('origin')) requireSameCarrierOrigin(request);
      if (url.pathname === ROUTES.register) return response(await controller.register());
      if (url.pathname === ROUTES.healthRecheck) return response(await controller.recheckHealth());
      if (url.pathname === ROUTES.refresh) return response(await controller.refresh());
      if (url.pathname === ROUTES.bindLink) {
        try { return response(await controller.bindLink()); } catch (error) { onLinkFailure?.(error); throw error; }
      }
      if (url.pathname === ROUTES.consentPromptShown) return response(await controller.markConsentPromptShown());
      const contentType = request.headers.get('content-type')?.split(';', 1)[0]?.trim();
      if (contentType !== 'application/json') throw new CoreError('CORE_INPUT_INVALID', 415);
      const declaredLength = Number(request.headers.get('content-length') ?? '0');
      if (Number.isFinite(declaredLength) && declaredLength > 4096) throw new CoreError('CORE_INPUT_INVALID', 413);
      const body = await request.text();
      if (Buffer.byteLength(body, 'utf8') > 4096) throw new CoreError('CORE_INPUT_INVALID', 413);
      let parsed: unknown;
      try { parsed = JSON.parse(body); } catch { throw new CoreError('CORE_INPUT_INVALID', 400); }
      if (url.pathname === ROUTES.rebind) {
        if (!parsed || typeof parsed !== 'object' || Object.keys(parsed).length !== 1 ||
            !('deviceId' in parsed) || typeof parsed.deviceId !== 'string') throw new CoreError('CORE_INPUT_INVALID',400);
        return response(await controller.rebind(parsed.deviceId));
      }
      if(url.pathname===ROUTES.accountView){if(url.search)throw new CoreError('CORE_INPUT_INVALID',400);return response(await controller.accountAction(parsed));}
      if(url.pathname===ROUTES.suiteSource){if(!suiteSource)throw new CoreError('CORE_SUITE_SOURCE_CAPABILITY_UNAVAILABLE',503);return response(await suiteSource.configure(parsed));}
      if (url.pathname === ROUTES.clientPeerLease) {
        if (!clientPeers) throw new CoreError('CORE_SUITE_CLIENT_PEER_CAPABILITY_UNAVAILABLE', 503);
        const lease = clientPeers.open(parsed, request.signal);
        if (!lease.ok) {
          if (request.signal.aborted) return new Response(null, {status: 204});
          return response({error: lease.error}, lease.error.code === 'CORE_SUITE_CLIENT_PEER_INVALID' ? 400 : 409);
        }
        let cancelled = false;
        let heartbeat: ReturnType<typeof setInterval> | undefined;
        try {
        const body = new ReadableStream<Uint8Array>({
          start(stream) {
            stream.enqueue(CLIENT_PEER_FRAME);
            // Native HTTP forwarding expires a body that stays idle for five minutes.
            heartbeat = setInterval(() => stream.enqueue(CLIENT_PEER_FRAME), clientPeerHeartbeatMs);
            heartbeat.unref();
            void lease.closed.then(() => {clearInterval(heartbeat); if (!cancelled) stream.close();});
          },
          cancel() {cancelled = true; clearInterval(heartbeat); lease.close();},
        });
        // no-transform: Host gzip would otherwise hold every small frame inside zlib, so no byte reaches the forwarder.
        return new Response(body, {headers: {'content-type': 'application/octet-stream', 'cache-control': 'no-store, no-transform', 'x-content-type-options': 'nosniff'}});
        } catch (error) {clearInterval(heartbeat); lease.close(); throw error;}
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length !== 1) throw new CoreError('CORE_INPUT_INVALID', 400);
      if (url.pathname === ROUTES.openExternal) {
        const target = (parsed as {url?: unknown}).url;
        if (typeof target !== 'string') throw new CoreError('CORE_INPUT_INVALID', 400);
        return response(controller.openExternal(target));
      }
      if (url.pathname === ROUTES.server) {
        if (!('serverOrigin' in parsed)) throw new CoreError('CORE_INPUT_INVALID', 400);
        const serverOrigin = (parsed as {serverOrigin?: unknown}).serverOrigin;
        if (serverOrigin !== null && typeof serverOrigin !== 'string') throw new CoreError('CORE_INPUT_INVALID', 400);
        return response(await controller.setServerOrigin(serverOrigin));
      }
      if (url.pathname === ROUTES.website) {
        if(!('websiteOrigin' in parsed))throw new CoreError('CORE_INPUT_INVALID',400);
        const website=(parsed as {websiteOrigin?:unknown}).websiteOrigin;
        if(website!==null&&typeof website!=='string')throw new CoreError('CORE_INPUT_INVALID',400);
        return response(await controller.setWebsiteOrigin(website));
      }
      if (!('state' in parsed)) throw new CoreError('CORE_INPUT_INVALID', 400);
      const state = (parsed as {state?: unknown}).state;
      if (state !== 'granted' && state !== 'withheld') throw new CoreError('CORE_INPUT_INVALID', 400);
      return response(await controller.setConsent(state));
    } catch (error) {
      const safe = safeError(error);
      return response({error: {code: safe.code, message: safe.message, ...upstreamFacts(safe)}}, safe.status);
    }
  };
}

export function requireSameCarrierOrigin(request: Request): void {
  const origin = request.headers.get('origin');
  const requestOrigin = new URL(request.url).origin;
  const host = request.headers.get('host');
  const fetchSite = request.headers.get('sec-fetch-site');
  let parsedOrigin: URL | null = null;
  try { parsedOrigin = origin ? new URL(origin) : null; } catch { /* rejected below */ }
  const allowedProtocol = parsedOrigin?.protocol === 'http:' || parsedOrigin?.protocol === 'https:';
  const canonicalOrigin = parsedOrigin !== null && origin === parsedOrigin.origin;
  const carrierMatches = parsedOrigin !== null && (host ? parsedOrigin.host === host : parsedOrigin.origin === requestOrigin);
  if (!allowedProtocol || !canonicalOrigin || !carrierMatches || (fetchSite !== null && fetchSite !== 'same-origin')) throw new CoreError('CORE_INPUT_INVALID', 403);
}
