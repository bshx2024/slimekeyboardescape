export const config = {
  runtime: 'edge',
};

export const ALLOWED_TARGET_URL = 'https://topgames.gg/embed/1-speed-keyboard-escape-obby';
const ALLOWED_ORIGIN = 'https://topgames.gg';
const ALLOWED_PATHNAME = '/embed/1-speed-keyboard-escape-obby';

const BASE_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'SAMEORIGIN',
  'Cache-Control': 'no-cache, no-store, must-revalidate',
};

const PROXY_CSP = [
  "default-src 'self' https://topgames.gg https://*.topgames.gg",
  "script-src 'self' 'unsafe-inline' https://topgames.gg https://*.topgames.gg",
  "style-src 'self' 'unsafe-inline' https://topgames.gg https://*.topgames.gg",
  "img-src 'self' data: https://topgames.gg https://*.topgames.gg",
  "frame-src https://topgames.gg https://*.topgames.gg",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self' https://www.slimekeyboardescape.com https://slimekeyboardescape.com",
  "sandbox allow-scripts allow-pointer-lock",
].join('; ');

function jsonError(status, error, extraHeaders = {}) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      ...BASE_SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

function validateTargetParam(reqUrl) {
  const urlParams = reqUrl.searchParams.getAll('url');
  if (urlParams.length === 0) {
    return { ok: true, targetUrl: ALLOWED_TARGET_URL };
  }
  if (urlParams.length > 1) {
    return { ok: false, status: 400, error: 'Multiple url parameters are not allowed' };
  }

  const rawTarget = urlParams[0];
  if (!rawTarget || !rawTarget.trim()) {
    return { ok: false, status: 400, error: 'Invalid target URL' };
  }

  let parsed;
  try {
    parsed = new URL(rawTarget);
  } catch {
    return { ok: false, status: 400, error: 'Invalid target URL' };
  }

  const isExactAllowedTarget =
    parsed.protocol === 'https:' &&
    parsed.origin === ALLOWED_ORIGIN &&
    parsed.hostname === 'topgames.gg' &&
    parsed.port === '' &&
    parsed.username === '' &&
    parsed.password === '' &&
    parsed.pathname === ALLOWED_PATHNAME &&
    parsed.search === '' &&
    parsed.hash === '' &&
    parsed.href === ALLOWED_TARGET_URL;

  if (!isExactAllowedTarget) {
    return { ok: false, status: 403, error: 'Forbidden target URL' };
  }

  return { ok: true, targetUrl: ALLOWED_TARGET_URL };
}

export default async function handler(req) {
  if (req.method && req.method !== 'GET') {
    return jsonError(405, 'Method not allowed', { Allow: 'GET' });
  }

  let reqUrl;
  try {
    reqUrl = new URL(req.url);
  } catch {
    return jsonError(400, 'Invalid request URL');
  }

  const validation = validateTargetParam(reqUrl);
  if (!validation.ok) {
    return jsonError(validation.status, validation.error);
  }

  try {
    const response = await fetch(validation.targetUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Referer': 'https://topgames.gg/',
      },
    });

    if (response.status >= 300 && response.status < 400) {
      return jsonError(502, 'Upstream redirects are not permitted');
    }

    if (!response.ok) {
      return jsonError(502, 'Upstream request failed');
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.toLowerCase().includes('text/html')) {
      return jsonError(502, 'Unexpected upstream content type');
    }

    let bodyText = await response.text();

    // Neutralize frame-busting JS to ensure smooth in-page iframe rendering
    bodyText = bodyText.replace(/window\.top/g, 'window.self');
    bodyText = bodyText.replace(/top\.location/g, 'self.location');
    bodyText = bodyText.replace(/parent\.location/g, 'self.location');

    const modifiedHeaders = new Headers({
      ...BASE_SECURITY_HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': PROXY_CSP,
    });

    return new Response(bodyText, {
      status: 200,
      headers: modifiedHeaders,
    });
  } catch {
    return jsonError(502, 'Proxy request failed');
  }
}
