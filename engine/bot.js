const {
  BOARD,
  ISLAND_BAIL,
  FLIGHT_FEE,
  MAX_INSTANT_HOUSES,
  RESORT_LEVEL,
  COLOR_GROUPS,
  FESTIVAL_INDEX,
} = require('./constants');
const {
  getBuildCost,
  getBuyoutPrice,
  getRentAt,
  getSellTileValue,
} = require('./rules');
const { act } = require('./fsm');

function stepBot(g) {
  if (g.status !== 'playing') return false;
  if (g.fsm === 'ORDER_ROLL') {
    const bot = g.players.find((x) => x.isBot && g.orderPending.includes(x.id));
    if (!bot) return false;
    act(g, bot.token, 'roll');
    return true;
  }
  const p = g.players[g.turn];
  if (!p || !p.isBot || !p.alive) return false;

  if (g.fsm === 'ROLL_DICE') {
    if (p.island > 0) {
      if (p.pass > 0) {
        act(g, p.token, 'use_pass');
        return true;
      }
      if (p.money >= ISLAND_BAIL + 450_000) {
        act(g, p.token, 'pay_bail');
        return true;
      }
      act(g, p.token, 'roll');
      return true;
    }

    if (p.pendingWorldTour && p.money >= FLIGHT_FEE + 200_000) {
      const target = pickWorldTourTarget(g, p);
      if (target != null) {
        act(g, p.token, 'fly_to', undefined, Math.random, { tile: target });
        return true;
      }
    }

    act(g, p.token, 'roll');
    return true;
  }

  if (g.fsm === 'TILE_ACTION') {
    const pos = p.pos;
    const tile = BOARD[pos];

    if (g.pendingAction === 'BUY_OR_BUILD') {
      const owner = g.owners[pos];
      if (!owner) {
        let bestHouses = 0;
        if (tile.type === 'city') {
          for (let h = MAX_INSTANT_HOUSES; h >= 1; h--) {
            const cost = tile.price + getBuildCost(tile, 0, h);
            if (p.money - cost >= 250_000) {
              bestHouses = h;
              break;
            }
          }
        }
        act(g, p.token, 'buy_build', undefined, Math.random, { houses: bestHouses });
        return true;
      }

      const lvl = g.houses[pos] || 0;
      if (tile.type === 'city' && lvl < RESORT_LEVEL) {
        if (lvl < MAX_INSTANT_HOUSES) {
          let add = 0;
          for (let h = MAX_INSTANT_HOUSES - lvl; h >= 1; h--) {
            if (p.money - getBuildCost(tile, lvl, lvl + h) >= 200_000) {
              add = h;
              break;
            }
          }
          if (add > 0) {
            act(g, p.token, 'buy_build', undefined, Math.random, { houses: add });
            return true;
          }
        } else if (p.money - getBuildCost(tile, lvl, lvl + 1) >= 200_000) {
          act(g, p.token, 'buy_build', undefined, Math.random, { houses: 1 });
          return true;
        }
      }
      act(g, p.token, 'skip_action');
      return true;
    }

    if (g.pendingAction === 'BUYOUT') {
      const cost = getBuyoutPrice(tile, g.houses[pos] || 0);
      const grp = tile.group ? COLOR_GROUPS[tile.group] : [];
      const completesMonopoly = grp.length > 0 && grp.filter((i) => g.owners[i] === p.id).length === grp.length - 1;
      if (p.money - cost >= (completesMonopoly ? 100_000 : 350_000)) {
        act(g, p.token, 'buyout');
      } else {
        act(g, p.token, 'skip_action');
      }
      return true;
    }

    if (g.pendingAction === 'FESTIVAL_PICK') {
      const owned = g.owners.map((o, i) => (o === p.id ? i : -1)).filter((i) => i >= 0);
      if (owned.length > 0) {
        const best = owned.reduce((a, b) => (getRentAt(g, b) > getRentAt(g, a) ? b : a));
        act(g, p.token, 'pick_festival', undefined, Math.random, { tile: best });
      } else {
        act(g, p.token, 'skip_action');
      }
      return true;
    }

    if (g.pendingAction === 'DEBT_SETTLE') {
      const owned = g.owners.map((o, i) => (o === p.id ? i : -1)).filter((i) => i >= 0);
      if (!owned.length) {
        act(g, p.token, 'declare_bankrupt');
        return true;
      }
      // Prefer selling houses first before selling whole land
      const withHouses = owned.filter((i) => (g.houses[i] || 0) > 0);
      if (withHouses.length > 0) {
        const cheapestHouseTile = withHouses.reduce((a, b) => (BOARD[b].houseCost < BOARD[a].houseCost ? b : a));
        act(g, p.token, 'sell_house', undefined, Math.random, { tile: cheapestHouseTile });
        return true;
      }
      const cheapestTile = owned.reduce((a, b) => (getSellTileValue(BOARD[b], 0) < getSellTileValue(BOARD[a], 0) ? b : a));
      act(g, p.token, 'sell_tile', undefined, Math.random, { tile: cheapestTile });
      return true;
    }
  }

  return false;
}

function pickWorldTourTarget(g, p) {
  // 1. Unowned scenic spot or high-value city
  const unownedScenic = BOARD.findIndex((t, i) => t.type === 'scenic' && !g.owners[i] && p.money >= t.price + FLIGHT_FEE);
  if (unownedScenic >= 0) return unownedScenic;

  // 2. Own city at level 3 or 4 ready for upgrade
  const upgradeReady = BOARD.findIndex((t, i) =>
    t.type === 'city' && g.owners[i] === p.id && g.houses[i] >= 3 && g.houses[i] < RESORT_LEVEL
    && p.money >= getBuildCost(t, g.houses[i], g.houses[i] + 1) + FLIGHT_FEE
  );
  if (upgradeReady >= 0) return upgradeReady;

  // 3. Festival tile if player owns high-rent land
  const ownsAny = g.owners.some((o) => o === p.id);
  if (ownsAny && g.festivalTile == null && FESTIVAL_INDEX >= 0) return FESTIVAL_INDEX;

  // 4. Unowned city
  const unownedCity = BOARD.findIndex((t, i) => t.type === 'city' && !g.owners[i] && p.money >= t.price + FLIGHT_FEE);
  if (unownedCity >= 0) return unownedCity;

  return null;
}

module.exports = { stepBot };
