import test from 'node:test';
import assert from 'node:assert/strict';
import handler, { ALLOWED_TARGET_URL } from '../api/proxy.js';

function withMockFetch(mockImpl, fn) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockImpl;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      globalThis.fetch = originalFetch;
    });
}

test('rejects arbitrary external URLs without invoking fetch', async () => {
  const externalUrls = [
    'https://evil.com',
    'https://evil.com/xss.html',
    'https://topgames.gg.evil.com/embed/1-speed-keyboard-escape-obby',
    'https://topgames.gg@evil.com/embed/1-speed-keyboard-escape-obby',
    'https://topgames.gg/embed/other-game',
    'https://topgames.gg/embed/../admin',
    'http://topgames.gg/embed/1-speed-keyboard-escape-obby',
    'https://topgames.gg:8443/embed/1-speed-keyboard-escape-obby',
    'https://topgames.gg/embed/1-speed-keyboard-escape-obby?injected=1',
    'https://topgames.gg/embed/1-speed-keyboard-escape-obby#frag',
  ];

  let fetchCalls = 0;
  await withMockFetch(async () => {
    fetchCalls += 1;
    return new Response('should not be called');
  }, async () => {
    for (const target of externalUrls) {
      const req = new Request(`https://www.slimekeyboardescape.com/api/proxy?url=${encodeURIComponent(target)}`);
      const res = await handler(req);
      assert.equal(res.status, 403, `Expected 403 for ${target}`);
      assert.equal(res.headers.get('access-control-allow-origin'), null);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
      const body = await res.json();
      assert.equal(body.error, 'Forbidden target URL');
    }
  });

  assert.equal(fetchCalls, 0);
});

test('rejects internal, loopback, metadata, and dangerous-scheme URLs without invoking fetch', async () => {
  const internalUrls = [
    'http://169.254.169.254/latest/meta-data/',
    'http://169.254.169.254/latest/meta-data/iam/security-credentials/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://127.0.0.1/',
    'http://localhost:3000/',
    'http://[::1]/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
  ];

  let fetchCalls = 0;
  await withMockFetch(async () => {
    fetchCalls += 1;
    return new Response('should not be called');
  }, async () => {
    for (const target of internalUrls) {
      const req = new Request(`https://www.slimekeyboardescape.com/api/proxy?url=${encodeURIComponent(target)}`);
      const res = await handler(req);
      assert.equal(res.status, 403, `Expected 403 for ${target}`);
      assert.equal(res.headers.get('access-control-allow-origin'), null);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    }
  });

  assert.equal(fetchCalls, 0);
});

test('rejects malformed, empty, and duplicate url query parameters with 400', async () => {
  const badRequests = [
    'https://www.slimekeyboardescape.com/api/proxy?url=',
    'https://www.slimekeyboardescape.com/api/proxy?url=not-a-valid-url',
    `https://www.slimekeyboardescape.com/api/proxy?url=${encodeURIComponent(ALLOWED_TARGET_URL)}&url=${encodeURIComponent('https://evil.com')}`,
  ];

  let fetchCalls = 0;
  await withMockFetch(async () => {
    fetchCalls += 1;
    return new Response('should not be called');
  }, async () => {
    for (const url of badRequests) {
      const res = await handler(new Request(url));
      assert.equal(res.status, 400, `Expected 400 for ${url}`);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    }
  });

  assert.equal(fetchCalls, 0);
});

test('rejects non-GET methods with 405', async () => {
  let fetchCalls = 0;
  await withMockFetch(async () => {
    fetchCalls += 1;
    return new Response('should not be called');
  }, async () => {
    const res = await handler(new Request('https://www.slimekeyboardescape.com/api/proxy', { method: 'POST' }));
    assert.equal(res.status, 405);
    assert.equal(res.headers.get('allow'), 'GET');
  });

  assert.equal(fetchCalls, 0);
});

test('uses redirect: manual and rejects upstream redirects to internal or external hosts', async () => {
  let capturedUrl = null;
  let capturedInit = null;

  await withMockFetch(async (url, init) => {
    capturedUrl = url;
    capturedInit = init;
    return new Response(null, {
      status: 302,
      headers: {
        Location: 'http://169.254.169.254/latest/meta-data/',
      },
    });
  }, async () => {
    const res = await handler(new Request('https://www.slimekeyboardescape.com/api/proxy'));
    assert.equal(capturedUrl, ALLOWED_TARGET_URL);
    assert.equal(capturedInit.redirect, 'manual');
    assert.equal(res.status, 502);
    assert.equal(res.headers.get('location'), null);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
    const body = await res.json();
    assert.equal(body.error, 'Upstream redirects are not permitted');
  });
});

test('rejects unexpected non-HTML upstream responses with 502', async () => {
  await withMockFetch(async () => {
    return new Response('{"secret":true}', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }, async () => {
    const res = await handler(new Request('https://www.slimekeyboardescape.com/api/proxy'));
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.equal(body.error, 'Unexpected upstream content type');
  });
});

test('proxies only the fixed TopGames embed URL with hardened security headers', async () => {
  const requests = [
    'https://www.slimekeyboardescape.com/api/proxy',
    `https://www.slimekeyboardescape.com/api/proxy?url=${encodeURIComponent(ALLOWED_TARGET_URL)}`,
  ];

  for (const reqUrl of requests) {
    let fetchedUrl = null;
    let fetchedInit = null;

    await withMockFetch(async (url, init) => {
      fetchedUrl = url;
      fetchedInit = init;
      return new Response('<html><script>if (window.top !== self) { top.location = parent.location; }</script></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }, async () => {
      const res = await handler(new Request(reqUrl));
      assert.equal(fetchedUrl, ALLOWED_TARGET_URL);
      assert.equal(fetchedInit.redirect, 'manual');
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('access-control-allow-origin'), null);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
      const csp = res.headers.get('content-security-policy') || '';
      assert.match(csp, /object-src 'none'/);
      assert.match(csp, /frame-ancestors 'self'/);
      assert.match(csp, /sandbox allow-scripts/);

      const html = await res.text();
      assert.ok(!html.includes('window.top'));
      assert.ok(!html.includes('top.location'));
      assert.ok(!html.includes('parent.location'));
      assert.ok(html.includes('window.self'));
      assert.ok(html.includes('self.location'));
    });
  }
});
