const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createServer } = require('../server');

// The integration test uses the real Express/Socket.IO backend and an isolated mock database.
test('registration, login, authenticated game, save retry, history, logout', { timeout: 20000 }, async () => {
  const users = new Map();
  const games = new Map();
  let attempts = 0;
  const db = {
    async findUser(username) { return users.get(username) || null; },
    async createUser(username, password_hash) {
      const saved = { id: randomUUID(), username, password_hash };
      users.set(username, saved);
      return { id: saved.id, username };
    },
    async saveCompletedGame(snapshot) {
      attempts++;
      if (attempts === 1) throw new Error('Simulated transient failure');
      games.set(snapshot.game.id, structuredClone(snapshot));
    },
    async getHistory(userId, page) {
      const records = [...games.values()].flatMap((snap) => snap.players.filter((p) => p.user_id === userId).map((p) => ({ ...p, ...snap.game })));
      return { stats: { total: records.length, wins: records.filter((r) => r.result === 'win').length, losses: records.filter((r) => r.result === 'loss').length }, games: records, page, pageSize: 20, totalPages: 1 };
    },
  };
  const { server, io } = createServer({ db, retryBaseMs: 10 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (url, body, cookie) => fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  const get = (url, cookie) => fetch(base + url, { headers: cookie ? { cookie } : {} });
  try {
    assert.equal((await get('/api/history')).status, 401);
    const reg = await post('/api/auth/register', { username: 'Player01', password: 'test-password-1' });
    assert.equal(reg.status, 201);
    const { user } = await reg.json();
    assert.equal(user.username, 'player01');
    assert.equal(user.password_hash, undefined);
    const cookie = reg.headers.get('set-cookie').split(';')[0];
    assert.ok(reg.headers.get('set-cookie').includes('HttpOnly'));
    assert.notEqual(users.get('player01').password_hash, 'test-password-1');
    assert.equal((await post('/api/auth/register', { username: 'player01', password: 'test-password-2' })).status, 409);
    assert.equal((await post('/api/auth/login', { username: 'player01', password: 'wrong-password' })).status, 401);
    const validLogin = await post('/api/auth/login', { username: 'player01', password: 'test-password-1' });
    assert.equal(validLogin.status, 200);
    const loginCookie = validLogin.headers.get('set-cookie').split(';')[0];

    // Engine.IO long-polling: no additional socket.io-client dependency required.
    const open = await get('/socket.io/?EIO=4&transport=polling', loginCookie);
    assert.equal(open.status, 200);
    const sid = JSON.parse((await open.text()).slice(1)).sid;
    const endpoint = `${base}/socket.io/?EIO=4&transport=polling&sid=${encodeURIComponent(sid)}`;
    async function send(packet) {
      const response = await fetch(endpoint, { method: 'POST', headers: { cookie: loginCookie, 'Content-Type': 'text/plain;charset=UTF-8' }, body: packet });
      assert.equal(response.status, 200);
      await response.text();
    }
    async function poll() {
      const response = await fetch(endpoint, { headers: { cookie: loginCookie }, signal: AbortSignal.timeout(3000) });
      assert.equal(response.status, 200);
      return (await response.text()).split('\x1e');
    }
    async function stateUntil(predicate) {
      for (let i = 0; i < 8; i++) {
        for (const packet of await poll()) {
          if (packet === '2') await send('3');
          if (packet.startsWith('42')) {
            const [name, data] = JSON.parse(packet.slice(2));
            if (name === 'state' && predicate(data)) return data;
            if (name === 'error_msg') assert.fail(data);
          }
        }
      }
      assert.fail('Expected state was not received');
    }
    await send('40');
    assert.ok((await poll()).some((packet) => packet.startsWith('40')));
    await send('42' + JSON.stringify(['join', { room: 'ABC12', name: 'forged-name', token: 'forged-token' }]));
    const waiting = await stateUntil((s) => s.players.length === 1);
    assert.equal(waiting.players[0].name, 'player01');
    assert.equal(waiting.players[0].token, undefined);
    await send('42' + JSON.stringify(['action', { type: 'add_bot' }]));
    await stateUntil((s) => s.players.length === 2);
    await send('42' + JSON.stringify(['action', { type: 'start' }]));
    await stateUntil((s) => s.status === 'playing');
    await send('42' + JSON.stringify(['action', { type: 'surrender' }]));
    const ended = await stateUntil((s) => s.status === 'ended' && s.saveStatus === 'saved');
    assert.equal(ended.winnerId, 'p2');
    assert.equal(games.size, 1);
    assert.equal(attempts, 2);
    const saved = [...games.values()][0];
    assert.equal(saved.players.find((p) => p.user_id === user.id).result, 'loss');
    assert.equal(saved.players.find((p) => p.is_bot).user_id, null);
    const history = await get('/api/history', cookie);
    assert.equal(history.status, 200);
    assert.deepEqual((await history.json()).stats, { total: 1, wins: 0, losses: 1 });
    // Play again: the same room object must be saved as a second match.
    await send('42' + JSON.stringify(['action', { type: 'restart' }]));
    await stateUntil((s) => s.status === 'waiting');
    await send('42' + JSON.stringify(['action', { type: 'start' }]));
    await stateUntil((s) => s.status === 'playing');
    // Leaving mid-game counts as a loss and is saved too; the socket stays logged in for another room.
    await send('42' + JSON.stringify(['leave']));
    await send('42' + JSON.stringify(['join', { room: 'XYZ12' }]));
    const next = await stateUntil((s) => s.code === 'XYZ12');
    assert.equal(next.players[0].name, 'player01');
    assert.equal(games.size, 2);
    assert.deepEqual((await (await get('/api/history', cookie)).json()).stats, { total: 2, wins: 0, losses: 2 });
    // Behind the tunnel every request comes from localhost; the login limit must still be per player.
    const loginFrom = (ip) => fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: '{}' });
    for (let i = 0; i < 12; i++) assert.equal((await loginFrom('203.0.113.1')).status, 401);
    assert.equal((await loginFrom('203.0.113.1')).status, 429);
    assert.equal((await loginFrom('203.0.113.2')).status, 401);
    const other = await post('/api/auth/register', { username: 'player02', password: 'test-password-2' });
    const otherCookie = other.headers.get('set-cookie').split(';')[0];
    const otherHistory = await get(`/api/history?user_id=${user.id}`, otherCookie);
    assert.equal((await otherHistory.json()).stats.total, 0);
    assert.equal((await post('/api/auth/logout', {}, cookie)).status, 200);
    assert.equal((await get('/api/auth/me', cookie)).status, 401);
  } finally {
    await new Promise((resolve) => io.close(resolve));
  }
});
