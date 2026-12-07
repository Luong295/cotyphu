// Game rules. Pure functions on a plain state object so they can be tested without a server.
const BOARD = require('./public/board.json');

const START_MONEY = 1500, SALARY = 200, MAX_PLAYERS = 6;
const TURN_MS = 10000, OFFER_MS = 10000; // after rolling, the turn ends by itself this long later
// Building level per tile: 0-3 houses, 4 = hotel (built after 3 houses).
const HOTEL = 4, JAIL_TURNS = 3, BAIL = 50, HOUSE_REPAIR = 25, HOTEL_REPAIR = 100;
const JAIL = BOARD.findIndex((t) => t.type === 'jail');
const buildCost = (t, level) => (level >= 3 ? t.price : Math.floor(t.price / 2));
const rentOf = (t, level) => t.rent * (level >= HOTEL ? 6 : 1 + level);
// Money put into a tile (land + every building): selling to the bank gives half, buying it out from a rival costs 1.5x.
const invested = (t, level) => { let s = t.price; for (let l = 0; l < level; l++) s += buildCost(t, l); return s; };
const sellValue = (t, level) => Math.floor(invested(t, level) / 2);
const buyoutPrice = (t, level) => Math.floor(invested(t, level) * 1.5);
// Region groups: owning every city of a group doubles their rent.
const GROUPS = {};
BOARD.forEach((t, i) => { if (t.group) (GROUPS[t.group] ??= []).push(i); });
const fullGroup = (g, i) => !!g.owners[i] && !!BOARD[i].group && GROUPS[BOARD[i].group].every((j) => g.owners[j] === g.owners[i]);
const rentAt = (g, i) => rentOf(BOARD[i], g.houses[i]) * (fullGroup(g, i) ? 2 : 1);
// Power and water plants: rent = dice total x4, or x10 when the owner has both. No houses, no buyout.
const UTILITY_X = [4, 10];
const owns = (g, owner, type) => BOARD.filter((t, i) => t.type === type && g.owners[i] === owner).length;
const utilityRate = (g, owner) => UTILITY_X[owns(g, owner, 'utility') - 1];
// Bus stations: rent 25 / 50 / 100 / 200 for 1-4 stations owned. No houses, no buyout.
const stationRent = (g, owner) => 25 * 2 ** (owns(g, owner, 'station') - 1);
const OWNABLE = ['city', 'utility', 'station'];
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
// Khí vận: mostly money, plus a free-from-jail pass the player keeps until it is used.
const CHEST = [
  { text: 'Được hoàn thuế thu nhập', money: 100 },
  { text: 'Đóng viện phí', money: -100 },
  { text: 'Nhận tiền thừa kế', money: 150 },
  { text: 'Đóng học phí', money: -50 },
  { text: 'Lãi tiết kiệm ngân hàng', money: 50 },
  { text: 'Đóng phí bảo hiểm', money: -60 },
  { text: 'Quỹ từ thiện: mỗi người góp cho bạn 10$', each: 10 },
  { text: 'Thẻ miễn tù: lần sau vào tù được ra ngay', pass: true },
  { text: 'Trúng giải cuộc thi ẩm thực', money: 30 },
  { text: 'Bị phạt vi phạm vệ sinh', money: -40 },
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
    offerIn: g.offer ? Math.max(0, g.offer.until - now) : null,
    players: g.players.map(({ token, ...p }) => p) };
}

// When the server should next call tick: the buyout offer expiry or the auto end of turn.
const nextTickAt = (g) => Math.min(g.offer?.until ?? Infinity, g.deadline ?? Infinity);

// Expires an unanswered buyout offer, or ends the turn if the time after the roll ran out. Returns true if it did.
function tick(g, now = Date.now()) {
  if (g.status === 'playing' && g.offer && now >= g.offer.until) {
    const o = g.offer, owner = g.players.find((x) => x.id === o.to);
    g.offer = null;
    log(g, `⏰ ${owner.name} không trả lời, đề nghị mua lại ${BOARD[o.tile].name} bị hủy`);
    return true;
  }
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

// dice: optional [d1, d2] override for tests; rand: optional () => [0,1) for chance cards;
// opts.tile: the tile index for 'sell'.
function act(g, token, type, dice, rand = Math.random, opts = {}) {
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
  if (type === 'accept' || type === 'decline') { // the owner answers a buyout offer, on someone else's turn
    const o = g.offer;
    if (!o || o.to !== p.id) throw new Error('Không có đề nghị mua lại nào cho bạn');
    g.offer = null;
    const buyer = g.players.find((x) => x.id === o.from), t = BOARD[o.tile];
    if (type === 'decline') { log(g, `❌ ${p.name} từ chối bán ${t.name} cho ${buyer.name}`); return; }
    if (g.owners[o.tile] !== p.id || buyer.money < o.price) {
      log(g, `Giao dịch ${t.name} bị hủy: ${buyer.name} không còn đủ tiền`);
      return;
    }
    buyer.money -= o.price;
    p.money += o.price;
    g.owners[o.tile] = buyer.id; // buildings go with the land
    log(g, `🤝 ${p.name} đồng ý bán ${t.name} cho ${buyer.name} giá ${o.price}$`);
    return;
  }
  if (g.players[g.turn] !== p) throw new Error('Chưa đến lượt bạn');
  if (g.offer && type !== 'sell') {
    throw new Error(`Đang chờ ${g.players.find((x) => x.id === g.offer.to).name} trả lời đề nghị mua lại`);
  }

  if (type === 'sell') { // any time during your own turn
    const i = Number(opts.tile);
    if (!Number.isInteger(i) || g.owners[i] !== p.id) throw new Error('Chỉ bán được đất của bạn');
    sellTile(g, p, i);
    return;
  }
  if (type === 'roll') {
    if (g.phase !== 'roll' && !(g.phase === 'act' && g.again)) throw new Error('Bạn đã gieo xúc xắc rồi');
    g.dice = dice ?? [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
    g.rolls++; // lets clients tell a new roll from a repeat of the same numbers
    g.phase = 'act';
    g.built = false;
    g.again = false;
    g.fly = g.flown = false;
    g.deadline = Date.now() + TURN_MS;
    if (p.jail) {
      if (!inJailRoll(g, p)) { g.lastMove = null; return; } // stays in jail: no walk
    } else if (g.dice[0] === g.dice[1]) { // leaving jail on a double gives no extra roll
      g.doubles = (g.doubles ?? 0) + 1;
      if (g.doubles === 3) {
        g.lastMove = null;
        sendToJail(g, p, `🚓 ${p.name} gieo đôi 3 lần liền, bị vào tù!`);
        return;
      }
      g.again = true;
    }
    g.lastMove = { id: p.id, from: p.pos }; // clients animate the token from here, tile by tile
    const to = p.pos + g.dice[0] + g.dice[1];
    if (to >= BOARD.length) { p.money += SALARY; log(g, `${p.name} qua ô Bắt đầu, nhận ${SALARY}$`); }
    p.pos = to % BOARD.length;
    landOn(g, p, rand);
    if (p.jail || !p.alive || g.players[g.turn] !== p) g.again = false;
    if (g.again) log(g, `🎲 ${p.name} gieo được đôi, được gieo thêm 1 lần!`);
    return;
  }
  if (g.phase !== 'act') throw new Error('Hãy gieo xúc xắc trước');
  if (type === 'fly') { // after landing on the airport: fly to any tile, but no buying or building there
    const i = Number(opts.tile);
    if (!g.fly) throw new Error('Chỉ chọn nơi bay tới khi đang ở Sân bay');
    if (!Number.isInteger(i) || !BOARD[i] || BOARD[i].type === 'airport') throw new Error('Hãy chọn một ô khác để bay tới');
    g.fly = false;
    g.flown = true;
    g.lastMove = null; // a flight jumps straight there, no tile-by-tile walk
    if (i < p.pos) { p.money += SALARY; log(g, `${p.name} qua ô Bắt đầu, nhận ${SALARY}$`); }
    p.pos = i;
    landOn(g, p, rand, '✈️ bay đến');
    return;
  }
  if (g.flown && ['buy', 'build', 'buyout'].includes(type)) throw new Error('Vừa bay tới, không được mua hay xây ở ô này');
  if (type === 'buyout') {
    const i = p.pos, t = BOARD[i], owner = g.players.find((x) => x.id === g.owners[i]);
    if (t.type === 'utility' || t.type === 'station') throw new Error('Không thể mua lại bến xe hay nhà máy');
    if (t.type !== 'city' || !owner || owner === p) throw new Error('Chỉ mua lại được đất của người khác');
    if (g.houses[i] >= HOTEL) throw new Error('Không thể mua lại ô đã có khách sạn');
    if (g.built) throw new Error('Mỗi lượt chỉ mua hoặc xây 1 lần');
    const cost = buyoutPrice(t, g.houses[i]);
    if (p.money < cost) throw new Error('Không đủ tiền');
    // The owner must agree: they get OFFER_MS to answer, and the buyer keeps a few seconds of turn afterwards.
    const until = Date.now() + OFFER_MS;
    g.offer = { from: p.id, to: owner.id, tile: i, price: cost, until };
    g.deadline = Math.max(g.deadline ?? 0, until + 5000);
    g.built = true; // one buyout attempt per turn, accepted or not
    log(g, `🤝 ${p.name} đề nghị mua lại ${t.name} của ${owner.name} giá ${cost}$`);
    return;
  }
  if (type === 'buy') {
    const t = BOARD[p.pos];
    if (!OWNABLE.includes(t.type) || g.owners[p.pos]) throw new Error('Không thể mua ô này');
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

function landOn(g, p, rand, how = `gieo ${g.dice[0]}+${g.dice[1]}, đến`) {
  const t = BOARD[p.pos];
  log(g, `${p.name} ${how} ${t.name}`);
  if (t.type === 'city') {
    const owner = g.players.find((x) => x.id === g.owners[p.pos]);
    if (owner && owner !== p) {
      const rent = rentAt(g, p.pos);
      log(g, `${p.name} trả ${rent}$ tiền thuê cho ${owner.name}${fullGroup(g, p.pos) ? ` (trọn vùng ${t.group} ×2)` : ''}`);
      p.money -= rent;
      liquidate(g, p);
      owner.money += rent + Math.min(0, p.money); // owner only gets what the payer could raise
    }
  } else if (t.type === 'utility' || t.type === 'station') {
    const owner = g.players.find((x) => x.id === g.owners[p.pos]);
    if (owner && owner !== p) {
      let rent;
      if (t.type === 'station') {
        rent = stationRent(g, owner.id);
        log(g, `${p.name} trả ${rent}$ vé xe cho ${owner.name} (${owns(g, owner.id, 'station')} bến xe)`);
      } else {
        const x = utilityRate(g, owner.id);
        rent = (g.dice[0] + g.dice[1]) * x;
        log(g, `${p.name} trả ${rent}$ tiền ${t.name.replace('Nhà máy ', '')} cho ${owner.name} (xúc xắc ×${x})`);
      }
      p.money -= rent;
      liquidate(g, p);
      owner.money += rent + Math.min(0, p.money);
    }
  } else if (t.type === 'airport') {
    g.fly = true;
    log(g, `✈️ ${p.name} ở Sân bay: chọn một ô để bay tới (không được mua hay xây ở ô đó)`);
  } else if (t.type === 'gotojail') {
    sendToJail(g, p, `🚓 ${p.name} bị đưa vào tù!`);
  } else if (t.type === 'tax') {
    p.money -= t.amount;
    log(g, `${p.name} nộp thuế ${t.amount}$`);
  } else if (t.type === 'chance' || t.type === 'chest') {
    const deck = t.type === 'chance' ? CHANCE : CHEST, c = deck[Math.floor(rand() * deck.length)];
    let delta = c.money || 0;
    if (c.pass) p.pass = true;
    if (c.toStart) { p.pos = 0; delta = SALARY; }
    if (c.toJail) sendToJail(g, p, `🚓 ${p.name} bị đưa vào tù!`);
    if (c.each) for (const o of g.players) if (o.alive && o !== p) { o.money -= c.each; delta += c.each; }
    if (c.repairs) delta = -g.owners.reduce((sum, o, i) => sum + (o !== p.id ? 0
      : g.houses[i] >= HOTEL ? HOTEL_REPAIR : g.houses[i] * HOUSE_REPAIR), 0);
    p.money += delta;
    // n: clients flip a new card only once
    g.card = { n: (g.card?.n ?? 0) + 1, id: p.id, text: c.text, delta, deck: t.type };
    log(g, `${t.img} ${t.name}: ${c.text}${delta ? ` (${delta > 0 ? '+' : ''}${delta}$)` : ''}`);
    for (const o of g.players) if (o !== p) settle(g, o); // a birthday gift can bankrupt the others too
  }
  settle(g, p);
}

function sendToJail(g, p, msg) {
  p.pos = JAIL;
  log(g, msg);
  if (p.pass) { p.pass = false; log(g, `🎫 ${p.name} dùng thẻ miễn tù, được ra ngay!`); return; }
  p.jail = JAIL_TURNS;
}

function sellTile(g, p, i) {
  const t = BOARD[i], value = sellValue(t, g.houses[i]);
  p.money += value;
  g.owners[i] = null;
  g.houses[i] = 0;
  log(g, `💰 ${p.name} bán ${t.name} cho ngân hàng, nhận ${value}$`);
}

// Short of money: sell land to the bank, cheapest first, until the debt is covered or nothing is left.
function liquidate(g, p) {
  while (p.money < 0) {
    const mine = g.owners.map((o, i) => (o === p.id ? i : -1)).filter((i) => i >= 0);
    if (!mine.length) return;
    const i = mine.reduce((a, b) => (sellValue(BOARD[b], g.houses[b]) < sellValue(BOARD[a], g.houses[a]) ? b : a));
    sellTile(g, p, i);
  }
}

// After any payment: sell land if needed, and go bankrupt only if that still isn't enough.
function settle(g, p) {
  if (!p.alive || g.status !== 'playing' || p.money >= 0) return;
  liquidate(g, p);
  if (p.money < 0) { log(g, `${p.name} phá sản!`); eliminate(g, p); }
}

function eliminate(g, p) {
  const wasTurn = g.players[g.turn] === p;
  p.alive = false;
  if (g.offer && (g.offer.from === p.id || g.offer.to === p.id)) g.offer = null;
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
  settle(g, p);
  return p.alive;
}

function nextTurn(g) {
  do g.turn = (g.turn + 1) % g.players.length; while (!g.players[g.turn].alive);
  g.phase = 'roll';
  g.deadline = null;
  g.again = false;
  g.doubles = 0;
  g.offer = null;
  g.fly = g.flown = false;
}

module.exports = { BOARD, newGame, publicState, join, act, tick, nextTickAt };
