/**
 * Proxy CORS / Cookies / Headers para Turnos Bot Web.
 * - Solo permite reenviar peticiones a CEMIC y Swiss Medical (allowlist estricta).
 * - No guarda ni registra credenciales ni respuestas.
 *
 * Variables de entorno opcionales en Cloudflare Workers (Settings -> Variables and Secrets):
 *   ALLOWED_ORIGIN : p.ej. "https://tu-usuario.github.io" (si se omite, acepta cualquier origen)
 *   PROXY_KEY      : clave secreta opcional. Si se configura, la web debe enviar la misma en X-Proxy-Key.
 */

const ALLOWED_HOSTS = new Set([
  'portaldeautogestion.cemic.edu.ar',
  'mobile.swissmedical.com.ar',
]);

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function corsHeaders(request, env) {
  const reqOrigin = request.headers.get('Origin') || '';
  const allowed = (env && env.ALLOWED_ORIGIN ? env.ALLOWED_ORIGIN.trim() : '');
  const allowOrigin = allowed
    ? (reqOrigin === allowed ? allowed : 'null')
    : (reqOrigin || '*');

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, Accept, Accept-Language, Faces-Request, X-Requested-With, X-Proxy-Cookie, X-Proxy-Key',
    'Access-Control-Expose-Headers':
      'X-Proxy-Set-Cookie, X-Proxy-Status, X-Proxy-Location, X-Proxy-Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function getSetCookies(headers) {
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie();
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);

    // Preflight CORS
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    // Restricción opcional por origen
    if (env && env.ALLOWED_ORIGIN) {
      const reqOrigin = request.headers.get('Origin') || '';
      if (reqOrigin && reqOrigin !== env.ALLOWED_ORIGIN.trim()) {
        return new Response('Origin not allowed', { status: 403, headers: cors });
      }
    }

    // Clave secreta opcional (recomendado)
    if (env && env.PROXY_KEY) {
      const key = request.headers.get('X-Proxy-Key') || '';
      if (key !== env.PROXY_KEY) {
        return new Response('Unauthorized', { status: 401, headers: cors });
      }
    }

    const reqUrl = new URL(request.url);
    const targetRaw = reqUrl.searchParams.get('url');
    if (!targetRaw) {
      return new Response(
        JSON.stringify({ ok: true, service: 'turnos-bot-proxy', hosts: Array.from(ALLOWED_HOSTS) }),
        { status: 200, headers: { ...cors, 'Content-Type': 'application/json' } }
      );
    }

    let target;
    try {
      target = new URL(targetRaw);
    } catch {
      return new Response('Invalid target URL', { status: 400, headers: cors });
    }

    if (target.protocol !== 'https:' || !ALLOWED_HOSTS.has(target.hostname.toLowerCase())) {
      return new Response('Target host not allowed', { status: 403, headers: cors });
    }

    if (request.method !== 'GET' && request.method !== 'POST') {
      return new Response('Method not allowed', { status: 405, headers: cors });
    }

    const upstreamHeaders = new Headers();
    upstreamHeaders.set('User-Agent', DEFAULT_UA);
    upstreamHeaders.set('Accept-Language', request.headers.get('Accept-Language') || 'es-AR,es;q=0.9');

    const accept = request.headers.get('Accept');
    if (accept) upstreamHeaders.set('Accept', accept);

    const contentType = request.headers.get('Content-Type');
    if (contentType) upstreamHeaders.set('Content-Type', contentType);

    if (target.hostname.toLowerCase() === 'mobile.swissmedical.com.ar') {
      upstreamHeaders.set('Origin', 'https://app.swissmedical.com.ar');
      upstreamHeaders.set('Referer', 'https://app.swissmedical.com.ar/');
      if (!accept) upstreamHeaders.set('Accept', 'application/json');
      const auth = request.headers.get('Authorization');
      if (auth) upstreamHeaders.set('Authorization', auth);
    } else if (target.hostname.toLowerCase() === 'portaldeautogestion.cemic.edu.ar') {
      upstreamHeaders.set('Origin', 'https://portaldeautogestion.cemic.edu.ar');
      upstreamHeaders.set('Referer', 'https://portaldeautogestion.cemic.edu.ar/AGP/');
      const faces = request.headers.get('Faces-Request');
      if (faces) upstreamHeaders.set('Faces-Request', faces);
      const xhr = request.headers.get('X-Requested-With');
      if (xhr) upstreamHeaders.set('X-Requested-With', xhr);
      const cookie = request.headers.get('X-Proxy-Cookie');
      if (cookie) upstreamHeaders.set('Cookie', cookie);
    }

    let body = undefined;
    if (request.method === 'POST') {
      body = await request.arrayBuffer();
    }

    const upstream = await fetch(target.toString(), {
      method: request.method,
      headers: upstreamHeaders,
      body,
      redirect: 'manual',
    });

    const outHeaders = new Headers(cors);
    outHeaders.set('X-Proxy-Status', String(upstream.status));

    const upType = upstream.headers.get('Content-Type');
    if (upType) {
      outHeaders.set('Content-Type', upType);
      outHeaders.set('X-Proxy-Content-Type', upType);
    }

    const setCookies = getSetCookies(upstream.headers);
    if (setCookies.length > 0) {
      outHeaders.set('X-Proxy-Set-Cookie', JSON.stringify(setCookies));
    }

    const isRedirect = [301, 302, 303, 307, 308].includes(upstream.status);
    if (isRedirect) {
      const loc = upstream.headers.get('Location');
      if (loc) outHeaders.set('X-Proxy-Location', loc);
      // Devolvemos 200 al navegador para que el cliente siga la redirección sin chocar con CORS.
      return new Response('', { status: 200, headers: outHeaders });
    }

    const data = await upstream.arrayBuffer();
    return new Response(data, { status: upstream.status, headers: outHeaders });
  },
};
