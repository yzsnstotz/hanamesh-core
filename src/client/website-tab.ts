/** Opening the website on the device that shows this page (a phone, or another computer) instead of the DSH machine. */
export type WebsiteTab = {readonly opened: true} | {readonly opened: false; readonly url: string};

/** Only the configured website may be opened; the refused address is never repeated in the error. */
function websiteUrl(value: string, websiteOrigin: string): string {
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && url.origin === new URL(websiteOrigin).origin && !url.username && !url.password) return url.href;
  } catch { /* refused below */ }
  throw new Error('CORE_URL_NOT_ALLOWED');
}
/** The tab opens inside the click, before any wait: mobile browsers block one opened later. It is blank until the
 * address is known and checked. No tab (blocked, or closed while waiting) returns the address for a link to press. */
export async function openOnThisDevice(link: string | (() => Promise<string>), websiteOrigin: string, open: () => Window | null = () => window.open('about:blank', '_blank')): Promise<WebsiteTab> {
  const tab = open();
  try {
    if (tab) tab.opener = null;
    const url = websiteUrl(typeof link === 'string' ? link : await link(), websiteOrigin);
    if (!tab || tab.closed) return {opened: false, url};
    // A link inside the blank page, not `tab.location`: it keeps this page's private address out of the Referer.
    const anchor = tab.document.createElement('a');
    anchor.href = url; anchor.rel = 'noreferrer';
    tab.document.body.append(anchor); anchor.click();
    return {opened: true};
  } catch (error) { tab?.close(); throw error; }
}
