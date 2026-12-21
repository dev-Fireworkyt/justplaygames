#!/usr/bin/env node
'use strict';
/*
 * JustPlayGames Localhost Proxy (standalone, zero dependencies, Node 18+)
 * ----------------------------------------------------------------------
 * Run it on your own computer:   node local-proxy.js            (port 8080)
 *                                node local-proxy.js --port 9090
 * Then in JustPlayGames choose "Localhost Proxy" and use:
 *                                http://localhost:8080/proxy?url=
 *
 * The same file is also the proxy engine used by the JustPlayGames server
 * (server/proxy.js requires it), so both behave identically:
 *  - strips X-Frame-Options and CSP frame-ancestors so sites load in the game frame
 *  - rewrites HTML/CSS URLs and patches fetch/XHR/links/forms at runtime
 *  - blocks loopback, private, link-local and other internal addresses (SSRF)
 *    unless you pass --allow-private (only do that on your own machine).
 */
const http = require('http');
const https = require('https');
const dns = require('dns');
const net = require('net');
const zlib = require('zlib');

// ---------------------------------------------------------------- SSRF guard
function ipv4ToInt(ip) { return ip.split('.').reduce((a, o) => (a << 8) + Number(o), 0) >>> 0; }
const V4_BLOCK = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
].map(([b, m]) => [ipv4ToInt(b), m === 0 ? 0 : (~0 << (32 - m)) >>> 0]);

function isPrivateAddress(ip) {
  if (!ip) return true;
  let a = String(ip).toLowerCase().replace(/^\[|\]$/g, '');
  if (a.includes('%')) a = a.split('%')[0];
  const mapped = a.match(/^(?:0*:)*:?ffff:(\d+\.\d+\.\d+\.\d+)$/) || a.match(/^64:ff9b::(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) a = mapped[1];
  if (net.isIPv4(a)) { const n = ipv4ToInt(a); return V4_BLOCK.some(([b, m]) => ((n & m) >>> 0) === b) || n === 0xffffffff; }
  if (net.isIPv6(a)) {
    if (a === '::' || a === '::1') return true;
    const hx = a.split(':')[0].padStart(4, '0');
    const first = parseInt(hx, 16);
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((first & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
    if ((first & 0xff00) === 0xff00) return true; // multicast
    if (a.startsWith('::ffff:') || a.startsWith('64:ff9b:') || a.startsWith('2002:') || a.startsWith('100::')) {
      // embedded/hex-mapped IPv4 forms we could not parse: refuse
      return true;
    }
    return false;
  }
  return true;
}

class ProxyError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

function makeLookup(allowPrivate) {
  return (hostname, options, cb) => {
    dns.lookup(hostname, { all: true, verbatim: true }, (err, addrs) => {
      if (err) return cb(err);
      if (!allowPrivate) {
        const bad = addrs.find(a => isPrivateAddress(a.address));
        if (bad) return cb(new ProxyError(`Blocked: ${hostname} resolves to a private address (${bad.address}).`, 403));
      }
      if (options && options.all) return cb(null, addrs);
      cb(null, addrs[0].address, addrs[0].family);
    });
  };
}

function validateTarget(raw, { allowPrivate = false, blocklist = [] } = {}) {
  let u;
  try { u = new URL(raw); } catch { throw new ProxyError('Invalid URL. Use a full address like https://example.com/'); }
  if (!/^https?:$/.test(u.protocol)) throw new ProxyError('Only http:// and https:// URLs can be proxied.');
  if (u.username || u.password) throw new ProxyError('URLs with embedded credentials are not allowed.');
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!allowPrivate) {
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host === 'metadata.google.internal')
      throw new ProxyError(`Blocked: ${host} is an internal host name.`, 403);
    if ((net.isIP(host) && isPrivateAddress(host)) || /^\d+$/.test(host) || /^0x/i.test(host))
      throw new ProxyError(`Blocked: ${host} is a private or reserved address.`, 403);
  }
  if (blocklist.some(b => host === b || host.endsWith('.' + b))) throw new ProxyError(`Blocked by the site administrator: ${host}`, 403);
  return u;
}

// ---------------------------------------------------------------- rewriting
const ATTRS = ['src', 'href', 'action', 'poster', 'data', 'background', 'data-src', 'formaction'];

function proxify(value, base, prefix) {
  if (!value) return value;
  const v = value.trim();
  if (/^(data:|blob:|javascript:|mailto:|tel:|about:|#)/i.test(v)) return value;
  if (v.startsWith(prefix)) return value;
  try { return prefix + encodeURIComponent(new URL(v.replace(/&amp;/g, '&'), base).href); } catch { return value; }
}

function rewriteCss(css, base, prefix) {
  return css
    .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, q, u) => `url(${q}${proxify(u, base, prefix)}${q})`)
    .replace(/@import\s+(['"])([^'"]+)\1/gi, (m, q, u) => `@import ${q}${proxify(u, base, prefix)}${q}`);
}

function rewriteHtml(html, base, prefix, injectHead = '') {
  let baseHref = base;
  const baseTag = html.match(/<base\s[^>]*href\s*=\s*(['"]?)([^'"\s>]+)\1[^>]*>/i);
  if (baseTag) { try { baseHref = new URL(baseTag[2], base).href; } catch {} }
  let out = html
    .replace(/<base\s[^>]*>/gi, '')
    .replace(/<meta[^>]+http-equiv\s*=\s*['"]?(content-security-policy|x-frame-options)['"]?[^>]*>/gi, '')
    .replace(/\s(integrity|nonce)\s*=\s*(['"])[^'"]*\2/gi, '');
  const attrRe = new RegExp(`(<[a-z][^>]*?\\s)(${ATTRS.join('|')})\\s*=\\s*(["'])([^"']*)\\3`, 'gi');
  out = out.replace(attrRe, (m, pre, attr, q, val) => `${pre}${attr}=${q}${proxify(val, baseHref, prefix)}${q}`);
  out = out.replace(/(<[a-z][^>]*?\s)(srcset)\s*=\s*(["'])([^"']*)\3/gi, (m, pre, attr, q, val) =>
    `${pre}${attr}=${q}${val.split(',').map(part => { const [u, ...rest] = part.trim().split(/\s+/); return [proxify(u, baseHref, prefix), ...rest].join(' '); }).join(', ')}${q}`);
  out = out.replace(/(<meta[^>]+http-equiv\s*=\s*['"]?refresh['"]?[^>]+content\s*=\s*['"]\s*\d+\s*;\s*url=)([^'"]+)/gi, (m, pre, u) => pre + proxify(u, baseHref, prefix));
  out = out.replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/gi, (m, a, css, b) => a + rewriteCss(css, baseHref, prefix) + b);
  out = out.replace(/(\sstyle\s*=\s*)(["'])([^"']*url\([^"']*)\2/gi, (m, pre, q, css) => pre + q + rewriteCss(css, baseHref, prefix) + q);
  const cfg = JSON.stringify({ base: baseHref, prefix }).replace(/</g, '\\u003c');
  const runtime = `<script>(${clientRuntime.toString()})(${cfg});</script>`;
  const inject = runtime + injectHead;
  if (/<head[^>]*>/i.test(out)) out = out.replace(/<head[^>]*>/i, m => m + inject);
  else if (/<html[^>]*>/i.test(out)) out = out.replace(/<html[^>]*>/i, m => m + '<head>' + inject + '</head>');
  else out = inject + out;
  return out;
}

/* Runs inside the proxied page: routes dynamic URLs through the proxy too. */
function clientRuntime(cfg) {
  if (window.__jpgProxyInstalled) return; window.__jpgProxyInstalled = true;
  var base = cfg.base, prefix = cfg.prefix;
  function wrap(u) {
    if (u == null) return u;
    var s = String(u);
    if (!s || /^(data:|blob:|javascript:|mailto:|tel:|about:|#|wss?:)/i.test(s) || s.indexOf(prefix) === 0) return s;
    try {
      var abs = new URL(s, base);
      if (abs.origin === location.origin && abs.pathname.indexOf('/proxy') === 0) return s;
      return prefix + encodeURIComponent(abs.href);
    } catch (e) { return s; }
  }
  window.__jpgWrapUrl = wrap;
  var of = window.fetch;
  if (of) window.fetch = function (input, init) {
    try { if (typeof input === 'string' || input instanceof URL) input = wrap(input); else if (input && input.url) input = new Request(wrap(input.url), input); } catch (e) {}
    return of.call(this, input, init);
  };
  var oo = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, u) { arguments[1] = wrap(u); return oo.apply(this, arguments); };
  var ow = window.open;
  window.open = function (u) { arguments[0] = wrap(u); return ow.apply(this, arguments); };
  ['pushState', 'replaceState'].forEach(function (k) {
    var orig = history[k];
    history[k] = function (s, t, u) { if (u != null) { try { u = wrap(u); } catch (e) {} } return orig.call(this, s, t, u); };
  });
  function patch(proto, prop) {
    var d = Object.getOwnPropertyDescriptor(proto, prop);
    if (!d || !d.set) return;
    Object.defineProperty(proto, prop, { configurable: true, enumerable: d.enumerable, get: d.get, set: function (v) { d.set.call(this, wrap(v)); } });
  }
  [[HTMLScriptElement, 'src'], [HTMLImageElement, 'src'], [HTMLIFrameElement, 'src'], [HTMLSourceElement, 'src'],
   [HTMLMediaElement, 'src'], [HTMLLinkElement, 'href'], [HTMLAnchorElement, 'href'], [HTMLFormElement, 'action']]
    .forEach(function (p) { try { patch(p[0].prototype, p[1]); } catch (e) {} });
  var sa = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (n, v) {
    var k = String(n).toLowerCase();
    if ((k === 'src' || k === 'href' || k === 'action' || k === 'poster') && !(this instanceof SVGElement)) v = wrap(v);
    return sa.call(this, n, v);
  };
  if (navigator.serviceWorker) try { navigator.serviceWorker.register = function () { return Promise.reject(new Error('Service workers are disabled inside the proxy')); }; } catch (e) {}
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href]');
    if (a && a.getAttribute('href') && a.getAttribute('href').indexOf(prefix) !== 0 && !/^(#|javascript:)/i.test(a.getAttribute('href'))) a.setAttribute('href', a.getAttribute('href'));
  }, true);
  document.addEventListener('submit', function (e) {
    var f = e.target; if (!f || !f.getAttribute) return;
    var act = f.getAttribute('action') || base;
    if (act.indexOf(prefix) !== 0) f.setAttribute('action', act);
    if ((f.method || 'get').toLowerCase() === 'get') {
      e.preventDefault();
      var target = new URL(decodeURIComponent((f.getAttribute('action') || '').slice(prefix.length)) || base, base);
      new FormData(f).forEach(function (v, k) { if (typeof v === 'string') target.searchParams.append(k, v); });
      location.href = prefix + encodeURIComponent(target.href);
    }
  }, true);
}

// ---------------------------------------------------------------- handler
const STRIP_RES = ['x-frame-options', 'content-security-policy', 'content-security-policy-report-only', 'strict-transport-security',
  'set-cookie', 'cross-origin-opener-policy', 'cross-origin-embedder-policy', 'cross-origin-resource-policy', 'content-length',
  'transfer-encoding', 'connection', 'keep-alive', 'alt-svc', 'report-to', 'nel', 'permissions-policy', 'clear-site-data'];
const PASS_REQ = ['accept', 'accept-language', 'range', 'content-type', 'if-none-match', 'if-modified-since', 'cache-control'];

function decompress(buf, enc) {
  enc = String(enc || '').toLowerCase();
  if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(buf);
  if (enc === 'br') return zlib.brotliDecompressSync(buf);
  if (enc === 'deflate') { try { return zlib.inflateSync(buf); } catch { return zlib.inflateRawSync(buf); } }
  return buf;
}

/**
 * Proxy one request. opts: { prefix, allowPrivate, blocklist, timeoutMs, maxBytes, injectHead }
 * prefix is the public URL prefix of the proxy endpoint, e.g. "https://play.example.com/proxy?url="
 */
function handleProxy(req, res, target, opts) {
  const { prefix, allowPrivate = false, blocklist = [], timeoutMs = 15000, maxBytes = 50 * 1024 * 1024, injectHead = '' } = opts;
  let u;
  try { u = validateTarget(target, { allowPrivate, blocklist }); } catch (e) { return sendError(res, e.status || 400, e.message); }
  const headers = { 'user-agent': req.headers['user-agent'] || 'Mozilla/5.0 JustPlayGamesProxy', 'accept-encoding': 'gzip, deflate, br' };
  for (const h of PASS_REQ) if (req.headers[h]) headers[h] = req.headers[h];
  headers.referer = u.origin + '/';
  const lib = u.protocol === 'https:' ? https : http;
  const upstream = lib.request(u, { method: req.method === 'HEAD' ? 'HEAD' : req.method === 'POST' ? 'POST' : 'GET', headers, lookup: makeLookup(allowPrivate), timeout: timeoutMs }, up => {
    const status = up.statusCode || 502;
    const outHeaders = {};
    for (const [k, v] of Object.entries(up.headers)) if (!STRIP_RES.includes(k)) outHeaders[k] = v;
    outHeaders['access-control-allow-origin'] = '*';
    outHeaders['x-jpg-proxied'] = '1';
    if (status >= 300 && status < 400 && up.headers.location) {
      outHeaders.location = proxify(up.headers.location, u.href, prefix);
      up.resume();
      res.writeHead(status, outHeaders); return res.end();
    }
    const ctype = String(up.headers['content-type'] || '').toLowerCase();
    const rewritable = /text\/html|application\/xhtml\+xml|text\/css/.test(ctype);
    if (!rewritable) {
      let seen = 0;
      res.writeHead(status, outHeaders);
      up.on('data', c => { seen += c.length; if (seen > maxBytes) { up.destroy(); res.destroy(); } });
      up.pipe(res);
      return;
    }
    const chunks = []; let size = 0;
    up.on('data', c => { size += c.length; if (size > maxBytes) { up.destroy(); sendError(res, 413, 'Proxied page is too large.'); } else chunks.push(c); });
    up.on('end', () => {
      if (res.headersSent) return;
      let body;
      try { body = decompress(Buffer.concat(chunks), up.headers['content-encoding']).toString('utf8'); }
      catch { return sendError(res, 502, 'Could not decode the upstream response.'); }
      delete outHeaders['content-encoding'];
      delete outHeaders['etag'];
      body = ctype.includes('css') ? rewriteCss(body, u.href, prefix) : rewriteHtml(body, u.href, prefix, injectHead);
      const buf = Buffer.from(body, 'utf8');
      outHeaders['content-length'] = buf.length;
      res.writeHead(status, outHeaders);
      res.end(req.method === 'HEAD' ? undefined : buf);
    });
    up.on('error', () => sendError(res, 502, 'Upstream connection failed.'));
  });
  upstream.on('timeout', () => upstream.destroy(new ProxyError('Upstream timed out.', 504)));
  upstream.on('error', e => sendError(res, e.status || 502, e instanceof ProxyError ? e.message : `Could not reach ${u.host}: ${e.code || e.message}`));
  if (req.method === 'POST') req.pipe(upstream); else upstream.end();
}

function sendError(res, status, message) {
  if (res.headersSent) { try { res.end(); } catch {} return; }
  const esc = String(message).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'access-control-allow-origin': '*' });
  res.end(`<!doctype html><meta charset="utf-8"><title>Proxy error</title><body style="font:12px 'Segoe UI',Tahoma,sans-serif;background:#ebf4fc;padding:16px">
<div style="border:1px solid #a33;border-radius:4px;background:linear-gradient(#fff3f3,#f8d6d6);padding:8px 12px;max-width:520px;box-shadow:inset 0 0 0 1px #fff">
<b style="color:#a31d1d">&#9888; Proxy error ${status}</b><p style="margin:4px 0 0">${esc}</p></div>`);
}

module.exports = { isPrivateAddress, validateTarget, rewriteHtml, rewriteCss, proxify, handleProxy, ProxyError, makeLookup };

// ---------------------------------------------------------------- standalone
if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
  const port = Number(arg('--port', process.env.PORT || 8080));
  const host = arg('--host', '127.0.0.1');
  const allowPrivate = args.includes('--allow-private');
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost:' + port}`);
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,HEAD' }); return res.end(); }
    if (reqUrl.pathname === '/' || reqUrl.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
      return res.end(JSON.stringify({ ok: true, name: 'JustPlayGames Localhost Proxy', usage: `${reqUrl.origin}/proxy?url=https://example.com/` }));
    }
    if (reqUrl.pathname !== '/proxy') return sendError(res, 404, 'Use /proxy?url=https://example.com/');
    const target = reqUrl.searchParams.get('url');
    if (!target) return sendError(res, 400, 'Missing ?url= parameter.');
    handleProxy(req, res, target, { prefix: `${reqUrl.origin}/proxy?url=`, allowPrivate });
  });
  server.listen(port, host, () => {
    console.log(`JustPlayGames Localhost Proxy running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/proxy?url=`);
    console.log(allowPrivate ? 'WARNING: --allow-private is on; LAN addresses can be reached.' : 'Private/LAN addresses are blocked (use --allow-private to change).');
  });
}
