const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const game = require('./game');

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
const server = http.createServer(app);
// Pings every 10s keep idle tunnels (Pinggy/Cloudflare/localhost.run) from closing the socket.
const io = new Server(server, { pingInterval: 10_000, pingTimeout: 20_000 });

// shortcut: rooms live in memory and are lost on restart; move to a DB if games must survive restarts.
const rooms = new Map();
// A room is freed once nobody has been connected to it for this long (a page reload reconnects within seconds).
const EMPTY_ROOM_TTL = Number(process.env.ROOM_TTL_MS) || 10 * 60 * 1000;
const ROOM_RE = /^[A-Z0-9]{4,6}$/, TOKEN_RE = /^[a-f0-9]{32}$/;

const broadcast = (code) => io.to(code).emit('state', game.publicState(rooms.get(code)));

// One pending auto end-of-turn per room, re-armed after every action.
const turnTimers = new Map();
function armTimer(code) {
  clearTimeout(turnTimers.get(code));
  const g = rooms.get(code);
  const at = g ? game.nextTickAt(g) : Infinity;
  if (at === Infinity) return turnTimers.delete(code);
  turnTimers.set(code, setTimeout(() => {
    const g2 = rooms.get(code);
    if (g2 && game.tick(g2)) { broadcast(code); armTimer(code); }
  }, Math.max(0, at - Date.now()) + 50));
}

io.on('connection', (socket) => {
  // `msg || {}`: a default param only covers undefined, and a null payload would throw and crash the server.
  socket.on('join', (msg) => {
    let { room, name, token, icon } = msg || {};
    try {
      room = String(room ?? '').toUpperCase();
      if (!ROOM_RE.test(room)) throw new Error('Mã phòng phải gồm 4–6 chữ hoặc số');
      if (!TOKEN_RE.test(String(token))) throw new Error('Phiên không hợp lệ, hãy tải lại trang');
      if (!rooms.has(room)) rooms.set(room, game.newGame(room));
      const p = game.join(rooms.get(room), token, name, icon);
      socket.data = { room, token };
      socket.join(room);
      socket.emit('joined', { id: p.id });
      broadcast(room);
    } catch (e) {
      if (rooms.get(room)?.players.length === 0) rooms.delete(room); // failed first join: don't keep an empty room
      socket.emit('error_msg', e.message);
    }
  });

  socket.on('disconnect', () => scheduleCleanup(socket.data.room));

  socket.on('leave', () => {
    const { room, token } = socket.data;
    if (!room) return;
    socket.leave(room);
    socket.data = {};
    const g = rooms.get(room);
    if (g) {
      game.leave(g, token);
      broadcast(room);
      armTimer(room);
    }
    scheduleCleanup(room);
  });

  socket.on('action', (msg) => {
    const { type, tile, houses } = msg || {};
    const { room, token } = socket.data;
    if (!room) return socket.emit('error_msg', 'Bạn chưa vào phòng');
    const g = rooms.get(room);
    if (!g) return socket.emit('error_msg', 'Phòng không tồn tại');
    try {
      if (type === 'add_bot') game.addBot(g, token);
      else if (type === 'remove_bot') game.removeBot(g, token);
      else if (type === 'restart') game.restart(g, token);
      else game.act(g, token, type, undefined, undefined, { tile, houses });
      broadcast(room);
      armTimer(room);
    } catch (e) {
      socket.emit('error_msg', e.message);
    }
  });
});

function scheduleCleanup(room) {
  if (!room) return;
  setTimeout(() => {
    if (io.sockets.adapter.rooms.get(room)?.size) return;
    rooms.delete(room);
    clearTimeout(turnTimers.get(room));
    turnTimers.delete(room);
  }, EMPTY_ROOM_TTL);
}

// If the port is taken (e.g. an old server still running), try the next few instead of crashing.
let port = Number(process.env.PORT) || 3000, retries = 10;
server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE' || retries-- <= 0) throw e;
  console.warn(`Cổng ${port} đang bận, thử cổng ${port + 1}...`);
  server.listen(++port);
});
server.listen(port, () => {
  const lan = Object.values(os.networkInterfaces()).flat()
    .filter((a) => a.family === 'IPv4' && !a.internal)
    .map((a) => `http://${a.address}:${port}`);
  console.log(`Cờ Tỷ Phú chạy tại http://localhost:${port}`);
  if (lan.length) console.log(`Cùng mạng LAN: ${lan.join('  ')}`);
  if (process.env.NO_TUNNEL) return;
  startTunnel(port).catch((e) => console.warn(`Không mở được Cloudflare tunnel: ${e.message}`));
});

// Cloudflare quick tunnel: public link for multiplayer over the Internet, no account needed.
async function startTunnel(port) {
  const fs = require('fs');
  const { bin, install, Tunnel } = require('cloudflared');
  if (!fs.existsSync(bin)) {
    console.log('Đang tải cloudflared (chỉ lần đầu)...');
    await install(bin);
  }
  const t = Tunnel.quick(`http://localhost:${port}`);
  t.once('url', (url) => console.log(`Chơi qua Internet: ${url}`));
  t.on('error', (e) => console.warn(`Cloudflare tunnel lỗi: ${e.message}`));
  process.on('exit', () => t.stop());
}
