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

g.players[0].pos = 30;                           // pass start: +200
act(g, A, 'roll', [1, 2]);
assert.strictEqual(g.players[0].pos, 1);
assert.strictEqual(g.players[0].money, 1625);
act(g, A, 'end');

g.players[1].pos = 22;                           // Bình -> 24 "Vào tù" -> jail tile 8
act(g, B, 'roll', [1, 1]);
assert.strictEqual(g.players[1].pos, 8);
assert.strictEqual(g.players[1].jail, 3);
act(g, B, 'end');
act(g, A, 'roll', [1, 1]); act(g, A, 'end');     // An 1 -> 3
act(g, B, 'roll', [1, 2]);                       // no doubles: stays
assert.strictEqual(g.players[1].pos, 8);
assert.strictEqual(g.players[1].jail, 2);
assert.strictEqual(g.lastMove, null);
act(g, B, 'end');
act(g, A, 'roll', [2, 2]); act(g, A, 'end');     // An 3 -> 7 power plant
act(g, B, 'roll', [2, 2]);                       // doubles: out and moves 8 -> 12 bus station
assert.strictEqual(g.players[1].jail, 0);
assert.strictEqual(g.players[1].pos, 12);
act(g, B, 'end');
act(g, A, 'roll', [2, 3]); act(g, A, 'end');     // An 7 -> 12
Object.assign(g.players[1], { pos: 8, jail: 1 }); // last try fails: pay bail 50 and move 8 -> 11
act(g, B, 'roll', [1, 2]);
assert.strictEqual(g.players[1].jail, 0);
assert.strictEqual(g.players[1].pos, 11);
assert.strictEqual(g.players[1].money, 1375);
act(g, B, 'end');
act(g, A, 'roll', [1, 2]); act(g, A, 'end');     // An 12 -> 15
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
g.players[1].pos = 27;                           // Bình -> 29 chance: go to jail
act(g, B, 'roll', [1, 1], card(9));
assert.strictEqual(g.players[1].pos, 8);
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
act(g2, A, 'roll', [3, 4]);                      // -> 7 power plant, no card
assert.ok(publicState(g2).endsIn > 9000 && publicState(g2).endsIn <= 10000);
assert.strictEqual(tick(g2, g2.deadline - 1), false, 'not yet');
assert.strictEqual(tick(g2, g2.deadline), true, 'time is up');
assert.strictEqual(g2.turn, 1);
assert.strictEqual(g2.phase, 'roll');
assert.strictEqual(publicState(g2).endsIn, null);
act(g2, B, 'roll', [1, 1]);                      // -> 2 chance: card recorded for the client animation
assert.strictEqual(g2.card.n, 1);
assert.strictEqual(g2.card.id, 'p2');
// Doubles, region groups, buying out, selling land.
const g3 = newGame('BIZ');
join(g3, A, 'An'); join(g3, B, 'Bình');
act(g3, A, 'start');
const [pa, pb] = g3.players;
act(g3, A, 'roll', [2, 2]);                      // 0 -> 4 tax 100; a double: roll again
assert.strictEqual(g3.again, true);
assert.strictEqual(pa.money, 1400);
act(g3, A, 'roll', [1, 2]);                      // 4 -> 7 power plant
assert.strictEqual(pa.pos, 7);
assert.strictEqual(g3.again, false);
assert.throws(() => act(g3, A, 'roll'), /đã gieo/);
act(g3, A, 'end');

act(g3, B, 'roll', [3, 3]); act(g3, B, 'roll', [1, 1]); // 0 -> 6 bus station -> 8 visiting jail
act(g3, B, 'roll', [2, 2]);                      // third double in a row: straight to jail
assert.strictEqual(pb.pos, 8);
assert.strictEqual(pb.jail, 3);
assert.strictEqual(g3.again, false);
pb.jail = 0; pb.pos = 0;
act(g3, B, 'end');

for (const i of [1, 3, 5]) g3.owners[i] = 'p1'; // An owns all of Miền Tây
act(g3, A, 'roll', [3, 5]); act(g3, A, 'end');   // An 7 -> 15
act(g3, B, 'roll', [1, 2]);                      // Bình -> 3: rent 15 x2 for the full region
assert.strictEqual(pb.money, 1470);
assert.strictEqual(pa.money, 1430);
act(g3, B, 'buyout');                            // offer for Bạc Liêu: 60 * 1.5, An must agree
assert.strictEqual(g3.owners[3], 'p1');
assert.deepStrictEqual([g3.offer.to, g3.offer.price], ['p1', 90]);
assert.throws(() => act(g3, B, 'end'), /Đang chờ An/);
assert.throws(() => act(g3, B, 'accept'), /Không có đề nghị/); // only the owner answers
act(g3, A, 'decline');
assert.strictEqual(g3.owners[3], 'p1');
assert.strictEqual(pb.money, 1470);
assert.throws(() => act(g3, B, 'buyout'), /1 lần/); // one attempt per turn
g3.built = false;
act(g3, B, 'buyout');
assert.strictEqual(tick(g3, g3.offer.until - 1), false);
assert.strictEqual(tick(g3, g3.offer.until), true); // no answer in time: cancelled
assert.strictEqual(g3.offer, null);
assert.strictEqual(g3.owners[3], 'p1');
assert.strictEqual(g3.turn, 1);                  // the buyer's turn goes on
g3.built = false;
act(g3, B, 'buyout');
act(g3, A, 'accept');
assert.strictEqual(g3.owners[3], 'p2');
assert.strictEqual(pb.money, 1380);
assert.strictEqual(pa.money, 1520);
assert.throws(() => act(g3, B, 'buyout'), /người khác/);
act(g3, B, 'end');

pa.money = 100;                                  // tax 150 with 100 cash: sells Cà Mau (30) then Cần Thơ (50)
act(g3, A, 'roll', [1, 2]);                      // 15 -> 18 tax
assert.strictEqual(pa.alive, true);
assert.strictEqual(pa.money, 30);
assert.strictEqual(g3.owners[1], null);
assert.strictEqual(g3.owners[5], null);
act(g3, A, 'end');
act(g3, B, 'sell', undefined, undefined, { tile: 3 }); // sell own land any time on your turn: 60 / 2
assert.strictEqual(pb.money, 1410);
assert.strictEqual(g3.owners[3], null);
assert.throws(() => act(g3, B, 'sell', undefined, undefined, { tile: 3 }), /đất của bạn/);
// Power / water plants, bus stations, Khí vận cards, airport.
const g4 = newGame('UTIL');
join(g4, A, 'An'); join(g4, B, 'Bình');
act(g4, A, 'start');
const [qa, qb] = g4.players;
const chest = (k) => () => (k + 0.5) / 10;       // pick Khí vận card k
act(g4, A, 'roll', [3, 4]);                      // -> 7 power plant
act(g4, A, 'buy');
assert.strictEqual(qa.money, 1350);
assert.throws(() => (g4.built = false, act(g4, A, 'build')), /Chỉ xây/);
act(g4, A, 'end');
act(g4, B, 'roll', [3, 4]);                      // -> 7: rent = dice 7 x4
assert.strictEqual(qb.money, 1472);
assert.strictEqual(qa.money, 1378);
assert.throws(() => act(g4, B, 'buyout'), /nhà máy/);
act(g4, B, 'end');
act(g4, A, 'roll', [1, 2], chest(0)); act(g4, A, 'end'); // An 7 -> 10 Khí vận: +100
assert.strictEqual(qa.money, 1478);
g4.owners[22] = 'p1';                            // An owns both plants
qb.pos = 20;
act(g4, B, 'roll', [1, 1]);                      // -> 22 water plant: dice 2 x10
assert.strictEqual(qb.money, 1452);
assert.strictEqual(qa.money, 1498);
act(g4, B, 'end');
qa.pos = 8;
act(g4, A, 'roll', [1, 1], chest(7));            // -> 10 Khí vận: free-from-jail pass
assert.strictEqual(qa.pass, true);
assert.strictEqual(g4.card.deck, 'chest');
act(g4, A, 'end');
qb.pos = 23;
act(g4, B, 'roll', [1, 1], chest(0));            // -> 25 Khí vận: +100
assert.strictEqual(qb.money, 1552);
act(g4, B, 'end');
qa.pos = 22;
act(g4, A, 'roll', [1, 1]);                      // -> 24 Vào tù, the pass is used
assert.strictEqual(qa.pos, 8);
assert.strictEqual(qa.jail, 0);
assert.strictEqual(qa.pass, false);
act(g4, A, 'end');
g4.owners[6] = g4.owners[12] = 'p1';             // An owns 2 bus stations: rent 50
qb.pos = 4;
act(g4, B, 'roll', [1, 1]);                      // -> 6
assert.strictEqual(qb.money, 1502);
assert.throws(() => act(g4, B, 'buyout'), /bến xe/);
act(g4, B, 'end');
qa.pos = 14;
act(g4, A, 'roll', [1, 1]);                      // -> 16 airport: choose where to fly
assert.strictEqual(g4.fly, true);
assert.throws(() => act(g4, A, 'fly', undefined, undefined, { tile: 16 }), /ô khác/);
act(g4, A, 'fly', undefined, undefined, { tile: 31 }); // fly to TP.HCM: no buying there
assert.strictEqual(qa.pos, 31);
assert.throws(() => act(g4, A, 'buy'), /bay tới/);
assert.throws(() => act(g4, A, 'fly', undefined, undefined, { tile: 30 }), /Sân bay/);
act(g4, A, 'end');
g4.owners[30] = 'p1';
qb.pos = 14; const before = qb.money;
act(g4, B, 'roll', [1, 1]);                      // -> 16, fly to An's Hà Nội: pays rent 90
act(g4, B, 'fly', undefined, undefined, { tile: 30 });
assert.strictEqual(qb.money, before - 90);
act(g4, B, 'end');
qa.pos = 14;
act(g4, A, 'roll', [1, 1]);
act(g4, A, 'fly', undefined, undefined, { tile: 3 }); // flying past Start pays the salary
assert.strictEqual(qa.money, 1498 + 50 + 90 + 200);
console.log('OK: all rule checks passed');
