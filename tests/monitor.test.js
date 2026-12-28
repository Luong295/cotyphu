const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createServer } = require('../server');
const { createMonitor, SERVER_ERROR, BLOCKED, LOGIN_FAILED } = require('../lib/monitor');

test('monitor counts the last minute, merges repeats and alerts at 10 within 5 minutes', () => {
  const monitor = createMonitor();
  const start = 1_000_000_000;
  monitor.call('A', start);
  monitor.call('A', start + 90_000);
  assert.deepEqual(monitor.report(start + 90_000).calls, [{ name: 'A', total: 2, blocked: 0, errors: 0, lastMinute: 1 }]);

  // Different paths from the same source still add up to one alert.
  for (let i = 0; i < 9; i++) monitor.fail(BLOCKED, i % 2 ? 'A' : 'B', '1.1.1.1', '', start + i);
  assert.equal(monitor.report(start + 10).alerts.length, 0);
  monitor.fail(BLOCKED, 'A', '1.1.1.1', '', start + 10);
  assert.deepEqual(monitor.report(start + 10).alerts, [{ type: BLOCKED, source: '1.1.1.1' }]);
  assert.equal(monitor.report(start + 10).events.length, 2);
  assert.equal(monitor.report(start + 6 * 60_000).alerts.length, 0);

  for (let i = 0; i < 600; i++) monitor.fail(SERVER_ERROR, 'A', `ip${i}`);
  assert.equal(monitor.report().events.length, 500);
});

test('API and game limits, admin-only stats', { timeout: 20000 }, async () => {
  const users = new Map();
  const db = {
    async findUser(username) { return users.get(username) || null; },
    async createUser(username, password_hash) {
      const saved = { id: randomUUID(), username, password_hash };
      users.set(username, saved);
      return saved;
    },
    async getHistory() { throw Object.assign(new Error('down'), { code: 'NETWORK' }); },
  };
  const { server, io } = createServer({ db, adminUsernames: ['boss'] });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (url, body, ip) => fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify(body) });
  const get = (url, ip, cookie = '') => fetch(base + url, { headers: { 'X-Forwarded-For': ip, cookie } });
  const register = async (username) => (await post('/api/auth/register', { username, password: 'test-password-1' }, '10.0.0.1')).headers.get('set-cookie').split(';')[0];
  try {
    const admin = await register('boss');
    const player = await register('player01');
    assert.equal((await get('/api/admin/stats', '10.0.0.2')).status, 401);
    assert.equal((await get('/api/admin/stats', '10.0.0.2', player)).status, 403);

    assert.equal((await get('/api/history', '10.0.0.2', player)).status, 503);
    assert.equal((await post('/api/auth/login', { username: 'boss', password: 'wrong-password' }, '10.0.0.2')).status, 401);
    for (let i = 0; i < 120; i++) assert.equal((await get(`/api/made-up-${i}`, '10.0.0.3')).status, 404);
    const blocked = await get('/api/auth/me', '10.0.0.3', player);
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    assert.equal((await get('/api/auth/me', '10.0.0.4', player)).status, 200);

    // 21 quick game actions: the last one is refused, and a new connection does not reset the limit.
    async function connect() {
      const headers = { cookie: player };
      const url = `${base}/socket.io/?EIO=4&transport=polling`;
      const { sid } = JSON.parse((await (await fetch(url, { headers })).text()).slice(1));
      const send = async (packet) => (await fetch(`${url}&sid=${sid}`, { method: 'POST', headers, body: packet })).text();
      const poll = async () => (await fetch(`${url}&sid=${sid}`, { headers })).text();
      await send('40');
      await poll();
      return { send, poll };
    }
    const action = '42["action",{"type":"roll"}]';
    const first = await connect();
    await first.send(Array(20).fill(action).join('\x1e'));
    assert.doesNotMatch(await first.poll(), /quá nhanh/);
    const second = await connect();
    await second.send(action);
    assert.match(await second.poll(), /quá nhanh/);

    const response = await get('/api/admin/stats', '10.0.0.5', admin);
    assert.equal(response.status, 200);
    const stats = await response.json();
    const row = (name) => stats.calls.find((c) => c.name === name);
    assert.deepEqual(row('GET /api/auth/me'), { name: 'GET /api/auth/me', total: 2, blocked: 1, errors: 0, lastMinute: 2 });
    assert.equal(row('GET /api/history').errors, 1);
    assert.equal(row('API không tồn tại').total, 120);
    assert.equal(row('Thao tác trong game').total, 21);
    assert.equal(row('Thao tác trong game').blocked, 1);
    assert.deepEqual(stats.ips[0], { key: '10.0.0.3', count: 120, max: 120 });
    assert.ok(stats.events.some((e) => e.type === SERVER_ERROR && e.detail === 'NETWORK' && e.source === '10.0.0.2'));
    assert.ok(stats.events.some((e) => e.type === LOGIN_FAILED && e.source === '10.0.0.2'));
    assert.doesNotMatch(JSON.stringify(stats), /password|scrypt|cotyphu_session/);
  } finally {
    await new Promise((resolve) => io.close(resolve));
  }
});
