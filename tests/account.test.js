const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const auth = require('../lib/auth');
const { createSupabaseDb } = require('../lib/supabase');
const game = require('../game');
const { buildCompletedSnapshot } = require('../lib/match-results');

test('username and password policy; scrypt hashes are salted and verified', async () => {
  assert.equal(auth.normalizeUsername('  Player_01 '), 'player_01');
  assert.equal(auth.validUsername('player_01'), true);
  assert.equal(auth.validUsername('<script>'), false);
  assert.equal(auth.validPassword('short'), false);
  const password = 'unit-test-password';
  const hash = await auth.hashPassword(password);
  const secondHash = await auth.hashPassword(password);
  assert.notEqual(hash, secondHash);
  assert.ok(!hash.includes(password));
  assert.equal(await auth.verifyPassword(password, hash), true);
  assert.equal(await auth.verifyPassword('wrong-password', hash), false);
  assert.equal(await auth.verifyPassword(password, 'invalid'), false);
});

test('session cookie is HttpOnly and password hash is not returned; logout revokes it', () => {
  const sessions = auth.createSessions();
  const req = { headers: {} };
  let cookie;
  const res = { cookie(name, value, options) { cookie = `${name}=${value}`; assert.equal(options.httpOnly, true); assert.equal(options.sameSite, 'strict'); }, clearCookie() {} };
  const user = { id: randomUUID(), username: 'player01', password_hash: 'never-return-this' };
  const loggedIn = sessions.create(req, res, user);
  assert.deepEqual(loggedIn.user, { id: user.id, username: user.username });
  assert.deepEqual(sessions.fromCookie(cookie), loggedIn.user);
  sessions.destroy({ headers: { cookie } }, res);
  assert.equal(sessions.fromCookie(cookie), null);
});

test('engine identifies winner by player id, not a duplicated display name', () => {
  const g = game.newGame('TEST');
  game.join(g, 'token1', 'same_name');
  game.join(g, 'token2', 'same_name');
  game.act(g, 'token1', 'start');
  game.act(g, 'token1', 'surrender');
  assert.equal(g.status, 'ended');
  assert.equal(g.winnerId, 'p2');
  assert.equal(g.winner, 'same_name');
  assert.equal('token' in game.publicState(g).players[0], false);
});

test('completed snapshot stores one result per human or bot, with no account id for bot', () => {
  const userId = randomUUID();
  const token = `user:${userId}`;
  const g = game.newGame('VN26');
  game.join(g, token, 'player01');
  game.addBot(g, token);
  game.act(g, token, 'start');
  const gameId = randomUUID();
  const startedAt = '2026-12-27T01:00:00.000Z';
  assert.throws(() => buildCompletedSnapshot(g, { gameId, startedAt }));
  game.act(g, token, 'surrender');
  const snapshot = buildCompletedSnapshot(g, { gameId, startedAt });
  assert.equal(snapshot.game.id, gameId);
  assert.equal(snapshot.players.length, 2);
  assert.equal(snapshot.players.find(p => !p.is_bot).user_id, userId);
  assert.equal(snapshot.players.find(p => !p.is_bot).result, 'loss');
  assert.equal(snapshot.players.find(p => p.is_bot).user_id, null);
  assert.equal(snapshot.players.find(p => p.is_bot).result, 'win');
  assert.equal(snapshot.players.some(p => 'token' in p), false);
});

test('Supabase adapter rejects client keys before any network request', () => {
  assert.throws(() => createSupabaseDb({ url: 'https://test.supabase.co', secretKey: 'sb_publishable_test' }));
  assert.throws(() => createSupabaseDb({ url: 'http://test.supabase.co', secretKey: 'sb_secret_test' }));
});

test('Data API adapter sends server key, fetches own user, saves idempotent result and counts completed games', async () => {
  const userId = randomUUID();
  const gameId = randomUUID();
  const playerId = randomUUID();
  const calls = [];
  const date = '2026-12-27T01:00:00.000Z';
  const snapshot = { game: { id: gameId, room_code: 'TEST', status: 'ended', started_at: date, ended_at: date }, players: [{ id: playerId, game_id: gameId, user_id: userId, display_name: 'player01', result: 'win', is_bot: false, final_money: 2000000 }] };
  const db = createSupabaseDb({ url: 'https://test.supabase.co', secretKey: 'sb_secret_mock_only', fetchImpl: async (url, options) => {
    const query = Object.fromEntries(url.searchParams);
    calls.push({ table: url.pathname, query, method: options.method, body: options.body && JSON.parse(options.body), headers: options.headers });
    assert.equal(options.headers.apikey, 'sb_secret_mock_only');
    assert.equal(options.headers.Authorization, undefined);
    if (url.pathname.endsWith('/users')) return Response.json([{ id: userId, username: 'player01', password_hash: 'hash' }]);
    if (options.method !== 'GET') return new Response(null, { status: 204 });
    assert.equal(query.user_id, `eq.${userId}`);
    assert.equal(query['games.status'], 'eq.ended');
    if (options.headers.Prefer === 'count=exact') {
      const count = query.result === 'eq.win' ? 1 : 0;
      return Response.json([], { headers: { 'content-range': `*/${count}` } });
    }
    return Response.json([{ game_id: gameId, result: 'win', final_money: 2000000, games: { room_code: 'TEST', started_at: date, ended_at: date, status: 'ended' } }]);
  } });
  assert.equal((await db.findUser('player01')).id, userId);
  await db.saveCompletedGame(snapshot);
  await db.saveCompletedGame(snapshot);
  const writes = calls.filter((call) => call.method !== 'GET');
  assert.equal(writes.length, 6);
  assert.equal(writes[0].body.status, 'playing');
  assert.equal(writes[0].query.on_conflict, 'id');
  assert.equal(writes[1].body[0].id, playerId);
  assert.deepEqual(writes[1].body, writes[4].body);
  assert.equal(writes[2].body.status, 'ended');
  const history = await db.getHistory(userId);
  assert.deepEqual(history.stats, { total: 1, wins: 1, losses: 0 });
  assert.equal(history.games[0].room_code, 'TEST');
});
