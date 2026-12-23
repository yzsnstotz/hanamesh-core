/** A page as DSH serves it: relative and absolute URLs resolve like a browser, and an address outside the mount gets the
 * empty 404 a prefix-stripping entry answers. `routes` maps the path DSH sees (prefix removed) to a JSON body. */
export const PAGES = [
  ['root', {URL: 'http://127.0.0.1:3080/', baseURI: 'http://127.0.0.1:3080/', mount: 'http://127.0.0.1:3080/'}],
  ['/m/ prefix', {URL: 'https://bench.example/m/', baseURI: 'https://bench.example/m/', mount: 'https://bench.example/m/'}],
  ['another prefix', {URL: 'https://bench.example/tools/dsh/', baseURI: 'https://bench.example/tools/dsh/', mount: 'https://bench.example/tools/dsh/'}],
  // DSH's <base href="./"> freezes at the entry, so an in-page route change moves URL but not baseURI.
  ['sub-route under /m/', {URL: 'https://bench.example/m/session/42', baseURI: 'https://bench.example/m/', mount: 'https://bench.example/m/'}],
  ['query string and hash', {URL: 'https://bench.example/m/?next=/a/b#x', baseURI: 'https://bench.example/m/?next=/a/b', mount: 'https://bench.example/m/'}],
  // DSH Desktop has no <base>; its window is the root of its own scheme.
  ['Electron', {URL: 'dsh-app://app/index.html?x=1', baseURI: 'dsh-app://app/index.html?x=1', mount: 'dsh-app://app/'}],
];
export function mountedFetch(page, routes) {
  const calls = [];
  const fetch = async (input, init = {}) => {
    const url = new URL(input, page.baseURI).href;
    const path = url.startsWith(page.mount) ? '/' + url.slice(page.mount.length) : null;
    calls.push({url, path, init});
    const body = path === null ? undefined : routes[path.split('?')[0]];
    return body === undefined ? new Response(null, {status: 404}) : body instanceof Response ? body.clone() : Response.json(body);
  };
  return {fetch, calls};
}
