/** Opening the website on the device that shows this page (a phone, or another computer) instead of the DSH machine. */
export type WebsiteTab = {readonly opened: true} | {readonly opened: false; readonly url: string};
/** Above the Host's own 10 s limit for the server, so its answer (a link or a reason) wins when it can still arrive. */
const LINK_WAIT_MS = 15_000;

/** Only the configured website may be opened; the refused address is never repeated in the error. */
function websiteUrl(value: string, websiteOrigin: string): string {
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && url.origin === new URL(websiteOrigin).origin && !url.username && !url.password) return url.href;
  } catch { /* refused below */ }
  throw new Error('CORE_URL_NOT_ALLOWED');
}
/** An answer that never comes must not leave the user on a blank tab. A late one is dropped. */
async function inTime(link: (signal: AbortSignal) => Promise<string>): Promise<string> {
  const request = new AbortController();
  let timer: number | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = window.setTimeout(() => {reject(new Error('CORE_WEBSITE_LINK_TIMEOUT')); request.abort();}, LINK_WAIT_MS);
  });
  try { return await Promise.race([link(request.signal), late]); } finally { window.clearTimeout(timer); }
}
/** The new tab, cut from this page and showing what it waits for; null when the browser gave none that can be used. */
function openTab(waiting: string): Window | null {
  const tab = window.open('about:blank', '_blank');
  if (!tab) return null;
  try {
    tab.opener = null;
    const viewport = tab.document.createElement('meta');
    viewport.name = 'viewport'; viewport.content = 'width=device-width';
    tab.document.head.append(viewport);
    tab.document.body.textContent = waiting;
    return tab;
  } catch { tab.close(); return null; }
}
/** The tab opens inside the click, before any wait: mobile browsers block one opened later. It shows `waiting` until the
 * address is known and checked. No tab (blocked, or closed while waiting) returns the address for a link to press. */
export async function openOnThisDevice(link: string | ((signal: AbortSignal) => Promise<string>), websiteOrigin: string, waiting: string): Promise<WebsiteTab> {
  const tab = openTab(waiting);
  try {
    const url = websiteUrl(typeof link === 'string' ? link : await inTime(link), websiteOrigin);
    if (!tab || tab.closed) return {opened: false, url};
    // A link inside the blank page, not `tab.location`: it keeps this page's private address out of the Referer.
    const anchor = tab.document.createElement('a');
    anchor.href = url; anchor.rel = 'noreferrer';
    tab.document.body.append(anchor); anchor.click();
    return {opened: true};
  } catch (error) { tab?.close(); throw error; }
}
