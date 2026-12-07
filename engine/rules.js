const {
  BOARD,
  HOTEL_LEVEL,
  RESORT_LEVEL,
  INFLATION_ROUND,
  INFLATION_MULTIPLIER,
  COLOR_GROUPS,
  SCENIC_INDICES,
  BOARD_SIDES,
} = require('./constants');

function isOwnable(tile) {
  return !!tile && (tile.type === 'city' || tile.type === 'scenic');
}

// Cost to upgrade 1 level from `fromLevel` (0..4) -> `fromLevel + 1` (1..5)
function getUpgradeStepCost(tile, fromLevel) {
  if (!tile || tile.type !== 'city') return 0;
  if (fromLevel >= HOTEL_LEVEL - 1) {
    // Level 3 -> 4 (Hotel) or 4 -> 5 (Resort) costs 1.5x houseCost
    return Math.round(tile.houseCost * 1.5);
  }
  return tile.houseCost;
}

function getBuildCost(tile, currentLevel, targetLevel) {
  let total = 0;
  for (let l = currentLevel; l < targetLevel; l++) {
    total += getUpgradeStepCost(tile, l);
  }
  return total;
}

function getInvestedValue(tile, level = 0) {
  if (!isOwnable(tile)) return 0;
  let total = tile.price;
  if (tile.type === 'city') {
    for (let l = 0; l < level; l++) {
      total += getUpgradeStepCost(tile, l);
    }
  }
  return total;
}

// Hostile Buyout = 2x total current value (land + built houses)
function getBuyoutPrice(tile, level = 0) {
  return getInvestedValue(tile, level) * 2;
}

// Selling 1 house level recovers 50% of that level's upgrade cost
function getSellHouseValue(tile, currentLevel) {
  if (!tile || tile.type !== 'city' || currentLevel <= 0) return 0;
  return Math.floor(getUpgradeStepCost(tile, currentLevel - 1) * 0.5);
}

// Selling entire tile recovers 50% of total invested value
function getSellTileValue(tile, level = 0) {
  return Math.floor(getInvestedValue(tile, level) * 0.5);
}

function hasColorMonopoly(g, playerId, group) {
  if (!playerId || !group || !COLOR_GROUPS[group]) return false;
  return COLOR_GROUPS[group].every((idx) => g.owners[idx] === playerId);
}

function getCompletedColorGroups(g, playerId) {
  if (!playerId) return [];
  return Object.keys(COLOR_GROUPS).filter((grp) => hasColorMonopoly(g, playerId, grp));
}

function getScenicCount(g, playerId) {
  if (!playerId) return 0;
  return SCENIC_INDICES.filter((idx) => g.owners[idx] === playerId).length;
}

function getRentAt(g, tileIndex) {
  const ownerId = g.owners[tileIndex];
  if (!ownerId) return 0;
  const tile = BOARD[tileIndex];
  if (!isOwnable(tile)) return 0;

  let rent = 0;
  if (tile.type === 'city') {
    const level = g.houses[tileIndex] || 0;
    rent = tile.rents[level] ?? tile.rents[0];
    if (hasColorMonopoly(g, ownerId, tile.group)) rent *= 2;
  } else if (tile.type === 'scenic') {
    const count = getScenicCount(g, ownerId);
    rent = tile.rents[Math.max(0, count - 1)] ?? tile.rents[0];
  }

  if (g.festivalTile === tileIndex) rent *= 2;
  if (g.tileRentMod?.[tileIndex]) rent *= g.tileRentMod[tileIndex];
  if (g.round > INFLATION_ROUND) rent *= INFLATION_MULTIPLIER;

  return Math.round(rent);
}

function getNetWorth(g, playerId) {
  const p = g.players.find((x) => x.id === playerId);
  if (!p) return 0;
  let total = p.money;
  for (let i = 0; i < BOARD.length; i++) {
    if (g.owners[i] === playerId) {
      total += getInvestedValue(BOARD[i], g.houses[i] || 0);
    }
  }
  return total;
}

function checkWinCondition(g) {
  const alive = g.players.filter((p) => p.alive);
  if (alive.length === 1) {
    return { winner: alive[0], reason: 'last_survivor', label: 'Người sống sót cuối cùng' };
  }
  for (const p of alive) {
    if (getCompletedColorGroups(g, p.id).length >= 3) {
      return { winner: p, reason: 'three_colors', label: 'Độc quyền 3 bộ màu' };
    }
    if (BOARD_SIDES.some((side) => side.every((idx) => g.owners[idx] === p.id))) {
      return { winner: p, reason: 'line_monopoly', label: 'Độc quyền 1 cạnh bàn cờ' };
    }
    if (getScenicCount(g, p.id) >= SCENIC_INDICES.length) {
      return { winner: p, reason: 'all_scenic', label: 'Độc quyền 4 Danh Thắng' };
    }
  }
  return null;
}

module.exports = {
  isOwnable,
  getUpgradeStepCost,
  getBuildCost,
  getInvestedValue,
  getBuyoutPrice,
  getSellHouseValue,
  getSellTileValue,
  hasColorMonopoly,
  getCompletedColorGroups,
  getScenicCount,
  getRentAt,
  getNetWorth,
  checkWinCondition,
};
