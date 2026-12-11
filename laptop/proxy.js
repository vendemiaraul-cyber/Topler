// Topler laptop proxy: fetches a web page for Topler and removes the "don't show me inside
// other pages" block (X-Frame-Options / CSP frame-ancestors), so the page can open inside
// Topler on the phone. The phone's own browser draws the page; this only passes it along.
// Reached only through the Cloudflare tunnel. No extra packages needed (Node 18+).
//
// Env: TOPLER_KEY (required, 16+ chars)  PORT=8765

import http from 'node:http';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';

const PORT = +process.env.PORT || 8765;
const KEY = process.env.TOPLER_KEY || '';
if (KEY.length < 16) { console.error('Set TOPLER_KEY (at least 16 characters).'); process.exit(1); }

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const MAX_BYTES = 15 * 1024 * 1024;
const SESSION_TTL = 60 * 60 * 1000;          // a session lasts 1 hour after its last use
const sessions = new Map();                  // id -> expiry time

const keyOk = (k) => {
  const a = Buffer.from(String(k || '').trim()), b = Buffer.from(KEY);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const sessionOk = (id) => {
  const exp = sessions.get(id);
  if (!exp || exp < Date.now()) { sessions.delete(id); return false; }
  sessions.set(id, Date.now() + SESSION_TTL);
  return true;
};
setInterval(() => { const now = Date.now(); for (const [k, v] of sessions) if (v < now) sessions.delete(k); }, 60000).unref();

// Never let the proxy reach the laptop itself or the home network.
function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return privateIp(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}
async function safeUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
  if (process.env.TOPLER_TEST_ALLOW_LOCAL === '1') return u;   // tests only, never set this for real use
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (/(^|\.)(localhost|local|internal|lan|home)$/i.test(host)) return null;
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => []);
  if (!addrs.length || addrs.some((a) => privateIp(a.address))) return null;
  return u;
}

// Fetch with redirects followed by hand, so every hop is checked.
async function fetchPage(raw) {
  let url = raw;
  for (let hop = 0; hop < 6; hop++) {
    const u = await safeUrl(url);
    if (!u) throw Object.assign(new Error('That address is not allowed.'), { status: 400 });
    const r = await fetch(u, {
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
      headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'accept-language': 'en,it;q=0.8' },
    });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      url = new URL(r.headers.get('location'), u).href;
      continue;
    }
    return { r, finalUrl: u.href };
  }
  throw Object.assign(new Error('Too many redirects.'), { status: 508 });
}

// Script added to every page: keeps link clicks and searches going through the proxy,
// and tells Topler which page is showing.
const helper = (prefix, base) => `<script>(function(){var P=location.origin+${JSON.stringify(prefix)},B=${JSON.stringify(base)};
function px(u){try{var a=new URL(u,document.baseURI);return /^https?:$/.test(a.protocol)?P+encodeURIComponent(a.href):null}catch(e){return null}}
document.addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[href]');if(!a||e.defaultPrevented)return;
var h=a.getAttribute('href')||'';if(/^javascript:/i.test(h))return;
if(h.charAt(0)==='#'){e.preventDefault();var id=decodeURIComponent(h.slice(1)),el=id?(document.getElementById(id)||document.getElementsByName(id)[0]):null;if(el)el.scrollIntoView();else if(!id)scrollTo(0,0);return}
var p=px(a.href);if(!p)return;e.preventDefault();location.href=p},true);
document.addEventListener('submit',function(e){var f=e.target;if((f.getAttribute('method')||'get').toLowerCase()!=='get')return;e.preventDefault();
var u=new URL(f.getAttribute('action')||B,document.baseURI);u.search=new URLSearchParams(new FormData(f)).toString();var p=px(u.href);if(p)location.href=p},true);
function tell(){try{parent.postMessage({topler:'page',url:B,title:document.title},'*')}catch(e){}}
tell();addEventListener('load',tell);
})();</script>`;

function charsetOf(ct) { const m = /charset=([^;]+)/i.exec(ct || ''); return m ? m[1].trim().replace(/"/g, '') : 'utf-8'; }

function rewriteHtml(html, finalUrl, prefix) {
  html = html.replace(/<meta[^>]+http-equiv\s*=\s*["']?content-security-policy[^>]*>/gi, '');
  const inject = `<base href="${finalUrl.replace(/"/g, '&quot;')}">` + helper(prefix, finalUrl);
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + inject);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (m) => m + '<head>' + inject + '</head>');
  return inject + html;
}

const DROP = new Set(['x-frame-options', 'content-security-policy', 'content-security-policy-report-only', 'set-cookie',
  'content-encoding', 'content-length', 'transfer-encoding', 'strict-transport-security', 'cross-origin-opener-policy',
  'cross-origin-embedder-policy', 'cross-origin-resource-policy', 'connection', 'keep-alive', 'alt-svc', 'report-to', 'nel']);

function errorPage(res, status, msg, url) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  const link = url ? `<p><a href="${String(url).replace(/"/g, '&quot;')}" target="_blank" rel="noreferrer">Open the site directly</a></p>` : '';
  res.end(`<!doctype html><meta name=viewport content="width=device-width"><body style="font:17px system-ui;padding:24px;color:#333"><h2>Topler laptop</h2><p>${msg}</p>${link}</body>`);
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const cors = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };

  if (u.pathname === '/health') {
    res.writeHead(200, { ...cors, 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, name: 'topler-laptop' }));
  }

  if (u.pathname === '/session' && req.method === 'POST') {       // Topler trades the key for a 1-hour session
    let body = '';
    for await (const c of req) { body += c; if (body.length > 1000) break; }
    if (!keyOk(body)) { await new Promise((r) => setTimeout(r, 1000)); res.writeHead(403, cors); return res.end('bad key'); }
    const id = crypto.randomBytes(18).toString('base64url');
    sessions.set(id, Date.now() + SESSION_TTL);
    res.writeHead(200, { ...cors, 'content-type': 'application/json' });
    return res.end(JSON.stringify({ session: id }));
  }

  const m = /^\/s\/([A-Za-z0-9_-]{20,40})\/$/.exec(u.pathname);
  if (m && (req.method === 'GET' || req.method === 'HEAD')) {
    if (!sessionOk(m[1])) return errorPage(res, 403, 'This Topler session has expired. Go back to Topler and open the result again.');
    const target = u.searchParams.get('u') || '';
    const prefix = `/s/${m[1]}/?u=`;
    try {
      const { r, finalUrl } = await fetchPage(target);
      const headers = { 'cache-control': 'private, max-age=60', 'referrer-policy': 'no-referrer' };
      for (const [k, v] of r.headers) if (!DROP.has(k)) headers[k] = v;
      const ct = r.headers.get('content-type') || '';
      const len = +(r.headers.get('content-length') || 0);
      if (len > MAX_BYTES) return errorPage(res, 413, 'That file is too big to open through the laptop.', finalUrl);
      if (/text\/html|application\/xhtml/i.test(ct)) {
        const buf = Buffer.from(await r.arrayBuffer());
        let text;
        try { text = new TextDecoder(charsetOf(ct)).decode(buf); } catch { text = buf.toString('utf8'); }
        const out = Buffer.from(rewriteHtml(text, finalUrl, prefix), 'utf8');
        headers['content-type'] = 'text/html; charset=utf-8';
        headers['content-length'] = out.length;
        res.writeHead(r.status, headers);
        return res.end(req.method === 'HEAD' ? undefined : out);
      }
      res.writeHead(r.status, headers);
      if (req.method === 'HEAD' || !r.body) return res.end();
      let sent = 0;
      for await (const chunk of r.body) { sent += chunk.length; if (sent > MAX_BYTES) break; res.write(chunk); }
      return res.end();
    } catch (e) {
      const msg = e.status ? e.message : 'The laptop could not load this page' + (e.name === 'TimeoutError' ? ' (it took too long).' : '.');
      return errorPage(res, e.status || 502, msg, target);
    }
  }

  res.writeHead(404, cors); res.end('not found');
});

server.listen(PORT, '127.0.0.1', () => console.log(`Topler laptop proxy on 127.0.0.1:${PORT}`));
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
