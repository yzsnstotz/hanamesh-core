/** Address of one of our Host routes, seen from this page. DSH serves its page with `<base href="./">` frozen at the
 * entry directory (Desktop: the root of its own scheme), so the page may sit under any prefix a proxy strips, and an
 * in-page route change does not move it. Routes are plain lower-case words: anything else (an absolute address, `..`
 * in any encoding, a backslash) is refused, as is a base that names another site.
 * packages/hanamesh-market/src/host-path.js is the same function for Market; test/fixtures/host-path-cases.mjs holds both to it. */
const ROUTE = /^\/api\/hanamesh(?:\/[a-z]+(?:-[a-z]+)*)+(?:\?[^#\\\s]*)?$/u;
export function hostPath(path: string, page: Pick<Document, 'baseURI' | 'URL'> = document): string {
  try {
    const url = new URL(path.slice(1), page.baseURI), here = new URL(page.URL);
    // Not `origin`: it is "null" for a scheme the URL parser does not know, such as Desktop's.
    if (ROUTE.test(path) && !path.endsWith('\n') && url.protocol === here.protocol && url.host === here.host) return url.href;
  } catch { /* refused below */ }
  throw new Error('HANAMESH_PATH_INVALID');
}
