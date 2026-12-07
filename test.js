const assert = require('assert');
const g = require('./game');

function setup(n = 2) {
  const s = g.newGame('TEST');
  const tokens = [];
  for (let i = 0; i < n; i++) {
    const t = 't' + (i + 1);
    g.join(s, t, 'Player' + (i + 1), g.ICONS[i]);
    tokens.push(t);
  }
  g.act(s, tokens[0], 'start');
  return { s, tokens };
}

// 1. Board & Starting Money
assert.strictEqual(g.BOARD.length, 32, 'Board must have 32 tiles');
{
  const { s } = setup(2);
  assert.strictEqual(s.players[0].money, 2_000_000);
  assert.strictEqual(s.fsm, 'ROLL_DICE');
}

// 2. Pass Start (+300k)
{
  const { s, tokens } = setup(2);
  s.players[0].pos = 30;
  g.act(s, tokens[0], 'roll', [2, 3]); // lands on index 3 (Cà Mau), passes 0
  assert.strictEqual(s.players[0].pos, 3);
  assert.strictEqual(s.players[0].money, 2_300_000);
}

// 3. Doubles extra turn & 3 consecutive doubles -> Lost Island
{
  const { s, tokens } = setup(2);
  g.act(s, tokens[0], 'roll', [1, 2]); // -> 3 (Cà Mau)
  g.act(s, tokens[0], 'skip_action');
  assert.strictEqual(s.turn, 1);

  // Player 2 rolls 3 doubles in a row
  g.act(s, tokens[1], 'roll', [2, 2]); // double 1 -> pos 4 (Tax: 10% of 2M = 200k)
  assert.strictEqual(s.turn, 1);
  assert.strictEqual(s.fsm, 'ROLL_DICE');
  g.act(s, tokens[1], 'roll', [3, 3]); // double 2 -> pos 10 (Chance)
  if (s.players[1].island === 0 && s.status === 'playing') {
    if (s.fsm === 'TILE_ACTION') g.act(s, tokens[1], 'skip_action');
    assert.strictEqual(s.turn, 1);
    g.act(s, tokens[1], 'roll', [1, 1]); // double 3 -> Lost Island!
    assert.strictEqual(s.players[1].pos, g.ISLAND_INDEX);
    assert.strictEqual(s.players[1].island, 3);
    assert.strictEqual(s.turn, 0);
  }
}

// 4. Lost Island: 3 escape methods (bail, pass, 3-turn forced bail)
{
  const { s, tokens } = setup(2);
  s.players[0].pos = g.ISLAND_INDEX;
  s.players[0].island = 3;
  // Method A: Pay 500k bail before rolling
  g.act(s, tokens[0], 'pay_bail');
  assert.strictEqual(s.players[0].island, 0);
  assert.strictEqual(s.players[0].money, 1_500_000);

  // Method B: Use pass
  s.players[0].island = 3;
  s.players[0].pass = 1;
  g.act(s, tokens[0], 'use_pass');
  assert.strictEqual(s.players[0].island, 0);
  assert.strictEqual(s.players[0].pass, 0);

  // Method C: Fail 3 turns -> forced 500k bail and move
  s.players[0].island = 3;
  s.players[0].money = 2_000_000;
  g.act(s, tokens[0], 'roll', [1, 2]); // turn 1 fail -> island=2
  assert.strictEqual(s.players[0].island, 2);
  assert.strictEqual(s.turn, 1);
  g.act(s, tokens[1], 'roll', [1, 2]);
  g.act(s, tokens[1], 'skip_action');

  g.act(s, tokens[0], 'roll', [1, 2]); // turn 2 fail -> island=1
  assert.strictEqual(s.players[0].island, 1);
  g.act(s, tokens[1], 'roll', [1, 2]);
  g.act(s, tokens[1], 'skip_action');

  g.act(s, tokens[0], 'roll', [1, 3]); // turn 3 fail -> pay 500k & move 4 from 8 -> 12
  assert.strictEqual(s.players[0].island, 0);
  assert.strictEqual(s.players[0].pos, 12);
  assert.strictEqual(s.players[0].money, 1_500_000);
}

// 5. Instant build 3 houses, Hotel on revisit, Resort Level 5 immune to Buyout, Hostile Buyout 2x
{
  const { s, tokens } = setup(2);
  // P1 lands on Cần Thơ (index 1, price 60k, houseCost 40k) and builds 3 houses immediately
  g.act(s, tokens[0], 'roll', [0, 1]); // pos 1 (using custom dice [0,1] for exact test)
  g.act(s, tokens[0], 'buy_build', undefined, Math.random, { houses: 3 });
  assert.strictEqual(s.owners[1], 'p1');
  assert.strictEqual(s.houses[1], 3);
  assert.strictEqual(s.players[0].money, 2_000_000 - (60_000 + 3 * 40_000));
  // Turn passed to P2 (cannot upgrade to Hotel on same turn!)
  assert.strictEqual(s.turn, 1);

  // P2 lands on Cần Thơ -> pays rent (220k), then buys out at 2x (2 * 180k = 360k)
  g.act(s, tokens[1], 'roll', [0, 1]);
  assert.strictEqual(s.players[1].money, 2_000_000 - 220_000);
  assert.strictEqual(s.pendingAction, 'BUYOUT');
  g.act(s, tokens[1], 'buyout');
  assert.strictEqual(s.owners[1], 'p2');
  assert.strictEqual(s.houses[1], 3);
  assert.strictEqual(s.players[1].money, 2_000_000 - 220_000 - 360_000);

  // P2 revisits Cần Thơ -> upgrades to Hotel (level 4), then revisits -> Resort (level 5)
  s.turn = 1; s.fsm = 'ROLL_DICE'; s.players[1].pos = 0;
  g.act(s, tokens[1], 'roll', [0, 1]);
  g.act(s, tokens[1], 'buy_build', undefined, Math.random, { houses: 1 });
  assert.strictEqual(s.houses[1], 4);

  s.turn = 1; s.fsm = 'ROLL_DICE'; s.players[1].pos = 0;
  g.act(s, tokens[1], 'roll', [0, 1]);
  g.act(s, tokens[1], 'buy_build', undefined, Math.random, { houses: 1 });
  assert.strictEqual(s.houses[1], 5);

  // P1 lands on Level 5 Cần Thơ -> pays rent, NO buyout allowed!
  s.turn = 0; s.fsm = 'ROLL_DICE'; s.players[0].pos = 0;
  g.act(s, tokens[0], 'roll', [0, 1]);
  assert.notStrictEqual(s.pendingAction, 'BUYOUT');
}

// 6. Festival x2, World Tour next turn, Inflation round > 25, Debt Settlement
{
  const { s, tokens } = setup(2);
  s.owners[3] = 'p1'; // Cà Mau (base rent 20k)
  s.players[0].pos = 15;
  g.act(s, tokens[0], 'roll', [0, 1]); // lands on Lễ Hội Du Lịch (16)
  assert.strictEqual(s.pendingAction, 'FESTIVAL_PICK');
  g.act(s, tokens[0], 'pick_festival', undefined, Math.random, { tile: 3 });
  assert.strictEqual(s.festivalTile, 3);
  assert.strictEqual(g.getRentAt(s, 3), 40_000);

  // Inflation after round 25
  s.round = 26;
  assert.strictEqual(g.getRentAt(s, 3), 60_000);

  // World Tour
  s.turn = 0; s.fsm = 'ROLL_DICE'; s.players[0].pos = 23;
  g.act(s, tokens[0], 'roll', [0, 1]); // lands on 24
  assert.strictEqual(s.players[0].pendingWorldTour, true);
  s.turn = 0; s.fsm = 'ROLL_DICE';
  g.act(s, tokens[0], 'fly_to', undefined, Math.random, { tile: 5 }); // passes 0 (+300k), pays 100k fee
  assert.strictEqual(s.players[0].pos, 5);
  assert.strictEqual(s.players[0].pendingWorldTour, false);

  // Debt settlement: sell house / tile
  s.turn = 1; s.fsm = 'ROLL_DICE'; s.players[1].pos = 2; s.players[1].money = 10_000;
  s.owners[1] = 'p2'; s.houses[1] = 1;
  g.act(s, tokens[1], 'roll', [0, 1]); // lands on P1's Cà Mau (rent 60k -> p2 money = -50k)
  assert.strictEqual(s.pendingAction, 'DEBT_SETTLE');
  g.act(s, tokens[1], 'sell_house', undefined, Math.random, { tile: 1 }); // +20k -> -30k
  assert.strictEqual(s.pendingAction, 'DEBT_SETTLE');
  g.act(s, tokens[1], 'sell_tile', undefined, Math.random, { tile: 1 }); // +30k -> 0
  assert.strictEqual(s.players[1].money, 0);
  assert.strictEqual(s.pendingAction, null);
}

// 7. All 4 Instant Win Conditions
{
  // A: 3 Color Monopolies
  const { s } = setup(2);
  s.owners[1] = s.owners[3] = 'p1'; // Miền Tây
  s.owners[6] = s.owners[7] = 'p1'; // Di Sản
  s.owners[9] = s.owners[11] = 'p1'; // Tây Nguyên
  assert.strictEqual(g.checkWinCondition(s)?.reason, 'three_colors');

  // B: 4 Scenic Spots
  const { s: s2 } = setup(2);
  s2.owners[5] = s2.owners[12] = s2.owners[21] = s2.owners[28] = 'p1';
  assert.strictEqual(g.checkWinCondition(s2)?.reason, 'all_scenic');

  // C: Full Side of Board (side 0: indices 1, 3, 5, 6, 7)
  const { s: s3 } = setup(2);
  s3.owners[1] = s3.owners[3] = s3.owners[5] = s3.owners[6] = s3.owners[7] = 'p2';
  assert.strictEqual(g.checkWinCondition(s3)?.reason, 'line_monopoly');

  // D: Last Survivor
  const { s: s4, tokens: t4 } = setup(2);
  g.act(s4, t4[1], 'surrender');
  assert.strictEqual(s4.status, 'ended');
  assert.strictEqual(s4.winner, 'Player1');
}

// 8. Bot AI simulation (no crashes / no soft-locks)
{
  const s = g.newGame('BOTS');
  g.join(s, 'host', 'Host', '🐉');
  g.addBot(s, 'host');
  g.addBot(s, 'host');
  s.players[0].isBot = true; // let all 3 play as bots
  g.act(s, 'host', 'start');
  for (let step = 0; step < 150 && s.status === 'playing'; step++) {
    assert.strictEqual(g.stepBot(s), true, `Bot stuck at step ${step}, fsm=${s.fsm}, pending=${s.pendingAction}`);
  }
}

console.log('OK: all Business Tour rule & FSM checks passed');
