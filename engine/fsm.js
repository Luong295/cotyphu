const {
  BOARD,
  START_MONEY,
  START_BONUS,
  ISLAND_BAIL,
  ISLAND_MAX_TURNS,
  FLIGHT_FEE,
  MIN_PLAYERS,
  MAX_PLAYERS,
  MAX_INSTANT_HOUSES,
  HOTEL_LEVEL,
  RESORT_LEVEL,
  INFLATION_ROUND,
  TURN_TIMEOUT_MS,
  BOT_STEP_MS,
  ISLAND_INDEX,
  PLAYER_COLORS,
  ICONS,
  BOT_NAMES,
  CHANCE_CARDS,
} = require('./constants');
const {
  isOwnable,
  getBuildCost,
  getBuyoutPrice,
  getSellHouseValue,
  getSellTileValue,
  getRentAt,
  checkWinCondition,
} = require('./rules');

function newGame(code) {
  return {
    code,
    status: 'waiting',
    fsm: 'WAITING', // WAITING | ROLL_DICE | TILE_ACTION | GAME_OVER
    pendingAction: null, // BUY_OR_BUILD | BUYOUT | FESTIVAL_PICK | DEBT_SETTLE
    pendingTile: null,
    pendingMoveAfterDebt: null,
    debt: null,
    players: [],
    hostId: null,
    orderRolls: {}, // id -> [sum, re-roll sums...] from the ORDER_ROLL phase
    orderPending: [], // ids that still have to roll for turn order
    owners: Array(BOARD.length).fill(null),
    houses: Array(BOARD.length).fill(0),
    tileRentMod: {},
    festivalTile: null,
    turn: 0,
    round: 1,
    dice: null,
    rolls: 0,
    doubles: 0,
    again: false,
    lastMove: null,
    card: null,
    log: [],
    logN: 0,
    winner: null,
    winnerId: null,
    winReason: null,
    deadline: null,
    botAt: null,
  };
}

function log(g, msg) {
  g.log.push(msg);
  g.logN++;
  if (g.log.length > 40) g.log.shift();
}

function publicState(g, now = Date.now()) {
  return {
    ...g,
    endsIn: g.deadline ? Math.max(0, g.deadline - now) : null,
    players: g.players.map(({ token, ...p }) => p),
  };
}

function nextTickAt(g) {
  return Math.min(g.deadline ?? Infinity, g.botAt ?? Infinity);
}

function armDeadlines(g, now = Date.now()) {
  if (g.status !== 'playing') {
    g.deadline = null;
    g.botAt = null;
    return;
  }
  if (g.fsm === 'ORDER_ROLL') {
    const pending = g.players.filter((p) => g.orderPending.includes(p.id));
    g.botAt = pending.some((p) => p.isBot) ? now + BOT_STEP_MS : null;
    g.deadline = pending.some((p) => !p.isBot) ? now + TURN_TIMEOUT_MS : null;
    return;
  }
  const cur = g.players[g.turn];
  if (cur?.isBot) {
    g.botAt = now + BOT_STEP_MS;
    g.deadline = null;
  } else {
    g.botAt = null;
    g.deadline = now + TURN_TIMEOUT_MS;
  }
}

// Seat id/colour not held by anyone still in the list, so a player leaving never renames the others.
function freeSeat(g) {
  let n = 1;
  while (g.players.some((p) => p.id === 'p' + n)) n++;
  return { id: 'p' + n, color: PLAYER_COLORS.find((c) => !g.players.some((p) => p.color === c)) };
}

// Host = whoever started the game (turn order reshuffles players), else the first human still in the room.
const hostOf = (g) =>
  g.players.find((p) => p.id === g.hostId && !p.left) ?? g.players.find((p) => !p.isBot && !p.left);

// ORDER_ROLL phase: every player in orderPending rolls by hand (any order, no turn).
// Highest total goes first; tied players re-roll among themselves until all differ.
function orderRoll(g, p, dice) {
  if (!g.orderPending.includes(p.id)) throw new Error('Bạn đã tung rồi, hãy chờ người khác');
  g.dice = dice ?? [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
  g.rolls++;
  g.lastMove = null; // dice animation only, no token walk
  const sum = g.dice[0] + g.dice[1];
  (g.orderRolls[p.id] ??= []).push(sum);
  g.orderPending = g.orderPending.filter((id) => id !== p.id);
  log(g, `🎲 ${p.name} tung ${g.dice[0]}+${g.dice[1]} = ${sum} (chọn thứ tự)`);
  settleOrder(g);
}

function settleOrder(g) {
  if (g.orderPending.length) return armDeadlines(g);
  const alive = g.players.filter((p) => p.alive);
  const tied = [...Map.groupBy(alive, (p) => g.orderRolls[p.id].join(',')).values()].filter((grp) => grp.length > 1);
  if (tied.length) {
    for (const grp of tied) {
      log(g, `🤝 Hòa ${g.orderRolls[grp[0].id].at(-1)} điểm: ${grp.map((p) => p.name).join(', ')} phải tung lại`);
    }
    g.orderPending = tied.flat().map((p) => p.id);
    return armDeadlines(g);
  }
  const rollsOf = (p) => g.orderRolls[p.id] ?? [];
  g.players.sort((a, b) => {
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    const ra = rollsOf(a), rb = rollsOf(b);
    for (let i = 0; i < Math.min(ra.length, rb.length); i++) if (ra[i] !== rb[i]) return rb[i] - ra[i];
    return 0;
  });
  log(g, `📋 Thứ tự chơi: ${g.players.filter((p) => p.alive).map((p, i) => `${i + 1}. ${p.name} (${rollsOf(p).join('→')})`).join(', ')}`);
  g.fsm = 'ROLL_DICE';
  g.turn = 0;
  armDeadlines(g);
}

function join(g, token, name, icon) {
  const existing = g.players.find((p) => p.token === token);
  if (existing) {
    existing.left = false;
    return existing;
  }
  name = String(name ?? '').trim();
  if (!name || name.length > 20) throw new Error('Tên phải từ 1–20 ký tự');
  if (g.status !== 'waiting') throw new Error('Ván đã bắt đầu, không thể vào thêm');
  if (g.players.length >= MAX_PLAYERS) throw new Error(`Phòng đã đủ ${MAX_PLAYERS} người`);
  const idx = g.players.length;
  const p = {
    ...freeSeat(g),
    token,
    name,
    isBot: false,
    money: START_MONEY,
    pos: 0,
    alive: true,
    island: 0,
    pass: 0,
    pendingWorldTour: false,
    icon: ICONS.includes(icon) ? icon : ICONS[idx],
  };
  g.players.push(p);
  log(g, `${p.icon} ${name} đã vào phòng`);
  return p;
}

function addBot(g, token) {
  if (hostOf(g)?.token !== token) throw new Error('Chỉ chủ phòng mới được thêm Bot');
  if (g.status !== 'waiting') throw new Error('Ván đã bắt đầu');
  if (g.players.length >= MAX_PLAYERS) throw new Error(`Phòng đã đủ ${MAX_PLAYERS} người`);
  const idx = g.players.length;
  const botNum = g.players.filter((p) => p.isBot).length + 1;
  const bot = {
    ...freeSeat(g),
    token: `bot_${idx + 1}_${Math.random().toString(36).slice(2, 8)}`,
    name: BOT_NAMES[(botNum - 1) % BOT_NAMES.length],
    isBot: true,
    money: START_MONEY,
    pos: 0,
    alive: true,
    island: 0,
    pass: 0,
    pendingWorldTour: false,
    icon: '🤖',
  };
  g.players.push(bot);
  log(g, `🤖 ${bot.name} đã tham gia phòng`);
  return bot;
}

function removeBot(g, token) {
  if (hostOf(g)?.token !== token) throw new Error('Chỉ chủ phòng mới được xóa Bot');
  if (g.status !== 'waiting') throw new Error('Ván đã bắt đầu');
  const botIdx = g.players.map((p) => p.isBot).lastIndexOf(true);
  if (botIdx < 0) throw new Error('Không có Bot nào để xóa');
  const [removed] = g.players.splice(botIdx, 1);
  log(g, `Đã xóa ${removed.name}`);
}

// Leaving mid-game counts as surrender; the player stays listed (owners/log refer to them) until a restart.
function leave(g, token) {
  const i = g.players.findIndex((p) => p.token === token);
  if (i < 0) return;
  const p = g.players[i];
  if (g.status === 'playing') {
    p.left = true;
    if (p.alive) {
      log(g, `🚪 ${p.name} rời ván (tính là đầu hàng)`);
      eliminate(g, p);
    }
    return;
  }
  g.players.splice(i, 1);
  if (g.hostId === p.id) g.hostId = null; // freeSeat may hand this id to a newcomer
  log(g, `🚪 ${p.name} đã rời phòng`);
}

// Back to the waiting room with the same seats. Counters the client diffs on (rolls, logN, card.n) keep growing.
function restart(g, token) {
  if (g.status !== 'ended') throw new Error('Ván chưa kết thúc');
  if (hostOf(g)?.token !== token) throw new Error('Chỉ chủ phòng được chơi lại');
  const players = g.players
    .filter((p) => !p.left)
    .map((p) => ({ ...p, money: START_MONEY, pos: 0, alive: true, island: 0, pass: 0, pendingWorldTour: false }));
  Object.assign(g, newGame(g.code), { players, hostId: hostOf(g).id, log: g.log, logN: g.logN, rolls: g.rolls, card: g.card });
  log(g, '🔄 Chủ phòng mở ván mới — chờ bắt đầu');
}

function act(g, token, type, dice, rand = Math.random, opts = {}) {
  const p = g.players.find((x) => x.token === token);
  if (!p) throw new Error('Bạn chưa vào phòng này');

  if (type === 'start') {
    if (g.status !== 'waiting') throw new Error('Ván đã bắt đầu');
    if (hostOf(g) !== p) throw new Error('Chỉ chủ phòng được bắt đầu');
    if (g.players.length < MIN_PLAYERS) throw new Error(`Cần ít nhất ${MIN_PLAYERS} người chơi`);
    g.hostId = p.id;
    g.status = 'playing';
    g.fsm = 'ORDER_ROLL';
    g.round = 1;
    g.turn = 0;
    g.orderRolls = {};
    g.orderPending = g.players.map((x) => x.id);
    log(g, '🎲 Ván đấu bắt đầu! Mọi người tung xúc xắc — ai cao nhất đi trước');
    armDeadlines(g);
    return;
  }

  if (g.status !== 'playing') throw new Error('Ván chưa bắt đầu hoặc đã kết thúc');

  if (type === 'surrender') {
    if (!p.alive) throw new Error('Bạn đã bị loại');
    log(g, `🏳️ ${p.name} đầu hàng`);
    eliminate(g, p);
    return;
  }

  if (g.fsm === 'ORDER_ROLL') {
    if (type !== 'roll') throw new Error('Hãy tung xúc xắc để chọn thứ tự chơi');
    orderRoll(g, p, dice);
    return;
  }

  if (g.players[g.turn] !== p) throw new Error('Chưa đến lượt bạn');

  // State: ROLL_DICE
  if (g.fsm === 'ROLL_DICE') {
    if (type === 'pay_bail') {
      if (!p.island) throw new Error('Bạn không ở trên Đảo Hoang');
      if (p.money < ISLAND_BAIL) throw new Error(`Cần ${ISLAND_BAIL.toLocaleString('vi-VN')}đ để thoát Đảo Hoang`);
      p.money -= ISLAND_BAIL;
      p.island = 0;
      log(g, `💸 ${p.name} trả ${ISLAND_BAIL.toLocaleString('vi-VN')}đ để rời Đảo Hoang`);
      armDeadlines(g);
      return;
    }

    if (type === 'use_pass') {
      if (!p.island) throw new Error('Bạn không ở trên Đảo Hoang');
      if (!p.pass || p.pass <= 0) throw new Error('Bạn không có thẻ Miễn phí thoát Đảo Hoang');
      p.pass--;
      p.island = 0;
      log(g, `🎫 ${p.name} dùng thẻ Miễn phí thoát Đảo Hoang!`);
      armDeadlines(g);
      return;
    }

    if (type === 'fly_to') {
      if (!p.pendingWorldTour) throw new Error('Bạn không có quyền Chuyến Bay Xuyên Việt');
      const target = Number(opts.tile);
      if (!Number.isInteger(target) || target < 0 || target >= BOARD.length || target === p.pos) {
        throw new Error('Hãy chọn một ô hợp lệ khác để bay tới');
      }
      if (p.money < FLIGHT_FEE) throw new Error('Không đủ tiền mua vé máy bay');
      p.money -= FLIGHT_FEE;
      p.pendingWorldTour = false;
      g.lastMove = null;
      if (target < p.pos) {
        p.money += START_BONUS;
        log(g, `🏁 ${p.name} bay qua Xuất Phát, nhận +${START_BONUS.toLocaleString('vi-VN')}đ`);
      }
      p.pos = target;
      g.fsm = 'TILE_ACTION';
      resolveTile(g, p, rand, `✈️ bay thẳng (phí ${FLIGHT_FEE.toLocaleString('vi-VN')}đ) đến`);
      if (g.status === 'playing' && !g.pendingAction) afterTileAction(g);
      else armDeadlines(g);
      return;
    }

    if (type === 'roll') {
      p.pendingWorldTour = false;
      g.dice = dice ?? [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
      g.rolls++;
      const [d1, d2] = g.dice;
      const isDouble = d1 === d2;

      if (p.island > 0) {
        if (isDouble) {
          p.island = 0;
          g.again = false;
          log(g, `🔓 ${p.name} đổ đôi ${d1}+${d2}, thoát khỏi Đảo Hoang!`);
        } else {
          p.island--;
          if (p.island > 0) {
            g.lastMove = null;
            g.again = false;
            log(g, `🏝️ ${p.name} đổ ${d1}+${d2}, vẫn kẹt ở Đảo Hoang (còn ${p.island} lượt)`);
            afterTileAction(g);
            return;
          }
          // Turn 3 failed -> mandatory 500k bail and move
          p.money -= ISLAND_BAIL;
          log(g, `💸 Hết 3 lượt! ${p.name} bắt buộc trả ${ISLAND_BAIL.toLocaleString('vi-VN')}đ rời Đảo Hoang`);
          if (p.money < 0) {
            g.lastMove = null;
            g.pendingMoveAfterDebt = d1 + d2;
            triggerDebtSettle(g, p, null, ISLAND_BAIL);
            return;
          }
        }
      } else if (isDouble) {
        g.doubles = (g.doubles || 0) + 1;
        if (g.doubles >= 3) {
          g.lastMove = null;
          g.again = false;
          sendToIsland(g, p, `⚠️ ${p.name} đổ đôi 3 lần liên tiếp! Đưa thẳng vào Đảo Hoang`);
          afterTileAction(g);
          return;
        }
        g.again = true;
      } else {
        g.again = false;
      }

      moveAndResolve(g, p, d1 + d2, rand);
      return;
    }

    throw new Error('Hãy tung xúc xắc hoặc thực hiện hành động đầu lượt');
  }

  // State: TILE_ACTION
  if (g.fsm === 'TILE_ACTION') {
    if (g.pendingAction === 'DEBT_SETTLE') {
      handleDebtAction(g, p, type, opts, rand);
      return;
    }

    if (type === 'skip_action') {
      g.pendingAction = null;
      g.pendingTile = null;
      afterTileAction(g);
      return;
    }

    if (g.pendingAction === 'BUY_OR_BUILD' && type === 'buy_build') {
      const idx = p.pos;
      const tile = BOARD[idx];
      const currentOwner = g.owners[idx];
      const currentLevel = g.houses[idx] || 0;
      const wantHouses = Number(opts.houses ?? 0);

      if (!isOwnable(tile)) throw new Error('Ô này không thể mua');
      if (currentOwner && currentOwner !== p.id) throw new Error('Ô này thuộc về người khác');

      if (!currentOwner) {
        // Buying unowned tile + optionally building 1-3 houses immediately
        if (tile.type === 'scenic' && wantHouses > 0) throw new Error('Danh Thắng không xây nhà');
        if (!Number.isInteger(wantHouses) || wantHouses < 0 || wantHouses > MAX_INSTANT_HOUSES) {
          throw new Error(`Chỉ được xây ngay tối đa ${MAX_INSTANT_HOUSES} nhà khi mua đất`);
        }
        const totalCost = tile.price + (wantHouses > 0 ? getBuildCost(tile, 0, wantHouses) : 0);
        if (p.money < totalCost) throw new Error('Không đủ tiền mặt');
        p.money -= totalCost;
        g.owners[idx] = p.id;
        g.houses[idx] = wantHouses;
        log(
          g,
          wantHouses > 0
            ? `🏠 ${p.name} mua ${tile.name} + xây ${wantHouses} nhà (-${totalCost.toLocaleString('vi-VN')}đ)`
            : `🏷️ ${p.name} mua ${tile.name} (-${totalCost.toLocaleString('vi-VN')}đ)`
        );
      } else {
        // Already owns this city tile: upgrade
        if (tile.type !== 'city') throw new Error('Danh Thắng không thể nâng cấp');
        let targetLevel;
        if (currentLevel < MAX_INSTANT_HOUSES) {
          if (!Number.isInteger(wantHouses) || wantHouses < 1 || currentLevel + wantHouses > MAX_INSTANT_HOUSES) {
            throw new Error(`Chỉ có thể xây tối đa đến cấp ${MAX_INSTANT_HOUSES} trong lượt này`);
          }
          targetLevel = currentLevel + wantHouses;
        } else if (currentLevel === MAX_INSTANT_HOUSES) {
          targetLevel = HOTEL_LEVEL; // Upgrade to Hotel on revisit
        } else if (currentLevel === HOTEL_LEVEL) {
          targetLevel = RESORT_LEVEL; // Upgrade to Resort
        } else {
          throw new Error('Đã đạt cấp tối đa (Khu nghỉ dưỡng)');
        }
        const cost = getBuildCost(tile, currentLevel, targetLevel);
        if (p.money < cost) throw new Error('Không đủ tiền nâng cấp');
        p.money -= cost;
        g.houses[idx] = targetLevel;
        const label = targetLevel === RESORT_LEVEL
          ? '🏝️ Khu nghỉ dưỡng (Cấp 5)'
          : targetLevel === HOTEL_LEVEL
            ? '🏨 Khách sạn (Cấp 4)'
            : `🏠 ${targetLevel} nhà`;
        log(g, `${p.name} nâng cấp ${tile.name} lên ${label} (-${cost.toLocaleString('vi-VN')}đ)`);
      }

      g.pendingAction = null;
      g.pendingTile = null;
      afterTileAction(g);
      return;
    }

    if (g.pendingAction === 'BUYOUT' && type === 'buyout') {
      const idx = p.pos;
      const tile = BOARD[idx];
      const ownerId = g.owners[idx];
      const level = g.houses[idx] || 0;
      if (tile.type !== 'city' || !ownerId || ownerId === p.id || level >= RESORT_LEVEL) {
        throw new Error('Không thể mua lại ô đất này');
      }
      const price = getBuyoutPrice(tile, level);
      if (p.money < price) throw new Error('Không đủ tiền để mua lại');
      const owner = g.players.find((x) => x.id === ownerId);
      p.money -= price;
      if (owner) owner.money += price;
      g.owners[idx] = p.id;
      log(g, `🤝 ${p.name} mua lại ${tile.name} từ ${owner?.name ?? 'đối thủ'} giá ${price.toLocaleString('vi-VN')}đ!`);
      g.pendingAction = null;
      g.pendingTile = null;
      afterTileAction(g);
      return;
    }

    if (g.pendingAction === 'FESTIVAL_PICK' && type === 'pick_festival') {
      const idx = Number(opts.tile);
      if (!Number.isInteger(idx) || g.owners[idx] !== p.id) {
        throw new Error('Hãy chọn một ô đất thuộc sở hữu của bạn');
      }
      g.festivalTile = idx;
      log(g, `🎉 ${p.name} tổ chức Lễ Hội Du Lịch tại ${BOARD[idx].name} (×2 tiền thuê)!`);
      g.pendingAction = null;
      g.pendingTile = null;
      afterTileAction(g);
      return;
    }
  }

  throw new Error('Hành động không hợp lệ ở trạng thái hiện tại');
}

function moveAndResolve(g, p, steps, rand) {
  g.lastMove = { id: p.id, from: p.pos };
  const rawTo = p.pos + steps;
  if (rawTo >= BOARD.length) {
    p.money += START_BONUS;
    log(g, `🏁 ${p.name} qua ô Xuất Phát, nhận +${START_BONUS.toLocaleString('vi-VN')}đ`);
  }
  p.pos = rawTo % BOARD.length;
  g.fsm = 'TILE_ACTION';
  resolveTile(g, p, rand, `🎲 đổ ${g.dice[0]}+${g.dice[1]}, đến`);
  if (g.status === 'playing' && !g.pendingAction) {
    afterTileAction(g);
  } else {
    armDeadlines(g);
  }
}

function resolveTile(g, p, rand, how) {
  const idx = p.pos;
  const tile = BOARD[idx];
  log(g, `${p.name} ${how} ${tile.name}`);
  g.pendingAction = null;
  g.pendingTile = null;

  if (tile.type === 'start') {
    // Bonus already awarded on pass/land via rawTo >= BOARD.length (unless exact start from index 0, which can't happen on 2..12)
    return;
  }

  if (tile.type === 'city' || tile.type === 'scenic') {
    const ownerId = g.owners[idx];
    if (!ownerId) {
      if (p.money >= tile.price) {
        g.pendingAction = 'BUY_OR_BUILD';
        g.pendingTile = idx;
      }
      return;
    }
    if (ownerId === p.id) {
      const lvl = g.houses[idx] || 0;
      if (tile.type === 'city' && lvl < RESORT_LEVEL) {
        const minUpgradeCost = getBuildCost(tile, lvl, lvl + 1);
        if (p.money >= minUpgradeCost) {
          g.pendingAction = 'BUY_OR_BUILD';
          g.pendingTile = idx;
        }
      }
      return;
    }
    // Rival's tile: pay rent first!
    const owner = g.players.find((x) => x.id === ownerId);
    const rent = getRentAt(g, idx);
    log(g, `💰 ${p.name} trả ${rent.toLocaleString('vi-VN')}đ tiền thuê cho ${owner.name}`);
    chargePlayer(g, p, owner, rent);
    if (g.status !== 'playing' || !p.alive || g.pendingAction === 'DEBT_SETTLE') return;

    // Hostile Buyout option (only for city level 0..4)
    const lvl = g.houses[idx] || 0;
    if (tile.type === 'city' && lvl < RESORT_LEVEL) {
      const buyoutCost = getBuyoutPrice(tile, lvl);
      if (p.money >= buyoutCost) {
        g.pendingAction = 'BUYOUT';
        g.pendingTile = idx;
      }
    }
    return;
  }

  if (tile.type === 'tax') {
    const amount = Math.max(tile.minAmount || 150_000, Math.round(Math.max(0, p.money) * (tile.rate || 0.1)));
    log(g, `💸 ${p.name} nộp Thuế Thu Nhập ${amount.toLocaleString('vi-VN')}đ`);
    chargePlayer(g, p, null, amount);
    return;
  }

  if (tile.type === 'festival') {
    const myTiles = g.owners.map((o, i) => (o === p.id ? i : -1)).filter((i) => i >= 0);
    if (myTiles.length > 0) {
      g.pendingAction = 'FESTIVAL_PICK';
      g.pendingTile = idx;
    } else {
      log(g, `🎉 ${p.name} đến Lễ Hội Du Lịch nhưng chưa sở hữu ô đất nào`);
    }
    return;
  }

  if (tile.type === 'worldtour') {
    p.pendingWorldTour = true;
    log(g, `✈️ ${p.name} đặt vé Chuyến Bay Xuyên Việt (được chọn ô bay ở đầu lượt kế tiếp)`);
    return;
  }

  if (tile.type === 'storm') {
    g.again = false;
    sendToIsland(g, p, `🌪️ ${p.name} gặp Bão Biển! Bị thổi bay tới Đảo Hoang`);
    return;
  }

  if (tile.type === 'chance') {
    drawChance(g, p, rand);
  }
}

function drawChance(g, p, rand) {
  const c = CHANCE_CARDS[Math.floor(rand() * CHANCE_CARDS.length)];
  let delta = c.money || 0;
  let detail = c.text;

  if (c.pass) {
    p.pass = (p.pass || 0) + 1;
  } else if (c.toIsland) {
    g.again = false;
    sendToIsland(g, p, `🎁 Cơ Hội: ${c.text}`);
  } else if (c.toTile != null) {
    if (c.collectStart && c.toTile <= p.pos) {
      p.money += START_BONUS;
      delta += START_BONUS;
    }
    p.pos = c.toTile;
    if (BOARD[c.toTile].type === 'worldtour') {
      p.pendingWorldTour = true;
    }
  } else if (c.rentMod) {
    const myTiles = g.owners.map((o, i) => (o === p.id ? i : -1)).filter((i) => i >= 0);
    if (myTiles.length > 0) {
      const targetIdx = myTiles[Math.floor(rand() * myTiles.length)];
      g.tileRentMod[targetIdx] = c.rentMod;
      detail = `${c.text} (${BOARD[targetIdx].name})`;
    }
  } else if (c.disaster) {
    const myCities = g.owners
      .map((o, i) => (o === p.id && BOARD[i].type === 'city' && g.houses[i] > 0 ? i : -1))
      .filter((i) => i >= 0);
    if (myCities.length > 0) {
      const worst = myCities.reduce((a, b) => (g.houses[b] > g.houses[a] ? b : a));
      g.houses[worst]--;
      detail = `${c.text} (${BOARD[worst].name} xuống cấp ${g.houses[worst]})`;
    }
  }

  g.card = { n: (g.card?.n ?? 0) + 1, id: p.id, text: detail, delta };
  log(g, `🎁 Cơ Hội: ${detail}`);

  if (c.money && c.money < 0) {
    chargePlayer(g, p, null, -c.money);
  } else if (c.money && c.money > 0) {
    p.money += c.money;
  }
}

function sendToIsland(g, p, msg) {
  p.pos = ISLAND_INDEX;
  p.pendingWorldTour = false;
  log(g, msg);
  if (p.pass > 0) {
    p.pass--;
    p.island = 0;
    log(g, `🎫 ${p.name} tự động dùng thẻ Miễn phí thoát Đảo Hoang!`);
    return;
  }
  p.island = ISLAND_MAX_TURNS;
}

function chargePlayer(g, p, creditor, amount) {
  p.money -= amount;
  if (p.money >= 0) {
    if (creditor) creditor.money += amount;
    return;
  }
  const paidSoFar = Math.max(0, amount + p.money);
  if (creditor && paidSoFar > 0) creditor.money += paidSoFar;
  triggerDebtSettle(g, p, creditor?.id || null, amount, paidSoFar);
}

function triggerDebtSettle(g, p, creditorId, owed, paidSoFar = 0) {
  const hasAssets = g.owners.some((o) => o === p.id);
  if (!hasAssets) {
    log(g, `💥 ${p.name} không còn tài sản để trả nợ và phá sản!`);
    eliminate(g, p);
    return;
  }
  g.fsm = 'TILE_ACTION';
  g.pendingAction = 'DEBT_SETTLE';
  g.debt = { creditorId, owed, paidSoFar };
  log(g, `⚠️ ${p.name} thiếu tiền mặt! Hãy bán nhà hoặc bán đất để trả nợ`);
  armDeadlines(g);
}

function handleDebtAction(g, p, type, opts, rand) {
  if (type === 'sell_house') {
    const idx = Number(opts.tile);
    if (!Number.isInteger(idx) || g.owners[idx] !== p.id || (g.houses[idx] || 0) <= 0) {
      throw new Error('Không có nhà để bán tại ô này');
    }
    const val = getSellHouseValue(BOARD[idx], g.houses[idx]);
    g.houses[idx]--;
    p.money += val;
    log(g, `🏚️ ${p.name} bán 1 cấp nhà ở ${BOARD[idx].name}, thu +${val.toLocaleString('vi-VN')}đ`);
  } else if (type === 'sell_tile') {
    const idx = Number(opts.tile);
    if (!Number.isInteger(idx) || g.owners[idx] !== p.id) {
      throw new Error('Bạn không sở hữu ô đất này');
    }
    const val = getSellTileValue(BOARD[idx], g.houses[idx] || 0);
    g.owners[idx] = null;
    g.houses[idx] = 0;
    if (g.festivalTile === idx) g.festivalTile = null;
    p.money += val;
    log(g, `💰 ${p.name} bán ${BOARD[idx].name}, thu +${val.toLocaleString('vi-VN')}đ`);
  } else if (type === 'declare_bankrupt') {
    const creditor = g.debt?.creditorId ? g.players.find((x) => x.id === g.debt.creditorId) : null;
    if (creditor && g.debt) {
      const totalPaid = Math.max(0, g.debt.owed + p.money);
      const extra = Math.max(0, totalPaid - g.debt.paidSoFar);
      creditor.money += extra;
    }
    g.debt = null;
    g.pendingAction = null;
    g.pendingMoveAfterDebt = null;
    log(g, `💥 ${p.name} tuyên bố phá sản!`);
    eliminate(g, p);
    return;
  } else {
    throw new Error('Bạn đang phải bán tài sản trả nợ');
  }

  if (p.money >= 0) {
    // Debt cleared!
    if (g.debt?.creditorId) {
      const creditor = g.players.find((x) => x.id === g.debt.creditorId);
      const remaining = Math.max(0, g.debt.owed - g.debt.paidSoFar);
      if (creditor) creditor.money += remaining;
    }
    g.debt = null;
    g.pendingAction = null;
    if (g.pendingMoveAfterDebt) {
      const steps = g.pendingMoveAfterDebt;
      g.pendingMoveAfterDebt = null;
      moveAndResolve(g, p, steps, rand);
      return;
    }
    afterTileAction(g);
    return;
  }

  // Still in debt, check if any assets remain
  const hasAssets = g.owners.some((o) => o === p.id);
  if (!hasAssets) {
    handleDebtAction(g, p, 'declare_bankrupt', {}, rand);
  } else {
    armDeadlines(g);
  }
}

function eliminate(g, p) {
  const wasTurn = g.players[g.turn] === p;
  p.alive = false;
  p.pendingWorldTour = false;
  for (let i = 0; i < BOARD.length; i++) {
    if (g.owners[i] === p.id) {
      g.owners[i] = null;
      g.houses[i] = 0;
      if (g.festivalTile === i) g.festivalTile = null;
    }
  }
  const win = checkWinCondition(g);
  if (win) {
    finishGame(g, win);
    return;
  }
  if (g.fsm === 'ORDER_ROLL') {
    g.orderPending = g.orderPending.filter((id) => id !== p.id);
    settleOrder(g);
    return;
  }
  if (wasTurn) {
    g.again = false;
    endTurn(g);
  } else {
    armDeadlines(g);
  }
}

function finishGame(g, win) {
  g.status = 'ended';
  g.fsm = 'GAME_OVER';
  g.pendingAction = null;
  g.pendingTile = null;
  g.winner = win.winner.name;
  g.winnerId = win.winner.id;
  g.winReason = win.label;
  g.deadline = null;
  g.botAt = null;
  log(g, `🏆 ${win.winner.name} CHIẾN THẮNG (${win.label})!`);
}

function afterTileAction(g) {
  const win = checkWinCondition(g);
  if (win) {
    finishGame(g, win);
    return;
  }
  const cur = g.players[g.turn];
  if (g.again && cur?.alive && !cur.island) {
    g.fsm = 'ROLL_DICE';
    g.pendingAction = null;
    g.pendingTile = null;
    log(g, `🎲 ${cur.name} đổ đôi! Được tung thêm 1 lượt`);
    armDeadlines(g);
    return;
  }
  endTurn(g);
}

function endTurn(g) {
  const prevTurn = g.turn;
  do {
    g.turn = (g.turn + 1) % g.players.length;
    if (g.turn <= prevTurn) {
      // Wrapped around or checked below
    }
  } while (!g.players[g.turn].alive);

  if (g.turn <= prevTurn) {
    g.round++;
    if (g.round === INFLATION_ROUND + 1) {
      log(g, `📈 LẠM PHÁT! Từ vòng ${g.round}, toàn bộ tiền thuê tăng ×1.5!`);
    }
  }

  g.fsm = 'ROLL_DICE';
  g.pendingAction = null;
  g.pendingTile = null;
  g.again = false;
  g.doubles = 0;
  armDeadlines(g);
}

function tick(g, now = Date.now(), stepBotFn = null) {
  if (g.status !== 'playing') return false;

  if (g.botAt && now >= g.botAt) {
    if (stepBotFn) return stepBotFn(g);
    return false;
  }

  if (g.deadline && now >= g.deadline && g.fsm === 'ORDER_ROLL') {
    const late = g.players.filter((p) => !p.isBot && g.orderPending.includes(p.id));
    log(g, `⏰ Hết giờ, hệ thống tung giúp: ${late.map((p) => p.name).join(', ')}`);
    for (const p of late) if (g.orderPending.includes(p.id)) orderRoll(g, p);
    return true;
  }

  if (g.deadline && now >= g.deadline) {
    const p = g.players[g.turn];
    log(g, `⏰ Hết giờ, hệ thống tự xử lý lượt của ${p.name}`);
    if (g.fsm === 'ROLL_DICE') {
      act(g, p.token, 'roll');
    } else if (g.fsm === 'TILE_ACTION') {
      if (g.pendingAction === 'DEBT_SETTLE') {
        // Auto-sell cheapest assets until solvent or bankrupt
        while (p.alive && p.money < 0 && g.pendingAction === 'DEBT_SETTLE') {
          const owned = g.owners.map((o, i) => (o === p.id ? i : -1)).filter((i) => i >= 0);
          if (!owned.length) {
            act(g, p.token, 'declare_bankrupt');
            break;
          }
          const tileIdx = owned[0];
          if ((g.houses[tileIdx] || 0) > 0) act(g, p.token, 'sell_house', undefined, Math.random, { tile: tileIdx });
          else act(g, p.token, 'sell_tile', undefined, Math.random, { tile: tileIdx });
        }
      } else if (g.pendingAction === 'FESTIVAL_PICK') {
        const owned = g.owners.map((o, i) => (o === p.id ? i : -1)).filter((i) => i >= 0);
        if (owned.length) act(g, p.token, 'pick_festival', undefined, Math.random, { tile: owned[0] });
        else act(g, p.token, 'skip_action');
      } else {
        act(g, p.token, 'skip_action');
      }
    }
    return true;
  }

  return false;
}

module.exports = {
  newGame,
  publicState,
  nextTickAt,
  join,
  addBot,
  removeBot,
  leave,
  restart,
  act,
  tick,
};
