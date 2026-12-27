const path = require('node:path');

class DatabaseError extends Error {
  constructor(status, code) {
    super(`Supabase Data API error (${status}${code ? `, ${code}` : ''})`);
    this.status = status;
    this.code = code;
  }
}

function createSupabaseDb({ url, secretKey, fetchImpl = globalThis.fetch }) {
  if (!url || !secretKey) throw new Error('Thiếu SUPABASE_URL hoặc SUPABASE_SECRET_KEY trong .env.');
  const project = new URL(url);
  if (project.protocol !== 'https:' || project.username || project.password) {
    throw new Error('SUPABASE_URL phải là HTTPS Project URL.');
  }
  if (secretKey.startsWith('sb_publishable_')) throw new Error('Hãy dùng secret key của backend, không dùng publishable key.');
  const base = new URL('/rest/v1/', project);
  const legacy = secretKey.split('.').length === 3;
  if (legacy) {
    try {
      const payload = JSON.parse(Buffer.from(secretKey.split('.')[1], 'base64url').toString('utf8'));
      if (payload.role !== 'service_role') throw new Error('Invalid role');
    } catch { throw new Error('Khóa JWT cũ phải có role service_role.'); }
  } else if (!secretKey.startsWith('sb_secret_')) {
    throw new Error('SUPABASE_SECRET_KEY phải là secret key (sb_secret_...) hoặc service_role cũ.');
  }
  const headers = { apikey: secretKey, Accept: 'application/json' };
  if (legacy) headers.Authorization = `Bearer ${secretKey}`;

  async function request(table, { method = 'GET', params = {}, body, prefer } = {}) {
    const endpoint = new URL(table, base);
    endpoint.search = new URLSearchParams(params).toString();
    const options = { method, headers: { ...headers }, signal: AbortSignal.timeout(10000) };
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    if (prefer) options.headers.Prefer = prefer;
    let response;
    try {
      response = await fetchImpl(endpoint, options);
    } catch {
      throw new DatabaseError(503, 'NETWORK');
    }
    const raw = await response.text();
    let data = null;
    if (raw) {
      try { data = JSON.parse(raw); } catch { /* unexpected response */ }
    }
    if (!response.ok) throw new DatabaseError(response.status, data?.code);
    return { data, contentRange: response.headers.get('content-range') };
  }

  async function countResults(userId, result) {
    const { contentRange } = await request('game_players', {
      params: {
        select: 'id,games!inner(status)', user_id: `eq.${userId}`, result: `eq.${result}`,
        'games.status': 'eq.ended', limit: '1',
      },
      prefer: 'count=exact',
    });
    const total = contentRange?.split('/').pop();
    if (!total || !/^\d+$/.test(total)) throw new DatabaseError(502, 'COUNT_MISSING');
    return Number(total);
  }

  return {
    async createUser(username, passwordHash) {
      const { data } = await request('users', {
        method: 'POST', params: { select: 'id,username' },
        body: { username, password_hash: passwordHash }, prefer: 'return=representation',
      });
      if (!data?.[0]) throw new DatabaseError(502, 'USER_MISSING');
      return data[0];
    },
    async findUser(username) {
      const { data } = await request('users', {
        params: { select: 'id,username,password_hash', username: `eq.${username}`, limit: '1' },
      });
      return data?.[0] || null;
    },
    async saveCompletedGame(snapshot) {
      // Use stable UUIDs so a retry after a network interruption cannot duplicate a game.
      // An incomplete write stays non-ended and is hidden from history and statistics.
      await request('games', {
        method: 'POST', params: { on_conflict: 'id' },
        body: { ...snapshot.game, status: 'playing', ended_at: null },
        prefer: 'resolution=ignore-duplicates,return=minimal',
      });
      await request('game_players', {
        method: 'POST', params: { on_conflict: 'id' }, body: snapshot.players,
        prefer: 'resolution=merge-duplicates,return=minimal',
      });
      await request('games', {
        method: 'PATCH', params: { id: `eq.${snapshot.game.id}` },
        body: { status: 'ended', ended_at: snapshot.game.ended_at }, prefer: 'return=minimal',
      });
    },
    async getHistory(userId, page = 1, pageSize = 20) {
      const [wins, losses, history] = await Promise.all([
        countResults(userId, 'win'), countResults(userId, 'loss'),
        request('game_players', {
          params: {
            select: 'game_id,result,final_money,games!inner(room_code,started_at,ended_at,status)',
            user_id: `eq.${userId}`, result: 'in.(win,loss)', 'games.status': 'eq.ended',
            order: 'games(ended_at).desc,id.desc', limit: String(pageSize),
            offset: String((page - 1) * pageSize),
          },
        }),
      ]);
      const total = wins + losses;
      const games = (history.data || []).map((row) => ({
        id: row.game_id, room_code: row.games.room_code, result: row.result,
        final_money: row.final_money, started_at: row.games.started_at, ended_at: row.games.ended_at,
      }));
      return { stats: { total, wins, losses }, games, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
    },
    async checkSchema() {
      // Only select column names with zero rows; never print account data or credentials.
      await Promise.all([
        request('users', { params: { select: 'id,username,password_hash,created_at', limit: '0' } }),
        request('games', { params: { select: 'id,room_code,status,started_at,ended_at', limit: '0' } }),
        request('game_players', { params: { select: 'id,game_id,user_id,display_name,is_bot,result,final_money', limit: '0' } }),
      ]);
    },
  };
}

function databaseFromEnv() {
  // Node 20.12+ supports loading .env without additional dependencies.
  try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return createSupabaseDb({ url: process.env.SUPABASE_URL, secretKey: process.env.SUPABASE_SECRET_KEY });
}

module.exports = { createSupabaseDb, databaseFromEnv, DatabaseError };
