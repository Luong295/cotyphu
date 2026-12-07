const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const game = require('./game');

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
const server = http.createServer(app);
const io = new Server(server);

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

  socket.on('disconnect', () => {
    const { room } = socket.data;
    if (!room) return;
    setTimeout(() => {
      if (io.sockets.adapter.rooms.get(room)?.size) return;
      rooms.delete(room);
      clearTimeout(turnTimers.get(room));
      turnTimers.delete(room);
    }, EMPTY_ROOM_TTL);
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
      else game.act(g, token, type, undefined, undefined, { tile, houses });
      broadcast(room);
      armTimer(room);
    } catch (e) {
      socket.emit('error_msg', e.message);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Cờ Tỷ Phú chạy tại http://localhost:${PORT}`));
