/** Shared by Core and Market: each ships its own copy of hostPath, and both must answer these the same way. */
import {PAGES} from './mounted-page.mjs';
export function checkHostPath(assert, hostPath) {
  for (const [name, page] of PAGES) {
    assert.equal(hostPath('/api/hanamesh/core/state', page), page.mount + 'api/hanamesh/core/state', name);
    assert.equal(hostPath('/api/hanamesh/core/account-view?section=points&cursor=a%2Fb', page), page.mount + 'api/hanamesh/core/account-view?section=points&cursor=a%2Fb', name);
  }
  const page = PAGES[1][1];
  for (const path of ['', 'api/hanamesh/core/state', '/api/other', '/api/hanamesh/', '/api/hanamesh', '//evil.example/api/hanamesh/core/state', 'https://evil.example/api/hanamesh/core/state',
    '/api/hanamesh/../session/create', '/api/hanamesh/core/../../../session/create', '/api/hanamesh/%2e%2e/session/create', '/api/hanamesh/%2E%2e/x', '/api/hanamesh/.%2e/x', '/api/hanamesh/%2e./x', '/api/hanamesh/..%2fsession', '/api/hanamesh/%252e%252e/x',
    '/api/hanamesh\\..\\session', '/api/hanamesh/..\\session', '/api/hanamesh/%5c..%5csession', '/\\evil.example/api/hanamesh/x', '/api/hanamesh/core/state#x', '/api/hanamesh/core/state?a=\\', '/api/hanamesh/core//state', '/api/hanamesh/core/sta\tte', '/api/hanamesh/core/state\n', ' /api/hanamesh/core/state'])
    assert.throws(() => hostPath(path, page), /^Error: HANAMESH_PATH_INVALID$/, JSON.stringify(path));
  for (const baseURI of ['https://evil.example/m/', 'http://bench.example/m/', 'https://bench.example:8443/m/', 'about:blank', ''])
    assert.throws(() => hostPath('/api/hanamesh/core/state', {...page, baseURI}), /^Error: HANAMESH_PATH_INVALID$/, baseURI);
}
