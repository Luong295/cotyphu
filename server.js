const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const express = require('express');
const { Server } = require('socket.io');
const game = require('./game');
const { databaseFromEnv } = require('./lib/supabase');
const { buildCompletedSnapshot } = require('./lib/match-results');
const {
  normalizeUsername, validUsername, validPassword, hashPassword, verifyPassword,
  sessionIdFromCookie, createSessions, createRateLimiter,
} = require('./lib/auth');

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return ['http:', 'https:'].includes(parsed.protocol) && parsed.host === req.headers.host;
  } catch { return false; }
}

function createServer({ db, secureCookies = false, emptyRoomTtl = 10 * 60 * 1000, retryBaseMs = 2000 }) {
  if (!db) throw new Error('Missing database adapter');
  const app = express();
  app.disable('x-powered-by');
  // The Cloudflare tunnel connects from localhost; use the real player IP so the login limit is per player.
  app.set('trust proxy', 'loopback');
  const server = http.createServer(app);
  const io = new Server(server, {
    allowRequest: (req, callback) => callback(null, sameOrigin(req)),
    // Pings every 10s keep idle tunnels (Pinggy/Cloudflare/localhost.run) from closing the socket.
    pingInterval: 10_000,
    pingTimeout: 20_000,
  });
  const sessions = createSessions({ secure: secureCookies });
  const authLimiter = createRateLimiter();

  app.use('/api', express.json({ limit: '8kb' }));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method === 'POST' && (!sameOrigin(req) || !req.is('application/json'))) {
      return res.status(403).json({ error: 'Yêu cầu không hợp lệ.' });
    }
    next();
  });

  const currentUser = (req) => sessions.fromCookie(req.headers.cookie);
  function requireUser(req, res, next) {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: 'Vui lòng đăng nhập.' });
    req.user = user;
    next();
  }

  function disconnectSession(id) {
    if (id) io.in(`session:${id}`).disconnectSockets(true);
  }

  app.post('/api/auth/register', authLimiter, async (req, res) => {
    const { username: rawUsername, password } = req.body || {};
    const username = normalizeUsername(rawUsername);
    if (!validUsername(username)) {
      return res.status(400).json({ error: 'Tên đăng nhập từ 3–20 ký tự, chỉ gồm chữ a-z, số và dấu gạch dưới.' });
    }
    if (!validPassword(password)) return res.status(400).json({ error: 'Mật khẩu phải từ 8–128 ký tự.' });
    try {
      const existing = await db.findUser(username);
      if (existing) return res.status(409).json({ error: 'Tên đăng nhập đã được sử dụng.' });
      const passwordHash = await hashPassword(password);
      const user = await db.createUser(username, passwordHash);
      const session = sessions.create(req, res, user);
      disconnectSession(session.oldId);
      res.status(201).json({ user: session.user });
    } catch (error) {
      if (error?.code === '23505' || error?.status === 409) {
        return res.status(409).json({ error: 'Tên đăng nhập đã được sử dụng.' });
      }
      console.warn('Register failed:', error?.code || error?.name);
      res.status(503).json({ error: 'Chưa thể đăng ký. Hãy kiểm tra kết nối Supabase.' });
    }
  });

  app.post('/api/auth/login', authLimiter, async (req, res) => {
    const { username: rawUsername, password } = req.body || {};
    const username = normalizeUsername(rawUsername);
    if (!validUsername(username) || !validPassword(password)) {
      return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không đúng.' });
    }
    try {
      const user = await db.findUser(username);
      const correct = await verifyPassword(password, user?.password_hash);
      if (!user || !correct) return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không đúng.' });
      const session = sessions.create(req, res, user);
      disconnectSession(session.oldId);
      res.json({ user: session.user });
    } catch (error) {
      console.warn('Login failed:', error?.code || error?.name);
      res.status(503).json({ error: 'Chưa thể đăng nhập. Hãy kiểm tra kết nối Supabase.' });
    }
  });

  app.get('/api/auth/me', requireUser, (req, res) => res.json({ user: req.user }));
  app.post('/api/auth/logout', (req, res) => {
    disconnectSession(sessions.destroy(req, res));
    res.json({ ok: true });
  });

  app.get('/api/history', requireUser, async (req, res) => {
    const page = Number(req.query.page || 1);
    if (!Number.isInteger(page) || page < 1 || page > 100000) {
      return res.status(400).json({ error: 'Trang không hợp lệ.' });
    }
    try {
      // The ID comes from the authenticated session, never from a client-supplied user_id.
      res.json(await db.getHistory(req.user.id, page));
    } catch (error) {
      console.warn('History failed:', error?.code || error?.name);
      res.status(503).json({ error: 'Không thể tải lịch sử lúc này.' });
    }
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Không tìm thấy đường dẫn.' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof SyntaxError || error?.type === 'entity.too.large') {
      return res.status(400).json({ error: 'Dữ liệu yêu cầu không hợp lệ.' });
    }
    return res.status(500).json({ error: 'Máy chủ gặp lỗi.' });
  });
  app.use(express.static(path.join(__dirname, 'public')));

  // A running room remains in memory; only completed results are written to Supabase.
  const rooms = new Map();
  const metadata = new WeakMap();
  const turnTimers = new Map();
  const cleanupTimers = new Map();
  const retryTimers = new Set();
  let closed = false;
  const ROOM_RE = /^[A-Z0-9]{4,6}$/;
  const userToken = (id) => `user:${id}`;

  function broadcast(code) {
    const g = rooms.get(code);
    if (!g) return;
    const visibleState = game.publicState(g);
    if (g.status === 'ended') visibleState.saveStatus = metadata.get(g)?.saveStatus || 'saving';
    io.to(code).emit('state', visibleState);
  }

  function persistIfEnded(code, g) {
    if (g.status !== 'ended') return;
    let meta = metadata.get(g);
    if (!meta) {
      meta = { gameId: randomUUID(), startedAt: new Date().toISOString() };
      metadata.set(g, meta);
    }
    if (meta.snapshot) return;
    // The engine supplies the actual winner slot, so duplicate display names cannot misclassify a result.
    try {
      meta.snapshot = buildCompletedSnapshot(g, meta);
    } catch {
      meta.saveStatus = 'error';
      console.error('Ended game missing confirmed winner or account ID');
      return;
    }
    meta.saveStatus = 'saving';
    meta.attempts = 0;
    // Capture the snapshot, not the mutable live state. The retry continues even if the room expires.
    async function attempt() {
      if (closed) return;
      meta.attempts++;
      try {
        await db.saveCompletedGame(meta.snapshot);
        meta.saveStatus = 'saved';
      } catch (error) {
        console.warn('Match history write failed:', error?.code || error?.name);
        meta.saveStatus = 'retrying';
        if (!closed) {
          const delay = Math.min(60000, retryBaseMs * 2 ** Math.min(meta.attempts - 1, 8));
          const timer = setTimeout(() => { retryTimers.delete(timer); void attempt(); }, delay);
          timer.unref();
          retryTimers.add(timer);
        }
      }
      if (rooms.get(code) === g) broadcast(code);
    }
    void attempt();
  }

  function armTimer(code) {
    clearTimeout(turnTimers.get(code));
    const g = rooms.get(code);
    const at = g ? game.nextTickAt(g) : Infinity;
    if (at === Infinity) return turnTimers.delete(code);
    const timer = setTimeout(() => {
      const active = rooms.get(code);
      if (active === g && game.tick(active)) {
        persistIfEnded(code, active);
        broadcast(code);
        armTimer(code);
      }
    }, Math.max(0, at - Date.now()) + 50);
    timer.unref();
    turnTimers.set(code, timer);
  }

  function scheduleCleanup(code, g) {
    clearTimeout(cleanupTimers.get(code));
    const timer = setTimeout(() => {
      if (rooms.get(code) !== g || io.sockets.adapter.rooms.get(code)?.size) return;
      rooms.delete(code);
      clearTimeout(turnTimers.get(code));
      turnTimers.delete(code);
      cleanupTimers.delete(code);
    }, emptyRoomTtl);
    timer.unref();
    cleanupTimers.set(code, timer);
  }

  // Socket connections authenticate using only the backend-issued HttpOnly session cookie.
  io.use((socket, next) => {
    const id = sessionIdFromCookie(socket.handshake.headers.cookie);
    const user = sessions.get(id);
    if (!user) return next(new Error('Vui lòng đăng nhập.'));
    socket.data.sessionId = id;
    socket.data.user = user;
    next();
  });

  io.on('connection', (socket) => {
    socket.join(`session:${socket.data.sessionId}`);
    function checkSession() {
      if (sessions.get(socket.data.sessionId)) return true;
      socket.emit('error_msg', 'Phiên đã hết hạn, vui lòng đăng nhập lại.');
      socket.disconnect(true);
      return false;
    }

    socket.on('join', (msg) => {
      if (!checkSession()) return;
      const { icon } = msg || {};
      const room = String(msg?.room ?? '').toUpperCase();
      try {
        if (!ROOM_RE.test(room)) throw new Error('Mã phòng phải gồm 4–6 chữ hoặc số');
        if (socket.data.room && socket.data.room !== room) throw new Error('Vui lòng rời phòng hiện tại trước.');
        if (!rooms.has(room)) rooms.set(room, game.newGame(room));
        const user = socket.data.user;
        const token = userToken(user.id);
        // Ignore any client-provided token, name or user ID.
        const p = game.join(rooms.get(room), token, user.username, icon);
        socket.data.room = room;
        socket.data.token = token;
        clearTimeout(cleanupTimers.get(room));
        cleanupTimers.delete(room);
        socket.join(room);
        socket.emit('joined', { id: p.id });
        broadcast(room);
      } catch (e) {
        if (rooms.get(room)?.players.length === 0) rooms.delete(room);
        socket.emit('error_msg', e.message);
      }
    });

    socket.on('disconnect', () => {
      const { room } = socket.data;
      if (!room) return;
      const g = rooms.get(room);
      if (g && !io.sockets.adapter.rooms.get(room)?.size) scheduleCleanup(room, g);
    });

    socket.on('leave', () => {
      const { room, token } = socket.data;
      if (!room) return;
      socket.leave(room);
      // Keep sessionId and user: the same socket may join another room.
      delete socket.data.room;
      delete socket.data.token;
      const g = rooms.get(room);
      if (!g) return;
      game.leave(g, token);
      persistIfEnded(room, g);
      broadcast(room);
      armTimer(room);
      if (!io.sockets.adapter.rooms.get(room)?.size) scheduleCleanup(room, g);
    });

    socket.on('action', (msg) => {
      if (!checkSession()) return;
      const { type, tile, houses } = msg || {};
      const { room, token } = socket.data;
      if (!room) return socket.emit('error_msg', 'Bạn chưa vào phòng');
      const g = rooms.get(room);
      if (!g) return socket.emit('error_msg', 'Phòng không tồn tại');
      try {
        if (type === 'add_bot') game.addBot(g, token);
        else if (type === 'remove_bot') game.removeBot(g, token);
        else if (type === 'restart') {
          game.restart(g, token);
          metadata.delete(g); // the replay is a new match with its own ID and result
        } else game.act(g, token, type, undefined, undefined, { tile, houses });
        if (type === 'start' && !metadata.has(g)) {
          metadata.set(g, { gameId: randomUUID(), startedAt: new Date().toISOString() });
        }
        persistIfEnded(room, g);
        broadcast(room);
        armTimer(room);
      } catch (e) {
        socket.emit('error_msg', e.message);
      }
    });
  });

  const pruneTimer = setInterval(() => sessions.prune(), 60 * 60 * 1000);
  pruneTimer.unref();
  server.on('close', () => {
    closed = true;
    clearInterval(pruneTimer);
    for (const timer of [...turnTimers.values(), ...cleanupTimers.values(), ...retryTimers]) clearTimeout(timer);
  });
  return { app, server, io };
}

// Cloudflare quick tunnel: public link for multiplayer over the Internet, no account needed.
async function startTunnel(port) {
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

if (require.main === module) {
  try {
    const db = databaseFromEnv();
    const { server } = createServer({
      db,
      secureCookies: process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production',
      emptyRoomTtl: Number(process.env.ROOM_TTL_MS) || 10 * 60 * 1000,
    });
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
  } catch (error) {
    console.error('Không thể khởi động:', error.message);
    console.error('Sao chép .env.example thành .env rồi điền Project URL và secret key Supabase.');
    process.exitCode = 1;
  }
}

module.exports = { createServer, databaseFromEnv };
