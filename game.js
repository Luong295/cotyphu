// Game rules. Pure functions on a plain state object so they can be tested without a server.
const BOARD = require('./public/board.json');

const START_MONEY = 1500, SALARY = 200, MAX_PLAYERS = 6;
const TURN_MS = 10000; // after rolling, the turn ends by itself this long later
// Building level per tile: 0-3 houses, 4 = hotel (built after 3 houses).
const HOTEL = 4, JAIL_TURNS = 3, BAIL = 50, HOUSE_REPAIR = 25, HOTEL_REPAIR = 100;
const JAIL = BOARD.findIndex((t) => t.type === 'jail');
const buildCost = (t, level) => (level >= 3 ? t.price : Math.floor(t.price / 2));
const rentOf = (t, level) => t.rent * (level >= HOTEL ? 6 : 1 + level);
const COLORS = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#42d4f4'];
// Keep in sync with public/ui.js and the PHP version's Game.php.
const ICONS = ['🐉', '🐯', '🐼', '🦄', '🐃', '🛵', '🚀', '⛵', '🌸', '⚽', '🎸', '🍜'];
const CHANCE = [
  { text: 'Trúng xổ số', money: 150 },
  { text: 'Nộp phạt giao thông', money: -50 },
  { text: 'Được thưởng cuối năm', money: 100 },
  { text: 'Sửa chữa nhà cửa', money: -120 },
  { text: 'Đi thẳng về ô Bắt đầu', toStart: true },
  { text: 'Nhận học bổng', money: 50 },
  { text: 'Bị móc túi ở chợ', money: -80 },
  { text: 'Sinh nhật: mỗi người tặng bạn 20$', each: 20 },
  { text: 'Mời cả bàn đi ăn: trả mỗi người 20$', each: -20 },
  { text: 'Bị bắt vì đua xe trái phép, vào tù!', toJail: true },
  { text: `Phí bảo trì: ${HOUSE_REPAIR}$ mỗi nhà, ${HOTEL_REPAIR}$ mỗi khách sạn`, repairs: true },
];

function newGame(code) {
  return { code, status: 'waiting', players: [], owners: Array(BOARD.length).fill(null),
    houses: Array(BOARD.length).fill(0), turn: 0, phase: 'roll', dice: null, rolls: 0,
    built: false, log: [], logN: 0, winner: null };
}

// State sent to clients: player tokens are secrets and never leave the server.
// endsIn: ms left before the auto end of turn, relative to now, so client clock skew doesn't matter.
function publicState(g, now = Date.now()) {
  return { ...g, endsIn: g.deadline ? Math.max(0, g.deadline - now) : null,
    players: g.players.map(({ token, ...p }) => p) };
}

// Ends the turn if the time after the roll ran out. Returns true if it did.
function tick(g, now = Date.now()) {
  if (g.status !== 'playing' || g.phase !== 'act' || !g.deadline || now < g.deadline) return false;
  log(g, `⏰ Hết giờ, tự kết thúc lượt của ${g.players[g.turn].name}`);
  nextTurn(g);
  return true;
}

function log(g, msg) {
  g.log.push(msg);
  g.logN++; // total ever logged: clients pop up only the messages they haven't seen
  if (g.log.length > 30) g.log.shift();
}

function join(g, token, name, icon) {
  const existing = g.players.find((p) => p.token === token);
  if (existing) return existing; // reconnect
  name = String(name ?? '').trim();
  if (!name || name.length > 20) throw new Error('Tên phải từ 1–20 ký tự');
  if (g.status !== 'waiting') throw new Error('Ván đã bắt đầu, không thể vào thêm');
  if (g.players.length >= MAX_PLAYERS) throw new Error('Phòng đã đủ 6 người');
  const p = { id: 'p' + (g.players.length + 1), token, name, money: START_MONEY, pos: 0, alive: true, jail: 0,
    color: COLORS[g.players.length], icon: ICONS.includes(icon) ? icon : ICONS[g.players.length] };
  g.players.push(p);
  log(g, `${name} vào phòng`);
  return p;
}

// dice: optional [d1, d2] override for tests; rand: optional () => [0,1) for chance cards.
function act(g, token, type, dice, rand = Math.random) {
  const p = g.players.find((x) => x.token === token);
  if (!p) throw new Error('Bạn chưa vào phòng này');

  if (type === 'start') {
    if (g.status !== 'waiting') throw new Error('Ván đã bắt đầu');
    if (g.players[0] !== p) throw new Error('Chỉ chủ phòng được bắt đầu');
    if (g.players.length < 2) throw new Error('Cần ít nhất 2 người chơi');
    g.status = 'playing';
    log(g, 'Ván đấu bắt đầu!');
    return;
  }
  if (g.status !== 'playing') throw new Error('Ván chưa bắt đầu hoặc đã kết thúc');
  if (type === 'surrender') {
    if (!p.alive) throw new Error('Bạn đã bị loại');
    log(g, `${p.name} đầu hàng`);
    eliminate(g, p);
    return;
  }
  if (g.players[g.turn] !== p) throw new Error('Chưa đến lượt bạn');

  if (type === 'roll') {
    if (g.phase !== 'roll') throw new Error('Bạn đã gieo xúc xắc rồi');
    g.dice = dice ?? [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
    g.rolls++; // lets clients tell a new roll from a repeat of the same numbers
    g.phase = 'act';
    g.built = false;
    g.deadline = Date.now() + TURN_MS;
    if (p.jail && !inJailRoll(g, p)) { g.lastMove = null; return; } // stays in jail: no walk
    g.lastMove = { id: p.id, from: p.pos }; // clients animate the token from here, tile by tile
    const to = p.pos + g.dice[0] + g.dice[1];
    if (to >= BOARD.length) { p.money += SALARY; log(g, `${p.name} qua ô Bắt đầu, nhận ${SALARY}$`); }
    p.pos = to % BOARD.length;
    landOn(g, p, rand);
    return;
  }
  if (g.phase !== 'act') throw new Error('Hãy gieo xúc xắc trước');
  if (type === 'buy') {
    const t = BOARD[p.pos];
    if (t.type !== 'city' || g.owners[p.pos]) throw new Error('Không thể mua ô này');
    if (p.money < t.price) throw new Error('Không đủ tiền');
    p.money -= t.price;
    g.owners[p.pos] = p.id;
    g.built = true; // no house on the same turn the land is bought
    log(g, `${p.name} mua ${t.name} giá ${t.price}$`);
    return;
  }
  if (type === 'build') {
    const t = BOARD[p.pos], level = g.houses[p.pos];
    if (t.type !== 'city' || g.owners[p.pos] !== p.id) throw new Error('Chỉ xây nhà trên đất của bạn');
    if (g.built) throw new Error('Mỗi lượt chỉ xây được 1 lần');
    if (level >= HOTEL) throw new Error('Ô này đã có khách sạn');
    const cost = buildCost(t, level);
    if (p.money < cost) throw new Error('Không đủ tiền');
    p.money -= cost;
    g.houses[p.pos]++;
    g.built = true;
    const what = level + 1 === HOTEL ? '🏨 khách sạn' : `🏠 nhà thứ ${level + 1}`;
    log(g, `${p.name} xây ${what} ở ${t.name} (-${cost}$), tiền thuê thành ${rentOf(t, level + 1)}$`);
    return;
  }
  if (type === 'end') return nextTurn(g);
  throw new Error('Hành động không hợp lệ');
}

function landOn(g, p, rand) {
  const t = BOARD[p.pos];
  log(g, `${p.name} gieo ${g.dice[0]}+${g.dice[1]}, đến ${t.name}`);
  if (t.type === 'city') {
    const owner = g.players.find((x) => x.id === g.owners[p.pos]);
    if (owner && owner !== p) {
      const rent = rentOf(t, g.houses[p.pos]);
      owner.money += Math.min(rent, Math.max(p.money, 0)); // owner only gets what the payer has
      p.money -= rent;
      log(g, `${p.name} trả ${rent}$ tiền thuê cho ${owner.name}`);
    }
  } else if (t.type === 'gotojail') {
    p.pos = JAIL;
    p.jail = JAIL_TURNS;
    log(g, `🚓 ${p.name} bị đưa vào tù!`);
  } else if (t.type === 'tax') {
    p.money -= t.amount;
    log(g, `${p.name} nộp thuế ${t.amount}$`);
  } else if (t.type === 'chance') {
    const c = CHANCE[Math.floor(rand() * CHANCE.length)];
    let delta = c.money || 0;
    if (c.toStart) { p.pos = 0; delta = SALARY; }
    if (c.toJail) { p.pos = JAIL; p.jail = JAIL_TURNS; }
    if (c.each) for (const o of g.players) if (o.alive && o !== p) { o.money -= c.each; delta += c.each; }
    if (c.repairs) delta = -g.owners.reduce((sum, o, i) => sum + (o !== p.id ? 0
      : g.houses[i] >= HOTEL ? HOTEL_REPAIR : g.houses[i] * HOUSE_REPAIR), 0);
    p.money += delta;
    g.card = { n: (g.card?.n ?? 0) + 1, id: p.id, text: c.text, delta }; // n: clients flip a new card only once
    log(g, `🎁 Cơ hội: ${c.text}${delta ? ` (${delta > 0 ? '+' : ''}${delta}$)` : ''}`);
    // a birthday gift can bankrupt the other players too
    for (const o of g.players) if (o !== p && o.alive && o.money < 0 && g.status === 'playing') {
      log(g, `${o.name} phá sản!`); eliminate(g, o);
    }
  }
  if (p.money < 0 && p.alive && g.status === 'playing') { log(g, `${p.name} phá sản!`); eliminate(g, p); }
}

function eliminate(g, p) {
  const wasTurn = g.players[g.turn] === p;
  p.alive = false;
  g.houses = g.houses.map((h, i) => (g.owners[i] === p.id ? 0 : h));
  g.owners = g.owners.map((o) => (o === p.id ? null : o));
  const alive = g.players.filter((x) => x.alive);
  if (alive.length === 1) {
    g.status = 'ended';
    g.winner = alive[0].name;
    log(g, `🏆 ${alive[0].name} chiến thắng!`);
  } else if (wasTurn) nextTurn(g);
}

// A jailed player's roll: doubles frees them, the last try costs bail. Returns true if they move this turn.
function inJailRoll(g, p) {
  const [a, b] = g.dice;
  if (a === b) { p.jail = 0; log(g, `🔓 ${p.name} gieo được đôi ${a}+${b}, ra tù!`); return true; }
  if (--p.jail > 0) { log(g, `🔒 ${p.name} gieo ${a}+${b}, vẫn ở trong tù (còn ${p.jail} lượt)`); return false; }
  p.money -= BAIL;
  log(g, `🔓 ${p.name} nộp ${BAIL}$ tiền bảo lãnh, ra tù`);
  if (p.money < 0) { log(g, `${p.name} phá sản!`); eliminate(g, p); return false; }
  return true;
}

function nextTurn(g) {
  do g.turn = (g.turn + 1) % g.players.length; while (!g.players[g.turn].alive);
  g.phase = 'roll';
  g.deadline = null;
}

module.exports = { BOARD, newGame, publicState, join, act, tick };
