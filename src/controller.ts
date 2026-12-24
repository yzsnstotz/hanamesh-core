import {assessLegacyInstallation} from './suite/legacy.js';
import type {LegacyInstallationFacts} from './suite/types.js';
import {ACCOUNT_LEDGER_LIMIT, accountCursor, accountRead, accountWrite, personalId, safeSegment} from './account-view.js';
import {createBindLink} from './bind-link.js';
import {createHash} from 'node:crypto';
import type {CoreStore, PluginConfig, StoredCoreSnapshot} from './contracts.js';
import type {HanaMeshCoreContract, HealthSnapshot, RequestSignatureInput, ConsentPrompt} from './contract.js';
import {createDevice, requestNonce, signWithDevice, type StoredDevice} from './device.js';
import {CoreError, safeError, upstreamError, upstreamJson, upstreamFacts} from './errors.js';
import {registerDevice} from './registration.js';
import {ServerTransport} from './transport.js';
import {openExternal as openSystemExternal} from './external.js';
import {configOf, publicJson, serverOriginOf, snapshotOf} from './validation.js';
import type {SharedDeviceStore} from './shared-device.js';
import type {SuiteDeclaration, SuiteDeclarationRequest} from './suite/types.js';
import {SUITE_MANIFEST} from './suite/index.js';
import {SuiteDeclarationService} from './suite/service.js';
import {RegistryMetadataReader} from './suite/registry.js';
import {OWN_PACKAGE, OWN_PROFILE} from './suite/own.js';

const COLD_HEALTH: HealthSnapshot = Object.freeze({revision: 0, mode: 'repair', components: Object.freeze([]), fault: 'CHECK_NOT_RUN'});
interface HealthProvider {getHealth(): HealthSnapshot; recheck(): Promise<HealthSnapshot>}
/** `availability` is Usage's own completeness verdict for the window (`unavailable` = part of it is past the server's raw
 *  retention or not exactly recoverable); `null` = the server did not say. The numbers are kept either way. */
type Contributions = {status: 'unavailable'; reason: string; upstreamStatus?: number} | {status: 'ready'; windowDays: number; availability: 'available' | 'unavailable' | null; actions: {install: number; open: number; use: number; uninstall: number}};
const DAY_MS = 86_400_000;
const UNREGISTERED = Object.freeze({status: 'unregistered', principalId: null, registeredAt: null, lastError: null, attempts: 0} as const);
/** T2 custody `GET /v1/custody/me/points`: every number is 分 (points), never a token amount. `pending` is this device's
 *  unbound-device balance, which the server moves into the account the moment the device is bound. */
const BREAKDOWN_KEYS = Object.freeze(['install', 'open', 'use', 'claimBonus', 'creatorMirror', 'launchInitiator'] as const);
type BreakdownKey = (typeof BREAKDOWN_KEYS)[number];
type HanaName = {displayName: string | null; displayNameStatus: 'ready' | 'not-found' | 'failed'; displayNameReason: string | null; upstreamStatus?: number};
type UserPoints = {install:number;open:number;use:number;launchInitiator:number;total:number};
type CreatorReward = {claimBonus:number;creatorMirror:number;total:number};
type PointTotals = {userPoints:number;pendingUserPoints:number;creatorReward:number;unclassified:number};
type PointSplit = {userPoints:UserPoints|null;pendingUserPoints:UserPoints|null;creatorReward:CreatorReward|null;unclassified:number|null};
function pointObject<K extends string>(value:unknown,keys:readonly K[]):Record<K,number>|null {
  if(!value||typeof value!=='object')return null;
  const record=value as Record<string,unknown>;
  return Object.fromEntries(keys.map(key=>[key,amount(record[key])])) as Record<K,number>;
}
export type HanaPoints = HanaName & PointSplit & {hanaId: string; displayName: string | null; points: number; pending: number; breakdown: Record<BreakdownKey, number>};
type Points =
  | {status: 'unavailable'; reason: string; upstreamStatus?: number; totalPoints: 0; pendingTotal: 0; hanas: readonly HanaPoints[]}
  | {status: 'ready'; reason: null; totalPoints: number; pendingTotal: number; subtotals:PointTotals|null; bindingStatus:'BOUND'|'UNBOUND'; hanas: readonly HanaPoints[]};
const properties=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const wireRows=(value:unknown):Record<string,unknown>[]=>{
  if(!Array.isArray(value))throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID',502);
  return value.map(properties);
};
const pointsUnavailable = (reason: string, facts: {upstreamStatus?: number} = {}): Points => Object.freeze({status: 'unavailable', reason, ...facts, totalPoints: 0, pendingTotal: 0, hanas: Object.freeze([] as HanaPoints[])} as const);
const amount = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID', 502);
  return value;
};
function hanaPoints(value: unknown): HanaPoints {
  const row = value as {hanaId?: unknown; points?: unknown; pending?: unknown; breakdown?: Record<string, unknown>;userPoints?:unknown;pendingUserPoints?:unknown;creatorReward?:unknown;unclassified?:unknown} | null;
  if (!row || typeof row !== 'object' || typeof row.hanaId !== 'string' || !row.hanaId || row.hanaId.length > 200) throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID', 502);
  const breakdown = {} as Record<BreakdownKey, number>;
  for (const key of BREAKDOWN_KEYS) breakdown[key] = row.breakdown?.[key] === undefined ? 0 : amount(row.breakdown[key]);
  const userKeys=['install','open','use','launchInitiator','total'] as const;
  const split:PointSplit={
    userPoints:pointObject(row.userPoints,userKeys),pendingUserPoints:pointObject(row.pendingUserPoints,userKeys),
    creatorReward:pointObject(row.creatorReward,['claimBonus','creatorMirror','total'] as const),
    unclassified:row.unclassified===undefined?null:amount(row.unclassified),
  };
  return Object.freeze({...split,hanaId: row.hanaId, displayName: null, displayNameStatus: 'not-found', displayNameReason: null, points: amount(row.points), pending: amount(row.pending), breakdown: Object.freeze(breakdown)});
}
type ActivityAction = 'install' | 'open' | 'use' | 'uninstall';
type ActivityItem = {hanaRef: string; action: ActivityAction; occurredAt: string};
type ActivityWindow = {from: string; to: string};
type ActivityPage = {status: 'ready' | 'unavailable'; reason: string | null; upstreamStatus?: number; items: readonly ActivityItem[]; nextAfter: string | null; window: ActivityWindow | null};
const activityUnavailable = (reason: string, facts: {upstreamStatus?: number} = {}): ActivityPage => ({status: 'unavailable', reason, ...facts, items: [], nextAfter: null, window: null});
const activityItem = (value: unknown, window: ActivityWindow): ActivityItem => {
  const row = value as Record<string, unknown> | null;
  if (!row || typeof row !== 'object' || typeof row.hanaRef !== 'string' || !row.hanaRef || row.hanaRef.length > 200 ||
      !['install', 'open', 'use', 'uninstall'].includes(String(row.action)) || typeof row.occurredAt !== 'string' ||
      Number.isNaN(Date.parse(row.occurredAt)) || new Date(row.occurredAt).toISOString() !== row.occurredAt ||
      row.occurredAt < window.from || row.occurredAt >= window.to) throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID', 502);
  return {hanaRef: row.hanaRef, action: row.action as ActivityAction, occurredAt: row.occurredAt};
};
/** usage >=0.2.0-rc.3 contributions `account`: the GitHub account name of the bound canonical principal. Older servers omit it -> null. */
type LinkedAccount = {provider: 'github'; displayName: string};
const linkedAccount = (value: unknown): LinkedAccount | null => {
  const v = value as {provider?: unknown; displayName?: unknown} | null | undefined;
  return v && v.provider === 'github' && typeof v.displayName === 'string' && v.displayName.length > 0 && v.displayName.length <= 120 ? Object.freeze({provider: 'github', displayName: v.displayName}) : null;
};

/** J1.S4 machine-wide identity. `source` says how this client arrived at it: `existing` (already the shared identity),
 *  `created` (first client, new key), `migrated` (this client's pre-J1.S4 identity became the shared one), `adopted`
 *  (no local identity, took the shared one), `conflict` (this client's own identity lost to the shared one and was kept
 *  under `replacedDevices`). `failed` never creates or replaces an identity: signing stays CORE_NOT_READY until repaired. */
type IdentitySource = 'existing' | 'created' | 'migrated' | 'adopted' | 'conflict';
type Identity = {
  status: 'shared' | 'local-only' | 'failed';
  location: string | null;
  source: IdentitySource | null;
  reason: 'CORE_DEVICE_CORRUPT' | 'CORE_DEVICE_STORE_UNAVAILABLE' | 'CORE_DEVICE_RETIRED' | null;
  /** OS errno behind CORE_DEVICE_STORE_UNAVAILABLE (EACCES, ENOSPC, …); null otherwise. */
  detail: string | null;
  replacedDeviceIds: readonly string[];
};

export class SessionController {
  readonly #config: Required<PluginConfig>;
  readonly #store: CoreStore;
  readonly #fetcher: typeof fetch | undefined;
  #transport: ServerTransport;
  #profileTransport: ServerTransport;
  /** Address set in Core's settings page (storage domain); null = the plugin config `serverOrigin` is effective. */
  #serverOverride: string | null = null;
  /** A stored override that no longer validates; the configured origin is effective and the state says so. */
  #serverOriginFault: 'CORE_ORIGIN_REJECTED' | null = null;
  /** Bumped on every effective server change: results of requests to the previous server are never committed. */
  #serverGeneration = 0;
  #consentGeneration = 0;
  #consentPromptWrite: Promise<{shownAt: string}> | null = null;
  readonly #shared: SharedDeviceStore | null;
  #identity: Identity;
  #state: StoredCoreSnapshot;
  #publishTail: Promise<void> = Promise.resolve();
  #disposed = false;
  #websiteOverride: string | null = null;
  #websiteOriginFault: string | null = null;
  #websiteGeneration = 0;
  #configurationWrites = 0;
  #registrationFailure: {code: string; status: number; upstreamStatus?: number; persistence: string | null} | null = null;
  #registrationRecovery: {state: 'checking' | 'recovered' | 'failed' | 'blocked'; message: string; nextAttemptAt: string | null; principalChanged: boolean} | null = null;
  #recoveryInFlight: Promise<boolean> | null = null;
  #recoveryAttemptAt: number | null = null;
  #contributionsTimer: ReturnType<typeof setInterval> | null = null;
  #health: HealthProvider | null = null;
  #suite: {read(request?: SuiteDeclarationRequest): Promise<SuiteDeclaration>} | null = null;
  #usageReady: (() => boolean) | null = null;
  #contributions: Contributions = Object.freeze({status: 'unavailable', reason: 'NOT_CONNECTED'});
  #contributionsCheckedAt = 0;
  #points: Points = pointsUnavailable('NOT_CONNECTED');
  #pointsCheckedAt = 0;
  readonly #hanaNames = new Map<string, HanaName>();
  #bound: boolean | null = null;
  #account: LinkedAccount | null = null;
  readonly #consentListeners = new Set<(state: 'granted' | 'withheld', changedAt: string) => void>();
  readonly service: HanaMeshCoreContract;
  private constructor(config: PluginConfig, store: CoreStore, fetcher?: typeof fetch, shared: SharedDeviceStore | null = null) {
    this.#config = configOf(config);
    this.#store = store;
    this.#shared = shared;
    this.#fetcher = fetcher;
    this.#state = snapshotOf(store.read());
    const stored = this.#state.serverOriginOverride ?? null;
    if (stored !== null) {
      try { this.#serverOverride = serverOriginOf(stored); } catch { this.#serverOriginFault = 'CORE_ORIGIN_REJECTED'; }
    }
    const storedWebsite = this.#state.websiteOriginOverride ?? null;
    if (storedWebsite !== null) {try {this.#websiteOverride = serverOriginOf(storedWebsite);} catch {this.#websiteOriginFault = 'CORE_ORIGIN_REJECTED';}}
    [this.#transport, this.#profileTransport] = this.#transportsFor(this.#serverOrigin());
    this.#identity = this.#identityOf(shared ? 'failed' : 'local-only', null, null);
    const unobservedSuite = new SuiteDeclarationService({manifest: SUITE_MANIFEST,
      profile: OWN_PROFILE, core: OWN_PACKAGE, nodeVersion: process.versions.node,
      inventory: {observe: async () => []}, bundleInventory: async () => null, coreInventory: async () => ({kind: 'unreadable'}), peerVersion: async () => null,
      registry: new RegistryMetadataReader({timeoutMs: this.#config.timeoutMs, maxResponseBytes: this.#config.maxResponseBytes, localTestRegistries: this.#config.suiteLocalTestRegistries})});
    this.service = Object.freeze({
      protocolVersion: '1' as const,
      getDeviceId: () => this.#device().deviceId,
      getPublicKey: () => this.#device().publicKey,
      sign: (bytes: Uint8Array) => signWithDevice(this.#device(), bytes),
      signRequest: (input: RequestSignatureInput) => this.#signRequest(input),
      getConsent: () => this.#deviceRetired() ? 'withheld' : this.#state.consent.state,
      getConsentChangedAt: () => this.#state.consent.changedAt,
      isDeviceRetired: (id: string) => this.#shared?.isRetired?.(id) === true ||
        (this.#state.device?.deviceId === id && this.#revoked()),
      verifyDeviceRevocation: async (id: string, origin: string) => {
        if (id !== this.#state.device?.deviceId || origin !== this.#serverOrigin()) return false;
        if (!this.#revoked()) await this.#recoverRegistration(null, this.#serverGeneration, true);
        return this.#state.device?.deviceId === id && this.#revoked();
      },
      onConsentChange: (listener: (state: 'granted' | 'withheld', changedAt: string) => void) => {
        this.#consentListeners.add(listener);
        return () => { this.#consentListeners.delete(listener); };
      },
      getSession: () => this.#session(),
      getServerOrigin: () => this.#serverOrigin(),
      getHealth: () => this.#health?.getHealth() ?? COLD_HEALTH,
      assessLegacyInstallation: (facts: LegacyInstallationFacts) => {
        if (this.#disposed) return Promise.reject(new CoreError('CORE_DISPOSED', 503));
        return assessLegacyInstallation(facts);
      },
      getSuiteDeclaration: (request?: SuiteDeclarationRequest) => {
        if (this.#disposed) return Promise.reject(new CoreError('CORE_DISPOSED', 503));
        return (this.#suite ?? unobservedSuite).read(request);
      },
    });
  }

  attachSuite(provider: {read(request?: SuiteDeclarationRequest): Promise<SuiteDeclaration>}): void {
    if (this.#suite || this.#disposed) throw new CoreError(this.#disposed ? 'CORE_DISPOSED' : 'CORE_INPUT_INVALID', 409);
    this.#suite = provider;
  }

  #serverOrigin(): string | null { return this.#serverOverride ?? this.#config.serverOrigin; }

  #transportsFor(origin: string | null): [ServerTransport, ServerTransport] {
    return [
      new ServerTransport(origin, this.#config.timeoutMs, this.#fetcher, this.#config.maxResponseBytes),
      new ServerTransport(origin, Math.min(this.#config.profileTimeoutMs, this.#config.timeoutMs), this.#fetcher, this.#config.maxResponseBytes),
    ];
  }

  /** `sharedDevice` is the product path (dsh.mjs always passes it). Without it the identity is this client's own
   *  storage only, and `state().identity.status` says `local-only`. */
  static async create(config: PluginConfig, store: CoreStore, options: {fetcher?: typeof fetch; sharedDevice?: SharedDeviceStore} = {}): Promise<SessionController> {
    const controller = new SessionController(config, store, options.fetcher, options.sharedDevice ?? null);
    if (controller.#shared) await controller.#resolveSharedIdentity();
    else if (controller.#state.device === null) {
      await controller.#publish(current => ({...current, revision: current.revision + 1, device: createDevice()}));
      controller.#identity = controller.#identityOf('local-only', 'created', null);
    } else controller.#identity = controller.#identityOf('local-only', 'existing', null);
    return controller;
  }

  #identityOf(status: Identity['status'], source: IdentitySource | null, reason: Identity['reason'], detail: string | null = null): Identity {
    return Object.freeze({status, location: this.#shared?.location ?? null, source, reason, detail,
      replacedDeviceIds: Object.freeze((this.#state.replacedDevices ?? []).map(device => device.deviceId))});
  }

  /** Never invents an identity on failure: an unreadable or corrupt shared file leaves this client not ready, with the
   *  reason and file location in `state().identity`, and leaves both the shared file and this client's storage untouched. */
  async #resolveSharedIdentity(): Promise<void> {
    const shared = this.#shared!;
    let local = this.#state.device;
    let device: StoredDevice;
    let source: IdentitySource;
    try {
      const retired = local && shared.isRetired?.(local.deviceId);
      if (retired && local) {
        this.#consentGeneration++;
        this.#stopContributions();
        this.#bound = null; this.#account = null; this.#registrationRecovery = null;
        this.#points = pointsUnavailable('CONSENT_WITHHELD'); this.#pointsCheckedAt = 0;
        this.#contributions = Object.freeze({status:'unavailable',reason:'CONSENT_WITHHELD'});
        if (shared.forget) await shared.forget(local.deviceId);
      }
      const surviving = this.#state.replacedDevices?.filter(row=>!shared.isRetired?.(row.deviceId));
      if (retired || surviving?.length !== this.#state.replacedDevices?.length) {
        await this.#publish(current => ({
          ...current, revision:current.revision+1, replacedDevices:surviving ?? [],
          ...(retired ? {
            device:null, consent:{state:'withheld' as const,changedAt:new Date().toISOString()},
            registration:{status:'unregistered' as const,principalId:null,registeredAt:null,lastError:null,attempts:0},
          } : {}),
        }));
        local = this.#state.device;
      }
      const existing = await shared.read();
      if (existing) {
        device = existing;
        source = local === null ? 'adopted' : local.deviceId === existing.deviceId ? 'existing' : 'conflict';
      } else {
        const candidate = local ?? createDevice();
        device = await shared.claim(candidate);
        source = device.deviceId === candidate.deviceId ? (local ? 'migrated' : 'created') : (local ? 'conflict' : 'adopted');
      }
    } catch (error) {
      const reason = error instanceof CoreError && error.code === 'CORE_DEVICE_CORRUPT' ? 'CORE_DEVICE_CORRUPT' : 'CORE_DEVICE_STORE_UNAVAILABLE';
      const detail = (error as {detail?: unknown} | null)?.detail;
      this.#identity = this.#identityOf('failed', null, reason, typeof detail === 'string' ? detail : error instanceof CoreError ? null : String((error as Error)?.message ?? error));
      return;
    }
    if (local?.deviceId !== device.deviceId) {
      const replacedAt = new Date().toISOString();
      // Decided against the serialized `current`, so overlapping resolutions (two refreshes) record a replacement once.
      await this.#publish(current => {
        if (current.device?.deviceId === device.deviceId) return current;
        const replaced = current.device;
        return {...current, revision: current.revision + 1, device, ...(replaced === null ? {} : {
          replacedDevices: [...(current.replacedDevices ?? []), {...replaced, replacedAt}],
          // The server registration belonged to the replaced key; the shared identity registers itself.
          registration: {status: 'unregistered', principalId: null, registeredAt: null, lastError: null, attempts: 0},
        })};
      });
    }
    this.#identity = this.#identityOf('shared', source, null);
  }

  #deviceRetired(): boolean {
    return this.#state.device !== null && this.#shared?.isRetired?.(this.#state.device.deviceId) === true;
  }

  #device() {
    if (this.#disposed) throw new CoreError('CORE_DISPOSED', 503);
    if (this.#identity.status === 'failed' || !this.#state.device) throw new CoreError('CORE_NOT_READY', 503);
    if (this.#deviceRetired()) throw new CoreError('CORE_DEVICE_RETIRED', 409);
    return this.#state.device;
  }

  async #publish(update: StoredCoreSnapshot | ((current: StoredCoreSnapshot) => StoredCoreSnapshot)): Promise<void> {
    const publish = this.#publishTail.then(async () => {
      if (this.#disposed) throw new CoreError('CORE_DISPOSED', 503);
      const next = typeof update === 'function' ? update(this.#state) : update;
      await this.#store.publish(next);
      this.#state = snapshotOf(next);
    });
    this.#publishTail = publish.catch(() => undefined);
    await publish;
  }

  #session() {
    const device = this.#device();
    return Object.freeze({
      protocolVersion: '1' as const,
      deviceId: device.deviceId,
      registration: this.#state.registration.status,
      principalId: this.#state.registration.principalId,
      bound: this.#bound,
      serverReachable: this.#state.serverObservation.reachable,
      checkedAt: this.#state.serverObservation.checkedAt,
      reason: this.#state.registration.lastError,
    });
  }

  async #signRequest(input: RequestSignatureInput) {
    if (!input || typeof input.method !== 'string' || typeof input.path !== 'string' || (input.body !== null && !(input.body instanceof Uint8Array))) throw new CoreError('CORE_INPUT_INVALID', 400);
    const timestamp = Date.now().toString(); // identity: Unix milliseconds, ±300 s
    let nonce = requestNonce();
    if (this.#config.authNonceSource === 'server') {
      const response = await this.#transport.request('/v1/identity/devices/challenge', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({purpose: 'auth'})});
      if (!response.ok) throw await upstreamError(response);
      const challenge = await upstreamJson(response) as {nonce?: unknown};
      if (typeof challenge.nonce !== 'string' || !challenge.nonce) throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID', 502);
      nonce = challenge.nonce;
    }
    const bodyHash = createHash('sha256').update(input.body ?? new Uint8Array()).digest('hex');
    // O1 servers verify over the bare route path (identity `/v1/identity/me`, usage `/v1/usage/me/contributions`): PATH = pathname, no query/fragment.
    const pathname = input.path.replace(/[?#].*$/u, '');
    if (!pathname.startsWith('/') || pathname.includes('|')) throw new CoreError('CORE_INPUT_INVALID', 400);
    // identity docs/API.md: `METHOD|PATH|TIMESTAMP|NONCE|sha256(body)` (P1 A1-1: identity API.md is authoritative).
    const canonical = new TextEncoder().encode(`${input.method.toUpperCase()}|${pathname}|${timestamp}|${nonce}|${bodyHash}`);
    return Object.freeze({
      'x-hm-device-id': this.#device().deviceId,
      'x-hm-timestamp': timestamp,
      'x-hm-nonce': nonce,
      'x-hm-signature': Buffer.from(signWithDevice(this.#device(), canonical)).toString('base64url'),
    });
  }

  #revoked(): boolean {
    return this.#state.registration.lastError === 'CORE_DEVICE_REVOKED' && this.#state.consent.state === 'withheld';
  }

  async #markRevoked(current: () => boolean): Promise<void> {
    const changedAt = new Date().toISOString();
    await this.#publish(state => !current() ? state : {...state, revision: state.revision + 1,
      consent: {state:'withheld', changedAt},
      registration: {...UNREGISTERED, status:'failed', lastError:'CORE_DEVICE_REVOKED'}});
    if (!this.#revoked() || this.#state.consent.changedAt !== changedAt) return;
    this.#consentGeneration++;
    this.#stopContributions();
    this.#bound = false; this.#account = null;
    this.#points = pointsUnavailable('CONSENT_WITHHELD'); this.#pointsCheckedAt = 0;
    this.#contributions = Object.freeze({status:'unavailable',reason:'CONSENT_WITHHELD'});
    this.#registrationRecovery = {state:'blocked',message:'设备授权已撤销，已在网站解绑。请重新绑定。',nextAttemptAt:null,principalChanged:false};
    for (const listener of this.#consentListeners) {
      try { listener('withheld', changedAt); } catch { /* isolate listeners */ }
    }
  }

  #rebinding = false;
  async rebind(deviceId: string): Promise<unknown> {
    if (this.#rebinding || !this.#revoked() || !deviceId || this.#state.device?.deviceId !== deviceId)
      throw new CoreError('CORE_DEVICE_CHANGED',409);
    this.#rebinding = true;
    try {
      if (this.#shared) {
        if (!this.#shared.forget) throw new CoreError('CORE_DEVICE_STORE_UNAVAILABLE',503);
        await this.#shared.forget(deviceId);
        await this.#resolveSharedIdentity();
        if (this.#identity.status === 'failed') throw new CoreError('CORE_DEVICE_STORE_UNAVAILABLE',503);
      } else {
        await this.#publish(state => ({...state,revision:state.revision+1,device:createDevice(),registration:{...UNREGISTERED}}));
      }
      this.#registrationRecovery = null; this.#registrationFailure = null;
      this.#bound = null; this.#account = null; this.#hanaNames.clear();
      return this.state();
    } finally { this.#rebinding = false; }
  }

  async setConsent(state: 'granted' | 'withheld'): Promise<{state: 'granted' | 'withheld'; changedAt: string}> {
    if (state !== 'granted' && state !== 'withheld') throw new CoreError('CORE_INPUT_INVALID', 400);
    if (this.#revoked() || this.#rebinding) throw new CoreError('CORE_DEVICE_REVOKED',409);
    this.#consentGeneration++;
    this.#registrationRecovery = null; this.#recoveryAttemptAt = null; this.#recoveryInFlight = null;
    const changedAt = new Date().toISOString();
    this.#pointsCheckedAt = 0;
    await this.#publish(current => ({...current, revision: current.revision + 1, consent: {state, changedAt}}));
    for (const listener of this.#consentListeners) {
      try { listener(state, changedAt); } catch { /* listener isolation is part of the contract */ }
    }
    // Registration sends the device key and label to the server, so it waits for consent. Withdrawing does not
    // unregister: Usage needs the registration to send the server-side deletion.
    if (state === 'granted') {
      if (this.#state.registration.status === 'registered') this.startContributions();
      else void this.startRegistration().catch(() => undefined); // failure is kept in registration.lastError / registrationFailure
    } else this.#stopContributions();
    return {state, changedAt};
  }

  /** Core settings page "服务端": null clears the override (back to the plugin config). Registration belongs to a server,
   *  so a change of the effective origin resets it, drops every server-owned cache and re-registers when consent allows. */
  async setServerOrigin(input: string | null): Promise<unknown> {
    if (input !== null && typeof input !== 'string') throw new CoreError('CORE_INPUT_INVALID', 400);
    const override = input === null ? null : serverOriginOf(input);
    const next = override ?? this.#config.serverOrigin;
    const changed = next !== this.#serverOrigin();
    if (changed && (this.#revoked() || this.#rebinding)) throw new CoreError('CORE_DEVICE_REVOKED',409);
    if (changed) this.#serverGeneration++;
    this.#configurationWrites++; this.#websiteGeneration++;
    try {
    await this.#publish(current => ({...current, revision: current.revision + 1, serverOriginOverride: override,
      ...(changed ? {registration: {...UNREGISTERED}, serverObservation: {reachable: null, checkedAt: null}} : {})}));
    this.#serverOverride = override;
    this.#serverOriginFault = null;
    if (changed) {
    this.#stopContributions();
    this.#transport.dispose();
    this.#profileTransport.dispose();
    [this.#transport, this.#profileTransport] = this.#transportsFor(next);
    this.#registrationFailure = null;
    this.#registrationRecovery = null; this.#recoveryAttemptAt = null; this.#recoveryInFlight = null;
    this.#contributions = Object.freeze({status: 'unavailable', reason: 'NOT_CONNECTED'});
    this.#contributionsCheckedAt = 0;
    this.#points = pointsUnavailable('NOT_CONNECTED');
    this.#pointsCheckedAt = 0;
    this.#hanaNames.clear();
    this.#bound = null;
    this.#account = null;
    if (this.#state.consent.state === 'granted') void this.startRegistration().catch(() => undefined);
    }
    } finally {this.#configurationWrites--;this.#websiteGeneration++;}
    return this.state();
  }

  async register(): Promise<ReturnType<HanaMeshCoreContract['getSession']>> {
    if (this.#state.consent.state !== 'granted') throw new CoreError('CORE_CONSENT_REQUIRED', 409);
    const attempts = this.#state.registration.attempts + 1;
    const checkedAt = new Date().toISOString();
    const generation = this.#serverGeneration;
    const consentGeneration = this.#consentGeneration;
    const transport = this.#transport;
    const same = (): boolean => generation === this.#serverGeneration && consentGeneration === this.#consentGeneration && !this.#disposed && this.#state.consent.state === 'granted';
    try {
      if (!transport.configured) throw new CoreError('CORE_SERVER_NOT_CONFIGURED', 503);
      const result = await registerDevice(transport, this.#device(), undefined, same);
      // The server changed meanwhile: this registration belongs to the old one and is not recorded.
      if (!same()) return this.#session();
      await this.#publish(state => !same() ? state : {...state, revision: state.revision + 1,
        registration: {status: 'registered', principalId: result.principalId, registeredAt: checkedAt, lastError: null, attempts},
        serverObservation: {reachable: true, checkedAt},
      });
      if (same()) this.#registrationFailure = null;
      return this.#session();
    } catch (error) {
      if (!same()) return this.#session();
      const safe = safeError(error);
      if (safe.upstreamStatus === 401 && safe.code === 'IDENTITY_DEVICE_REVOKED') {
        await this.#markRevoked(same);
        throw new CoreError('CORE_DEVICE_REVOKED',409);
      }
      this.#registrationFailure = {code: safe.code, status: safe.status, ...upstreamFacts(safe), persistence: null};
      try { await this.#publish(current => !same() ? current : ({...current, revision: current.revision + 1,
        registration: {...current.registration, status: 'failed', lastError: safe.code === 'CORE_DEVICE_REVOKED' ? 'CORE_UPSTREAM_HTTP_ERROR' : safe.code, attempts},
        serverObservation: {reachable: safe.upstreamStatus !== undefined || safe.code === 'CORE_DEVICE_ID_MISMATCH' || safe.code === 'CORE_UPSTREAM_RESPONSE_INVALID', checkedAt},
      })); } catch {
        this.#registrationFailure = {code: safe.code, status: safe.status, ...upstreamFacts(safe), persistence: 'CORE_STORAGE_UNAVAILABLE'};
        throw new CoreError('CORE_STORAGE_UNAVAILABLE', 503);
      }
      throw safe;
    }
  }

  /** Activation and consent grant. Without consent nothing is sent; the settings page shows "打开数据授权后注册". */
  async startRegistration(): Promise<void> {
    if (!this.#transport.configured || this.#disposed || this.#identity.status === 'failed') return;
    if (this.#state.consent.state !== 'granted') return;
    await this.register();
    if (this.#state.registration.status === 'registered') this.startContributions();
  }

  #stopContributions(): void {
    if (this.#contributionsTimer) clearInterval(this.#contributionsTimer);
    this.#contributionsTimer = null;
  }

  startContributions(): void {
    if (!this.#transport.configured || this.#disposed || this.#contributionsTimer || this.#state.consent.state !== 'granted') return;
    void this.refreshContributions();
    this.#contributionsTimer = setInterval(() => { void this.refreshContributions(); }, this.#config.contributionIntervalMs);
    this.#contributionsTimer.unref();
  }

  attachHealth(provider: HealthProvider): void {
    if (this.#health) throw new CoreError('CORE_INPUT_INVALID', 409);
    this.#health = provider;
  }

  attachUsageProbe(probe: () => boolean): void {
    if (this.#usageReady) throw new CoreError('CORE_INPUT_INVALID', 409);
    this.#usageReady = probe;
  }

  recheckHealth(): Promise<HealthSnapshot> {
    if (!this.#health) throw new CoreError('CORE_NOT_READY', 503);
    return this.#health.recheck();
  }

  #websiteOrigin(): string | null {return this.#websiteOverride ?? this.#config.websiteOrigin;}
  #websiteBinding() {
    if(this.#configurationWrites>0)return {ready:false,reason:'CORE_CONFIGURATION_CHANGED',message:'地址正在保存，请完成后重新点击绑定。'};
    const server=this.#serverOrigin(),website=this.#websiteOrigin();
    const local=(origin:string):boolean=>['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname);
    const missing=!server||!website;
    const mismatch=!!server&&!!website&&((local(server)&&!local(website))||(server!==this.#config.serverOrigin&&this.#websiteOverride===null));
    return {ready:!missing&&!mismatch,reason:mismatch?'CORE_WEBSITE_CONFIGURATION_REQUIRED':missing?'CORE_URL_NOT_ALLOWED':null,
      message:mismatch?'服务端已改为本机或非默认地址；请在同一处设置对应的网站地址。本机服务端只能使用本机网站，设置前不会签发绑定码或打开网站。':missing?'请先设置服务端和网站地址。':null};
  }
  async setWebsiteOrigin(input:string|null):Promise<unknown>{
    if(input!==null&&typeof input!=='string')throw new CoreError('CORE_INPUT_INVALID',400);
    const override=input===null?null:serverOriginOf(input);
    this.#configurationWrites++;this.#websiteGeneration++;
    try {await this.#publish(current=>({...current,revision:current.revision+1,websiteOriginOverride:override}));
      this.#websiteOverride=override;this.#websiteOriginFault=null;
    }finally{this.#configurationWrites--;this.#websiteGeneration++;}
    return this.state();
  }
  #websiteFacts(){return {websiteOrigin:this.#websiteOrigin(),websiteOriginSource:this.#websiteOverride===null?'config':'setting',configuredWebsiteOrigin:this.#config.websiteOrigin,websiteOriginFault:this.#websiteOriginFault,websiteBinding:this.#websiteBinding()};}

  openExternal(url: string): {opened: boolean; reason?: 'DISABLED'} {
    const websiteReason=this.#websiteBinding().reason;
    if(websiteReason==='CORE_WEBSITE_CONFIGURATION_REQUIRED'||websiteReason==='CORE_CONFIGURATION_CHANGED')throw new CoreError(websiteReason,409);
    return openSystemExternal(url, this.#websiteOrigin(), this.#config.allowSystemBrowser);
  }

  /** Website bind landing (O2 `/me/bind` with the original challenge and advisory expiry metadata): a server `bind` challenge nonce signed by this device. */
  async bindLink(): Promise<{url: string; expiresAt: string}> {
    const device = this.#device();
    const websiteReason=this.#websiteBinding().reason;
    if(websiteReason==='CORE_WEBSITE_CONFIGURATION_REQUIRED'||websiteReason==='CORE_CONFIGURATION_CHANGED')throw new CoreError(websiteReason,409);
    if (!this.#transport.configured || !this.#websiteOrigin()) throw new CoreError('CORE_URL_NOT_ALLOWED', 409);
    if (this.#state.consent.state !== 'granted') throw new CoreError('CORE_CONSENT_REQUIRED', 409);
    const serverGeneration=this.#serverGeneration,websiteGeneration=this.#websiteGeneration,website=this.#websiteOrigin()!;
    const response = await this.#transport.request('/v1/identity/devices/challenge', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({purpose: 'bind'})});
    if (!response.ok) throw await upstreamError(response);
    let challenge: {nonce?: unknown; expiresAt?: unknown};
    try { challenge = await upstreamJson(response) as {nonce?: unknown; expiresAt?: unknown}; } catch (error) { throw safeError(error); }
    if(serverGeneration!==this.#serverGeneration||websiteGeneration!==this.#websiteGeneration)throw new CoreError('CORE_CONFIGURATION_CHANGED',409);
    return createBindLink(website, device, challenge);
  }

  /** A Usage denial alone is not proof that the server forgot the device. Verify with Identity first.
   * Revocation/replay never cause re-registration; signature-invalid is ambiguous (missing record/time/signature).
   * Re-registration uses the same key, single flight, at most once per visible contribution interval. */
  async #recoverRegistration(response: Response | null, generation: number, verifyOnly = false): Promise<boolean> {
    const consentGeneration = this.#consentGeneration;
    const current = (): boolean => generation === this.#serverGeneration && consentGeneration === this.#consentGeneration && !this.#disposed && this.#state.consent.state === 'granted';
    if ((response !== null && ![401, 403].includes(response.status)) || !current()) return false;
    const transport = this.#transport;
    const identityRequest = async (): Promise<Response> => {
      const headers = await this.#signRequest({method: 'GET', path: '/v1/identity/me', body: null});
      if (!current()) throw new CoreError('CORE_CONSENT_REQUIRED', 409);
      return transport.request('/v1/identity/me', {method: 'GET', headers});
    };
    const verification = await identityRequest();
    if (!current()) return false;
    const retryVerification = response === null && this.#registrationRecovery?.state === 'failed' && verification.ok;
    if (verification.ok && !retryVerification) return false;
    const verificationError = retryVerification ? null : await upstreamError(verification);
    const code = verificationError?.code;
    if (verification.status !== 401 && !retryVerification) throw verificationError!;
    if (!current()) return false;
    if (code === 'IDENTITY_DEVICE_REVOKED') { await this.#markRevoked(current); return false; }
    if (verifyOnly) return false;
    if (code === 'IDENTITY_DEVICE_REPLAY') {
      this.#registrationRecovery = {state: 'blocked', message: '服务端拒绝了重放的设备请求；不会自动重新注册，请检查时间与请求签名。', nextAttemptAt: null, principalChanged: false};
      await this.#publish(state => !current() ? state : {...state, revision: state.revision + 1, registration: {...state.registration, status: 'failed', lastError: 'CORE_DEVICE_REPLAY'}});
      return false;
    }
    if (!current()) return false;
    if (!retryVerification && code !== 'IDENTITY_DEVICE_SIGNATURE_INVALID') throw verificationError!;
    if (this.#recoveryInFlight) return this.#recoveryInFlight;
    if (this.#recoveryAttemptAt !== null && Date.now() - this.#recoveryAttemptAt < this.#config.contributionIntervalMs) return false;
    this.#recoveryAttemptAt = Date.now();
    const previousPrincipal = this.#state.registration.principalId;
    const recovery = (async (): Promise<boolean> => {
      this.#registrationRecovery = {state: 'checking', message: '服务端无法验证本设备（可能记录缺失或签名、时间有问题）；正在用原设备密钥重新注册并核对。', nextAttemptAt: null, principalChanged: false};
      this.#bound = null; this.#account = null; this.#points = pointsUnavailable('NOT_REGISTERED'); this.#contributions = {status: 'unavailable', reason: 'NOT_REGISTERED'};
      try {
        await this.#publish(state => !current() ? state : {...state, revision: state.revision + 1, registration: {...state.registration, status: 'failed', principalId: null, registeredAt: null, lastError: 'CORE_DEVICE_REVALIDATING'}});
        if (!current()) return false;
        await this.register();
        if (!current()) return false;
        const confirmed = await identityRequest();
        if (!current()) return false;
        if (!confirmed.ok) throw await upstreamError(confirmed);
        const payload = await upstreamJson(confirmed) as {principal?: {principalId?: unknown}};
        if (!current()) return false;
        if (payload.principal?.principalId !== this.#state.registration.principalId) throw new CoreError('CORE_DEVICE_REVALIDATION_FAILED', 503);
        this.#registrationRecovery = {state: 'recovered', message: '已用原设备密钥重新注册，服务端校验通过；请核对网站账号绑定，数据恢复前的积分不会由客户端重建。', nextAttemptAt: null, principalChanged: previousPrincipal !== this.#state.registration.principalId};
        return true;
      } catch (error) {
        if (!current()) return false;
        this.#registrationRecovery = {state: 'failed', message: '设备重新注册或校验尚未完成；请核对服务端与本机时间，将按贡献检查间隔自动重试。', nextAttemptAt: new Date((this.#recoveryAttemptAt ?? Date.now()) + this.#config.contributionIntervalMs).toISOString(), principalChanged: false};
        await this.#publish(state => !current() ? state : {...state, revision: state.revision + 1, registration: {...state.registration, status: 'failed', lastError: safeError(error).code}});
        this.#registrationFailure={code:safeError(error).code,status:safeError(error).status,...upstreamFacts(safeError(error)),persistence:null};
        throw error;
      }
    })();
    this.#recoveryInFlight = recovery;
    try { return await recovery; } finally { if (this.#recoveryInFlight === recovery) this.#recoveryInFlight = null; }
  }

  async refreshContributions(): Promise<Contributions> {
    if (!this.#transport.configured) {
      this.#contributions = Object.freeze({status: 'unavailable', reason: 'NOT_CONNECTED'});
      return this.#contributions;
    }
    if (this.#state.consent.state !== 'granted') {
      this.#contributions = Object.freeze({status: 'unavailable', reason: 'CONSENT_WITHHELD'});
      return this.#contributions;
    }
    // An interrupted post-registration verification must retry even when Usage now accepts the device.
    const generation = this.#serverGeneration;
    const consentGeneration = this.#consentGeneration;
    const current = (): boolean => generation === this.#serverGeneration && consentGeneration === this.#consentGeneration && !this.#disposed && this.#state.consent.state === 'granted';
    if (this.#registrationRecovery?.state === 'failed' && (this.#recoveryAttemptAt === null || Date.now() - this.#recoveryAttemptAt >= this.#config.contributionIntervalMs)) {
      try { await this.#recoverRegistration(null, generation); } catch { /* original request still reports transport availability */ }
      if (!current()) return this.#contributions;
    }
    if (Date.now() - this.#contributionsCheckedAt < this.#config.contributionIntervalMs && this.#contributions.status === 'ready') return this.#contributions;
    const windowDays = this.#config.contributionWindowDays;
    const to = new Date();
    const from = new Date(to.getTime() - windowDays * DAY_MS);
    const path = `/v1/usage/me/contributions?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`;
    const transport = this.#transport;
    let next: Contributions;
    try {
      const headers = await this.#signRequest({method: 'GET', path, body: null});
      if (!current()) return this.#contributions;
      let response = await transport.request(path, {method: 'GET', headers});
      if (!response.ok && await this.#recoverRegistration(response, generation)) {
        if (!current()) return this.#contributions;
        const retryHeaders = await this.#signRequest({method: 'GET', path, body: null});
        if (!current()) return this.#contributions;
        response = await transport.request(path, {method: 'GET', headers: retryHeaders});
      }
      if (!current()) return this.#contributions;
      if (!response.ok) throw await upstreamError(response);
      const payload = await upstreamJson(response) as {bound?: unknown; account?: unknown; availability?: unknown; byHana?: Array<{actions?: Partial<Record<'install' | 'open' | 'use' | 'uninstall', unknown>>}>};
      if (!Array.isArray(payload.byHana)) throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID', 502);
      const availability = payload.availability === undefined ? null : payload.availability;
      if (availability !== null && availability !== 'available' && availability !== 'unavailable') throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID', 502);
      const actions = {install: 0, open: 0, use: 0, uninstall: 0};
      for (const row of payload.byHana) for (const key of Object.keys(actions) as Array<keyof typeof actions>) {
        const value = row.actions?.[key];
        if (!Number.isSafeInteger(value) || (value as number) < 0) throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID', 502);
        actions[key] += value as number;
      }
      next = Object.freeze({status: 'ready', windowDays, availability, actions: Object.freeze(actions)});
      if (!current()) return this.#contributions; // answer of the previous server
      this.#contributionsCheckedAt = Date.now();
      this.#bound = typeof payload.bound === 'boolean' ? payload.bound : null;
      this.#account = this.#bound === true ? linkedAccount(payload.account) : null;
    } catch (error) {
      if (!current()) return this.#contributions;
      next = Object.freeze({status: 'unavailable', reason: safeError(error).code, ...upstreamFacts(safeError(error))});
    }
    this.#contributions = next;
    return this.#contributions;
  }

  async refresh(): Promise<unknown> {
    if (!this.#disposed && (this.#identity.status === 'failed' || this.#deviceRetired())) {
      await this.#resolveSharedIdentity();
      if (this.#identity.status === 'failed') return this.state();
      void this.startRegistration().catch(() => undefined);
    }
    this.#contributionsCheckedAt = 0;
    this.#pointsCheckedAt = 0;
    this.#hanaNames.clear();
    await this.refreshContributions();
    await this.refreshPoints();
    return this.state();
  }

  /** T2 "我的 Hana": the device-signed read of the unified points ledger. Consent and registration are checked first so a
   *  user who never opted in gets a readable empty state instead of an upstream error. */
  async refreshPoints(): Promise<Points> {
    if (!this.#transport.configured) return (this.#points = pointsUnavailable('NOT_CONNECTED'));
    if (this.#state.consent.state !== 'granted') return (this.#points = pointsUnavailable('CONSENT_WITHHELD'));
    if (this.#state.registration.status !== 'registered') return (this.#points = pointsUnavailable('NOT_REGISTERED'));
    if (Date.now() - this.#pointsCheckedAt < this.#config.pointsRefreshMs && this.#points.status === 'ready') return this.#points;
    const path = '/v1/custody/me/points';
    const generation = this.#serverGeneration, consentGeneration = this.#consentGeneration;
    const transport = this.#transport;
    try {
      const headers = await this.#signRequest({method: 'GET', path, body: null});
      const response = await transport.request(path, {method: 'GET', headers});
      if (!response.ok) throw await upstreamError(response);
      const payload = await upstreamJson(response) as {bindingStatus?: unknown; hanas?: unknown; totalPoints?: unknown;subtotals?:unknown};
      // Custody's binding status describes the ledger. Usage still owns the session binding indicator.
      if (payload.bindingStatus !== 'UNBOUND' && payload.bindingStatus !== 'BOUND') throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID', 502);
      if (!Array.isArray(payload.hanas)) throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID', 502);
      if (payload.hanas.length > this.#config.maxHanaRows) throw new CoreError('CORE_POINTS_LIMIT_EXCEEDED', 503);
      const hanas = payload.hanas.map(hanaPoints);
      let next = 0;
      const names = new Array<HanaName>(hanas.length);
      await Promise.all(Array.from({length: Math.min(this.#config.catalogConcurrency, hanas.length)}, async () => {
        for (;;) {
          const index = next++;
          if (index >= hanas.length) return;
          names[index] = await this.#hanaName(hanas[index]!.hanaId, generation);
        }
      }));
      const namedHanas = hanas.map((row, index) => Object.freeze({...row, ...names[index]!}));
      const pendingTotal = namedHanas.reduce((sum, row) => sum + row.pending, 0);
      if (generation !== this.#serverGeneration || consentGeneration !== this.#consentGeneration) return this.#points; // answer of the previous server
      this.#points = Object.freeze({status: 'ready', reason: null, totalPoints: amount(payload.totalPoints), pendingTotal, bindingStatus:payload.bindingStatus, subtotals:pointObject(payload.subtotals,['userPoints','pendingUserPoints','creatorReward','unclassified'] as const), hanas: Object.freeze(namedHanas)} as const);
      this.#pointsCheckedAt = Date.now();
    } catch (error) {
      if (generation !== this.#serverGeneration || consentGeneration !== this.#consentGeneration) return this.#points;
      this.#points = pointsUnavailable(safeError(error).code, upstreamFacts(safeError(error)));
    }
    return this.#points;
  }

  async #hanaName(hanaId: string, generation: number): Promise<HanaName> {
    const cached = this.#hanaNames.get(hanaId);
    if (cached) return cached;
    const remember = (name: HanaName): void => { if (generation === this.#serverGeneration) this.#hanaNames.set(hanaId, name); };
    try {
      const response = await this.#profileTransport.request(`/v1/registry/hanas/${encodeURIComponent(hanaId)}`);
      if (response.status === 404) {
        const error = await upstreamError(response);
        if (error.code !== 'REGISTRY_NOT_FOUND') throw error;
        const missing: HanaName = {displayName: null, displayNameStatus: 'not-found', displayNameReason: 'REGISTRY_NOT_FOUND'};
        remember(missing);
        return missing;
      }
      if (!response.ok) throw await upstreamError(response);
      const profile = await upstreamJson(response) as {hanaId?: unknown; displayName?: unknown};
      if (profile.hanaId !== hanaId || typeof profile.displayName !== 'string' || !profile.displayName.trim() || profile.displayName.length > 120) throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID', 502);
      const result: HanaName = {displayName: profile.displayName.trim(), displayNameStatus: 'ready', displayNameReason: null};
      remember(result);
      return result;
    } catch (error) {
      // Failure is visible beside authoritative points and never cached as absence.
      return {displayName: null, displayNameStatus: 'failed', displayNameReason: safeError(error).code, ...upstreamFacts(safeError(error))};
    }
  }

  /** Usage's device-signed raw events are observations, not a per-event points ledger. */
  async activity(query: {from?: string; to?: string; after?: string} = {}): Promise<ActivityPage> {
    if (!this.#transport.configured) return activityUnavailable('NOT_CONNECTED');
    if (this.#state.consent.state !== 'granted') return activityUnavailable('CONSENT_WITHHELD');
    if (this.#state.registration.status !== 'registered') return activityUnavailable('NOT_REGISTERED');
    const to = query.to ?? new Date().toISOString();
    const from = query.from ?? new Date(Date.parse(to) - this.#config.contributionWindowDays * DAY_MS).toISOString();
    const window = {from, to};
    const path = `/v1/usage/me/devices/${encodeURIComponent(this.#device().deviceId)}/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&limit=200${query.after ? `&after=${encodeURIComponent(query.after)}` : ''}`;
    try {
      const headers = await this.#signRequest({method: 'GET', path, body: null});
      const response = await this.#transport.request(path, {method: 'GET', headers});
      if (!response.ok) throw await upstreamError(response);
      const payload = await upstreamJson(response) as {items?: unknown; nextAfter?: unknown; window?: ActivityWindow};
      if (!Array.isArray(payload.items) || payload.items.length > 200 || payload.window?.from !== from || payload.window?.to !== to ||
          !(payload.nextAfter === null || (typeof payload.nextAfter === 'string' && /^[A-Za-z0-9_-]{1,512}$/u.test(payload.nextAfter)))) throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID', 502);
      const items = payload.items.map(value => activityItem(value, window));
      for (let i = 1; i < items.length; i++) if (items[i]!.occurredAt < items[i - 1]!.occurredAt) throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID', 502);
      return {status: 'ready', reason: null, items, nextAfter: payload.nextAfter, window};
    } catch (error) { return activityUnavailable(safeError(error).code, upstreamFacts(safeError(error))); }
  }

  async accountView(section:string,cursor:string|null,hanaId:string|null=null):Promise<unknown> {
    if(hanaId!==null&&section!=='pluginLedger')throw new CoreError('CORE_INPUT_INVALID',400);
    if(section==='market'){
      const origin=this.#websiteOrigin();
      if(!origin||cursor!==null)throw new CoreError('CORE_INPUT_INVALID',400);
      const transport=new ServerTransport(origin,this.#config.timeoutMs,this.#fetcher,this.#config.maxResponseBytes);
      try {
        const response=await transport.request('/api/v2/usage-overview');
        if(!response.ok)throw await upstreamError(response);
        const value=await upstreamJson(response) as {status?:unknown;uses7d?:unknown};
        if(!['available','no-data'].includes(String(value?.status)))throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID',502);
        return {uses7d:amount(value.uses7d)};
      } finally {transport.dispose();}
    }
    if(section==='issued'||section==='holdings'||section==='claimDetails')
      return await this.#composedAccountView(section,cursor);
    if(section==='pluginRelations')return await this.#pluginRelations(cursor);
    if(section==='recent'){
      if(cursor!==null)throw new CoreError('CORE_INPUT_INVALID',400);
      return await this.#recentPointCredits();
    }
    const path=accountRead(section,cursor,hanaId);
    const value=await this.#accountRequest(path,section!=='pending');
    if(section==='ledger'||section==='pluginLedger'){
      const items=wireRows(properties(value).items);
      if(items.length>ACCOUNT_LEDGER_LIMIT)throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID',502);
      const nextCursor=items.length===ACCOUNT_LEDGER_LIMIT?items.at(-1)?.id:null;
      if(nextCursor!==null&&(!accountCursor(nextCursor)||nextCursor===cursor))throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID',502);
      return publicJson({items,nextCursor});
    }
    if(section==='saved'||section==='following'){
      const page=this.#registryPage(section,value);
      if(section==='following')return page;
      const generation=this.#serverGeneration;
      const display=new Array<Record<string,unknown>>(page.items.length);
      let position=0;
      await Promise.all(Array.from({length:Math.min(this.#config.catalogConcurrency,display.length)},async()=>{
        while(position<display.length){
          const i=position++,row=page.items[i]!;
          const name=await this.#hanaName(String(row.hanaId),generation);
          display[i]={...row,displayName:name.displayName};
        }
      }));
      if(generation!==this.#serverGeneration||this.#bound!==true)throw new CoreError('CORE_NOT_READY',409);
      return {...page,items:display};
    }
    if(section==='intents'){
      const page=properties(value);
      if(page.nextAfter!==null&&(!accountCursor(page.nextAfter)||page.nextAfter===cursor))throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID',502);
      return {items:wireRows(page.items).map(row=>({id:row.id,kind:row.kind,state:row.state,createdAt:row.createdAt})),nextCursor:page.nextAfter};
    }
    if(section==='authors'){
      const page=value as {items?:Array<Record<string,unknown>>;nextAfter?:unknown};
      if(!Array.isArray(page?.items)||page.items.length>this.#config.maxHanaRows||
        page.nextAfter!==null&&(!accountCursor(page.nextAfter)||page.nextAfter===cursor))throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID',502);
      let index=0;
      const result=new Array(page.items.length);
      const generation=this.#serverGeneration;
      await Promise.all(Array.from({length:Math.min(this.#config.catalogConcurrency,page.items.length)},async()=>{
        while(index<page.items!.length){
          const i=index++,row=page.items![i]!;
          const name=safeSegment(row.hanaId)?await this.#hanaName(row.hanaId,generation):null;
          result[i]={hanaId:row.hanaId,githubRepo:row.githubRepo,state:row.state,publication:name?.displayNameStatus==='failed'?'unknown':name?.displayNameStatus??'unknown'};
        }
      }));
      if(generation!==this.#serverGeneration||this.#bound!==true)throw new CoreError('CORE_NOT_READY',409);
      return {items:result,nextCursor:page.nextAfter};
    }
    if(section==='account'){
      const {account}=value as {account?:{displayName?:unknown;principalId?:unknown}};
      if(typeof account?.displayName!=='string'||typeof account.principalId!=='string')throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID',502);
      return {account:{displayName:account.displayName,principalId:account.principalId}};
    }
    return publicJson(value);
  }

  async #recentPointCredits():Promise<unknown> {
    const credits:Record<string,unknown>[]=[];
    const seen=new Set<string>();
    const deadline=performance.now()+this.#config.timeoutMs;
    let cursor:string|null=null;
    do {
      const value=await this.#accountRequest(accountRead('recent',cursor));
      const rows=wireRows(properties(value).items);
      if(rows.length>ACCOUNT_LEDGER_LIMIT)throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID',502);
      for(const row of rows){
        const amount=row.amount;
        const positive=typeof amount==='string'?/^\d+$/.test(amount)&&BigInt(amount)>0n:
          typeof amount==='number'&&Number.isFinite(amount)&&amount>0;
        if(row.direction==='credit'&&typeof row.asset==='string'&&row.asset.startsWith('pts:')&&positive)credits.push(row);
        if(credits.length===6)return publicJson({items:credits});
      }
      if(rows.length<ACCOUNT_LEDGER_LIMIT)return publicJson({items:credits});
      const next=rows.at(-1)?.id;
      if(!accountCursor(next)||seen.has(next))throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID',502);
      seen.add(next);
      cursor=next;
    }while(performance.now()<deadline);
    throw new CoreError('CORE_UPSTREAM_UNAVAILABLE',503);
  }

  #registryPage(section:'saved'|'following',value:unknown) {
    const page=properties(value),idKey=section==='saved'?'hanaId':'authorPrincipalId';
    const rows=wireRows(page.items);
    if(page.source!=='registry'||page.pagination!=='live-keyset'||rows.length>50||
      !(page.nextCursor===null||typeof page.nextCursor==='string'&&page.nextCursor.length>0&&page.nextCursor.length<=2048))
      throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID',502);
    const items=rows.map(row=>{
      if(!personalId(row[idKey])||typeof row.revision!=='string'||typeof row.recordedAt!=='string')
        throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID',502);
      return {[idKey]:row[idKey],revision:row.revision,recordedAt:row.recordedAt};
    });
    return {source:'registry',pagination:'live-keyset',items,nextCursor:page.nextCursor};
  }

  async #pluginRelations(hanaId:string|null):Promise<unknown> {
    if(!personalId(hanaId))throw new CoreError('CORE_INPUT_INVALID',400);
    const generation=this.#serverGeneration;
    // The two independent reads have separate unavailable states. Never infer an
    // unsaved item from an incomplete listing or follow an unverified author.
    const saved=async():Promise<{saved:boolean|null;canSave:boolean}>=>{
      let cursor:string|null=null;
      const seen=new Set<string>();
      for(let pageIndex=0;pageIndex<4;pageIndex++){
        const page=this.#registryPage('saved',await this.#accountRequest(accountRead('saved',cursor)));
        if(page.items.some(row=>row.hanaId===hanaId))return {saved:true,canSave:true};
        if(page.nextCursor===null)return {saved:false,canSave:true};
        if(seen.has(page.nextCursor))return {saved:null,canSave:false};
        seen.add(page.nextCursor);cursor=page.nextCursor;
      }
      return {saved:null,canSave:true};
    };
    const [savedState,rawAuthor]=await Promise.all([
      saved().catch(()=>({saved:null,canSave:false})),
      this.#accountRequest(accountRead('authorState',hanaId)).catch(()=>null),
    ]);
    if(generation!==this.#serverGeneration||this.#bound!==true)throw new CoreError('CORE_NOT_READY',409);
    const author=properties(rawAuthor),viewer=properties(author.viewer),following=properties(author.following);
    const relation=author.schema==='hanamesh-registry-author-state-v1'&&author.hanaId===hanaId&&
      viewer.status==='authenticated'&&viewer.isAuthor===false&&following.status==='known'&&
      personalId(following.authorPrincipalId)&&typeof following.following==='boolean'
      ?{authorPrincipalId:following.authorPrincipalId,following:following.following}:null;
    return {...savedState,author:relation};
  }

  async #accountRequest(path:string,bound=true,body?:string):Promise<unknown> {
    const generation=this.#serverGeneration,consentGeneration=this.#consentGeneration, transport=this.#transport;
    const sessionMatches=()=>generation===this.#serverGeneration&&consentGeneration===this.#consentGeneration&&
      this.#state.registration.status==='registered'&&(!bound||this.#bound===true);
    if(!sessionMatches())throw new CoreError('CORE_NOT_READY',409);
    const method=body===undefined?'GET':'POST';
    const headers=await this.#signRequest({method,path:path.split('?')[0]!,body:body===undefined?null:new TextEncoder().encode(body)});
    if(!sessionMatches())throw new CoreError('CORE_NOT_READY',409);
    const response=await transport.request(path,{
      method,defaultOrigin:!bound,headers:{...headers,...(body===undefined?{}:{'content-type':'application/json'})},
      ...(body===undefined?{}:{body}),
    });
    if(!response.ok)throw await upstreamError(response);
    const value=await upstreamJson(response);
    if(!sessionMatches())throw new CoreError('CORE_NOT_READY',409);
    return value;
  }

  async #composedAccountView(section:string,cursor:string|null):Promise<unknown> {
    if(section==='claimDetails'){
      const page=await this.#accountRequest(accountRead('claims',cursor)) as {items?:Array<Record<string,unknown>>;nextCursor?:unknown};
      if(!Array.isArray(page?.items)||page.items.length>20||
        !(page.nextCursor===null||(typeof page.nextCursor==='string'&&page.nextCursor.length>0&&page.nextCursor!==cursor)))
        throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID',502);
      const items=await Promise.all(page.items.map(async item=>{
        const {protocol,chainId,deploymentId,release,hanaId,requestId}=item;
        if(protocol!=='release-quote-v2'||!Number.isSafeInteger(chainId)||![deploymentId,release,hanaId,requestId].every(safeSegment))
          throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID',502);
        const detailPath='/v1/host/release-claims/targets/'+[protocol,chainId,deploymentId,release].map(String).map(encodeURIComponent).join('/')+
          '/hanas/'+encodeURIComponent(String(hanaId))+'/requests/'+encodeURIComponent(String(requestId));
        const detail=await this.#accountRequest(detailPath).catch(()=>null);
        const eligibility=properties(detail),chain=properties(eligibility.chain);
        const policy=properties(chain.policy),releaseStart=properties(eligibility.releaseStart);
        return {hanaId,requestId,assetAddress:item.token,total:item.total,
          detail:detail===null?null:{vested:eligibility.vested,claimed:eligibility.claimed,
            claimable:eligibility.claimable,releaseStart:{startedAt:releaseStart.startedAt},
            chain:eligibility.chain?{policy:{'release.initialBps':policy['release.initialBps'],'release.linearDays':policy['release.linearDays']}}:null}};

      }));
      return publicJson({items,nextCursor:page.nextCursor});
    }
    if(this.#state.registration.status!=='registered'||this.#bound!==true)throw new CoreError('CORE_NOT_READY',409);
    if(cursor!==null&&(!cursor||new TextEncoder().encode(cursor).length>2048))throw new CoreError('CORE_INPUT_INVALID',400);
    const transport=this.#transport;
    const market=async(path:string)=>{
      const response=await transport.request(path);
      if(!response.ok)throw await upstreamError(response);
      return await upstreamJson(response);
    };
    const target=await market('/v1/host/market-target') as {status?:unknown;target?:{deploymentId?:unknown}};
    const deploymentId=target?.target?.deploymentId;
    if(target?.status!=='configured'||!safeSegment(deploymentId))throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID',502);
    if(section==='issued'){
      const issued=properties(await this.#accountRequest('/v1/host/me/issued-tokens?'+new URLSearchParams({deploymentId,limit:'20',...(cursor?{cursor}:{})})));
      return {totalIssued:issued.totalIssued,nextCursor:issued.nextCursor,items:wireRows(issued.items).map(row=>({
        symbol:properties(row.token).symbol,sold:row.sold,sales:row.sales,releaseStartedAt:row.releaseStartedAt,earlyReleaseAllowed:row.earlyReleaseAllowed,phase:row.phase,
      }))};
    }
    if(cursor!==null)throw new CoreError('CORE_INPUT_INVALID',400);
    const addresses=await this.#accountRequest('/v1/identity/me/wallets/attached-addresses') as {addresses?:unknown};
    if(!Array.isArray(addresses?.addresses)||addresses.addresses.length>20||!addresses.addresses.every(address=>typeof address==='string'&&/^0x[0-9a-f]{40}$/i.test(address)))
      throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID',502);
    const unique=[...new Set(addresses.addresses.map(address=>String(address).toLowerCase()))];
    const portfolios=await Promise.all(unique.map(async account=>{
      const value=properties(await market('/v1/registry/market/hanas?'+new URLSearchParams({deploymentId,phase:'all',limit:'20',account})));
      const items=wireRows(value.items).map(row=>{
        const holding=properties(row.holding),market=properties(row.market),metadata=properties(market.metadata);
        if(typeof holding.account!=='string'||holding.account.toLowerCase()!==account)throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID',502);
        const asset=properties(metadata.token),quote=properties(metadata.quote),price=properties(market.price);
        return {assetAddress:holding.token,balance:holding.balance,symbol:asset.symbol,decimals:asset.decimals,
          quoteSymbol:quote.symbol,quoteDecimals:quote.decimals,numerator:price.numerator,denominator:price.denominator,
          valuationReason:properties(row.valuation).unknownReason};
      });
      return {value:{items,total:value.total}};
    }));
    if(transport!==this.#transport||this.#bound!==true)throw new CoreError('CORE_NOT_READY',409);
    return publicJson({portfolios});
  }

  async accountAction(input:unknown):Promise<unknown> {
    const {path,body,expectedOrigin,relation}=accountWrite(input);
    if(expectedOrigin!==undefined&&expectedOrigin!==this.#serverOrigin())throw new CoreError('CORE_ORIGIN_REJECTED',409);
    const receipt=await this.#accountRequest(path,true,body);
    if(!relation)return publicJson(receipt);
    const value=properties(receipt);
    if(value.durability!=='committed'||value[relation.key]!==relation.id||value[relation.flag]!==relation.enabled)
      throw new CoreError('CORE_UPSTREAM_RESPONSE_INVALID',502);
    return {durability:value.durability,[relation.key]:relation.id,[relation.flag]:relation.enabled};
  }

  /** Public JSON for `GET /api/hanamesh/core/points`. */
  async points(): Promise<unknown> {
    const points = await this.refreshPoints();
    return publicJson({...points, configuration: {pointsRefreshMs: this.#config.pointsRefreshMs}, bound: this.#bound, deviceId: this.#device().deviceId});
  }

  /** First-run notice for the default-on recording: only while the default was never changed (changedAt null) and the
   *  notice was never displayed. An explicit choice, either way, has changedAt and is never re-announced. */
  consentPrompt(): ConsentPrompt {
    const shownAt = this.#state.usageConsentPromptShownAt ?? null;
    return {show: this.#state.consent.state === 'granted' && this.#state.consent.changedAt === null && shownAt === null, shownAt};
  }

  /** Called once the notice is on screen. Serialized inside the existing storage publication barrier. */
  markConsentPromptShown(): Promise<{shownAt: string}> {
    const shownAt = this.#state.usageConsentPromptShownAt;
    if (shownAt != null) return Promise.resolve({shownAt});
    if (this.#consentPromptWrite) return this.#consentPromptWrite;
    this.#consentPromptWrite = this.#publish(current => ({...current, revision: current.revision + 1,
      usageConsentPromptShownAt: new Date().toISOString()}))
      .then(() => ({shownAt: this.#state.usageConsentPromptShownAt!}))
      .catch(error => { throw error instanceof CoreError ? error : new CoreError('CORE_STORAGE_UNAVAILABLE', 503); })
      .finally(() => { this.#consentPromptWrite = null; });
    return this.#consentPromptWrite;
  }

  /** Effective server plus where it came from, so the settings page can show both the address and the default. */
  #serverFacts() {
    return {serverOrigin: this.#serverOrigin(), serverOriginSource: this.#serverOverride === null ? 'config' as const : 'setting' as const,
      configuredServerOrigin: this.#config.serverOrigin, serverOriginFault: this.#serverOriginFault};
  }

  /** What the page should say about contributions right now: without a server there is nothing to read; without consent
   *  nothing is requested (the cached value may be from before consent was withdrawn). */
  #contributionsView(): Contributions {
    if (!this.#transport.configured) return Object.freeze({status: 'unavailable', reason: 'NOT_CONNECTED'});
    if (this.service.getConsent() !== 'granted') return Object.freeze({status: 'unavailable', reason: 'CONSENT_WITHHELD'});
    return this.#contributions;
  }

  state(): unknown {
    const retired = !this.#disposed && this.#deviceRetired();
    const device = retired || (this.#identity.status === 'failed' && !this.#disposed) ? null : this.#device();
    const identity = retired ? this.#identityOf('failed',null,'CORE_DEVICE_RETIRED') : this.#identity;
    const consent = retired ? {...this.#state.consent,state:'withheld'} : this.#state.consent;
    const health = this.service.getHealth();
    const components = health.components.map(component => component && typeof component === 'object' && (component as {id?: unknown}).id === 'usage'
      ? {...component, serviceReady: this.#usageReady?.() ?? false}
      : component);
    return publicJson({deviceId: device?.deviceId ?? null, publicKey: device?.publicKey ?? null, identity, registrationFailure: this.#registrationFailure, registrationRecovery: this.#registrationRecovery, registration: this.#state.registration, consent, consentPrompt: this.consentPrompt(),
      session: device ? this.#session() : null, account: retired ? null : this.#account, ...this.#serverFacts(), ...this.#websiteFacts(),
      configuration: this.#config, health: {mode: health.mode, fault: health.fault ?? null}, components, contributions: this.#contributionsView()});
  }
  diagnostics(): unknown {
    return publicJson({configuration: this.#config, registrationFailure: this.#registrationFailure, registration: this.#state.registration, protocolVersion: '1', disposed: this.#disposed, ...this.#serverFacts(), ...this.#websiteFacts()});
  }
  async dispose(): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#stopContributions();
    this.#transport.dispose();
    this.#profileTransport.dispose();
    this.#consentListeners.clear();
    await this.#publishTail;
    await this.#store.close();
  }
}
