// Rule self-check: node test.js
const assert = require('assert');
const { newGame, join, act, publicState, tick } = require('./game');

const A = 'a'.repeat(32), B = 'b'.repeat(32), C = 'c'.repeat(32);
const g = newGame('TEST');
join(g, A, 'An', '🐼'); join(g, B, 'Bình', '<img>');
assert.strictEqual(g.players[0].icon, '🐼', 'chosen icon is kept');
assert.strictEqual(g.players[1].icon, '🐯', 'unknown icon falls back to a default');
assert.strictEqual(join(g, A, 'An').id, 'p1', 'rejoin with same token returns same player');
assert.throws(() => act(g, B, 'start'), /chủ phòng/);
act(g, A, 'start');
assert.throws(() => join(g, C, 'Chi'), /đã bắt đầu/);
assert.throws(() => act(g, B, 'roll'), /lượt/);

act(g, A, 'roll', [2, 3]);                       // An -> 5 Cần Thơ
assert.strictEqual(g.rolls, 1);
assert.deepStrictEqual(g.lastMove, { id: 'p1', from: 0 });
assert.strictEqual(g.players[0].pos, 5);
act(g, A, 'buy');
assert.strictEqual(g.players[0].money, 1400);
assert.strictEqual(g.owners[5], 'p1');
assert.throws(() => act(g, A, 'buy'), /Không thể mua/);
act(g, A, 'end');

act(g, B, 'roll', [1, 4]);                       // Bình -> 5, pays 25 rent
assert.strictEqual(g.players[1].money, 1475);
assert.strictEqual(g.players[0].money, 1425);
act(g, B, 'end');

g.players[0].pos = 3;                            // An lands on own land -> build a house
act(g, A, 'roll', [1, 1]);
act(g, A, 'build');
assert.strictEqual(g.houses[5], 1);
assert.strictEqual(g.players[0].money, 1375);
assert.throws(() => act(g, A, 'build'), /1 lần/);
act(g, A, 'end');
g.players[1].pos = 3;                            // Bình -> 5 with 1 house: rent 25 * 2
act(g, B, 'roll', [1, 1]);
assert.strictEqual(g.players[1].money, 1425);
assert.strictEqual(g.players[0].money, 1425);
assert.throws(() => act(g, B, 'build'), /đất của bạn/);
act(g, B, 'end');

g.players[0].pos = 22;                           // pass start: +200
act(g, A, 'roll', [1, 2]);
assert.strictEqual(g.players[0].pos, 1);
assert.strictEqual(g.players[0].money, 1625);
act(g, A, 'end');

g.players[1].pos = 16;                           // Bình -> 18 "Vào tù" -> jail tile 6
act(g, B, 'roll', [1, 1]);
assert.strictEqual(g.players[1].pos, 6);
assert.strictEqual(g.players[1].jail, 3);
act(g, B, 'end');
act(g, A, 'roll', [1, 1]); act(g, A, 'end');     // An 1 -> 3
act(g, B, 'roll', [1, 2]);                       // no doubles: stays
assert.strictEqual(g.players[1].pos, 6);
assert.strictEqual(g.players[1].jail, 2);
assert.strictEqual(g.lastMove, null);
act(g, B, 'end');
act(g, A, 'roll', [2, 2]); act(g, A, 'end');     // An 3 -> 7
act(g, B, 'roll', [3, 3]);                       // doubles: out and moves 6 -> 12
assert.strictEqual(g.players[1].jail, 0);
assert.strictEqual(g.players[1].pos, 12);
act(g, B, 'end');
act(g, A, 'roll', [1, 1]); act(g, A, 'end');     // An 7 -> 9
Object.assign(g.players[1], { pos: 6, jail: 1 }); // last try fails: pay bail 50 and move 6 -> 9
act(g, B, 'roll', [1, 2]);
assert.strictEqual(g.players[1].jail, 0);
assert.strictEqual(g.players[1].pos, 9);
assert.strictEqual(g.players[1].money, 1375);
act(g, B, 'end');
act(g, A, 'roll', [1, 1]); act(g, A, 'end');     // An 9 -> 11
const card = (k) => () => (k + 0.5) / 11;        // pick chance card k
assert.strictEqual(g.players[0].money, 1625);
assert.strictEqual(g.players[1].money, 1375);

g.players[1].pos = 0;                            // Bình -> 2 chance: birthday, An gives 20
act(g, B, 'roll', [1, 1], card(7));
assert.strictEqual(g.players[1].money, 1395);
assert.strictEqual(g.players[0].money, 1605);
act(g, B, 'end');

g.players[0].pos = 3;                            // An on own land with 3 houses -> hotel for full price
g.houses[5] = 3;
act(g, A, 'roll', [1, 1]);
act(g, A, 'build');
assert.strictEqual(g.houses[5], 4);
assert.strictEqual(g.players[0].money, 1505);
g.built = false;
assert.throws(() => act(g, A, 'build'), /khách sạn/);
act(g, A, 'end');

g.players[1].pos = 3;                            // Bình pays hotel rent 25 * 6
act(g, B, 'roll', [1, 1]);
assert.strictEqual(g.players[1].money, 1245);
assert.strictEqual(g.players[0].money, 1655);
act(g, B, 'end');

g.players[0].pos = 0;                            // An -> chance: repairs, 1 hotel = 100
act(g, A, 'roll', [1, 1], card(10));
assert.strictEqual(g.players[0].money, 1555);
act(g, A, 'end');
g.players[1].pos = 17;                           // Bình -> 19 chance: go to jail
act(g, B, 'roll', [1, 1], card(9));
assert.strictEqual(g.players[1].pos, 6);
assert.strictEqual(g.players[1].jail, 3);
g.players[1].jail = 0;
act(g, B, 'end');
act(g, A, 'roll', [1, 1]); act(g, A, 'end');     // An 2 -> 4 tax

g.players[1].money = 50;                         // Bình lands on tax 100 -> bankrupt, An wins
g.players[1].pos = 0;
act(g, B, 'roll', [1, 3]);
assert.strictEqual(g.players[1].alive, false);
assert.strictEqual(g.status, 'ended');
assert.strictEqual(g.winner, 'An');
assert.ok(!JSON.stringify(publicState(g)).includes(A), 'tokens are not leaked');
// Auto end of turn 10 s after the roll.
const g2 = newGame('TICK');
join(g2, A, 'An'); join(g2, B, 'Bình');
act(g2, A, 'start');
assert.strictEqual(tick(g2), false, 'nothing to end before a roll');
act(g2, A, 'roll', [3, 4]);                      // -> 7 Vĩnh Long, no chance card
assert.ok(publicState(g2).endsIn > 9000 && publicState(g2).endsIn <= 10000);
assert.strictEqual(tick(g2, g2.deadline - 1), false, 'not yet');
assert.strictEqual(tick(g2, g2.deadline), true, 'time is up');
assert.strictEqual(g2.turn, 1);
assert.strictEqual(g2.phase, 'roll');
assert.strictEqual(publicState(g2).endsIn, null);
act(g2, B, 'roll', [1, 1]);                      // -> 2 chance: card recorded for the client animation
assert.strictEqual(g2.card.n, 1);
assert.strictEqual(g2.card.id, 'p2');
console.log('OK: all rule checks passed');
