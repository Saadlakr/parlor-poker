/*
  Parlor poker server - zero dependencies, just Node.
  Run:  node server.js
  Then open the printed URL. Friends open the same URL and join with a table code.
*/
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.PORT) || 3000;
const INDEX = ['poker.html', 'index.html']
  .map(f => path.join(__dirname, f))
  .find(f => fs.existsSync(f)) || path.join(__dirname, 'poker.html');

const clients = new Map(); // id -> { res, room, role }
const rooms = new Map();   // room code -> host client id

function send(res, obj) {
  try { res.write('data: ' + JSON.stringify(obj) + '\n\n'); } catch (_) {}
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      let html = fs.readFileSync(INDEX, 'utf8');
      html = html.replace('</head>', '<script>window.PARLOR_SERVER = true;</script>\n</head>');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/events') {
      const room = String(url.searchParams.get('room') || '').toUpperCase();
      const id = String(url.searchParams.get('id') || '');
      const role = url.searchParams.get('role') === 'host' ? 'host' : 'guest';
      if (!room || !id) { res.writeHead(400); res.end('bad request'); return; }
      if (role === 'host') rooms.set(room, id);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(': connected\n\n');
      clients.set(id, { res, room, role });
      req.on('close', () => {
        if (!clients.has(id)) return;
        clients.delete(id);
        if (role === 'host') {
          if (rooms.get(room) === id) rooms.delete(room);
          for (const c of clients.values()) {
            if (c.room === room && c.role === 'guest') send(c.res, { kind: 'host-left' });
          }
        } else {
          const hostId = rooms.get(room);
          const host = hostId && clients.get(hostId);
          if (host) send(host.res, { kind: 'leave', from: id });
        }
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/join') {
      const body = await readBody(req);
      const room = String(body.room || '').toUpperCase();
      const id = String(body.id || '');
      const hostId = rooms.get(room);
      if (!hostId || !clients.has(hostId)) return json(res, 404, { err: 'No table with that code' });
      if (!clients.has(id)) return json(res, 400, { err: 'Not connected' });
      send(clients.get(hostId).res, { kind: 'join', from: id, name: String(body.name || 'Player').slice(0, 14) });
      return json(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url.pathname === '/send') {
      const body = await readBody(req);
      const room = String(body.room || '').toUpperCase();
      let to = String(body.to || '');
      if (to === 'host') to = rooms.get(room) || '';
      const target = clients.get(to);
      if (target) send(target.res, { kind: 'msg', from: String(body.from || ''), payload: body.payload });
      return json(res, 200, { ok: true });
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  } catch (e) {
    try { res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end('server error'); } catch (_) {}
  }
});

// keep idle connections alive through proxies
setInterval(() => {
  for (const c of clients.values()) { try { c.res.write(': ping\n\n'); } catch (_) {} }
}, 20000).unref();

server.listen(PORT, () => {
  const nets = os.networkInterfaces();
  const lan = [];
  for (const name of Object.keys(nets)) {
    for (const n of nets[name] || []) {
      if (n.family === 'IPv4' && !n.internal) lan.push(`http://${n.address}:${PORT}`);
    }
  }
  console.log('');
  console.log('  Parlor poker is running');
  console.log(`  On this computer:  http://localhost:${PORT}`);
  lan.forEach(u => console.log(`  On your network:   ${u}`));
  console.log('');
  console.log('  Open the URL, create a table, share the 4-letter code.');
  console.log('  For friends outside your network, deploy this folder or use a tunnel.');
  console.log('  Ctrl+C stops the server.');
  console.log('');
});
