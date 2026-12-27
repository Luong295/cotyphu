const { randomUUID } = require('node:crypto');

function buildCompletedSnapshot(g, { gameId, startedAt }, endedAt = new Date().toISOString()) {
  const winner = g.players.find((p) => p.id === g.winnerId);
  if (g.status !== 'ended' || !winner) throw new Error('Game has no confirmed winner');
  const players = g.players.map((p) => {
    const userId = p.isBot ? null : String(p.token).startsWith('user:') ? p.token.slice(5) : null;
    if (!p.isBot && !userId) throw new Error('Player has no authenticated account');
    return {
      id: randomUUID(), game_id: gameId, user_id: userId,
      display_name: p.name, is_bot: Boolean(p.isBot),
      result: p.id === winner.id ? 'win' : 'loss', final_money: Math.trunc(p.money),
    };
  });
  return { game: { id: gameId, room_code: g.code, status: 'ended', started_at: startedAt, ended_at: endedAt }, players };
}

module.exports = { buildCompletedSnapshot };
