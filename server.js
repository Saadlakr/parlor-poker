/*
  Parlor poker server - zero dependencies, just Node.
  Run:  node server.js
  Then open the printed URL. Friends open the same URL and join with a table code.

  Transport: WebSocket for server -> browser messages, plain POST for browser -> server.
  (SSE was buffered by some proxies/tunnels, WebSocket passes through everywhere.)
*/
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const INDEX = ['poker.html', 'index.html']
  .map(f => path.join(__dirname, f))
  .find(f => fs.existsSync(f)) || path.join(__dirname, 'poker.html');

const clients = new Map(); // id -> { socket, room, role }
const rooms = new Map();   // room code -> host client id

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

/* ---------- minimal WebSocket ---------- */
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function wsFrame(str) {
  const payload = Buffer.from(str);
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10); header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function wsSend(client, obj) {
  try { client.socket.write(wsFrame(JSON.stringify(obj))); } catch (_) {}
}

function dropClient(id) {
  const c = clients.get(id);
  if (!c) return;
  clients.delete(id);
  if (c.role === 'host') {
    if (rooms.get(c.room) === id) rooms.delete(c.room);
    for (const other of clients.values()) {
      if (other.room === c.room && other.role === 'guest') wsSend(other, { kind: 'host-left' });
    }
  } else {
    const hostId = rooms.get(c.room);
    const host = hostId && clients.get(hostId);
    if (host) wsSend(host, { kind: 'leave', from: id });
  }
}

function attachSocket(socket, id) {
  let buf = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const op = buf[0] & 0x0f;
      const masked = buf[1] & 0x80;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const maskLen = masked ? 4 : 0;
      if (buf.length < off + maskLen + len) return;
      const mask = masked ? buf.slice(off, off + 4) : null;
      off += maskLen;
      const payload = Buffer.from(buf.slice(off, off + len));
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      buf = buf.slice(off + len);
      if (op === 8) { // close
        try { socket.end(Buffer.from([0x88, 0])); } catch (_) {}
        dropClient(id);
        return;
      } else if (op === 9) { // ping -> pong
        try { socket.write(Buffer.concat([Buffer.from([0x8A, payload.length]), payload])); } catch (_) {}
      }
    }
  });
  const bye = () => dropClient(id);
  socket.on('close', bye);
  socket.on('error', bye);
}

/* ---------- HTTP ---------- */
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

    if (req.method === 'POST' && url.pathname === '/join') {
      const body = await readBody(req);
      const room = String(body.room || '').toUpperCase();
      const id = String(body.id || '');
      const hostId = rooms.get(room);
      if (!hostId || !clients.has(hostId)) return json(res, 404, { err: 'No table with that code' });
      if (!clients.has(id)) return json(res, 400, { err: 'Not connected' });
      wsSend(clients.get(hostId), { kind: 'join', from: id, name: String(body.name || 'Player').slice(0, 14) });
      return json(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url.pathname === '/send') {
      const body = await readBody(req);
      const room = String(body.room || '').toUpperCase();
      let to = String(body.to || '');
      if (to === 'host') to = rooms.get(room) || '';
      const target = clients.get(to);
      if (target) wsSend(target, { kind: 'msg', from: String(body.from || ''), payload: body.payload });
      return json(res, 200, { ok: true });
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  } catch (e) {
    try { res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end('server error'); } catch (_) {}
  }
});

server.on('upgrade', (req, socket) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname !== '/ws') { socket.destroy(); return; }
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  const room = String(url.searchParams.get('room') || '').toUpperCase();
  const id = String(url.searchParams.get('id') || '');
  const role = url.searchParams.get('role') === 'host' ? 'host' : 'guest';
  if (!room || !id) { socket.destroy(); return; }
  if (role === 'host') rooms.set(room, id);
  clients.set(id, { socket, room, role });
  attachSocket(socket, id);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log('');
    console.log(`  Port ${PORT} is already in use - the poker server is probably already running.`);
    console.log(`  Just open http://localhost:${PORT} , or close the other server window and try again.`);
    process.exit(1);
  }
  throw err;
});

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
  console.log('  Ctrl+C stops the server.');
  console.log('');
});
