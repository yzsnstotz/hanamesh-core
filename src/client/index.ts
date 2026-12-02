import {createElement, Fragment, useEffect, useRef, useState, version as reactVersion, type ReactNode} from 'react';
import type {Modal as DSHModal, isBehindModal as DSHIsBehindModal} from '@deepseek-ai/dsh-client-ui-primitives';

/** Structural subset of @deepseek-ai/dsh-client-locale's LocaleRuntime (the same service Market injects). Optional:
 * without it (DSH before the locale service, portable tests) Core shows its Chinese text, as Market does. */
interface CoreLocale {register(ns: string, dicts: Record<string, Record<string, string>>): () => void; bind(ns: string): (key: string, params?: Record<string, unknown>) => string; getSnapshot(): {active: string}; subscribe(listener: () => void): () => void}
const LOCALE_NS = 'hanamesh.core';
let locale: CoreLocale | undefined;
/** Core text in the DSH interface language. */
export function t(key: CoreMessageKey, params?: Record<string, unknown>): string {
  if (locale) return locale.bind(LOCALE_NS)(key, params);
  const template: string = coreMessages.zh[key];
  return params ? template.replace(/\{(\w+)\}/g, (match, name: string) => name in params ? String(params[name]) : match) : template;
}
const language = (): string => locale?.getSnapshot().active ?? 'zh';
/** Host-worded (Chinese) messages: exact host text in Chinese, the client's wording of the same code otherwise. */
const hostText = (message: string | null | undefined, key: CoreMessageKey): string => message && language().startsWith('zh') ? message : t(key);
/** Re-render when the locale service arrives and on every DSH language switch. */
const localeListeners = new Set<() => void>();
const localeChanged = (): void => {for (const listener of [...localeListeners]) listener();};
function useLocale(): void {const [, setRevision] = useState(0); useEffect(() => {const listener = (): void => setRevision(n => n + 1); localeListeners.add(listener); return () => {localeListeners.delete(listener);};}, []);}

/** The declared client inject is already supplied by DSH's ModuleLoader. Resolve
 * its public UI face only while rendering UI, so importing portable client helpers
 * in Node never executes a browser CSS module or imports a second host runtime. */
function hostPrimitives(): {Modal: typeof DSHModal; isBehindModal: typeof DSHIsBehindModal} {
  return require('@deepseek-ai/dsh-client-ui-primitives') as {Modal: typeof DSHModal; isBehindModal: typeof DSHIsBehindModal};
}

interface CoreModalProps {title: string; onClose: () => void; className: string; children?: ReactNode; onDisplayed?: () => void; onDisplayError?: () => void}
/** Admit a background Core layer only when DSH's public modal stack permits it.
 * Observe portal mutations, not clocks: no host selectors, inert writes, retries
 * or custom z-index. After admission DSH itself owns every later overlay. */
export function CoreModal({title, onClose, className, children, onDisplayed, onDisplayError}: CoreModalProps): ReactNode {
  const anchor = useRef<HTMLSpanElement | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  const [admitted, setAdmitted] = useState(false);
  const displayed = useRef(false);
  const {Modal, isBehindModal} = hostPrimitives();
  useEffect(() => {
    const node = anchor.current;
    if (!node) return;
    let active = true;
    const admit = (): void => {
      if (!active || isBehindModal(node)) return;
      observer.disconnect();
      setAdmitted(true);
    };
    const observer = new MutationObserver(admit);
    observer.observe(node.ownerDocument.body, {childList: true, subtree: true});
    admit();
    return () => { active = false; observer.disconnect(); };
  }, []);
  useEffect(() => {
    if (!admitted || displayed.current || (!onDisplayed && !onDisplayError)) return;
    let active = true;
    const acknowledge = (): void => {
      if (!active || displayed.current) return;
      const node = content.current;
      if (!node?.isConnected) { displayed.current = true; observer.disconnect(); onDisplayError?.(); return; }
      if (isBehindModal(node)) return;
      displayed.current = true;
      observer.disconnect();
      onDisplayed?.();
    };
    const observer = new MutationObserver(acknowledge);
    observer.observe(anchor.current!.ownerDocument.body, {childList: true, subtree: true});
    acknowledge();
    return () => { active = false; observer.disconnect(); };
  }, [admitted, onDisplayed, onDisplayError]);
  return createElement(Fragment, null,
    createElement('span', {hidden: true, ref: anchor, 'data-hanamesh-core-modal-anchor': title}),
    createElement(Modal, {open: admitted, onClose, title, headless: true, className},
      createElement('div', {ref: content, className: 'hm-core-modal-content'}, children)));
}

/** Structural subset of Connection's public client contract; optional for older supported peers. */
interface PeerConnection {
  generation?: {getSnapshot(): {id: number} | undefined; subscribe(listener: () => void): () => void};
}

export interface SlotRegistry {
  entries?(name: string): readonly {options: {id?: string; label?: string; order?: number}}[];
  entriesOfSlot?(name: string): readonly {options: {id?: string; label?: string; order?: number}}[];
  subscribe?(name: string, listener: () => void): () => void;
  snapshot?(name: string): readonly unknown[];
  inject(name: string, run: () => (() => void)): () => void;
  register(spec: {name: string; id?: string; key?: string; order?: number; label?: string; children?: Record<string, {kind: 'list'; scope: 'root'}>}, component: unknown): () => void;
}
interface ClientContext {slots: SlotRegistry; connection?: PeerConnection; locale?: CoreLocale; layout?: {selectPanel(id: string | null): void}; inject?(names: string[], run: (ctx: ClientContext) => void): unknown; effect(run: () => (() => void), label?: string): unknown}

/** Current external React observation only. No storage, timers, retries or backend dependency inference. */
export function startClientPeerLease(connection: PeerConnection | undefined, page: Pick<Window, 'addEventListener' | 'removeEventListener'>, doFetch: typeof fetch | undefined = typeof fetch === 'function' ? fetch : undefined): () => void {
  const generation = connection?.generation;
  if (typeof generation?.getSnapshot !== 'function' || typeof generation.subscribe !== 'function' || typeof doFetch !== 'function') return () => {};
  const pageId = crypto.randomUUID();
  let current: number | undefined, active: AbortController | undefined, hidden = false, disposed = false;
  const withdraw = (): void => {active?.abort(); active = undefined;};
  const observe = (): void => {
    if (disposed || hidden) return;
    const next = generation.getSnapshot()?.id;
    if (next === current) return;
    withdraw(); current = next;
    if (!next) return;
    const invocation = new AbortController(); active = invocation;
    const payload = {protocol: 2, pageId, activationId: crypto.randomUUID(), generation: next, reactVersion};
    const failed = (code: string): void => {
      if (disposed || invocation.signal.aborted) return;
      invocation.abort();
      console.error('HanaMesh Core client peer observation:', code);
    };
    try {void doFetch('/api/hanamesh/core/client-peer-lease', {method: 'POST', credentials: 'same-origin', headers: {'content-type': 'application/json'}, body: JSON.stringify(payload), signal: invocation.signal}).then(async response => {
      if (invocation.signal.aborted || disposed) return;
      let code = 'CORE_SUITE_CLIENT_PEER_ENDED';
      if (!response.ok) {
        try {const value = await response.json() as {error?: {code?: unknown}}; code = typeof value.error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(value.error.code) ? value.error.code : 'CORE_SUITE_CLIENT_PEER_RESPONSE_INVALID';}
        catch {code = 'CORE_SUITE_CLIENT_PEER_RESPONSE_INVALID';}
      }
      if (!response.ok) {failed(code); return;}
      if (response.headers.get('content-type') !== 'application/octet-stream' || !response.body) {failed('CORE_SUITE_CLIENT_PEER_RESPONSE_INVALID'); return;}
      const reader = response.body.getReader(), frame = new TextEncoder().encode('hanamesh-core-client-peer-lease/2\n');
      let offset = 0;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) {failed(offset === frame.length ? code : 'CORE_SUITE_CLIENT_PEER_RESPONSE_INVALID'); break;}
          for (const byte of chunk.value) {
            if (offset === frame.length) offset = 0;
            if (byte !== frame[offset++]) {failed('CORE_SUITE_CLIENT_PEER_RESPONSE_INVALID'); await reader.cancel(); return;}
          }
        }
      } finally {reader.releaseLock();}
    }).catch(() => failed('CORE_SUITE_CLIENT_PEER_TRANSPORT_FAILED'));}
    catch {failed('CORE_SUITE_CLIENT_PEER_TRANSPORT_FAILED');}
  };
  const hide = (): void => {hidden = true; current = undefined; withdraw();};
  const show = (): void => {if (!hidden) return; hidden = false; observe();};
  const unsubscribe = generation.subscribe(observe);
  page.addEventListener('pagehide', hide); page.addEventListener('pageshow', show);
  observe();
  return () => {disposed = true; withdraw(); unsubscribe(); page.removeEventListener('pagehide', hide); page.removeEventListener('pageshow', show);};
}

const CORE_VERSION = '0.3.42';
type CorePage = 'configuration' | 'diagnostics';
/** Root-scoped, versioned owner contract. Modules declare their own id/label/order. */
export interface HanaMeshTabProps {
  readonly version: 1;
  readonly navigateTab: (id: string) => void;
  readonly openPlugins: () => void;
  /** Core owns the usage-recording consent: it asks the person in its own dialog, saves, reads back and resolves
   * true only when the saved state equals the request (false: cancelled or not confirmed; the shell shows why). */
  readonly requestConsent: (state: 'granted' | 'withheld') => Promise<boolean>;
}
export interface CorePluginTabOwner {
  readonly install?: unknown;
  readonly openPackage?: unknown;
  readonly update?: unknown;
}
/** rc.1 has install/openPackage; later peers may also offer update. Never call absent methods. */
export function corePluginCapabilities(owner: CorePluginTabOwner | undefined): {install: boolean; openPackage: boolean; update: boolean} {
  return {install: typeof owner?.install === 'function', openPackage: typeof owner?.openPackage === 'function', update: typeof owner?.update === 'function'};
}
let selectCorePage: ((id: string | null) => void) | undefined;
let selectHanaMeshTab: ((id: string) => void) | undefined;
let requestedTab = 'home';
/** Usage registers its records page as the `usage` tab of this page; Core only navigates there. */
function openCoreTab(id: string): void {requestedTab = id;selectCorePage?.('hanamesh-home');selectHanaMeshTab?.(id);}
export type CoreRowId = 'server' | 'website' | 'configuration' | 'activity' | 'contributions' | 'components' | 'about';
/** Which settings rows each Core page shows, by stable row id (labels follow the DSH language). */
export function corePageShowsRow(page: CorePage | undefined, row: CoreRowId): boolean {
  if (page === 'configuration') return (['website', 'server', 'configuration'] as CoreRowId[]).includes(row);
  if (page === 'diagnostics') return (['server', 'website', 'configuration', 'components', 'about', 'activity', 'contributions'] as CoreRowId[]).includes(row);
  return true;
}
function corePageContent(page: CorePage | undefined, content: ReactNode[]): ReactNode[] {
  return content.filter(child => {
    if (!child || typeof child !== 'object' || !('type' in child)) return !!child;
    const node = child as {type: unknown; props: {id?: CoreRowId; role?: string; 'data-hanamesh-core-hint'?: string}};
    if (node.type === Row) return node.props.id !== undefined && corePageShowsRow(page, node.props.id);
    if (page === undefined) return true;
    if (node.type === SuiteSourceSettings) return page === 'configuration';
    return node.props.role === 'alert' || node.props.role === 'status' || (page === 'diagnostics' && node.props['data-hanamesh-core-hint'] === 'suite-repair');
  });
}
export type CoreRenderSlot = (key: string, owner: HanaMeshTabProps, options?: {only?: string; fallback?: ReactNode}) => ReactNode;
function pluginPageAvailable(slots: SlotRegistry): boolean {return (slots.snapshot?.('plugins.tab').length ?? 0) > 0;}
function usePluginPage(slots: SlotRegistry): boolean {
  const [available, setAvailable] = useState(() => pluginPageAvailable(slots));
  useEffect(() => {const read = (): void => setAvailable(pluginPageAvailable(slots));read();return slots.subscribe?.('plugins.tab', read);}, [slots]);
  return available;
}
function tabRows(slots: SlotRegistry): {id: string; label: string}[] {
  const rows = slots.entriesOfSlot?.('hanamesh.tab') ?? slots.entries?.('hanamesh.tab') ?? [];
  return rows.filter(row => typeof row.options.id === 'string' && typeof row.options.label === 'string').map(row => ({id: row.options.id!, label: row.options.label!}));
}

/** Local Usage summary as Core's overview shows it; read from Usage's own JSON projection, never fabricated. */
type LocalUsage = {status: 'loading' | 'missing' | 'unavailable'} | {status: 'ready'; total: number; pending: number; sent: number; rejected: number; lastUploadAt: string | null};
/** One shared read of the facts every HanaMesh tab shows (state, points, local usage, network), so the shell banner and
 * the tabs never disagree and the host is read once per tick. */
export interface CoreView {state: CoreState | null; error: string | null; points: PointsState | null; pointsError: string | null; localUsage: LocalUsage; online: boolean}
const count = (value: unknown): number | null => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
export async function readLocalUsage(doFetch: typeof fetch = fetch): Promise<LocalUsage> {
  try {
    const response = await doFetch('/api/hanamesh/usage/panel', {headers: {accept: 'application/json'}});
    if (response.status === 404 || response.status === 503) return {status: 'missing'};
    if (!response.ok) return {status: 'unavailable'};
    const panel = await response.json() as {total?: unknown; outbox?: {pending?: unknown; sent?: unknown; duplicate?: unknown; rejected?: unknown; lastUploadAt?: unknown}};
    const total = count(panel?.total), pending = count(panel?.outbox?.pending), sent = count(panel?.outbox?.sent), duplicate = count(panel?.outbox?.duplicate) ?? 0, rejected = count(panel?.outbox?.rejected);
    if (total === null || pending === null || sent === null || rejected === null) return {status: 'unavailable'};
    const last = panel.outbox?.lastUploadAt;
    return {status: 'ready', total, pending, sent: sent + duplicate, rejected, lastUploadAt: typeof last === 'string' ? last : null};
  } catch { return {status: 'unavailable'}; }
}
export function createCoreStore(page: Pick<Window, 'addEventListener' | 'removeEventListener' | 'setInterval' | 'clearInterval'> & {navigator?: {onLine?: boolean}}): {view(): CoreView; subscribe(listener: () => void): () => void; load(refresh?: boolean): Promise<void>; start(): () => void} {
  let view: CoreView = {state: null, error: null, points: null, pointsError: null, localUsage: {status: 'loading'}, online: page.navigator?.onLine !== false};
  const listeners = new Set<() => void>();
  const publish = (next: Partial<CoreView>): void => {view = {...view, ...next};for (const listener of [...listeners]) listener();};
  let users = 0, timer = 0, interval = 0, pointsTimer = 0, pointsInterval = 0, reads = 0, pointReads = 0;
  /** Points follow the host's own `pointsRefreshMs` cadence (custody reads are rate-bounded); state and local usage the page poll. */
  const loadPoints = async (): Promise<void> => {
    const sequence = ++pointReads;
    try {const points = await jsonRequest<PointsState>('/api/hanamesh/core/points');if (sequence === pointReads) publish({points, pointsError: null});}
    catch (cause) {if (sequence === pointReads) publish({pointsError: cause instanceof Error ? cause.message : 'CORE_INTERNAL_ERROR'});}
    const next = view.points?.configuration?.pointsRefreshMs ?? 60_000;
    if (users > 0 && next !== pointsInterval) {page.clearInterval(pointsTimer);pointsInterval = next;pointsTimer = page.setInterval(() => void loadPoints(), pointsInterval);}
  };
  const load = async (refresh = false): Promise<void> => {
    const sequence = ++reads;
    if (refresh) void loadPoints();
    const [state, localUsage] = await Promise.allSettled([
      jsonRequest<CoreState>(refresh ? '/api/hanamesh/core/refresh' : '/api/hanamesh/core/state', refresh ? {method: 'POST'} : undefined),
      readLocalUsage(),
    ]);
    if (sequence !== reads) return;
    publish({
      ...(state.status === 'fulfilled' ? {state: state.value, error: null} : {error: state.reason instanceof Error ? state.reason.message : 'CORE_INTERNAL_ERROR'}),
      localUsage: localUsage.status === 'fulfilled' ? localUsage.value : {status: 'unavailable'},
    });
    const next = view.state?.configuration?.clientPollIntervalMs ?? 10_000;
    if (users > 0 && next !== interval) {page.clearInterval(timer);interval = next;timer = page.setInterval(() => void load(), interval);}
  };
  // Returning from website binding must bypass the host's state/points caches.
  const refresh = (): void => {void load(true);};
  const visible = (): void => {if (typeof document === 'undefined' || document.visibilityState === 'visible') refresh();};
  const online = (): void => {publish({online: true});refresh();};
  const offline = (): void => publish({online: false});
  return {
    view: () => view,
    subscribe(listener) {listeners.add(listener);return () => {listeners.delete(listener);};},
    load,
    start() {
      if (users++ === 0) {
        interval = view.state?.configuration?.clientPollIntervalMs ?? 10_000;
        timer = page.setInterval(() => void load(), interval);
        pointsInterval = view.points?.configuration?.pointsRefreshMs ?? 60_000;
        pointsTimer = page.setInterval(() => void loadPoints(), pointsInterval);
        page.addEventListener('focus', refresh);page.addEventListener('online', online);page.addEventListener('offline', offline);
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', visible);
        void load();void loadPoints();
      }
      let stopped = false;
      return () => {
        if (stopped) return;stopped = true;
        if (--users > 0) return;
        reads++;pointReads++;page.clearInterval(timer);page.clearInterval(pointsTimer);
        page.removeEventListener('focus', refresh);page.removeEventListener('online', online);page.removeEventListener('offline', offline);
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visible);
      };
    },
  };
}
let coreStore: ReturnType<typeof createCoreStore> | undefined;
function useCoreView(): CoreView & {reload(refresh?: boolean): Promise<void>} {
  coreStore ??= createCoreStore(window);
  const store = coreStore;
  const [view, setView] = useState(() => store.view());
  useEffect(() => {const stop = store.start();const unsubscribe = store.subscribe(() => setView(store.view()));setView(store.view());return () => {unsubscribe();stop();};}, []);
  return {...view, reload: refresh => store.load(refresh)};
}
type Connection = 'offline' | 'unreachable' | 'connected' | null;
/** Offline is the browser's own signal; unreachable is a failed registration at the address in use. */
export function connectionOf(view: Pick<CoreView, 'state' | 'online'>): Connection {
  if (!view.online) return 'offline';
  const state = view.state;
  if (!state || state.serverOrigin === null) return null;
  if (state.registration.status === 'failed' || state.registrationFailure) return 'unreachable';
  return state.registration.status === 'registered' ? 'connected' : null;
}

/** Core's own tabs are labelled at render time so a language switch relabels them. */
const OWN_TABS: Record<string, CoreMessageKey> = {home: 'tabHome', account: 'tabAccount'};
function HanaMeshShell({slots, navigate, renderSlot}: {slots: SlotRegistry; navigate: (id: string | null) => void; renderSlot?: CoreRenderSlot}): ReactNode {
  useLocale();
  const view = useCoreView();
  const [tabs, setTabs] = useState(() => tabRows(slots));
  const [selected, setSelected] = useState(requestedTab);
  const [notice, setNotice] = useState<string | null>(null);
  const [consentAsk, setConsentAsk] = useState<{requested: 'granted' | 'withheld'; resolve: (saved: boolean) => void} | null>(null);
  const [consentBusy, setConsentBusy] = useState(false);
  const [repairBusy, setRepairBusy] = useState(false);
  const consentWriting = useRef(false);
  const available = usePluginPage(slots);
  const active = tabs.some(tab => tab.id === selected) ? selected : 'home';
  useEffect(() => {const read = (): void => setTabs(tabRows(slots));read();return slots.subscribe?.('hanamesh.tab', read);}, [slots]);
  useEffect(() => {if (active !== selected) {requestedTab = 'home';setSelected('home');setNotice(t('tabStopped'));}}, [active, selected]);
  const navigateTab = (id: string): void => {
    if (!tabRows(slots).some(tab => tab.id === id)) {setNotice(t('tabMissing'));return;}
    requestedTab = id;setSelected(id);setNotice(null);
  };
  useEffect(() => {selectHanaMeshTab = navigateTab;return () => {if (selectHanaMeshTab === navigateTab) selectHanaMeshTab = undefined;};}, [slots]);
  const openPlugins = (): void => {
    if (!pluginPageAvailable(slots)) {setNotice(t('pluginPageMissing'));return;}
    try {navigate('plugins');} catch {setNotice(t('pluginPageUnavailable'));}
  };
  const requestConsent = (requested: 'granted' | 'withheld'): Promise<boolean> => new Promise(resolve => {setNotice(null);setConsentAsk({requested, resolve});});
  const answerConsent = async (confirmed: boolean): Promise<void> => {
    const ask = consentAsk;
    if (!ask || consentWriting.current) return;
    if (!confirmed) {setConsentAsk(null);ask.resolve(false);return;}
    consentWriting.current = true;setConsentBusy(true);
    try {
      await jsonRequest('/api/hanamesh/core/consent', {method: 'POST', body: JSON.stringify({state: ask.requested})});
      const next = await jsonRequest<CoreState>('/api/hanamesh/core/state');
      if (next.consent.state !== ask.requested) throw new Error('CORE_CONSENT_NOT_CONFIRMED');
      ask.resolve(true);
    } catch (cause) {setNotice(t('consentNotConfirmed', {p0: actionError(cause instanceof Error ? cause.message : 'CORE_INTERNAL_ERROR')}));ask.resolve(false);}
    finally {consentWriting.current = false;setConsentBusy(false);setConsentAsk(null);void view.reload();}
  };
  const owner: HanaMeshTabProps = {version: 1, navigateTab, openPlugins, requestConsent};
  const state = view.state;
  const connection = connectionOf(view);
  const custom = state?.serverOriginSource === 'setting';
  const repair = async (path: string, body?: unknown): Promise<void> => {
    if (repairBusy) return;
    setRepairBusy(true);
    try {await jsonRequest(path, {method: 'POST', ...(body === undefined ? {} : {body: JSON.stringify(body)})});}
    catch (cause) {setNotice(actionError(cause instanceof Error ? cause.message : 'CORE_INTERNAL_ERROR'));}
    finally {setRepairBusy(false);void view.reload();}
  };
  const restoreDefault = async (): Promise<void> => {
    await repair('/api/hanamesh/core/server', {serverOrigin: null});
    if (state?.websiteOriginSource === 'setting') await repair('/api/hanamesh/core/website', {websiteOrigin: null});
  };
  const retry = (): Promise<void> => state?.consent.state === 'granted' && state.registration.status !== 'registered' ? repair('/api/hanamesh/core/device/register') : view.reload(true);
  const keyboard = (event: {key: string; preventDefault(): void; currentTarget: HTMLButtonElement}, index: number): void => {
    let next: number;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();navigateTab(tabs[next]!.id);
    const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');buttons?.[next]?.focus();
  };
  return createElement('div', {className: 'hm-core-page hm-core-shell', 'data-hanamesh-shell': '1'},
    createElement('header', {className: 'hm-core-shell-head'}, createElement('h1', null, 'HanaMesh'),
      connection && createElement('span', {className: `hm-core-pill hm-core-pill-${connection}`, 'data-hanamesh-connection': connection}, t(`pill_${connection}`))),
    createElement('nav', {className: 'hm-core-page-tabs', role: 'tablist', 'aria-label': 'HanaMesh'}, ...tabs.map((tab, index) => createElement('button', {
      key: tab.id, id: `hm-tab-${tab.id}`, type: 'button', role: 'tab', 'aria-selected': active === tab.id, 'aria-controls': 'hm-tab-panel', tabIndex: active === tab.id ? 0 : -1,
      onClick: () => navigateTab(tab.id), onKeyDown: (event: {key: string; preventDefault(): void; currentTarget: HTMLButtonElement}) => keyboard(event, index),
    }, OWN_TABS[tab.id] ? t(OWN_TABS[tab.id]!) : tab.label))),
    connection === 'offline' && createElement('div', {className: 'hm-core-banner hm-core-banner-warn', role: 'status', 'data-hanamesh-banner': 'offline'},
      createElement('div', null, createElement('b', null, t('offlineTitle')), createElement('p', null, t('offlineBody')))),
    connection === 'unreachable' && state && createElement('div', {className: 'hm-core-banner hm-core-banner-error', role: 'alert', 'data-hanamesh-banner': 'unreachable', 'data-hanamesh-core-server-problem': custom ? 'setting' : 'config'},
      createElement('div', null, createElement('b', null, t('unreachableTitle')),
        createElement('p', null, t(custom ? 'unreachableCustom' : 'unreachableDefault', {p0: state.serverOrigin})),
        state.registrationFailure && createElement('small', {className: 'hm-core-muted'}, coreErrorText(state.registrationFailure.code, state.registrationFailure.upstreamStatus))),
      createElement('div', {className: 'hm-core-actions'},
        custom && createElement('button', {type: 'button', className: 'hm-core-primary', disabled: repairBusy, onClick: () => void restoreDefault()}, t('restoreDefaultAddress')),
        createElement('button', {type: 'button', disabled: repairBusy, onClick: () => void retry()}, t('retry')))),
    view.error && createElement('p', {role: 'alert', className: 'hm-core-error'}, t('readIncomplete', {p0: actionError(view.error)}), ' ', createElement('button', {type: 'button', onClick: () => void view.reload()}, t('reload'))),
    (!available || notice) && createElement('p', {role: 'status', className: 'hm-core-notice'}, notice ?? t('pluginPageMissing')),
    createElement('div', {role: 'tabpanel', id: 'hm-tab-panel', 'aria-labelledby': `hm-tab-${active}`, tabIndex: 0},
      renderSlot ? renderSlot('hanamesh.tab', owner, {only: active}) : createElement('p', {role: 'alert'}, t('tabRenderMissing'))),
    consentAsk && createElement(CoreModal, {title: t('consentReviewTitle'), className: 'hm-core-prompt hm-core-consent-review', onClose: () => void answerConsent(false)},
      createElement('h3', null, t('consentReviewTitle')),
      createElement('p', null, consentAsk.requested === 'granted' ? t('consentReviewGrant') : t('consentReviewWithdraw')),
      createElement('p', {'data-hanamesh-consent-review-destination': state?.serverOrigin ?? 'none'}, !state?.serverOrigin ? t('consentReviewLocal') : t('consentReviewDestination', {p0: state.serverOrigin})),
      createElement('div', {className: 'hm-core-actions'},
        createElement('button', {type: 'button', disabled: consentBusy, onClick: () => void answerConsent(false)}, t('cancel')),
        createElement('button', {type: 'button', className: 'hm-core-primary', disabled: consentBusy, onClick: () => void answerConsent(true)}, consentAsk.requested === 'granted' ? t('consentConfirmOn') : t('consentConfirmOff')))));
}

const timeOf = (iso: string | null | undefined, withDate = false): string | null => {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return withDate ? date.toLocaleString(language(), {year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'}) : date.toLocaleTimeString(language(), {hour: '2-digit', minute: '2-digit'});
};
const deviceShort = (id: string): string => id.length > 12 ? `${id.slice(0, 8)}…${id.slice(-2)}` : id;
const websiteReadyOf = (state: CoreState | null): boolean => !!state && (state.websiteBinding?.ready ?? !!state.websiteOrigin);
function useWebsite(state: CoreState | null): {visit(path: string): void; bind(): void; error: string | null} {
  const [error, setError] = useState<string | null>(null);
  const fail = (cause: unknown): void => setError(actionError(cause instanceof Error ? cause.message : 'CORE_INTERNAL_ERROR'));
  return {
    error,
    visit(path) {if (!state?.websiteOrigin) {setError(t('websiteRequired'));return;}setError(null);void openWebsite(new URL(path, state.websiteOrigin).href).catch(fail);},
    bind() {setError(null);void openBindPage().catch(fail);},
  };
}
type CardTone = 'ok' | 'warn' | 'error' | 'muted';
function StatusCard({label, value, sub, tone, onOpen, id}: {label: string; value: string; sub: string; tone: CardTone; onOpen?: () => void; id: string}): ReactNode {
  const body = [createElement('span', {key: 'l', className: 'hm-core-card-label'}, label), createElement('strong', {key: 'v', className: `hm-core-card-value hm-core-tone-${tone}`}, value), createElement('span', {key: 's', className: 'hm-core-card-sub'}, sub)];
  return onOpen
    ? createElement('button', {type: 'button', className: 'hm-core-stat', 'data-hanamesh-card': id, onClick: onOpen}, ...body)
    : createElement('div', {className: 'hm-core-stat', 'data-hanamesh-card': id}, ...body);
}
/** Overview: four status cards, then the three-step start (consent → bind → first plugin; registration needs consent and
 * binding needs a registered device) until all three are done, then the points table and what to do next. */
function HanaMeshHome(props: HanaMeshTabProps): ReactNode {
  useLocale();
  const view = useCoreView();
  const {state, points, localUsage} = view;
  const website = useWebsite(state);
  const [consentBusy, setConsentBusy] = useState(false);
  const bound = state?.session?.bound ?? null;
  const granted = state?.consent.state === 'granted';
  const registered = state?.registration.status === 'registered';
  const connection = connectionOf(view);
  const hanas = points?.status === 'ready' ? [...points.hanas].sort((a, b) => b.points - a.points) : [];
  const installed = hanas.length > 0 || (state?.contributions.status === 'ready' && state.contributions.actions.install > 0);
  const turnOn = async (): Promise<void> => {setConsentBusy(true);try {await props.requestConsent('granted');} finally {setConsentBusy(false);}};
  // A device that is not registered cannot be bound yet: say "not linked" rather than "unknown".
  const unbound = bound === false || (bound === null && !!state && state.serverOrigin !== null && state.identity.status !== 'failed' && !registered);
  const account = bound === true
    ? {value: t('cardBound'), sub: state?.account ? t('cardBoundGithub', {p0: state.account.displayName}) : t('homeWebsiteAccount'), tone: 'ok' as CardTone}
    : unbound ? {value: t('cardUnbound'), sub: t('cardUnboundSub'), tone: 'warn' as CardTone}
      : {value: '—', sub: !state ? t('reading') : state.serverOrigin === null ? t('accountNoServer') : state.identity.status === 'failed' ? t('accountIdentityFailed') : t('cardUnboundSub'), tone: 'muted' as CardTone};
  const pointsCard = points?.status === 'ready'
    ? {value: Number(points.totalPoints.toFixed(3)).toLocaleString(language()), sub: view.pointsError ? t('cardPointsStale') : points.pendingTotal > 0 ? t('cardPointsPending', {p0: fen(points.pendingTotal)}) : t('cardPointsFrom', {p0: points.hanas.length}), tone: (view.pointsError ? 'muted' : 'ok') as CardTone}
    : {value: '—', sub: !points ? (view.pointsError ? coreErrorText(view.pointsError) : t('reading')) : points.reason === 'CONSENT_WITHHELD' ? t('cardPointsConsent') : points.reason === 'NOT_REGISTERED' ? t('cardPointsNotRegistered') : pointsReason(points.reason, points.upstreamStatus), tone: 'muted' as CardTone};
  const device = !state ? {value: '—', sub: t('reading'), tone: 'muted' as CardTone}
    : state.identity.status === 'failed' ? {value: t('cardDeviceIdentityFailed'), sub: t('cardDeviceSeeAccount'), tone: 'error' as CardTone}
      : registered ? {value: t('cardDeviceOk'), sub: t('cardDeviceId', {p0: state.deviceId ? short(state.deviceId) : '—'}), tone: 'ok' as CardTone}
        : state.registration.status === 'failed' || state.registrationFailure ? {value: t('cardDeviceFailed'), sub: t('cardDeviceId', {p0: state.deviceId ? short(state.deviceId) : '—'}), tone: 'error' as CardTone}
          : {value: t('cardDevicePending'), sub: state.serverOrigin === null ? t('accountNoServer') : granted ? t('reading') : t('cardDevicePendingSub'), tone: 'muted' as CardTone};
  const usage = !state || localUsage.status === 'loading' ? {value: '—', sub: t('reading'), tone: 'muted' as CardTone}
    : !granted ? {value: t('cardUsageOff'), sub: t('cardUsageOffSub'), tone: 'warn' as CardTone}
      : localUsage.status === 'missing' ? {value: '—', sub: t('localUsageMissing'), tone: 'muted' as CardTone}
        : localUsage.status !== 'ready' ? {value: '—', sub: t('localUsageUnavailable'), tone: 'muted' as CardTone}
          : (connection === 'offline' || connection === 'unreachable') && localUsage.pending > 0 ? {value: t('cardUsageQueued'), sub: t('cardUsageQueuedSub', {p0: localUsage.pending}), tone: 'warn' as CardTone}
            : {value: t('cardUsageOk'), sub: timeOf(localUsage.lastUploadAt) ? t('cardUsageOkSub', {p0: timeOf(localUsage.lastUploadAt), p1: localUsage.pending}) : t('cardUsageWaiting', {p0: localUsage.pending}), tone: 'ok' as CardTone};
  const steps = [
    {id: 'consent', done: granted, title: t('stepConsent'), body: t('stepConsentBody'), action: createElement('button', {type: 'button', className: 'hm-core-primary', disabled: consentBusy || !state, onClick: () => void turnOn()}, t('stepConsentAction'))},
    {id: 'bind', done: bound === true, title: t('stepBind'), body: t('stepBindBody'), action: createElement('button', {type: 'button', disabled: !registered || !websiteReadyOf(state), title: registered ? undefined : t('stepBindNeedsConsent'), onClick: website.bind}, t('stepBindAction'))},
    {id: 'plugin', done: installed, title: t('stepPlugin'), body: t('stepPluginBody'), action: createElement('button', {type: 'button', onClick: () => props.navigateTab('market')}, t('stepPluginAction'))},
  ];
  const current = steps.find(step => !step.done)?.id;
  return createElement('div', {'data-hanamesh-home': 'true', className: 'hm-core-home'},
    createElement(PointsBindBanner, {navigateTab: props.navigateTab}),
    createElement('div', {className: 'hm-core-stats'},
      createElement(StatusCard, {id: 'account', label: t('cardAccount'), ...account, onOpen: () => props.navigateTab('account')}),
      createElement(StatusCard, {id: 'points', label: t('cardPoints'), ...pointsCard}),
      createElement(StatusCard, {id: 'device', label: t('cardDevice'), ...device, onOpen: () => props.navigateTab('account')}),
      createElement(StatusCard, {id: 'usage', label: t('cardUsage'), ...usage, onOpen: () => props.navigateTab('usage')})),
    website.error && createElement('p', {role: 'alert', className: 'hm-core-error'}, website.error),
    current
      ? createElement('section', {className: 'hm-core-card hm-core-guide', 'data-hanamesh-guide': current},
        createElement('h2', null, t('guideTitle')), createElement('p', {className: 'hm-core-muted'}, t('guideBody')),
        createElement('ol', null, ...steps.map((step, index) => createElement('li', {key: step.id, 'data-step': step.id, 'data-done': step.done, 'aria-current': step.id === current ? 'step' : undefined, className: step.id === current ? 'hm-core-step-current' : step.done ? 'hm-core-step-done' : undefined},
          createElement('span', {className: 'hm-core-step-mark', 'aria-hidden': true}, step.done ? '✓' : String(index + 1)),
          createElement('div', null, createElement('b', null, step.title), createElement('p', {className: 'hm-core-muted'}, step.done ? t('stepDone') : step.body)),
          step.done ? null : step.action))))
      : createElement('div', {className: 'hm-core-columns'},
        createElement('section', {className: 'hm-core-card', 'data-hanamesh-points': 'table'},
          createElement('div', {className: 'hm-core-section-head'}, createElement('h2', null, t('pointsFromTitle')), createElement('button', {type: 'button', className: 'hm-core-link', disabled: !websiteReadyOf(state), onClick: () => website.visit('/me/points')}, t('pointsHistory'))),
          createElement('table', {className: 'hm-core-table'}, createElement('thead', null, createElement('tr', null, createElement('th', null, t('pointsColPlugin')), createElement('th', null, t('pointsColPoints')))),
            createElement('tbody', null, ...hanas.map(row => createElement('tr', {key: row.hanaId}, createElement('td', null, row.displayName ?? row.hanaId), createElement('td', null, Number(row.points.toFixed(3)).toLocaleString(language()))))))),
        createElement('section', {className: 'hm-core-card'}, createElement('h2', null, t('nextTitle')),
          createElement('button', {type: 'button', className: 'hm-core-next', onClick: () => props.navigateTab('market')}, createElement('b', null, t('nextFind')), createElement('span', null, t('nextFindBody'))),
          createElement('button', {type: 'button', className: 'hm-core-next', disabled: !websiteReadyOf(state), onClick: () => website.visit('/how-it-works')}, createElement('b', null, t('nextHow')), createElement('span', null, t('nextHowBody'))))));
}
/** Account & device: which account this device credits, the device itself, and the website for everything else. */
function CoreAccount(props: HanaMeshTabProps): ReactNode {
  useLocale();
  const view = useCoreView();
  const {state} = view;
  const website = useWebsite(state);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const post = async (path: string, body?: unknown): Promise<void> => {
    setBusy(true);setError(null);
    try {await jsonRequest(path, {method: 'POST', ...(body === undefined ? {} : {body: JSON.stringify(body)})});}
    catch (cause) {setError(actionError(cause instanceof Error ? cause.message : 'CORE_INTERNAL_ERROR'));}
    finally {setBusy(false);void view.reload();}
  };
  if (!state) return createElement('p', {className: 'hm-core-muted', role: 'status'}, t('reading'));
  const bound = state.session?.bound ?? null;
  const ready = websiteReadyOf(state);
  // Not registered means not bindable yet: "not linked", not "reading".
  const unbound = bound === false || (bound === null && state.serverOrigin !== null && state.identity.status !== 'failed' && state.registration.status !== 'registered');
  const registered = state.registration.status === 'registered';
  const custom = state.serverOriginSource === 'setting';
  const identity = state.identity;
  const copy = (): void => {if (!state.deviceId) return;void navigator.clipboard?.writeText(state.deviceId).then(() => setCopied(true), () => setError(t('copyFailed')));};
  const registrationText = state.serverOrigin === null ? t('registrationNotConnected') : registered ? timeOf(state.registration.registeredAt, true) ?? t('registrationRegistered')
    : state.consent.state !== 'granted' ? t('cardDevicePendingSub') : state.registration.status === 'failed' ? `${t('cardDeviceFailed')} · ${coreErrorText(state.registration.lastError)}` : t('registrationUnregistered');
  return createElement('div', {className: 'hm-core-home', 'data-hanamesh-account': bound === true ? 'bound' : bound === false ? 'unbound' : 'unknown'},
    createElement('section', {className: 'hm-core-card'},
      bound === true
        ? createElement(Fragment, null,
          createElement('div', {className: 'hm-core-section-head'}, createElement('h2', null, t('cardAccount')), createElement('button', {type: 'button', className: 'hm-core-link', disabled: !ready, onClick: () => website.visit('/me/account')}, t('accountManage'))),
          createElement('dl', {className: 'hm-core-facts'}, createElement('dt', null, state.account?.provider === 'github' ? t('accountGithub') : t('homeWebsiteAccount')),
            createElement('dd', {'data-hanamesh-core-bound': 'true', ...(state.account ? {'data-hanamesh-core-account': state.account.displayName} : {})}, state.account?.displayName ?? t('accountBoundNoName'))),
          createElement('p', {className: 'hm-core-muted'}, t('accountRest')))
        : createElement('div', {className: 'hm-core-section-head'},
          createElement('div', null, createElement('h2', {'data-hanamesh-core-bound': String(bound)}, unbound ? t('accountUnboundTitle') : state.serverOrigin === null ? t('accountNoServer') : identity.status === 'failed' ? t('accountIdentityFailed') : t('accountLoading')),
            createElement('p', {className: 'hm-core-muted'}, registered ? t('accountUnboundBody') : t('stepBindNeedsConsent'))),
          createElement('button', {type: 'button', className: 'hm-core-primary', disabled: !ready || !registered, onClick: website.bind}, t('stepBindAction')))),
    createElement('section', {className: 'hm-core-card', 'data-hanamesh-core-identity': identity.status, 'data-hanamesh-core-device': state.deviceId ?? ''},
      createElement('h2', null, t('cardDevice')),
      identity.status === 'failed'
        ? createElement('div', {className: 'hm-core-copy'},
          createElement('span', {className: 'hm-core-error', role: 'alert'}, t('identityFailedLine', {p0: t(IDENTITY_FAILURES[identity.reason ?? 'CORE_DEVICE_STORE_UNAVAILABLE']), p1: identity.detail ? t('parenthetical', {p0: identity.detail}) : '', p2: identity.location ?? t('unknownLocation')})),
          createElement('small', {className: 'hm-core-muted'}, t('identityFailedHelp')),
          createElement('div', {className: 'hm-core-actions'}, createElement('button', {type: 'button', disabled: busy, onClick: () => void post('/api/hanamesh/core/refresh')}, t('identityReload'))))
        : createElement('dl', {className: 'hm-core-facts'},
          createElement('dt', null, t('deviceId')), createElement('dd', null, createElement('code', {title: state.deviceId ?? undefined}, state.deviceId ? deviceShort(state.deviceId) : '—'), state.deviceId && createElement('button', {type: 'button', className: 'hm-core-link', onClick: copy}, copied ? t('copied') : t('copy'))),
          createElement('dt', null, t('deviceRegistered')), createElement('dd', {className: state.registration.status === 'failed' ? 'hm-core-error' : undefined}, registrationText,
            state.serverOrigin && !registered && state.consent.state === 'granted' && createElement('button', {type: 'button', className: 'hm-core-link', disabled: busy, onClick: () => void post('/api/hanamesh/core/device/register')}, t('registrationRetry'))),
          createElement('dt', null, t('deviceServer')), createElement('dd', {'data-hanamesh-core-server': custom ? 'setting' : 'config'}, custom ? t('deviceServerCustom', {p0: state.serverOrigin ?? t('notSet')}) : t('deviceServerDefault'),
            custom && createElement('button', {type: 'button', className: 'hm-core-link', disabled: busy, onClick: () => void (async () => {await post('/api/hanamesh/core/server', {serverOrigin: null});if (state.websiteOriginSource === 'setting') await post('/api/hanamesh/core/website', {websiteOrigin: null});})()}, t('restoreDefaultAddress')),
            createElement('button', {type: 'button', className: 'hm-core-link', onClick: props.openPlugins}, t('deviceServerChange')))),
      state.registrationRecovery && createElement('p', {role: 'status', 'data-hanamesh-registration-recovery': state.registrationRecovery.state}, hostText(state.registrationRecovery.message, state.registrationRecovery.state === 'blocked' ? (state.registration.lastError === 'CORE_DEVICE_REVOKED' ? 'recoveryRevoked' : 'recoveryReplay') : `recovery_${state.registrationRecovery.state}`)),
      identity.replacedDeviceIds.length > 0 && createElement('small', {className: 'hm-core-muted'}, t('identityReplaced', {p0: identity.replacedDeviceIds.map(short).join(t('listSeparator'))}))),
    createElement('section', {className: 'hm-core-card hm-core-section-head'},
      createElement('div', null, createElement('h2', null, t('otherDevices')), createElement('p', {className: 'hm-core-muted'}, t('otherDevicesBody'))),
      createElement('button', {type: 'button', disabled: !ready, onClick: () => website.visit('/me/devices')}, t('otherDevicesAction'))),
    (website.error || error) && createElement('p', {role: 'alert', className: 'hm-core-error'}, website.error ?? error));
}
/** The standalone composition boundary is exported for public contract consumers and portable UI tests. */
export function registerCorePages(ctx: Pick<ClientContext, 'slots' | 'layout'>): () => void {
  if (!ctx.layout) throw new Error('CORE_LAYOUT_UNAVAILABLE');
  const previous = selectCorePage, navigate = (id: string | null): void => ctx.layout!.selectPanel(id);
  selectCorePage = navigate;
  const releases: (() => void)[] = [];
  releases.push(ctx.slots.inject('main', () => ctx.slots.register({name: 'main', key: 'hanamesh-home', children: {'hanamesh.tab': {kind: 'list', scope: 'root'}}}, (props: {renderSlot?: CoreRenderSlot}) => createElement(HanaMeshShell, {...props, slots: ctx.slots, navigate}))));
  releases.push(ctx.slots.inject('hanamesh.tab', () => ctx.slots.register({name: 'hanamesh.tab', id: 'home', label: t('tabHome'), order: 0}, HanaMeshHome)));
  releases.push(ctx.slots.inject('hanamesh.tab', () => ctx.slots.register({name: 'hanamesh.tab', id: 'account', label: t('tabAccount'), order: 100}, CoreAccount)));
  releases.push(ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({name: 'sidebar.panellist', id: 'hanamesh-home', order: -30, label: 'HanaMesh'}, CoreHomeIcon)));
  return () => {for (const release of releases.reverse()) release();if (selectCorePage === navigate) selectCorePage = previous;};
}
function CorePluginConfig({page, view}: {page: CorePage; view?: 'page' | 'summary'}): ReactNode {
  useLocale();
  if (view === 'summary') return createElement('span', null, page === 'configuration' ? t('configSummary') : t('diagnosticsSummary'));
  return createElement('div', {className: 'hm-core-plugin-config'}, createElement<{page?: CorePage}>(HanaMeshSection, {page}));
}
function CoreBacklink(): ReactNode {
  const [error, setError] = useState<string | null>(null);
  const open = (): void => {
    if (!selectCorePage) {setError(t('backlinkDisabled'));return;}
    try {selectCorePage('hanamesh-home');setError(null);}
    catch {setError(t('backlinkUnavailable'));}
  };
  return createElement('section', {className: 'hm-core-section'},
    createElement('button', {type: 'button', onClick: open}, t('backlinkOpen')),
    error && createElement('p', {role: 'alert'}, error));
}
export function registerCorePluginConfig(ctx: Pick<ClientContext, 'slots' | 'layout'>): () => void {
  const releases: (() => void)[] = [];
  for (const key of ['@hanamesh/hanamesh', '@hanamesh/core']) releases.push(ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({name: 'plugins.bundle.config', key}, (props: {view?: 'page' | 'summary'}) => createElement(CorePluginConfig, {...props, page: 'configuration'}))));
  for (const key of ['@hanamesh/hanamesh#hanamesh-core', '@hanamesh/core#hanamesh-core']) releases.push(ctx.slots.inject('plugins.row.config', () => ctx.slots.register({name: 'plugins.row.config', key}, (props: {view?: 'page' | 'summary'}) => createElement(CorePluginConfig, {...props, page: 'diagnostics'}))));
  releases.push(ctx.slots.inject('plugins.detail.section', () => ctx.slots.register({name: 'plugins.detail.section', id: 'hanamesh-core.backlink'}, ({subject}: {subject?: {kind: string; pkg?: {name: string; rows?: readonly {moduleName: string}[]}}}) => {
    if (subject?.pkg?.name !== '@hanamesh/core' && !(subject?.pkg?.name === '@hanamesh/hanamesh' && subject.pkg.rows?.some(row => row.moduleName === '@hanamesh/core'))) return null;
    return createElement(CoreBacklink);
  })));
  return () => {for (const release of releases.reverse()) release();};
}
function CoreHomeIcon({size = 20}: {size?: number}): ReactNode {return createElement('span', {'aria-hidden': true, style: {display: 'block', width: size, height: size, background: 'currentColor', maskImage: 'url("data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyMCIgaGVpZ2h0PSIyMCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9ImN1cnJlbnRDb2xvciIgc3Ryb2tlLXdpZHRoPSIyIiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIGNsYXNzPSJsdWNpZGUgbHVjaWRlLWxheW91dC1kYXNoYm9hcmQiIGFyaWEtaGlkZGVuPSJ0cnVlIj48cmVjdCB3aWR0aD0iNyIgaGVpZ2h0PSI5IiB4PSIzIiB5PSIzIiByeD0iMSI+PC9yZWN0PjxyZWN0IHdpZHRoPSI3IiBoZWlnaHQ9IjUiIHg9IjE0IiB5PSIzIiByeD0iMSI+PC9yZWN0PjxyZWN0IHdpZHRoPSI3IiBoZWlnaHQ9IjkiIHg9IjE0IiB5PSIxMiIgcng9IjEiPjwvcmVjdD48cmVjdCB3aWR0aD0iNyIgaGVpZ2h0PSI1IiB4PSIzIiB5PSIxNiIgcng9IjEiPjwvcmVjdD48L3N2Zz4=")', maskSize: 'contain', maskRepeat: 'no-repeat'}});}


type ComponentRow = {id: string; label: string; status: string; version: string | null; requiredRange: string; reason?: string; nextStep: string | null; serviceReady?: boolean};
/** J1.S4 machine-wide identity shared by DSH and HanaMesh desktop; see controller `Identity`. */
type IdentityState = {
  status: 'shared' | 'local-only' | 'failed';
  location: string | null;
  source: 'existing' | 'created' | 'migrated' | 'adopted' | 'conflict' | null;
  reason: 'CORE_DEVICE_CORRUPT' | 'CORE_DEVICE_STORE_UNAVAILABLE' | null;
  detail: string | null;
  replacedDeviceIds: string[];
};
type CoreState = {
  /** null while the shared identity cannot be read; `identity.reason` says why. */
  deviceId: string | null;
  identity: IdentityState;
  registrationFailure?: {code: string; status?: number; upstreamStatus?: number; persistence: string | null} | null;
  registrationRecovery?: {state: 'checking'|'recovered'|'failed'|'blocked'; message: string; nextAttemptAt: string|null; principalChanged: boolean}|null;
  configuration?: {timeoutMs: number; checkIntervalMs: number; maxHanaRows: number; profileTimeoutMs: number; maxResponseBytes: number; clientPollIntervalMs: number; pointsRefreshMs: number; contributionIntervalMs: number; activityPageBudget: number; activityDisplayRows: number; catalogConcurrency: number; contributionWindowDays?: number; };
  registration: {status: 'unregistered' | 'registered' | 'failed'; lastError: string | null; registeredAt?: string | null};
  consent: {state: 'withheld' | 'granted'};
  consentPrompt?: {show: boolean; shownAt: string | null};
  session: {bound: boolean | null} | null;
  /** usage rc.3+: GitHub account name of the bound principal; null when unbound or the server predates it. */
  account: {provider: 'github'; displayName: string} | null;
  /** Effective server: the address set on this page, else the plugin config default. */
  serverOrigin: string | null;
  serverOriginSource?: 'setting' | 'config';
  configuredServerOrigin?: string | null;
  /** A stored address that no longer validates; the default is in effect until it is saved again or cleared. */
  serverOriginFault?: string | null;
  websiteOrigin: string | null;
  websiteOriginSource?: 'setting' | 'config';
  configuredWebsiteOrigin?: string | null;
  websiteOriginFault?: string | null;
  websiteBinding?: {ready: boolean; reason: string | null; message: string | null};
  health: {mode: 'normal' | 'restricted' | 'blocked' | 'repair'; fault: string | null};
  components: ComponentRow[];
  contributions: {status: 'unavailable'; reason: string; upstreamStatus?: number} | {status: 'ready'; windowDays: number; availability?: 'available' | 'unavailable' | null; actions: Record<'install' | 'open' | 'use' | 'uninstall', number>};
};

/** T2 `GET /api/hanamesh/core/points` (host side signs the custody read). Every number is 分; the host decides `prompt.show`. */
type BreakdownKey = 'install' | 'open' | 'use' | 'claimBonus' | 'creatorMirror' | 'launchInitiator';
type HanaPoints = {displayNameStatus?: 'ready' | 'not-found' | 'failed'; displayNameReason?: string | null; upstreamStatus?: number; hanaId: string; displayName: string | null; points: number; pending: number; breakdown: Record<BreakdownKey, number>};
type PointsState = {
  configuration?: {pointsRefreshMs: number};
  reason: string | null;
  upstreamStatus?: number;
  totalPoints: number;
  pendingTotal: number;
  hanas: HanaPoints[];
  /** Mirrors Usage contributions `bound`; the settings section reads the same fact from `CoreState.session.bound`. */
  bound: boolean | null;
  prompt: {show: boolean; shownAt: string | null};
  status: 'ready' | 'unavailable';
};
type ActivityItem = {hanaRef: string; action: 'install' | 'open' | 'use' | 'uninstall'; occurredAt: string};
type ActivityState = {status: 'ready' | 'unavailable'; reason: string | null; upstreamStatus?: number; items: ActivityItem[]; nextAfter: string | null; window: {from: string; to: string} | null};
type ActivityView = ActivityState & {scanned: number};
const ACTION_LABELS: Record<ActivityItem['action'], CoreMessageKey> = {install: 'actionInstall', open: 'actionOpen', use: 'actionUse', uninstall: 'actionUninstall'};
/** Usage pages are oldest-first. Never present a scanned prefix as "latest" until its cursor reaches the tail. */
export async function collectLatestActivity(fetchPage: (query: {from?: string; to?: string; after?: string}) => Promise<ActivityState>, previous: ActivityView | null, limits: {activityPageBudget: number; activityDisplayRows: number} = {activityPageBudget: 5, activityDisplayRows: 25}): Promise<ActivityView> {
  if (![limits.activityPageBudget, limits.activityDisplayRows].every(value => Number.isSafeInteger(value) && value > 0)) throw new Error('CORE_INPUT_INVALID');
  let current: ActivityView | null = previous?.status === 'ready' ? previous : null;
  for (let page = 0; page < limits.activityPageBudget; page++) {
    const query = current?.status === 'ready' && current.window && current.nextAfter ? {...current.window, after: current.nextAfter} : {};
    const next = await fetchPage(query);
    if (next.status !== 'ready') return {...next, scanned: current?.scanned ?? 0};
    const items = [...(current?.items ?? []), ...next.items].slice(-limits.activityDisplayRows);
    current = {...next, items, scanned: (current?.scanned ?? 0) + next.items.length};
    if (!next.nextAfter) break;
  }
  if (current === null) throw new Error('ACTIVITY_PAGE_MISSING');
  return current;
}
/** 分 can carry thousandths (the creator mirror is a server-set fraction of a point); trim trailing zeros so the row reads as 分, not a float. */
const fen = (value: number): string => t('points', {p0: Number(value.toFixed(3))});
const POINTS_REASONS: Record<string, CoreMessageKey> = {
  NOT_CONNECTED: 'reasonNotConnected',
  CONSENT_WITHHELD: 'reasonConsentWithheld',
  NOT_REGISTERED: 'reasonNotRegistered',
  CORE_POINTS_LIMIT_EXCEEDED: 'reasonPointsLimit',
  CORE_RESPONSE_LIMIT_EXCEEDED: 'reasonResponseLimit',
  CORE_UPSTREAM_UNAVAILABLE: 'reasonUpstreamUnavailable',
};
export function coreErrorText(code: string | null, upstreamStatus?: number): string {
  if (code === 'CORE_UPSTREAM_RESPONSE_INVALID') return t('errorResponseInvalid', {p0: code, p1: upstreamStatus === undefined ? '' : t('httpStatus', {p0: upstreamStatus})});
  if (upstreamStatus !== undefined) return t('errorWithStatus', {p0: upstreamStatus < 500 ? t('errorServerRejected') : t('errorServerFailed'), p1: code === 'IDENTITY_ORIGIN_REJECTED' ? t('errorOriginUntrusted') : '', p2: code ?? 'CORE_UPSTREAM_HTTP_ERROR', p3: upstreamStatus});
  if (code === 'CORE_SERVER_NOT_CONFIGURED') return t('errorServerNotConfigured');
  if (code === 'CORE_INTERNAL_ERROR') return t('errorInternal');
  const reason = POINTS_REASONS[code ?? ''];
  return reason ? t(reason) : t('errorUnavailable', {p0: code ?? t('unknown')});
}
const pointsReason = coreErrorText;
const ACTION_ERRORS: Record<string, CoreMessageKey> = {
  CORE_WEBSITE_CONFIGURATION_REQUIRED: 'errorWebsiteRequired',
  CORE_CONFIGURATION_CHANGED: 'errorConfigurationChanged',
  CORE_CONSENT_REQUIRED: 'errorConsentRequired',
};
const actionError = (code: string): string => {const key = ACTION_ERRORS[code]; return key ? t(key) : code;};
const SERVER_ERRORS: Record<string, CoreMessageKey> = {
  CORE_ORIGIN_REJECTED: 'errorOriginRejected',
  CORE_INPUT_INVALID: 'errorInputInvalid',
};
const IDENTITY_FAILURES: Record<NonNullable<IdentityState['reason']>, CoreMessageKey> = {
  CORE_DEVICE_CORRUPT: 'identityCorrupt',
  CORE_DEVICE_STORE_UNAVAILABLE: 'identityStoreUnavailable',
};
const short = (id: string): string => `${id.slice(0, 8)}…`;

const styleText = `
/* Core owns only these content regions; DSH owns sidebar and main layout. */
.hm-core-page{width:100%;height:100%;overflow:auto;box-sizing:border-box;min-width:0;padding:18px 24px 32px;margin:auto;color:var(--dsw-alias-label-primary,CanvasText);background:var(--dsw-alias-bg-base,Canvas);font:14px/1.55 system-ui,sans-serif}.hm-core-page *{box-sizing:border-box}.hm-core-page h1{margin:0;font-size:19px}.hm-core-page h2{margin:0;font-size:15px}.hm-core-shell-head{display:flex;align-items:center;gap:12px;margin-bottom:12px}.hm-core-page button:where(:not(.hm-design *)),.hm-core-plugin-config button,.hm-core-page input:where(:not(.hm-design *)),.hm-core-plugin-config input{font:inherit;border:1px solid var(--dsw-alias-border-l2,#8993a5);border-radius:10px;padding:6px 12px;background:var(--dsw-alias-bg-layer-2,Canvas);color:inherit;max-width:100%;cursor:pointer}.hm-core-page button:disabled:where(:not(.hm-design *)){opacity:.5;cursor:default}.hm-core-page :focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#0891b2);outline-offset:2px}.hm-core-page-tabs{display:flex;gap:2px;overflow-x:auto;border-bottom:1px solid var(--dsw-alias-border-l1,#8993a5);margin-bottom:16px}.hm-core-page-tabs button{border:0;border-bottom:2px solid transparent;border-radius:0;background:transparent;padding:9px 14px;white-space:nowrap;color:var(--dsw-alias-label-secondary,CanvasText)}.hm-core-page-tabs [aria-selected=true]{border-bottom-color:var(--dsw-alias-brand-primary,#0891b2);color:var(--dsw-alias-label-primary,CanvasText);font-weight:600}.hm-core-home{display:flex;flex-direction:column;gap:16px}.hm-core-notice,.hm-core-bind-banner{padding:9px 14px;border:1px solid var(--dsw-alias-border-l2,#8993a5);border-radius:10px;background:var(--dsw-alias-bg-layer-2,Canvas);font-size:13px}.hm-core-bind-banner{display:flex;align-items:center;flex-wrap:wrap;gap:10px;border-color:var(--dsw-alias-state-warning-primary,#b45309)}.hm-core-bind-banner span{flex:1}.hm-core-section-head,.hm-core-home-item{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.hm-core-home-item{padding:8px 0}.hm-core-card{border:1px solid var(--dsw-alias-border-l1,#8993a5);border-radius:14px;padding:16px;background:var(--dsw-alias-bg-layer-2,Canvas);min-width:0}.hm-core-page .hm-core-row{display:block;border:1px solid var(--dsw-alias-border-l1,#8993a5);border-radius:14px;padding:16px;background:var(--dsw-alias-bg-layer-2,Canvas);margin-bottom:12px}.hm-core-page .hm-core-row>strong{display:block;margin-bottom:10px}.hm-core-copy{overflow-wrap:anywhere}.hm-core-plugin-config{color:var(--dsw-alias-label-primary,CanvasText)}
@media(max-width:620px){.hm-core-page{padding:16px}.hm-core-bind-banner{align-items:flex-start}.hm-core-bind-banner span{flex-basis:100%}}
.hm-core-pill{display:inline-flex;align-items:center;gap:6px;padding:2px 10px;border:1px solid var(--dsw-alias-border-l2,#8993a5);border-radius:999px;font-size:12px;color:var(--dsw-alias-label-secondary,CanvasText)}.hm-core-pill::before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}.hm-core-pill-connected::before{background:var(--dsw-alias-state-success-primary,#16a34a)}.hm-core-pill-unreachable::before{background:var(--dsw-alias-state-error-primary,#b42318)}.hm-core-pill-offline::before{background:var(--dsw-alias-state-warning-primary,#b45309)}
.hm-core-banner{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:12px 16px;margin-bottom:16px;border:1px solid;border-radius:12px;background:var(--dsw-alias-bg-layer-2,Canvas)}.hm-core-banner p{margin:2px 0 0;font-size:13px}.hm-core-banner small{display:block;margin-top:2px}.hm-core-banner-error{border-color:var(--dsw-alias-state-error-primary,#b42318)}.hm-core-banner-warn{border-color:var(--dsw-alias-state-warning-primary,#b45309)}
.hm-core-page .hm-core-primary:where(:not(.hm-design *)){background:var(--dsw-alias-brand-primary,#0891b2);border-color:var(--dsw-alias-brand-primary,#0891b2);color:var(--dsw-alias-label-on-color,#fff);font-weight:600}.hm-core-page .hm-core-link:where(:not(.hm-design *)){border:0;background:transparent;padding:2px 4px;color:var(--dsw-alias-brand-primary,#0891b2)}
.hm-core-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.hm-core-page .hm-core-stat{display:flex;flex-direction:column;align-items:flex-start;gap:2px;text-align:left;padding:14px 16px;border:1px solid var(--dsw-alias-border-l1,#8993a5);border-radius:12px;background:var(--dsw-alias-bg-layer-2,Canvas);min-width:0}.hm-core-card-label{font-size:12px;color:var(--dsw-alias-label-tertiary,CanvasText)}.hm-core-card-value{font-size:18px;font-weight:700}.hm-core-card-sub{font-size:12px;color:var(--dsw-alias-label-secondary,CanvasText);overflow-wrap:anywhere}.hm-core-tone-muted{color:var(--dsw-alias-label-secondary,CanvasText)}.hm-core-tone-error{color:var(--dsw-alias-state-error-primary,#b42318)}
.hm-core-guide ol{list-style:none;margin:12px 0 0;padding:0}.hm-core-guide li{display:flex;align-items:center;gap:14px;padding:12px 0;border-top:1px solid var(--dsw-alias-border-l1,#8993a5)}.hm-core-guide li:first-child{border-top:0}.hm-core-guide li>div{flex:1;min-width:0}.hm-core-guide li p{margin:2px 0 0}.hm-core-step-mark{display:inline-grid;place-items:center;flex:none;width:26px;height:26px;border:1px solid var(--dsw-alias-border-l2,#8993a5);border-radius:50%;font-size:12px}.hm-core-step-current .hm-core-step-mark{border-color:var(--dsw-alias-brand-primary,#0891b2);color:var(--dsw-alias-brand-primary,#0891b2);outline:2px solid var(--dsw-alias-brand-primary,#0891b2);outline-offset:2px}.hm-core-step-done .hm-core-step-mark{color:var(--dsw-alias-state-success-primary,#16a34a)}
.hm-core-columns{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:12px;align-items:start}.hm-core-table{width:100%;border-collapse:collapse;margin-top:10px;font-size:13px}.hm-core-table th{text-align:left;font-weight:500;font-size:12px;color:var(--dsw-alias-label-tertiary,CanvasText)}.hm-core-table th:last-child,.hm-core-table td:last-child{text-align:right;font-variant-numeric:tabular-nums}.hm-core-table th,.hm-core-table td{padding:9px 0;border-bottom:1px solid var(--dsw-alias-border-l1,#8993a5)}.hm-core-page .hm-core-next{display:flex;flex-direction:column;align-items:flex-start;gap:2px;width:100%;margin-top:10px;padding:12px 16px;text-align:left}.hm-core-next span{font-size:12px;color:var(--dsw-alias-label-secondary,CanvasText)}
.hm-core-facts{display:grid;grid-template-columns:120px minmax(0,1fr);gap:8px 16px;margin:10px 0 0}.hm-core-facts dt{color:var(--dsw-alias-label-tertiary,CanvasText)}.hm-core-facts dd{margin:0;display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;overflow-wrap:anywhere}.hm-core-card p{margin:6px 0 0}
@media(max-width:860px){.hm-core-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.hm-core-columns{grid-template-columns:1fr}}
@media(max-width:520px){.hm-core-guide li{flex-wrap:wrap}.hm-core-guide li>div{flex-basis:calc(100% - 40px)}.hm-core-guide li>button{margin-left:40px}.hm-core-facts{grid-template-columns:1fr;gap:2px}.hm-core-facts dd{margin-bottom:8px}}

.hm-core-section{display:flex;flex-direction:column;gap:0;color:var(--dsw-alias-label-primary,CanvasText);font:14px/1.55 system-ui,sans-serif}
.hm-core-section h2{font-size:20px;margin:0 0 8px}.hm-core-row{display:grid;grid-template-columns:104px minmax(0,1fr);gap:16px;padding:16px 0;border-bottom:1px solid var(--dsw-alias-line-1,#e8e8e8)}
.hm-core-row>strong{font-weight:600}.hm-core-copy{display:flex;flex-direction:column;gap:8px;min-width:0}.hm-core-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.hm-core-section button{cursor:pointer;border:1px solid var(--dsw-alias-line-1,#d8d8d8);border-radius:10px;background:transparent;color:inherit;padding:7px 12px;font:inherit}
.hm-core-section button:hover{background:var(--dsw-alias-interactive-bg-hover,#f4f4f4)}.hm-core-muted{color:var(--dsw-alias-label-secondary,#6f6f6f);font-size:13px}
.hm-core-switch{display:inline-flex;gap:9px;align-items:center}.hm-core-components{display:grid;gap:5px}.hm-core-error{color:var(--dsw-alias-state-error-primary,#b42318)}
@media(max-width:620px){.hm-core-row{grid-template-columns:1fr;gap:6px}}
.hm-core-points{display:grid;gap:10px}.hm-core-points b{font-weight:600}.hm-core-hana{display:grid;gap:3px;padding:8px 0;border-top:1px solid var(--dsw-alias-line-1,#e8e8e8)}
.hm-core-events{display:grid;gap:5px}.hm-core-event{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;padding:5px 0;border-top:1px solid var(--dsw-alias-line-1,#e8e8e8)}
.hm-core-event time{white-space:nowrap}.hm-core-event span{overflow-wrap:anywhere}
.hm-core-prompt{border:1px solid var(--dsw-alias-line-1,#d8d8d8);border-radius:12px;padding:20px;max-width:420px;font:14px/1.55 system-ui,sans-serif}
/* Canvas/CanvasText are the fallbacks on purpose: they are a matched system pair, so a missing DSH token can never
   produce light-on-light in the host's dark theme (rc.31 first real-UI run did exactly that with a #fff fallback). */
.hm-core-prompt{color:var(--dsw-alias-label-primary,CanvasText);background:var(--dsw-alias-bg-layer-2,Canvas)}
.hm-core-prompt h3{margin:0 0 8px;font-size:16px}
.hm-core-prompt p{margin:0 0 14px}
.hm-core-prompt button{cursor:pointer;border:1px solid var(--dsw-alias-line-1,#d8d8d8);border-radius:10px;background:transparent;color:inherit;padding:7px 12px;font:inherit}
`;

async function jsonRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {...init, headers: {...init?.headers, ...(init?.body ? {'content-type': 'application/json'} : {})}});
  let body: T & {error?: {code?: string; upstreamStatus?: number}};
  try { body = await response.json(); } catch { throw new Error(coreErrorText('CORE_UPSTREAM_RESPONSE_INVALID', response.status)); }
  if (!response.ok) {const code=body.error?.code ?? `HTTP_${response.status}`;throw new Error(body.error?.upstreamStatus === undefined ? code : coreErrorText(code,body.error.upstreamStatus));}
  return body;
}

/** The bind landing needs a server `bind` challenge, so the link is minted by our own host route, never in the bundle. */
async function openBindPage(): Promise<string> {
  const link = await jsonRequest<{url: string}>('/api/hanamesh/core/bind-link', {method: 'POST'});
  await openWebsite(link.url);
  return link.url;
}

async function openWebsite(url: string): Promise<void> {
  const result = await jsonRequest<{opened: boolean}>('/api/hanamesh/core/open-external', {method: 'POST', body: JSON.stringify({url})});
  if (!result.opened) window.open(url, '_blank', 'noopener,noreferrer');
}

/** Suite profile labels are Chinese: keep them in Chinese, name the known components otherwise. */
const COMPONENT_LABELS: Record<string, CoreMessageKey> = {usage: 'componentUsage', market: 'componentMarket', theme: 'componentTheme'};
const componentLabel = (row: Pick<ComponentRow, 'id' | 'label'>): string => {const key = COMPONENT_LABELS[row.id]; return key && !language().startsWith('zh') ? t(key) : row.label;};
const STARTUP_CODES = ['invalid-record', 'version-mismatch', 'backend-not-found', 'malformed-medium', 'invalid-config', 'startup-failed', 'diagnostic-timeout'] as const;
type RepairStatus = 'damaged' | 'unreadable' | 'failed' | 'ambiguous';
function componentText(row: ComponentRow): string {
  if (row.status === 'satisfied' && row.id === 'usage' && row.serviceReady === false) return t('componentServiceNotReady');
  if (row.status === 'satisfied') return t('componentInstalled');
  if (row.status === 'missing') return t('componentMissing');
  if (row.status === 'inactive') return t('componentInactive');
  if (row.status === 'incompatible') return t('componentIncompatible', {p0: row.requiredRange});
  // The host words its diagnostics in Chinese: show them as-is in Chinese, otherwise word the status and startup code here.
  const hostDetail = [row.reason, row.nextStep].filter(Boolean).join(' ');
  if (language().startsWith('zh')) return hostDetail ? t('componentRepairHost', {p0: hostDetail}) : t('componentRepairBare');
  const startup = row.status === 'failed' ? /^([a-z-]+)/.exec(row.reason ?? '')?.[1] : undefined;
  const known = startup !== undefined && (STARTUP_CODES as readonly string[]).includes(startup) ? startup as typeof STARTUP_CODES[number] : undefined;
  return t('componentRepair', {p0: known ? t(`startup_${known}`) : t(`componentStatus_${row.status as RepairStatus}`), p1: known ? t(`startupNext_${known}`) : t('nextRestorePinned')});
}

function Row({label, children}: {id: CoreRowId; label: string; children?: ReactNode}): ReactNode {
  return createElement('div', {className: 'hm-core-row'}, createElement('strong', null, label), createElement('div', {className: 'hm-core-copy'}, children));
}

type SuiteSourceView={protocolVersion:'1';status:'disabled'|'ready'|'failed'|'disposed';selection:string;registry:string|null;archiveCount:number;lastError:string|null;configuration:{configured:unknown;selection:{mode:string;options?:unknown}}};
function SuiteSourceSettings(_props:{'data-suite-source-section':boolean}):ReactNode {
 const [value,setValue]=useState<SuiteSourceView|null>(null),[draft,setDraft]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null);
 const active=useRef(true);
 const load=async(edit=false):Promise<void>=>{const next=await jsonRequest<SuiteSourceView>('/api/hanamesh/core/suite-source');if(!active.current)return;setValue(next);if(edit){const options=next.configuration.selection.mode==='custom'?next.configuration.selection.options:next.configuration.configured;setDraft(options===null||options===undefined?'':JSON.stringify(options,null,2))}};
 useEffect(()=>{active.current=true;void load(true).catch(cause=>{if(active.current)setError(cause instanceof Error?cause.message:'CORE_INTERNAL_ERROR')});return()=>{active.current=false}},[]);
 const save=async(mode:'configured'|'disabled'|'custom'):Promise<void>=>{
  if(busy)return;let selection:unknown={mode};if(mode==='custom'){try{selection={mode,options:JSON.parse(draft)}}catch{setError('CORE_SUITE_SOURCE_CONFIG_INVALID');return}}
  setBusy(true);setError(null);
  try{await jsonRequest('/api/hanamesh/core/suite-source',{method:'POST',body:JSON.stringify(selection)});await load()}
  catch(cause){const code=cause instanceof Error?cause.message:'CORE_INTERNAL_ERROR';if(active.current)setError(code);try{await load()}catch(readback){if(active.current)setError(code+t('readbackFailed')+(readback instanceof Error?readback.message:'CORE_INTERNAL_ERROR'))}}
  finally{if(active.current)setBusy(false)}
 };
 return createElement('section',{'data-hanamesh-suite-source':value?.status??'loading',className:'hm-core-copy'},
  createElement('h3',null,t('suiteSourceTitle')),
  createElement('p',null,value?.status==='ready'?t('suiteSourceReady', {p0: value.registry, p1: value.archiveCount}):value?.status==='disabled'?(value.selection==='disabled'?t('suiteSourceDisabled'):t('suiteSourceNotConfigured')):value?.status==='failed'?t('suiteSourceFailed'):value?.status==='disposed'?t('suiteSourceDisposed'):t('loading')),
  value&&createElement('small',{className:'hm-core-muted'},t('suiteSourceSelection', {p0: value.selection==='custom'?t('suiteSourceCustom'):value.selection==='disabled'?t('suiteSourceOff'):t('suiteSourcePluginConfig')})),
  (error||value?.lastError)&&createElement('p',{role:'alert',className:'hm-core-error'},t('suiteSourceError', {p0: error??value?.lastError})),
  createElement('button',{type:'button',disabled:busy,onClick:()=>{setError(null);void load().catch(cause=>setError(cause instanceof Error?cause.message:'CORE_INTERNAL_ERROR'))}},t('suiteSourceRead')),
  createElement('details',null,createElement('summary',null,t('suiteSourceAdvanced')),
   createElement('p',{className:'hm-core-muted'},t('suiteSourceHelp')),
   createElement('textarea',{'aria-label':t('suiteSourceConfig'),value:draft,rows:12,disabled:busy,onChange:(event:{currentTarget:{value:string}})=>setDraft(event.currentTarget.value),style:{width:'100%',boxSizing:'border-box'}}),
   createElement('div',{className:'hm-core-actions'},createElement('button',{type:'button',disabled:busy||!draft.trim(),onClick:()=>void save('custom')},t('suiteSourceSave')),createElement('button',{type:'button',disabled:busy,onClick:()=>void save('disabled')},t('suiteSourceTurnOff')),createElement('button',{type:'button',disabled:busy,onClick:()=>void save('configured')},t('suiteSourceUseConfig')))));
}

export function HanaMeshSection({page}: {page?: CorePage} = {}): ReactNode {
  const [state, setState] = useState<CoreState | null>(null);
  const [activity, setActivity] = useState<ActivityView | null>(null);
  const [activityBusy, setActivityBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [websiteDraft, setWebsiteDraft] = useState('');
  const [websiteBusy, setWebsiteBusy] = useState(false);
  const [websiteError, setWebsiteError] = useState<string | null>(null);
  const [serverDraft, setServerDraft] = useState('');
  const [serverBusy, setServerBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const stateRead = useRef(0);
  const configurationWrites = useRef(0);
  const loadActivity = async (more = false): Promise<void> => {
    if (activityBusy) return;
    setActivityBusy(true);
    try {
      const next = await collectLatestActivity(async query => {
        const params = Object.keys(query).length ? `?${new URLSearchParams(query).toString()}` : '';
        return jsonRequest<ActivityState>(`/api/hanamesh/core/activity${params}`);
      }, more ? activity : null, state?.configuration);
      setActivity(next);
    } catch (cause) { setActivity({status: 'unavailable', reason: cause instanceof Error ? cause.message : 'CORE_INTERNAL_ERROR', items: [], nextAfter: null, window: null, scanned: 0}); }
    finally { setActivityBusy(false); }
  };
  const load = async (refresh = false): Promise<void> => {
    if (configurationWrites.current > 0) return;
    const read = ++stateRead.current;
    try {
      const next = await jsonRequest<CoreState>(refresh ? '/api/hanamesh/core/refresh' : '/api/hanamesh/core/state', refresh ? {method: 'POST'} : undefined);
      if (configurationWrites.current === 0 && read === stateRead.current) { setState(next); setError(null); }
    }
    catch (cause) { if (configurationWrites.current === 0 && read === stateRead.current) setError(cause instanceof Error ? cause.message : 'CORE_INTERNAL_ERROR'); }
  };
  useEffect(() => {
    void load();
    if (page === undefined || page === 'diagnostics') void loadActivity();
    const timer = window.setInterval(() => void load(), state?.configuration?.clientPollIntervalMs ?? 10_000);
    // Returning from website binding must bypass the host's state/points caches,
    // even when the website stayed open longer than three minutes.
    const refresh = (): void => { void load(true); };
    const visible = (): void => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [state?.configuration?.clientPollIntervalMs, page]);
  const post = async (path: string, body?: unknown): Promise<void> => {
    try { await jsonRequest(path, {method: 'POST', ...(body === undefined ? {} : {body: JSON.stringify(body)})}); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'CORE_INTERNAL_ERROR'); }
  };
  const saveServer = async (serverOrigin: string | null): Promise<void> => {
    configurationWrites.current++; stateRead.current++;
    setServerBusy(true);
    setServerError(null);
    try {
      setState(await jsonRequest<CoreState>('/api/hanamesh/core/server', {method: 'POST', body: JSON.stringify({serverOrigin})}));
      setServerDraft('');
      void loadActivity();
    } catch (cause) { setServerError(cause instanceof Error ? cause.message : 'CORE_INTERNAL_ERROR'); }
    finally {configurationWrites.current--; stateRead.current++; setServerBusy(false); }
  };
  const saveWebsite = async (websiteOrigin: string | null): Promise<void> => {
    configurationWrites.current++; stateRead.current++;
    setWebsiteBusy(true); setWebsiteError(null);
    try {setState(await jsonRequest<CoreState>('/api/hanamesh/core/website', {method: 'POST', body: JSON.stringify({websiteOrigin})}));setWebsiteDraft('');}
    catch(cause){setWebsiteError(cause instanceof Error ? cause.message : 'CORE_INTERNAL_ERROR');}
    finally{configurationWrites.current--; stateRead.current++; setWebsiteBusy(false);}
  };
  const restoreDefaults = async (): Promise<void> => {
    await saveServer(null);
    if (state?.websiteOriginSource === 'setting') await saveWebsite(null);
  };
  const visit = (path = '/'): void => {
    if (!state?.websiteOrigin) { setError('CORE_URL_NOT_ALLOWED'); return; }
    const url = new URL(path, state.websiteOrigin).href;
    void openWebsite(url).catch(cause => setError(cause instanceof Error ? cause.message : 'CORE_INTERNAL_ERROR'));
  };
  useLocale();
  if (!state) return createElement('section', {className: 'hm-core-section', 'data-hanamesh-core': 'loading'}, createElement('h2', null, 'HanaMesh'), createElement('p', {className: error ? 'hm-core-error' : 'hm-core-muted'}, error ? t('readFailed', {p0: error}) : t('reading')), error && createElement('button', {type: 'button', onClick: () => void load()}, t('reload')));
  const windowDays = state.configuration?.contributionWindowDays ?? 90;
  const serverFromSetting = state.serverOriginSource === 'setting';
  const websiteReady = state.websiteBinding?.ready ?? !!state.websiteOrigin;
  const contributions = state.contributions.status === 'ready'
    ? t('contributionsLine', {p0: state.contributions.actions.install, p1: state.contributions.actions.open, p2: state.contributions.actions.use, p3: state.contributions.actions.uninstall, p4: state.contributions.windowDays})
    : pointsReason(state.contributions.reason, state.contributions.upstreamStatus);
  const contributionsNote = state.contributions.status !== 'ready' ? null
    : state.contributions.availability === 'unavailable' ? t('contributionsPartial')
      : state.contributions.availability === 'available' ? null : t('contributionsUnknown');
  const missingComponents = state.components.filter(row => row.status === 'missing');
  const inactiveComponents = state.components.filter(row => row.status === 'inactive');
  const content: ReactNode[] = [
    createElement('h2', null, 'HanaMesh'),
    createElement('p', {className: 'hm-core-muted', 'data-hanamesh-core-hint': 'suite-components'}, t('suiteHint')),
    (missingComponents.length > 0 || inactiveComponents.length > 0) && createElement('div', {className: 'hm-core-copy', 'data-hanamesh-core-hint': 'suite-repair'},
      missingComponents.length > 0 && createElement('p', {className: 'hm-core-error'}, t('suiteIncomplete', {p0: missingComponents.map(componentLabel).join(t('listSeparator'))})),
      inactiveComponents.length > 0 && createElement('p', null, t('suiteInactive', {p0: inactiveComponents.map(componentLabel).join(t('listSeparator'))})),
      createElement('p', {className: 'hm-core-muted'}, t('suiteRepairHelp'))),
    error && createElement('p', {className: 'hm-core-error', role: 'alert'}, t('readOrSaveFailed', {p0: actionError(error)}), createElement('button', {type: 'button', onClick: () => void load()}, t('reload'))),
    createElement(SuiteSourceSettings,{'data-suite-source-section':true}),
    state.registrationFailure && createElement('p', {role: 'alert', className: 'hm-core-error'}, t('registrationFailed', {p0: coreErrorText(state.registrationFailure.code, state.registrationFailure.upstreamStatus), p1: state.registrationFailure.persistence ? t('registrationPersistenceFailed', {p0: state.registrationFailure.persistence}) : ''})),
    // When registration fails, say which server address is in use; a hand-set address gets a one-click way back to the
    // packaged defaults (the same server/website restore the settings rows offer).
    state.serverOrigin !== null && (state.registration.status === 'failed' || state.registrationFailure) && createElement('div', {role: 'alert', className: 'hm-core-copy', 'data-hanamesh-core-server-problem': serverFromSetting ? 'setting' : 'config'},
      createElement('span', {className: 'hm-core-error'}, t('serverProblem', {p0: state.serverOrigin, p1: serverFromSetting ? t('sourceSetting') : t('sourceDefault')})),
      serverFromSetting && createElement('span', null, t('serverProblemCustom', {p0: state.configuredServerOrigin ?? t('notSet')})),
      serverFromSetting && createElement('div', {className: 'hm-core-actions'}, createElement('button', {type: 'button', disabled: serverBusy || websiteBusy, onClick: () => void restoreDefaults()}, t('restoreDefault')))),
    state.registrationRecovery && createElement('p', {role: 'status', 'data-hanamesh-registration-recovery': state.registrationRecovery.state}, hostText(state.registrationRecovery.message, state.registrationRecovery.state === 'blocked' ? (state.registration.lastError === 'CORE_DEVICE_REVOKED' ? 'recoveryRevoked' : 'recoveryReplay') : `recovery_${state.registrationRecovery.state}`),
      state.registrationRecovery.nextAttemptAt && createElement('span', null, t('recoveryNextCheck'), createElement('time', {dateTime: state.registrationRecovery.nextAttemptAt}, new Date(state.registrationRecovery.nextAttemptAt).toLocaleString(language())))),
    createElement(Row, {id: 'server', label: t('rowServer')}, createElement('div', {className: 'hm-core-copy', 'data-hanamesh-core-server': serverFromSetting ? 'setting' : 'config'},
      createElement('span', null, t('currentOrigin', {p0: state.serverOrigin ?? t('serverNotSet'), p1: serverFromSetting ? t('sourceSetting') : t('sourceDefault')})),
      serverFromSetting && createElement('small', {className: 'hm-core-muted'}, t('defaultOrigin', {p0: state.configuredServerOrigin ?? t('notSet')})),
      state.serverOriginFault && createElement('span', {className: 'hm-core-error', role: 'alert'}, t('serverOriginFault', {p0: state.serverOriginFault})),
      createElement('div', {className: 'hm-core-actions'},
        createElement('input', {type: 'text', 'aria-label': t('serverAddress'), placeholder: 'https://api.example.com', value: serverDraft, disabled: serverBusy, onChange: (event: {currentTarget: {value: string}}) => setServerDraft(event.currentTarget.value)}),
        createElement('button', {type: 'button', disabled: serverBusy || serverDraft.trim() === '', onClick: () => void saveServer(serverDraft.trim())}, t('save')),
        createElement('button', {type: 'button', disabled: serverBusy || !serverFromSetting, onClick: () => void saveServer(null)}, t('restoreDefault'))),
      serverError && createElement('span', {className: 'hm-core-error', role: 'alert'}, SERVER_ERRORS[serverError] ? t(SERVER_ERRORS[serverError]!) : t('saveFailed', {p0: serverError})),
      createElement('small', {className: 'hm-core-muted'}, t('serverHelp')))),
    createElement(Row, {id: 'website', label: t('rowWebsite')}, createElement('div', {className: 'hm-core-copy', 'data-hanamesh-core-website': state.websiteOriginSource ?? 'config'},
      createElement('span', null, t('currentOrigin', {p0: state.websiteOrigin ?? t('notSet'), p1: state.websiteOriginSource === 'setting' ? t('sourceSetting') : t('sourceDefault')})),
      state.websiteOriginSource === 'setting' && createElement('small', {className: 'hm-core-muted'}, t('defaultOrigin', {p0: state.configuredWebsiteOrigin ?? t('notSet')})),
      state.websiteOriginFault && createElement('span', {role: 'alert', className: 'hm-core-error'}, t('websiteOriginFault', {p0: state.websiteOriginFault})),
      createElement('div', {className: 'hm-core-actions'},
        createElement('input', {type: 'text', 'aria-label': t('websiteAddress'), placeholder: 'https://market.example.com', value: websiteDraft, disabled: websiteBusy, onChange: (event: {currentTarget: {value: string}}) => setWebsiteDraft(event.currentTarget.value)}),
        createElement('button', {type: 'button', disabled: websiteBusy || websiteDraft.trim() === '', onClick: () => saveWebsite(websiteDraft.trim())}, t('save')),
        createElement('button', {type: 'button', disabled: websiteBusy || state.websiteOriginSource !== 'setting', onClick: () => saveWebsite(null)}, t('restoreDefault'))),
      websiteError && createElement('span', {className: 'hm-core-error', role: 'alert'}, SERVER_ERRORS[websiteError] ? t(SERVER_ERRORS[websiteError]!) : t('saveFailed', {p0: websiteError})),
      !websiteReady && createElement('p', {role: 'alert', className: 'hm-core-error'}, hostText(state.websiteBinding?.message, state.websiteBinding?.reason === 'CORE_WEBSITE_CONFIGURATION_REQUIRED' ? 'websiteMismatch' : state.websiteBinding?.reason === 'CORE_CONFIGURATION_CHANGED' ? 'websiteSaving' : 'websiteRequired')),
      createElement('small', {className: 'hm-core-muted'}, t('websiteHelp')))),
    state.configuration && createElement(Row, {id: 'configuration', label: t('rowConfiguration')}, createElement('span', {'data-hanamesh-core-configuration': 'visible'}, t('configurationLine', {p0: state.configuration.timeoutMs, p1: state.configuration.checkIntervalMs, p2: state.configuration.profileTimeoutMs, p3: state.configuration.maxHanaRows, p4: state.configuration.maxResponseBytes, p5: state.configuration.clientPollIntervalMs ?? 10000, p6: state.configuration.pointsRefreshMs ?? 60000, p7: state.configuration.contributionIntervalMs ?? 60000, p8: state.configuration.activityPageBudget ?? 5, p9: state.configuration.activityDisplayRows ?? 25, p10: state.configuration.catalogConcurrency ?? 4, p11: windowDays}))),
    createElement(Row, {id: 'activity', label: t('rowActivity')}, createElement('div', {className: 'hm-core-events', 'data-hanamesh-core-activity': activity?.status ?? 'loading'},
      createElement('b', null, t('activityTitle', {p0: windowDays})),
      createElement('small', {className: 'hm-core-muted'}, t('activityHelp')),
      activityBusy && createElement('span', {className: 'hm-core-muted'}, t('activityRefreshing')),
      activity === null ? createElement('span', {className: 'hm-core-muted'}, t('activityLoading'))
        : activity.status === 'unavailable' ? createElement('span', {className: 'hm-core-muted'}, pointsReason(activity.reason, activity.upstreamStatus))
          : activity.nextAfter ? createElement('span', {className: 'hm-core-muted'}, t('activityPartial', {p0: activity.scanned}))
            : activity.items.length === 0 ? createElement('span', {className: 'hm-core-muted'}, t('activityEmpty'))
              : createElement(Fragment, null, createElement('small', {className: 'hm-core-muted'}, t('activityLatest')), ...[...activity.items].reverse().map((item, index) => createElement('div', {key: `${item.occurredAt}:${item.hanaRef}:${item.action}:${index}`, className: 'hm-core-event'},
                createElement('span', null, `${t(ACTION_LABELS[item.action])} · ${item.hanaRef}`),
                createElement('time', {dateTime: item.occurredAt}, new Date(item.occurredAt).toLocaleString(language()))))),
      createElement('div', {className: 'hm-core-actions'},
        createElement('button', {type: 'button', disabled: activityBusy, onClick: () => void loadActivity()}, t('activityRefresh')),
        activity?.status === 'ready' && activity.nextAfter && createElement('button', {type: 'button', disabled: activityBusy, onClick: () => void loadActivity(true)}, t('activityMore'))))),
    createElement(Row, {id: 'contributions', label: t('rowContributions')}, createElement('div', {className: 'hm-core-copy', 'data-hanamesh-core-contributions': state.contributions.status === 'ready' ? (state.contributions.availability ?? 'unknown') : 'unavailable'},
      createElement('span', null, contributions),
      contributionsNote && createElement('small', {className: state.contributions.status === 'ready' && state.contributions.availability === 'unavailable' ? 'hm-core-error' : 'hm-core-muted'}, contributionsNote))),
    createElement(Row, {id: 'components', label: t('rowComponents')}, createElement('div', {className: 'hm-core-components'}, createElement('span', {'data-hanamesh-component': 'core'}, t('coreVersion', {p0: CORE_VERSION})), state.health.fault && createElement('span', {className: 'hm-core-error'}, t('healthIncomplete', {p0: state.health.fault})), ...state.components.map(row => createElement('span', {key: row.id, 'data-hanamesh-component': row.id}, t('componentLine', {p0: componentLabel(row), p1: row.version ?? t('unknown'), p2: componentText(row)}))), createElement('button', {type: 'button', onClick: () => void post('/api/hanamesh/core/health/recheck')}, t('recheck')))),
    createElement(Row, {id: 'about', label: t('rowAbout')}, createElement('div', {className: 'hm-core-actions'}, createElement('span', null, t('aboutLine', {p0: CORE_VERSION})), createElement('button', {type: 'button', disabled: !websiteReady, onClick: () => visit('/')}, t('visitWebsite')))),
  ];
  return createElement('section', {className: 'hm-core-section', 'data-hanamesh-core': 'ready'}, ...corePageContent(page, content));
}

/** A homepage banner consumes the one-time marker only after it is visible,
 * the document is foreground, and the public DSH modal stack has yielded. */
export function PointsBindBanner({navigateTab}: {navigateTab: (id: string) => void}): ReactNode {
  const view = useCoreView();
  const [pending, setPending] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const anchor = useRef<HTMLDivElement | null>(null);
  const marked = useRef(false);
  const live = useRef(false);
  // The host decides when to offer it (`prompt.show`, read on the shared points cadence); once offered it stays until dismissed.
  const offer = view.points?.prompt.show ? view.points.pendingTotal : null;
  useEffect(() => {if (pending === null && offer !== null) setPending(offer);}, [offer]);
  useEffect(() => {live.current = true;return () => {live.current = false;};}, []);
  const displayed = (): void => {
    if (marked.current || !live.current) return;
    marked.current = true;
    void jsonRequest('/api/hanamesh/core/points/prompt-shown', {method: 'POST'}).catch(() => {if (live.current) setError(t('pointsPromptMarkFailed'));});
  };
  useEffect(() => {
    const node = anchor.current;
    if (pending === null || dismissed || !node) return;
    let visible = false;
    const acknowledge = (): void => {if (node.isConnected && visible && document.visibilityState === 'visible' && !hostPrimitives().isBehindModal(node)) displayed();};
    const intersection = new IntersectionObserver(entries => {visible = entries.some(entry => entry.target === node && entry.isIntersecting);acknowledge();});
    const mutation = new MutationObserver(acknowledge);
    intersection.observe(node);mutation.observe(node.ownerDocument.body, {childList: true, subtree: true});document.addEventListener('visibilitychange', acknowledge);
    return () => {intersection.disconnect();mutation.disconnect();document.removeEventListener('visibilitychange', acknowledge);};
  }, [pending, dismissed]);
  if (dismissed || pending === null) return null;
  return createElement('div', {ref: anchor, className: 'hm-core-bind-banner', 'data-hanamesh-core-prompt': 'bind', role: 'status'},
    createElement('b', null, t('pointsPromptTitle')), createElement('span', null, t('pointsPromptBody', {p0: fen(pending)})),
    createElement('button', {type: 'button', onClick: () => navigateTab('account')}, t('pointsPromptBind')),
    createElement('button', {type: 'button', onClick: () => setDismissed(true)}, t('pointsPromptLater')),
    error && createElement('p', {role: 'alert'}, error));
}

// One queue per loaded Core client serializes StrictMode and duplicate sidebar mounts. Web Locks, when
// present, also serializes tabs of the same carrier origin. Without it independent windows can both show;
// the durable marker and the original explicit-consent write barrier remain authoritative.
let consentPromptTail: Promise<void> = Promise.resolve();
export function FirstConsentPrompt({openSettings}: {openSettings: () => void}): ReactNode {
  useLocale();
  const [view, setView] = useState<CoreState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(false);
  const active = useRef(false);
  const finish = useRef<(() => void) | null>(null);
  const writing = useRef(false);
  const markerWrite = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    let cancelled = false;
    let release!: () => void;
    const closed = new Promise<void>(resolve => { release = resolve; });
    finish.current = release;
    active.current = true;
    const run = async (): Promise<void> => {
      if (cancelled) return;
      const next = await jsonRequest<CoreState>('/api/hanamesh/core/state');
      if (cancelled || !next.consentPrompt?.show) return;
      setView(next);
      await closed;
      await markerWrite.current;
    };
    const previous = consentPromptTail;
    const task = previous.then(async () => {
      if (cancelled) return;
      if (typeof navigator !== 'undefined' && navigator.locks?.request) {
        await navigator.locks.request('hanamesh-core-first-consent', run);
      } else await run();
    }).catch(cause => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'CORE_INTERNAL_ERROR'); });
    consentPromptTail = task;
    return () => { cancelled = true; active.current = false; release(); };
  }, []);
  const displayed = (): void => {
    markerWrite.current = jsonRequest('/api/hanamesh/core/consent/prompt-shown', {method: 'POST'})
      .then(() => { if (active.current) setShown(true); })
      .catch(cause => { if (active.current) setError(cause instanceof Error ? cause.message : 'CORE_INTERNAL_ERROR'); });
  };
  const displayFailed = (): void => { setError('CORE_CONSENT_PROMPT_DISPLAY_FAILED'); setView(null); finish.current?.(); };
  const close = (): void => { setView(null); finish.current?.(); };
  const enable = async (): Promise<void> => {
    if (writing.current || !shown) return;
    writing.current = true; setBusy(true); setError(null);
    try {
      const before = await jsonRequest<CoreState>('/api/hanamesh/core/state');
      if (!active.current) return;
      if (before.consent.state === 'withheld') await jsonRequest('/api/hanamesh/core/consent', {method: 'POST', body: JSON.stringify({state: 'granted'})});
      const next = await jsonRequest<CoreState>('/api/hanamesh/core/state');
      if (next.consent.state !== 'granted') throw new Error('CORE_CONSENT_NOT_CONFIRMED');
      if (active.current) close();
    } catch (cause) { if (active.current) setError(cause instanceof Error ? cause.message : 'CORE_INTERNAL_ERROR'); }
    finally { writing.current = false; if (active.current) setBusy(false); }
  };
  const settings = (): void => { close(); openSettings(); };
  return createElement(Fragment, null,
    view && createElement(CoreModal, {className: 'hm-core-prompt', title: t('firstConsentTitle'), onClose: close, onDisplayed: displayed, onDisplayError: displayFailed},
      createElement('div', {'data-hanamesh-core-prompt': 'consent'},
      createElement('h3', {id: 'hm-core-first-consent-title'}, t('firstConsentTitle')),
      createElement('p', null, t('firstConsentBody')),
      createElement('p', null, t('firstConsentOptIn')),
      createElement('p', null, view?.serverOrigin ? t('firstConsentDestination', {p0: view.serverOrigin}) : t('firstConsentNoServer')),
      view?.identity?.status === 'failed' && createElement('p', {role: 'alert'}, t('firstConsentIdentityFailed', {p0: view.identity.reason ?? 'CORE_NOT_READY'})),
      createElement('div', {className: 'hm-core-actions'},
        createElement('button', {type: 'button', disabled: busy || !shown, onClick: () => { void enable(); }}, t('firstConsentOn')),
        createElement('button', {type: 'button', disabled: busy, onClick: close}, t('firstConsentLater')),
        createElement('button', {type: 'button', disabled: busy, onClick: settings}, t('openUsage'))),
      error && createElement('p', {role: 'alert'}, t('firstConsentNotConfirmed', {p0: error})))),
    error && !view && createElement('p', {role: 'alert'}, t('firstConsentError', {p0: error}), createElement('button', {type: 'button', onClick: settings}, t('openUsage'))));
}

export const name = 'hanamesh-core-client';
export const inject = ['slots', 'connection'];
export function apply(ctx: ClientContext): void {
  ctx.effect(() => startClientPeerLease(ctx.connection, window), 'hanamesh-core:client-peer-lease');
  // Follow the DSH interface language like Market. Registered before the pages so their first render is localized.
  ctx.inject?.(['locale'], scoped => {
    scoped.effect(() => {
      const service = scoped.locale!, release = service.register(LOCALE_NS, coreMessages), unsubscribe = service.subscribe(localeChanged);
      locale = service; localeChanged();
      return () => {unsubscribe(); release(); if (locale === service) {locale = undefined; localeChanged();}};
    }, 'hanamesh-core:locale');
  });
  ctx.inject?.(['layout'], scoped => {
    scoped.effect(() => registerCorePages(scoped), 'hanamesh-core:pages');
  });
  ctx.effect(() => {
    const style = document.createElement('style'); style.dataset['hanameshCore'] = 'client'; style.textContent = styleText; document.head.append(style);
    const configuration = registerCorePluginConfig(ctx);
    const overlay = ctx.slots.inject('shell.overlay', () => ctx.slots.register({name: 'shell.overlay', id: 'hanamesh-core.consent'}, () => createElement(FirstConsentPrompt, {openSettings: () => {
      openCoreTab('usage');
    }})));
    return () => {overlay();configuration();style.remove();};
  }, 'hanamesh-core:client');
}

/** Core page text, following the DSH interface language (Settings → General → Language, else the system language,
 * else English — @deepseek-ai/dsh-client-locale). zh and en are complete; other DSH languages fall back to English
 * through DSH's own fallback chain. `{p0}`… are filled by the DSH translate function. */
const coreMessages = {
  zh: {
    pill_offline: "离线",
    pill_unreachable: "连不上服务器",
    pill_connected: "已连接",
    offlineTitle: "现在离线",
    offlineBody: "本机记录照常保存，联网后自动上报。市场和网站页面需要联网。",
    unreachableTitle: "连不上 HanaMesh 服务器",
    unreachableCustom: "当前用的是自定义地址 {p0}。使用记录先存在本机，连上后自动补报。",
    unreachableDefault: "当前用的是默认地址 {p0}。使用记录先存在本机，连上后自动补报。",
    restoreDefaultAddress: "恢复默认地址",
    retry: "重试",
    cardAccount: "账号",
    cardPoints: "积分",
    cardDevice: "本设备",
    cardUsage: "使用记录",
    cardBound: "已绑定",
    cardBoundGithub: "GitHub · {p0}",
    cardUnbound: "未绑定",
    cardUnboundSub: "绑定后积分记到你的账号",
    cardPointsStale: "上次读到的数，暂时刷新不了",
    cardPointsPending: "待入账 {p0}",
    cardPointsFrom: "来自 {p0} 个插件",
    cardPointsConsent: "开启使用记录后开始累计",
    cardPointsNotRegistered: "设备注册后开始累计",
    cardDeviceIdentityFailed: "设备身份异常",
    cardDeviceSeeAccount: "到「账号与设备」查看",
    cardDeviceId: "设备号 {p0}",
    cardDeviceOk: "已注册",
    cardDeviceFailed: "注册失败",
    cardDevicePending: "待注册",
    cardDevicePendingSub: "开启使用记录后自动完成",
    cardUsageOff: "未开启",
    cardUsageOffSub: "开启后才会记录和累计积分",
    cardUsageQueued: "暂存在本机",
    cardUsageQueuedSub: "{p0} 条连上后自动补报",
    cardUsageOk: "正常上报",
    cardUsageOkSub: "最近 {p0} · 等待 {p1}",
    cardUsageWaiting: "等待 {p0}",
    guideTitle: "开始使用 HanaMesh",
    guideBody: "三步做完，用插件就能攒积分。",
    stepConsent: "开启使用记录",
    stepConsentBody: "只记录用了哪个插件、什么时候用，不含对话和文件内容。",
    stepConsentAction: "开启",
    stepBind: "绑定账号",
    stepBindBody: "积分记到你的 HanaMesh 账号，换电脑也不丢。会打开网站，登录后点确认。",
    stepBindAction: "去网站绑定 ↗",
    stepBindNeedsConsent: "开启使用记录、设备注册后才能绑定。",
    stepPlugin: "装第一个插件",
    stepPluginBody: "从你要做的事开始挑，装好就能在会话里用。",
    stepPluginAction: "去市场",
    stepDone: "已完成",
    pointsFromTitle: "积分来自这些插件",
    pointsHistory: "积分明细 ↗",
    pointsColPlugin: "插件",
    pointsColPoints: "积分",
    nextTitle: "接下来",
    nextFind: "找插件 →",
    nextFindBody: "按你要做的事挑，评分帮你避坑",
    nextHow: "积分怎么算 ↗",
    nextHowBody: "用插件攒积分，插件发币后按积分分空投",
    accountManage: "在网站管理账号 ↗",
    accountGithub: "GitHub 账号",
    accountBoundNoName: "已绑定",
    accountRest: "邮箱、钱包和登录方式在网站上管理。",
    accountUnboundTitle: "这台设备还没绑定账号",
    accountUnboundBody: "绑定后，这台设备攒的积分会记到你的账号。会打开网站，登录后点确认即可。",
    deviceId: "设备号",
    copy: "复制",
    copied: "已复制",
    copyFailed: "复制失败，请手动选中设备号。",
    deviceRegistered: "注册时间",
    deviceServer: "服务器",
    deviceServerDefault: "默认",
    deviceServerCustom: "自定义 · {p0}",
    deviceServerChange: "在插件页修改",
    otherDevices: "其他设备和 Agent",
    otherDevicesBody: "在网站上查看和解绑你名下的其他设备。",
    otherDevicesAction: "在网站查看 ↗",
    openUsage: "打开使用记录",
    serverProblem: "本设备没能在服务端注册。现在用的服务端地址：{p0}（{p1}）。",
    serverProblemCustom: "这个地址是之前手动设置的，出厂默认是 {p0}。如果它已经不用了，点「恢复默认」改回出厂地址；网站地址如果也手动改过，会一起改回。",
    componentUsage: "使用记录",
    componentMarket: "市场（Market）",
    componentTheme: "主题（Theme）",
    componentRepairHost: "需修复：{p0}",
    componentRepairBare: "需修复",
    recoveryRevoked: "服务端已撤销本设备；不会自动重新注册，请联系维护者核对。",
    recoveryReplay: "服务端拒绝了重放的设备请求；不会自动重新注册，请检查时间与请求签名。",
    recovery_checking: "服务端无法验证本设备（可能记录缺失或签名、时间有问题）；正在用原设备密钥重新注册并核对。",
    recovery_recovered: "已用原设备密钥重新注册，服务端校验通过；请核对网站账号绑定，数据恢复前的积分不会由客户端重建。",
    recovery_failed: "设备重新注册或校验尚未完成；请核对服务端与本机时间，将按贡献检查间隔自动重试。",
    websiteMismatch: "服务端已改为本机或非默认地址；请在同一处设置对应的网站地址。本机服务端只能使用本机网站，设置前不会签发绑定码或打开网站。",
    websiteSaving: "地址正在保存，请完成后重新点击绑定。",
    httpStatus: "（HTTP {p0}）",
    errorWithStatus: "{p0}：{p1}{p2}（HTTP {p3}）",
    listSeparator: "、",
    identityFailedLine: "{p0}{p1}：{p2}",
    parenthetical: "（{p0}）",
    componentStatus_damaged: "必需组件的入口文件缺失",
    componentStatus_unreadable: "当前无法读取或确认此组件的包元数据",
    componentStatus_failed: "DSH 报告此组件加载失败",
    componentStatus_ambiguous: "同一必需组件匹配到多个加载条目",
    nextRestorePinned: "恢复套件要求版本的组件后重新检查。",
    "startup_invalid-record": "本地存储记录不符合当前组件的数据格式",
    "startupNext_invalid-record": "先备份本地数据，再安装支持此数据格式的组件版本；保留原数据，完全退出并重开 DSH 后重新检查。",
    "startup_version-mismatch": "本地存储版本与当前组件不兼容",
    "startupNext_version-mismatch": "先备份本地数据，确认宿主与组件的存储版本兼容后重新检查。",
    "startup_backend-not-found": "组件所需的存储后端未就绪",
    "startupNext_backend-not-found": "启用组件所需的存储后端，再重新检查。",
    "startup_malformed-medium": "本地存储介质无法按预期格式读取",
    "startupNext_malformed-medium": "先备份本地数据，检查存储介质与组件兼容性，再重新检查。",
    "startup_invalid-config": "组件配置未通过校验",
    "startupNext_invalid-config": "在插件配置中修正必填项与字段类型，再重新检查。",
    "startup_startup-failed": "组件启动失败，当前无法安全识别具体原因",
    "startupNext_startup-failed": "查看该组件日志并修复启动问题，再重新检查。",
    "startup_diagnostic-timeout": "组件启动失败，读取原因已超时",
    "startupNext_diagnostic-timeout": "查看该组件日志并修复启动问题，再重新检查。",
    tabStopped: "当前标签已停用，已返回首页。",
    tabMissing: "该标签尚未安装或已停用。",
    pluginPageMissing: "当前 DSH 未提供插件页接口，请启用插件管理器或升级 DSH。",
    pluginPageUnavailable: "当前 DSH 插件页暂不可用，请启用插件管理器。",
    tabRenderMissing: "当前 DSH 未提供标签渲染接口，请升级 DSH。",
    homeWebsiteAccount: "网站账号",
    readIncomplete: "读取未完成：{p0}",
    reload: "重新读取",
    tabHome: "概览",
    tabAccount: "账号与设备",
    configSummary: "服务地址与本机套件来源",
    diagnosticsSummary: "诊断、贡献事件与关于",
    backlinkDisabled: "HanaMesh 页面尚未启用，请启用 Core 的页面入口。",
    backlinkUnavailable: "HanaMesh 页面暂不可用，请确认页面入口已启用。",
    backlinkOpen: "在 HanaMesh 中打开 →",
    actionInstall: "安装",
    actionOpen: "打开",
    actionUse: "使用",
    actionUninstall: "卸载",
    points: "{p0} 分",
    reasonNotConnected: "未连接服务端，暂时读不到分",
    reasonConsentWithheld: "未开启数据授权，本设备不上报事件，因此没有分",
    reasonNotRegistered: "本设备尚未注册成功，注册后才会记分",
    reasonPointsLimit: "Hana 行数超过本地配置预算，请调整插件配置后刷新",
    reasonResponseLimit: "响应超过本地字节预算，请检查响应或调整插件配置",
    reasonUpstreamUnavailable: "服务端暂时不可达 CORE_UPSTREAM_UNAVAILABLE，稍后再看",
    errorResponseInvalid: "服务端响应格式不符合协议 {p0}{p1}",
    errorServerRejected: "服务端拒绝",
    errorServerFailed: "服务端返回错误",
    errorOriginUntrusted: "来源未被信任 ",
    errorServerNotConfigured: "尚未配置服务端地址",
    errorInternal: "客户端处理失败 CORE_INTERNAL_ERROR，请查看组件健康信息",
    errorUnavailable: "暂不可用：{p0}",
    unknown: "未知",
    errorWebsiteRequired: "服务端已更换，请先在 HanaMesh 账号中保存对应的网站地址；本机服务端只能打开本机网站。",
    errorConfigurationChanged: "地址已改变，请重新点击绑定。",
    errorConsentRequired: "打开数据授权后才会向服务端注册设备（绑定也需要已注册的设备）",
    errorOriginRejected: "地址无效：须为 https:// 根地址，或本机 http://127.0.0.1 / localhost / [::1]（可带端口），不能带路径、参数或账号密码",
    errorInputInvalid: "地址无效：请填写完整地址，如 https://api.example.com",
    identityCorrupt: "设备身份文件已损坏（内容无法解析，或密钥与设备 id 不一致）",
    identityStoreUnavailable: "设备身份文件无法读取或写入（权限或磁盘问题）",
    componentServiceNotReady: "已安装，服务未就绪",
    componentInstalled: "已安装",
    componentMissing: "未安装或未加入当前加载配置",
    componentInactive: "已安装但未启用",
    componentIncompatible: "版本不匹配（要求 {p0}）",
    componentRepair: "需修复：{p0}。{p1}",
    readbackFailed: "；读取状态失败：",
    suiteSourceTitle: "本机套件来源",
    suiteSourceReady: "运行中：{p0} · {p1} 份已核验归档",
    suiteSourceDisabled: "已明确停用",
    suiteSourceNotConfigured: "未配置本机来源",
    suiteSourceFailed: "来源未启动",
    suiteSourceDisposed: "来源已释放",
    loading: "读取中…",
    suiteSourceSelection: "当前选择：{p0}。Core 只在本插件加载后提供来源，不预装自己，不改客户端或其他插件的来源设置。",
    suiteSourceCustom: "已保存的自定义来源",
    suiteSourceOff: "停用",
    suiteSourcePluginConfig: "插件配置",
    suiteSourceError: "来源操作未完成：{p0}。请核对归档与配置；不会自动重试。",
    suiteSourceRead: "读取来源状态",
    suiteSourceAdvanced: "本机来源高级设置",
    suiteSourceHelp: "填写 Core、Usage、Market 和 Theme 正常归档的绝对路径与 SHA-512 完整性，以及监听端口、上游元数据来源和资源预算。",
    suiteSourceConfig: "本机来源配置",
    suiteSourceSave: "保存本机来源",
    suiteSourceTurnOff: "停用本机来源",
    suiteSourceUseConfig: "使用插件配置",
    readFailed: "未能读取：{p0}",
    reading: "正在读取…",
    registrationNotConnected: "未连接",
    registrationRegistered: "已注册",
    registrationUnregistered: "未注册",
    unknownLocation: "未知位置",
    identityFailedHelp: "为避免两个客户端各算一台设备，Core 不会自动新建身份，也不会覆盖这个文件；修复或移走该文件后重新读取。在此之前不注册、不签名、不上报。",
    identityReload: "重新读取设备身份",
    registrationRetry: "重试注册",
    identityReplaced: "本客户端原有身份 {p0} 与本机共享身份冲突，已改用共享身份；原身份的密钥已保留在本客户端存储中，未删除。原身份未绑定时的待绑定分不会自动转入。",
    contributionsLine: "install {p0} · open {p1} · use {p2} · uninstall {p3}　窗口：近 {p4} 天",
    contributionsPartial: "服务端只保留了这个窗口的一部分记录，数字不完整",
    contributionsUnknown: "服务端未说明这个窗口的记录是否完整",
    suiteHint: "HanaMesh 套件包含 Core、使用记录（Usage）、市场（Market）和主题（Theme）。",
    suiteIncomplete: "套件不完整，缺 {p0}。组件未安装或未加入当前加载配置。",
    suiteInactive: "已安装但未启用：{p0}。",
    suiteRepairHelp: "请在 DSH 插件页安装缺少的组件，或启用已安装的组件，然后重新检查。",
    readOrSaveFailed: "读取或保存失败：{p0}",
    registrationFailed: "注册失败：{p0}{p1}。请使用重试注册。",
    registrationPersistenceFailed: "；状态保存失败：{p0}",
    recoveryNextCheck: " 下次自动核对：",
    rowServer: "服务端",
    currentOrigin: "当前：{p0}（{p1}）",
    serverNotSet: "未设置（不连接服务端）",
    sourceSetting: "你设置的",
    sourceDefault: "出厂默认",
    defaultOrigin: "出厂默认：{p0}",
    notSet: "未设置",
    serverOriginFault: "已保存的服务端地址无效（{p0}），当前使用出厂默认；请重新保存或恢复默认。",
    serverAddress: "服务端地址",
    save: "保存",
    restoreDefault: "恢复默认",
    saveFailed: "保存失败：{p0}",
    serverHelp: "立即生效。注册属于某个服务端：更换后本设备在新服务端重新注册（需已打开数据授权），贡献、分与使用记录改读新服务端。",
    rowWebsite: "网站",
    websiteOriginFault: "已保存的网站地址无效（{p0}），请重新保存或恢复默认。",
    websiteAddress: "网站地址",
    websiteRequired: "请先设置对应的网站地址。",
    websiteHelp: "立即生效。更换服务端后，须同时保存对应网站；本机服务端只能使用本机网站。",
    rowConfiguration: "运行配置",
    configurationLine: "请求时限 {p0}ms；健康检查 {p1}ms；名称请求时限 {p2}ms；Hana 行预算 {p3}；响应字节预算 {p4}；界面轮询 {p5}ms；积分刷新 {p6}ms；贡献刷新 {p7}ms；活动每次 {p8} 页、显示 {p9} 行；名称并发 {p10}；贡献窗口 {p11} 天。可在插件配置中修改。",
    consentNotConfirmed: "授权保存未确认：{p0}。请重新切换授权，或重新进入页面读取当前状态。",
    localUsageMissing: "Usage 服务未安装或未启动，无法读取本机使用记录。",
    localUsageUnavailable: "本机使用记录暂时无法读取，请重试。",
    accountNoServer: "未连接服务端",
    accountIdentityFailed: "设备身份不可用，暂不能绑定",
    accountLoading: "绑定状态读取中…",
    rowActivity: "贡献事件",
    activityTitle: "本设备近 {p0} 天贡献事件",
    activityHelp: "「打开」记插件页面被打开，「使用」记插件命令成功执行；聊天回合不计。事件不等于逐笔积分，积分以“我的 Hana”账本汇总为准。",
    activityRefreshing: "正在读取最新事件…",
    activityLoading: "正在读取事件…",
    activityPartial: "已扫描 {p0} 条，尚未抵达最新；请继续读取。",
    activityEmpty: "本设备在此窗口没有可读的原始事件",
    activityLatest: "最新事件（新到旧）",
    activityRefresh: "刷新事件",
    activityMore: "继续读取到最新",
    rowContributions: "本设备贡献累计",
    rowComponents: "组件与版本",
    coreVersion: "HanaMesh Core：版本 {p0}",
    healthIncomplete: "检查未完成（{p0}）",
    componentLine: "{p0}：版本 {p1} · {p2}",
    recheck: "重新检查",
    rowAbout: "关于",
    aboutLine: "hanamesh-core {p0} · 支持 DSH 0.2.x",
    visitWebsite: "去网站",
    consentReviewTitle: "确认数据授权",
    consentReviewGrant: "开启后记录本设备的安装、打开、使用与卸载摘要；不包含对话、文件或凭据。登录与设备绑定不会自动授权。",
    consentReviewWithdraw: "撤回后停止记录并清空本机缓冲；服务端删除结果单独核对。",
    consentReviewLocal: "只在本机记录，不发送到服务端。",
    consentReviewDestination: "上报目的地：{p0}",
    cancel: "取消",
    consentConfirmOn: "确认开启",
    consentConfirmOff: "确认撤回",
    pointsPromptMarkFailed: "提示记录未能保存，下次可能再次提示。请在 DSH 插件页中检查本机状态。",
    pointsPromptTitle: "积分提醒",
    pointsPromptBody: "你已累计 {p0}（待绑定）。绑定后这些分才归入你的账号。分不是代币。",
    pointsPromptBind: "去绑定",
    pointsPromptLater: "以后再说",
    firstConsentTitle: "开启 HanaMesh 使用记录？",
    firstConsentBody: "开启后，符合规则的插件使用可计贡献积分并支持作者收入；仅记录时间、插件、功能、成败和渠道，不保存/上传对话、工具内容、文件或凭据；账号页可随时关闭。",
    firstConsentOptIn: "只有你亲自点击开启才会记录；不选择或稍后均不记录。账号绑定另行确认，积分归属和作者收入按服务端规则处理。",
    firstConsentDestination: "记录将上报至 {p0}。可先到 DSH 插件页的 HanaMesh 包配置修改服务端。",
    firstConsentNoServer: "尚未配置服务端（CORE_SERVER_NOT_CONFIGURED）；请先到 DSH 插件页的 HanaMesh 包配置填写服务端。",
    firstConsentIdentityFailed: "本机设备身份不可用（{p0}）；请到 HanaMesh「账号与设备」检查身份存储位置并重新读取。",
    firstConsentOn: "开启",
    firstConsentLater: "稍后",
    firstConsentNotConfirmed: "未能确认：{p0}。可打开 HanaMesh 使用记录读取当前状态并手动选择。",
    firstConsentError: "HanaMesh 首次提示：{p0}。",
  },
  en: {
    pill_offline: "Offline",
    pill_unreachable: "Can’t reach server",
    pill_connected: "Connected",
    offlineTitle: "You’re offline",
    offlineBody: "Usage is still recorded here and sends when you’re back online. The market and website pages need a connection.",
    unreachableTitle: "Can’t reach the HanaMesh server",
    unreachableCustom: "A custom address is in use: {p0}. Usage stays on this computer and sends once connected.",
    unreachableDefault: "The default address is in use: {p0}. Usage stays on this computer and sends once connected.",
    restoreDefaultAddress: "Restore default address",
    retry: "Retry",
    cardAccount: "Account",
    cardPoints: "Points",
    cardDevice: "This device",
    cardUsage: "Usage",
    cardBound: "Linked",
    cardBoundGithub: "GitHub · {p0}",
    cardUnbound: "Not linked",
    cardUnboundSub: "Link to keep your points in your account",
    cardPointsStale: "Last known; can’t refresh right now",
    cardPointsPending: "{p0} pending",
    cardPointsFrom: "From {p0} plugins",
    cardPointsConsent: "Starts once usage recording is on",
    cardPointsNotRegistered: "Starts once this device is registered",
    cardDeviceIdentityFailed: "Identity problem",
    cardDeviceSeeAccount: "See Account & device",
    cardDeviceId: "Device {p0}",
    cardDeviceOk: "Registered",
    cardDeviceFailed: "Registration failed",
    cardDevicePending: "Not yet",
    cardDevicePendingSub: "Done automatically once usage recording is on",
    cardUsageOff: "Off",
    cardUsageOffSub: "Turn on to record usage and earn points",
    cardUsageQueued: "Kept on this computer",
    cardUsageQueuedSub: "{p0} will send once connected",
    cardUsageOk: "Sending normally",
    cardUsageOkSub: "Last sent {p0} · {p1} waiting",
    cardUsageWaiting: "{p0} waiting",
    guideTitle: "Get started with HanaMesh",
    guideBody: "Three steps, then every plugin you use earns points.",
    stepConsent: "Turn on usage recording",
    stepConsentBody: "Only which plugin you used and when. Never conversations or file contents.",
    stepConsentAction: "Turn on",
    stepBind: "Link your account",
    stepBindBody: "Points go to your HanaMesh account and follow you to any computer. The website opens; sign in and confirm.",
    stepBindAction: "Link on website ↗",
    stepBindNeedsConsent: "Linking is possible once usage recording is on and this device is registered.",
    stepPlugin: "Install your first plugin",
    stepPluginBody: "Start from what you want to do. It works in your sessions right away.",
    stepPluginAction: "Open market",
    stepDone: "Done",
    pointsFromTitle: "Where your points come from",
    pointsHistory: "Points history ↗",
    pointsColPlugin: "Plugin",
    pointsColPoints: "Points",
    nextTitle: "Next",
    nextFind: "Find plugins →",
    nextFindBody: "Pick by task; ratings help you avoid duds",
    nextHow: "How points work ↗",
    nextHowBody: "Use plugins to earn points; share airdrops when a plugin launches a token",
    accountManage: "Manage on website ↗",
    accountGithub: "GitHub account",
    accountBoundNoName: "Linked",
    accountRest: "Email, wallets and sign-in methods are managed on the website.",
    accountUnboundTitle: "This device is not linked to an account",
    accountUnboundBody: "Link it so the points earned here go to your account. The website opens; sign in and confirm.",
    deviceId: "Device ID",
    copy: "Copy",
    copied: "Copied",
    copyFailed: "Couldn't copy; select the device ID by hand.",
    deviceRegistered: "Registered",
    deviceServer: "Server",
    deviceServerDefault: "Default",
    deviceServerCustom: "Custom · {p0}",
    deviceServerChange: "Change on Plugins page",
    otherDevices: "Other devices and agents",
    otherDevicesBody: "See and unlink your other devices on the website.",
    otherDevicesAction: "View on website ↗",
    openUsage: "Open Usage",
    serverProblem: "This device couldn't register with the server. Server address in use: {p0} ({p1}).",
    serverProblemCustom: "This address was set by hand; the default is {p0}. If it's no longer in use, click Restore default to go back to the default address. A hand-set website address is restored too.",
    componentUsage: "Usage",
    componentMarket: "Market",
    componentTheme: "Theme",
    componentRepairHost: "Needs repair: {p0}",
    componentRepairBare: "Needs repair",
    recoveryRevoked: "The server has revoked this device. It won't register again automatically; please ask the maintainers to check.",
    recoveryReplay: "The server rejected a replayed device request. It won't register again automatically; check the clock and request signature.",
    recovery_checking: "The server can't verify this device (its record may be missing, or the signature or time is off). Registering again with the original device key and checking.",
    recovery_recovered: "Registered again with the original device key and the server verified it. Check the website account binding; points from before the data was restored are not rebuilt by the client.",
    recovery_failed: "Registering or verifying the device again hasn't finished. Check the server and this computer's clock; it retries automatically at the contribution check interval.",
    websiteMismatch: "The server is now a local or non-default address. Set the matching website address in the same place. A local server can only use a local website; no binding code is issued and no website opens until then.",
    websiteSaving: "The address is being saved. Click Bind again when it finishes.",
    httpStatus: " (HTTP {p0})",
    errorWithStatus: "{p0}: {p1}{p2} (HTTP {p3})",
    listSeparator: ", ",
    identityFailedLine: "{p0}{p1}: {p2}",
    parenthetical: " ({p0})",
    componentStatus_damaged: "the required component's entry file is missing",
    componentStatus_unreadable: "this component's package metadata can't be read or confirmed",
    componentStatus_failed: "DSH reports that this component failed to load",
    componentStatus_ambiguous: "the same required component matches more than one load entry",
    nextRestorePinned: "Restore the component version the suite requires, then check again.",
    "startup_invalid-record": "local stored records don't match this component's data format",
    "startupNext_invalid-record": "Back up local data first, then install a component version that supports this format. Keep the original data, quit and reopen DSH completely, then check again.",
    "startup_version-mismatch": "the local storage version isn't compatible with this component",
    "startupNext_version-mismatch": "Back up local data first, confirm the host and component storage versions are compatible, then check again.",
    "startup_backend-not-found": "the storage backend this component needs isn't ready",
    "startupNext_backend-not-found": "Turn on the storage backend the component needs, then check again.",
    "startup_malformed-medium": "local storage can't be read in the expected format",
    "startupNext_malformed-medium": "Back up local data first, check that the storage is compatible with the component, then check again.",
    "startup_invalid-config": "the component settings didn't pass validation",
    "startupNext_invalid-config": "Fix the required fields and field types in the plugin settings, then check again.",
    "startup_startup-failed": "the component failed to start and the cause can't be identified safely",
    "startupNext_startup-failed": "Check this component's log and fix the startup problem, then check again.",
    "startup_diagnostic-timeout": "the component failed to start and reading the cause timed out",
    "startupNext_diagnostic-timeout": "Check this component's log and fix the startup problem, then check again.",
    tabStopped: "This tab is no longer available, so you are back on Home.",
    tabMissing: "This tab is not installed or has been turned off.",
    pluginPageMissing: "This DSH does not offer the Plugins page interface. Turn on the plugin manager or update DSH.",
    pluginPageUnavailable: "The DSH Plugins page is unavailable right now. Turn on the plugin manager.",
    tabRenderMissing: "This DSH cannot render tabs. Please update DSH.",
    homeWebsiteAccount: "website account",
    readIncomplete: "Could not finish reading: {p0}",
    reload: "Reload",
    tabHome: "Overview",
    tabAccount: "Account & device",
    configSummary: "Server addresses and local suite source",
    diagnosticsSummary: "Diagnostics, contribution events and about",
    backlinkDisabled: "The HanaMesh page is not turned on yet. Turn on Core's page entry.",
    backlinkUnavailable: "The HanaMesh page is unavailable. Check that the page entry is turned on.",
    backlinkOpen: "Open in HanaMesh →",
    actionInstall: "Install",
    actionOpen: "Open",
    actionUse: "Use",
    actionUninstall: "Uninstall",
    points: "{p0} pts",
    reasonNotConnected: "Not connected to a server, so points can't be read right now",
    reasonConsentWithheld: "Data sharing is off, so this device reports no events and earns no points",
    reasonNotRegistered: "This device isn't registered yet. Points start after registration",
    reasonPointsLimit: "More Hana rows than the local budget allows. Adjust the plugin settings and refresh",
    reasonResponseLimit: "The response is larger than the local byte budget. Check the response or adjust the plugin settings",
    reasonUpstreamUnavailable: "Can't reach the server right now (CORE_UPSTREAM_UNAVAILABLE). Try again later",
    errorResponseInvalid: "The server's response doesn't match the protocol {p0}{p1}",
    errorServerRejected: "Server rejected the request",
    errorServerFailed: "Server returned an error",
    errorOriginUntrusted: "origin not trusted ",
    errorServerNotConfigured: "No server address is set",
    errorInternal: "The client failed to process this (CORE_INTERNAL_ERROR). See component health for details",
    errorUnavailable: "Unavailable: {p0}",
    unknown: "unknown",
    errorWebsiteRequired: "The server has changed. Save the matching website address in HanaMesh Account first; a local server can only open a local website.",
    errorConfigurationChanged: "The address changed. Click Bind again.",
    errorConsentRequired: "The device registers with the server only after data sharing is on (binding also needs a registered device)",
    errorOriginRejected: "Invalid address: use an https:// root address, or a local http://127.0.0.1 / localhost / [::1] (port allowed). No path, query, user name or password",
    errorInputInvalid: "Invalid address: enter a full address, such as https://api.example.com",
    identityCorrupt: "The device identity file is damaged (its content can't be parsed, or the key doesn't match the device id)",
    identityStoreUnavailable: "The device identity file can't be read or written (permission or disk problem)",
    componentServiceNotReady: "Installed, service not ready",
    componentInstalled: "Installed",
    componentMissing: "Not installed, or not in the current load configuration",
    componentInactive: "Installed but not turned on",
    componentIncompatible: "Version mismatch (requires {p0})",
    componentRepair: "Needs repair: {p0}. {p1}",
    readbackFailed: "; reading the status failed: ",
    suiteSourceTitle: "Local suite source",
    suiteSourceReady: "Running: {p0} · {p1} verified archives",
    suiteSourceDisabled: "Turned off on purpose",
    suiteSourceNotConfigured: "No local source configured",
    suiteSourceFailed: "Source didn't start",
    suiteSourceDisposed: "Source released",
    loading: "Loading…",
    suiteSourceSelection: "Current choice: {p0}. Core provides the source only while this plugin is loaded. It never pre-installs itself or changes the source settings of the client or other plugins.",
    suiteSourceCustom: "saved custom source",
    suiteSourceOff: "off",
    suiteSourcePluginConfig: "plugin settings",
    suiteSourceError: "The source action didn't finish: {p0}. Check the archives and settings; it won't retry automatically.",
    suiteSourceRead: "Read source status",
    suiteSourceAdvanced: "Advanced local source settings",
    suiteSourceHelp: "Enter the absolute paths and SHA-512 integrity of the Core, Usage, Market and Theme archives, plus the listening port, upstream metadata source and resource budgets.",
    suiteSourceConfig: "Local source settings",
    suiteSourceSave: "Save local source",
    suiteSourceTurnOff: "Turn off local source",
    suiteSourceUseConfig: "Use plugin settings",
    readFailed: "Couldn't read: {p0}",
    reading: "Reading…",
    registrationNotConnected: "not connected",
    registrationRegistered: "registered",
    registrationUnregistered: "not registered",
    unknownLocation: "unknown location",
    identityFailedHelp: "So that two clients don't count as two devices, Core won't create a new identity or overwrite this file. Repair or move the file, then reload. Until then nothing is registered, signed or reported.",
    identityReload: "Reload device identity",
    registrationRetry: "Retry registration",
    identityReplaced: "This client's previous identity {p0} conflicted with the shared identity on this computer, so the shared one is used now. The previous key is kept in this client's storage and was not deleted. Points waiting to be bound to the previous identity are not moved over automatically.",
    contributionsLine: "install {p0} · open {p1} · use {p2} · uninstall {p3} · window: last {p4} days",
    contributionsPartial: "The server kept only part of this window's records, so the numbers are incomplete",
    contributionsUnknown: "The server didn't say whether this window's records are complete",
    suiteHint: "The HanaMesh suite includes Core, Usage, Market and Theme.",
    suiteIncomplete: "The suite is incomplete; missing {p0}. These components are not installed or not in the current load configuration.",
    suiteInactive: "Installed but not turned on: {p0}.",
    suiteRepairHelp: "Install the missing components on the DSH Plugins page, or turn on the installed ones, then check again.",
    readOrSaveFailed: "Couldn't read or save: {p0}",
    registrationFailed: "Registration failed: {p0}{p1}. Use Retry registration.",
    registrationPersistenceFailed: "; saving the status failed: {p0}",
    recoveryNextCheck: " Next automatic check: ",
    rowServer: "Server",
    currentOrigin: "Current: {p0} ({p1})",
    serverNotSet: "not set (no server connection)",
    sourceSetting: "set by you",
    sourceDefault: "default",
    defaultOrigin: "Default: {p0}",
    notSet: "not set",
    serverOriginFault: "The saved server address is invalid ({p0}), so the default is used. Save it again or restore the default.",
    serverAddress: "Server address",
    save: "Save",
    restoreDefault: "Restore default",
    saveFailed: "Save failed: {p0}",
    serverHelp: "Takes effect immediately. Registration belongs to one server: after a change this device registers again on the new server (data sharing must be on), and contributions, points and usage records are read from the new server.",
    rowWebsite: "Website",
    websiteOriginFault: "The saved website address is invalid ({p0}). Save it again or restore the default.",
    websiteAddress: "Website address",
    websiteRequired: "Set the matching website address first.",
    websiteHelp: "Takes effect immediately. After changing the server, save the matching website too; a local server can only use a local website.",
    rowConfiguration: "Runtime settings",
    configurationLine: "Request timeout {p0}ms; health check {p1}ms; name request timeout {p2}ms; Hana row budget {p3}; response byte budget {p4}; page refresh {p5}ms; points refresh {p6}ms; contribution refresh {p7}ms; activity {p8} pages per read, {p9} rows shown; name concurrency {p10}; contribution window {p11} days. Change these in the plugin settings.",
    consentNotConfirmed: "The sharing change wasn't confirmed: {p0}. Switch it again, or reopen the page to read the current status.",
    localUsageMissing: "The Usage service isn't installed or isn't running, so local usage records can't be read.",
    localUsageUnavailable: "Local usage records can't be read right now. Try again.",
    accountNoServer: "Not connected to a server",
    accountIdentityFailed: "Device identity unavailable, binding isn't possible right now",
    accountLoading: "Reading binding status…",
    rowActivity: "Contribution events",
    activityTitle: "This device's contribution events, last {p0} days",
    activityHelp: "\"Open\" counts a plugin page being opened; \"Use\" counts a plugin command that succeeded. Chat turns don't count. Events are not points one-to-one; points follow the \"My Hana\" ledger.",
    activityRefreshing: "Reading the latest events…",
    activityLoading: "Reading events…",
    activityPartial: "Scanned {p0} so far, not yet at the latest. Keep reading.",
    activityEmpty: "No readable raw events for this device in this window",
    activityLatest: "Latest events (newest first)",
    activityRefresh: "Refresh events",
    activityMore: "Keep reading to the latest",
    rowContributions: "This device's contributions",
    rowComponents: "Components and versions",
    coreVersion: "HanaMesh Core: version {p0}",
    healthIncomplete: "Check didn't finish ({p0})",
    componentLine: "{p0}: version {p1} · {p2}",
    recheck: "Check again",
    rowAbout: "About",
    aboutLine: "hanamesh-core {p0} · supports DSH 0.2.x",
    visitWebsite: "Go to the website",
    consentReviewTitle: "Confirm data sharing",
    consentReviewGrant: "When on, this device's install, open, use and uninstall summaries are recorded; no conversations, files or credentials. Signing in and binding a device never turn sharing on.",
    consentReviewWithdraw: "Turning it off stops recording and clears the local buffer; the server's deletion result is checked separately.",
    consentReviewLocal: "Recorded on this computer only, not sent to a server.",
    consentReviewDestination: "Reports go to: {p0}",
    cancel: "Cancel",
    consentConfirmOn: "Turn on",
    consentConfirmOff: "Turn off",
    pointsPromptMarkFailed: "The reminder wasn't saved and may appear again. Check this computer's status on the DSH Plugins page.",
    pointsPromptTitle: "Points reminder",
    pointsPromptBody: "You have {p0} waiting to be bound. They go to your account after you bind. Points are not tokens.",
    pointsPromptBind: "Bind now",
    pointsPromptLater: "Not now",
    firstConsentTitle: "Turn on HanaMesh usage records?",
    firstConsentBody: "When on, eligible plugin use can earn contribution points and support authors' income. Only time, plugin, feature, success and channel are recorded; conversations, tool content, files and credentials are never saved or uploaded. You can turn it off any time on the Account page.",
    firstConsentOptIn: "Recording starts only when you turn it on yourself; skipping or choosing later records nothing. Account binding is confirmed separately; points and author income follow the server's rules.",
    firstConsentDestination: "Records will be reported to {p0}. You can change the server first in the HanaMesh package settings on the DSH Plugins page.",
    firstConsentNoServer: "No server is set (CORE_SERVER_NOT_CONFIGURED). Set one in the HanaMesh package settings on the DSH Plugins page first.",
    firstConsentIdentityFailed: "This computer's device identity is unavailable ({p0}). Check the identity storage location under HanaMesh Account & device, then reload.",
    firstConsentOn: "Turn on",
    firstConsentLater: "Later",
    firstConsentNotConfirmed: "Couldn't confirm: {p0}. Open HanaMesh Usage to read the current status and choose there.",
    firstConsentError: "HanaMesh first-run prompt: {p0}.",
  },
} as const;
type CoreMessageKey = keyof typeof coreMessages.zh;
