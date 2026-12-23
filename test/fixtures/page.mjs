import vm from 'node:vm';
/** The page address every browser document has. Client fakes answer Host routes by path, so the fake `fetch` receives the
 * path under this page; a request that leaves the page's site fails the test. Prefixes are covered by mounted-page.mjs. */
export const PAGE = 'http://127.0.0.1:41001/';
export const byPath = fetch => (input, init) => {
  const url = new URL(input, PAGE);
  if (!url.href.startsWith(PAGE)) throw new Error('client request left the page: ' + url.href);
  return fetch(url.pathname + url.search, init);
};
export function runOnPage(code, sandbox) {
  sandbox.URL ??= URL;
  sandbox.document ??= {visibilityState: 'visible', addEventListener() {}, removeEventListener() {}};
  Object.assign(sandbox.document, {URL: PAGE, baseURI: PAGE});
  for (const name of ['fetch', 'carrierFetch']) if (sandbox[name]) sandbox[name] = byPath(sandbox[name]);
  return vm.runInNewContext(code, sandbox);
}
