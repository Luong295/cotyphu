const BOARD = require('../public/board.json');

const START_MONEY = 2_000_000;
const START_BONUS = 300_000;
const ISLAND_BAIL = 500_000;
const ISLAND_MAX_TURNS = 3;
const FLIGHT_FEE = 100_000;

const MIN_PLAYERS = 2;
const MAX_PLAYERS = 4;

const MAX_INSTANT_HOUSES = 3;
const HOTEL_LEVEL = 4;
const RESORT_LEVEL = 5;

const INFLATION_ROUND = 25;
const INFLATION_MULTIPLIER = 1.5;

const TURN_TIMEOUT_MS = 35_000;
const BOT_STEP_MS = 800;

const ISLAND_INDEX = BOARD.findIndex((t) => t.type === 'island');
const FESTIVAL_INDEX = BOARD.findIndex((t) => t.type === 'festival');
const WORLD_TOUR_INDEX = BOARD.findIndex((t) => t.type === 'worldtour');

// Color groups (cities only)
const COLOR_GROUPS = {};
BOARD.forEach((t, i) => {
  if (t.type === 'city' && t.group) {
    (COLOR_GROUPS[t.group] ??= []).push(i);
  }
});

// 4 Scenic / Beach tiles
const SCENIC_INDICES = BOARD.map((t, i) => (t.type === 'scenic' ? i : -1)).filter((i) => i >= 0);

// 4 Sides of the 32-tile board (ownable tiles on each side)
const BOARD_SIDES = [0, 1, 2, 3].map((side) => {
  const start = side * 8 + 1;
  const end = side * 8 + 7;
  const tiles = [];
  for (let i = start; i <= end; i++) {
    if (BOARD[i].type === 'city' || BOARD[i].type === 'scenic') tiles.push(i);
  }
  return tiles;
});

const PLAYER_COLORS = ['#ef4444', '#3b82f6', '#10b981', '#f59e0b'];
const ICONS = ['🐉', '🐯', '🐼', '🦄', '🐃', '🛵', '🚀', '⛵', '🌸', '⚽', '🎸', '🍜'];
const BOT_NAMES = ['Bot Minh', 'Bot Lan', 'Bot Hùng', 'Bot Thảo'];

const CHANCE_CARDS = [
  { id: 'lotto',     text: 'Trúng thưởng du lịch Việt Nam', money: 250_000 },
  { id: 'tax_ref',   text: 'Hoàn thuế doanh nghiệp', money: 180_000 },
  { id: 'fine',      text: 'Vi phạm quy định xây dựng, nộp phạt', money: -150_000 },
  { id: 'repair',    text: 'Bảo trì hạ tầng đô thị', money: -120_000 },
  { id: 'bonus',     text: 'Cổ tức bất động sản tăng mạnh', money: 200_000 },
  { id: 'to_start',  text: 'Bay thẳng về ô Xuất Phát (+300.000đ)', toTile: 0, collectStart: true },
  { id: 'to_hcm',    text: 'Công tác khẩn cấp tại TP. Hồ Chí Minh', toTile: 31, collectStart: true },
  { id: 'to_flight', text: 'Nhận vé mời Chuyến Bay Xuyên Việt', toTile: WORLD_TOUR_INDEX, collectStart: true },
  { id: 'to_island', text: 'Gặp lốc xoáy ngoài khơi! Đưa thẳng vào Đảo Hoang', toIsland: true },
  { id: 'pass',      text: 'Thẻ Miễn phí thoát Đảo Hoang (giữ đến khi dùng)', pass: true },
  { id: 'rent_up',   text: 'Kích cầu du lịch: Tăng +50% tiền thuê 1 ô đất của bạn', rentMod: 1.5 },
  { id: 'rent_down', text: 'Suy thoái cục bộ: Giảm 50% tiền thuê 1 ô đất của bạn', rentMod: 0.5 },
  { id: 'disaster',  text: 'Thiên tai bão lũ: Giảm 1 cấp nhà ở ô có cấp cao nhất của bạn', disaster: true },
];

module.exports = {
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
  INFLATION_MULTIPLIER,
  TURN_TIMEOUT_MS,
  BOT_STEP_MS,
  ISLAND_INDEX,
  FESTIVAL_INDEX,
  WORLD_TOUR_INDEX,
  COLOR_GROUPS,
  SCENIC_INDICES,
  BOARD_SIDES,
  PLAYER_COLORS,
  ICONS,
  BOT_NAMES,
  CHANCE_CARDS,
};
