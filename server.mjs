import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { server as wisp } from '@mercuryworkshop/wisp-js/server';
import { attachClassroomServer, classroomHealth } from './classroom-server.mjs';
import { createSecurityService } from './security-service.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, 'public');
const port = Number.parseInt(process.env.PORT || '3000', 10);
const host = '0.0.0.0';
const scramjetEnabled = process.env.SCRAMJET_ENABLED === 'true';
const MAX_PROXY_SOCKETS = Math.max(1, Math.min(500, Number.parseInt(process.env.MAX_PROXY_SOCKETS || '80', 10) || 80));
let proxySockets = 0;
const security = createSecurityService();
security.start();
const securityChecks = new Map();
wisp.options.allow_private_ips = false;
wisp.options.allow_loopback_ips = false;

const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json; charset=utf-8'
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (url.pathname === '/healthz') {
    const classroom = await classroomHealth();
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, service: 'iceboxbrowser', scramjetTransport: scramjetEnabled ? 'enabled' : 'disabled', activeProxySockets: proxySockets, classrooms: classroom }));
    return;
  }
  const handled = await handleClassroomHttp(req, res, url);
  if (handled) return;
  if (url.pathname === '/api/security/status' && req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(JSON.stringify(security.status()));
    return;
  }
  if (url.pathname === '/api/security/check' && req.method === 'POST') {
    const origin = req.headers.origin;
    if (origin) {
      try { if (new URL(origin).host !== req.headers.host) { res.writeHead(403); res.end('Forbidden'); return; } }
      catch { res.writeHead(403); res.end('Forbidden'); return; }
    }
    const ip = req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const bucket = securityChecks.get(ip) || { start: now, count: 0 };
    if (now - bucket.start > 60000) { bucket.start = now; bucket.count = 0; }
    bucket.count += 1; securityChecks.set(ip, bucket);
    if (bucket.count > 30) { res.writeHead(429, { 'content-type': 'application/json; charset=utf-8', 'retry-after': '60' }); res.end(JSON.stringify({ error: 'Too many checks. Try again in a minute.' })); return; }
    try {
      let raw = '';
      for await (const chunk of req) { raw += chunk; if (raw.length > 8192) throw new Error('Request too large'); }
      const input = raw ? JSON.parse(raw) : {};
      const result = security.check(input.url);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(JSON.stringify(result));
    } catch {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ verdict: 'blocked', reason: 'invalid-request', message: 'Invalid security-check request.' }));
    }
    return;
  }
  if (url.pathname === '/api/scramjet/status') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(JSON.stringify({ enabled: scramjetEnabled, transport: 'wisp', activeConnections: proxySockets, maxConnections: MAX_PROXY_SOCKETS, privateNetworkAccess: false, loopbackAccess: false, browserEngine: 'not-yet-bundled' }));
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' }); res.end('Method Not Allowed'); return;
  }
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { res.writeHead(400); res.end('Bad Request'); return; }
  const requested = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = path.resolve(publicDir, requested);
  if (!filePath.startsWith(publicDir + path.sep) && filePath !== path.join(publicDir, 'index.html')) { res.writeHead(403); res.end('Forbidden'); return; }
  try {
    const info = await stat(filePath); if (!info.isFile()) throw new Error('Not a file');
    let content = await readFile(filePath);
    if (path.basename(filePath) === 'index.html') {
      const html = content.toString('utf8');
      const scripts = [];
      if (!html.includes('/classroom-live.js')) scripts.push('<script src="/classroom-live.js" defer></script>');
      if (!html.includes('/security-protection.js')) scripts.push('<script src="/security-protection.js" defer></script>');
      if (scripts.length) content = Buffer.from(html.replace('</body>', scripts.join('\n') + '\n</body>'), 'utf8');
    }
    res.writeHead(200, { 'content-type': mime[path.extname(filePath).toLowerCase()] || 'application/octet-stream', 'content-length': content.length, 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'cache-control': filePath.endsWith('.html') ? 'no-cache' : 'public, max-age=3600' });
    if (req.method === 'HEAD') res.end(); else res.end(content);
  } catch { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Not Found'); }
});

const handleClassroomHttp = attachClassroomServer(server);
server.on('upgrade', (req, socket, head) => {
  let requestUrl;
  try { requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`); } catch { socket.destroy(); return; }
  // The classroom module owns this path and performs its own member-token validation.
  if (requestUrl.pathname === '/classroom-ws') return;
  if (requestUrl.pathname !== '/wisp/' || !scramjetEnabled) { socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); return; }
  const origin = req.headers.origin; let sameOrigin = false;
  try { sameOrigin = Boolean(origin) && new URL(origin).host === req.headers.host; } catch {}
  if (!sameOrigin || proxySockets >= MAX_PROXY_SOCKETS) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
  proxySockets += 1; let counted = true;
  const release = () => { if (!counted) return; counted = false; proxySockets = Math.max(0, proxySockets - 1); };
  socket.once('close', release); socket.once('error', release);
  try { wisp.routeRequest(req, socket, head); } catch { release(); socket.destroy(); }
});

server.listen(port, host, () => {
  console.log(`IceStudy + IceBoxBrowser server listening on http://${host}:${port}`);
  console.log(`Scramjet Wisp transport: ${scramjetEnabled ? 'enabled' : 'disabled'}`);
  console.log(`Classroom database: ${process.env.DATABASE_URL ? 'configured' : 'not configured'}`);
});
