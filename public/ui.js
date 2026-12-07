// UI shared by both versions; net.js provides `net.join(room, name, token)` and `net.send(type)`,
// and calls onJoined(playerId), onState(state), showError(msg).
const $ = (s) => document.querySelector(s);
let BOARD = [], state = null, me = null;

const token = localStorage.cotyphuToken ||= Array.from(crypto.getRandomValues(new Uint8Array(16)),
  (b) => b.toString(16).padStart(2, '0')).join('');
$('#name').value = localStorage.cotyphuName || '';

// Keep in sync with ICONS in game.js / Game.php (the server rejects anything else).
const ICONS = ['🐉', '🐯', '🐼', '🦄', '🐃', '🛵', '🚀', '⛵', '🌸', '⚽', '🎸', '🍜'];
// A saved icon may no longer be in the list; something must always be checked or joining fails.
const savedIcon = ICONS.includes(localStorage.cotyphuIcon) ? localStorage.cotyphuIcon : ICONS[0];
$('#iconPick').append(...ICONS.map((ic) => {
  const l = document.createElement('label');
  l.innerHTML = '<input type="radio" name="icon"><span></span>';
  Object.assign(l.firstChild, { value: ic, checked: ic === savedIcon });
  l.lastChild.textContent = ic;
  return l;
}));

// Player token: their icon on their colour.
function tokenEl(p) {
  const d = document.createElement('span');
  d.className = 'token';
  d.style.background = p.color;
  d.textContent = p.icon || '';
  d.title = p.name;
  return d;
}

// Tile i -> [row, col] on a square ring of side S+1 cells (S = tiles per side), clockwise from top-left.
let S = 5;
function cell(i) {
  if (i <= S) return [1, i + 1];
  if (i <= 2 * S) return [i - S + 1, S + 1];
  if (i <= 3 * S) return [S + 1, 3 * S - i + 1];
  return [4 * S - i + 1, 1];
}
// Keep in sync with buildCost/rentOf in game.js / Game.php.
const HOTEL = 4; // building level: 0-3 houses, 4 = hotel
const buildCost = (t, h) => (h >= 3 ? t.price : Math.floor(t.price / 2));
const rentOf = (t, h) => t.rent * (h >= HOTEL ? 6 : 1 + h);

fetch('board.json').then((r) => r.json()).then((b) => {
  BOARD = b;
  S = b.length / 4;
  $('#board').style.gridTemplate = `repeat(${S + 1}, 1fr) / repeat(${S + 1}, 1fr)`;
  $('#center').style.gridArea = `2 / 2 / ${S + 1} / ${S + 1}`;
  b.forEach((t, i) => {
    const d = document.createElement('div');
    d.className = 'tile ' + t.type;
    d.id = 'tile' + i;
    [d.style.gridRow, d.style.gridColumn] = cell(i);
    d.innerHTML = '<b></b><span class="pic" aria-hidden="true"></span><span class="price"></span><div class="tokens"></div>';
    d.querySelector('b').textContent = t.name;
    d.querySelector('.pic').textContent = t.img || '';
    d.querySelector('.price').textContent =
      t.type === 'city' ? `${t.price}$ · thuê ${t.rent}$` : t.type === 'tax' ? `-${t.amount}$` : '';
    $('#board').append(d);
  });
  if (state) render();
});

$('#newRoom').onclick = () => {
  $('#room').value = Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0');
};
$('#joinForm').onsubmit = (e) => {
  e.preventDefault();
  const name = $('#name').value.trim(), room = $('#room').value.trim().toUpperCase();
  const icon = $('#iconPick input:checked').value;
  localStorage.cotyphuName = name;
  localStorage.cotyphuIcon = icon;
  net.join(room, name, token, icon);
};
for (const [id, type] of [['#btnStart', 'start'], ['#btnRoll', 'roll'], ['#btnBuy', 'buy'], ['#btnBuild', 'build'], ['#btnEnd', 'end']]) {
  $(id).onclick = () => net.send(type);
}
$('#btnQuit').onclick = () => { if (confirm('Bạn chắc chắn muốn đầu hàng?')) net.send('surrender'); };

function onJoined(id) {
  me = id;
  $('#lobby').hidden = true;
  $('#game').hidden = false;
}

function onState(s) {
  toastNew(s);
  const prev = state;
  state = s;
  if (BOARD.length) render();
  moneyFx(prev, s);
  cardFx(s);
  deadlineAt = s.status === 'playing' && s.endsIn != null ? performance.now() + s.endsIn : null;
  showTimer();
}

// Effects wait for the dice and the token walk to finish, so they show when the token arrives.
const afterWalk = (fn) => (walk || rollTimer ? setTimeout(() => afterWalk(fn), 150) : fn());

// Auto end of turn: count down locally from the server's endsIn (no clock-skew issues).
let deadlineAt = null;
const timerEl = Object.assign(document.createElement('p'), { id: 'timer' });
$('#status').after(timerEl);
function showTimer() {
  const left = deadlineAt == null ? null : Math.max(0, Math.ceil((deadlineAt - performance.now()) / 1000));
  const text = left == null ? '' : `⏳ Tự kết thúc lượt sau ${left}s`;
  if (timerEl.textContent !== text) timerEl.textContent = text;
}
setInterval(showTimer, 250);

// +/- money: a number floats up next to every player whose money changed.
function moneyFx(prev, s) {
  if (!prev || prev.code !== s.code) return;
  for (const p of s.players) {
    const diff = p.money - (prev.players.find((x) => x.id === p.id)?.money ?? p.money);
    if (diff) afterWalk(() => moneyPop(p.id, diff));
  }
}
function moneyPop(id, diff) {
  const li = $('#players').children[state.players.findIndex((p) => p.id === id)];
  if (!li) return;
  const r = li.getBoundingClientRect(), el = document.createElement('div');
  el.className = 'money-pop ' + (diff > 0 ? 'plus' : 'minus');
  el.textContent = `${diff > 0 ? '+' : '−'}${Math.abs(diff)}$`;
  Object.assign(el.style, { left: `${r.right + 6}px`, top: `${r.top}px` });
  document.body.append(el);
  li.classList.add(diff > 0 ? 'gain' : 'loss');
  setTimeout(() => el.remove(), 1700);
}

// Chance card: flip a card showing what was drawn (server bumps card.n for every draw).
let shownCard = null;
function cardFx(s) {
  const n = s.card?.n ?? 0;
  if (shownCard != null && n > shownCard) { const c = s.card; afterWalk(() => showCard(c)); }
  if (shownCard == null || n > shownCard) shownCard = n;
}
function showCard(c) {
  const who = state.players.find((p) => p.id === c.id);
  const el = document.createElement('div');
  el.className = 'chance-card';
  el.setAttribute('aria-hidden', 'true'); // the same text is already in the log
  el.innerHTML = '<div class="inner"><div class="back">🎁<b>CƠ HỘI</b></div>'
    + '<div class="front"><small></small><p></p><strong></strong></div></div>';
  el.querySelector('small').textContent = `${who?.icon ?? ''} ${who?.name ?? ''} rút được`;
  el.querySelector('p').textContent = c.text;
  const amt = el.querySelector('strong');
  amt.textContent = c.delta ? `${c.delta > 0 ? '+' : '−'}${Math.abs(c.delta)}$` : '';
  amt.className = c.delta > 0 ? 'plus' : 'minus';
  document.querySelectorAll('.chance-card').forEach((x) => x.remove());
  document.body.append(el);
  setTimeout(() => el.remove(), 3600);
}

// Event pop-ups: show log lines added since the last state (logN counts every line ever logged).
// Nothing pops on first load / rejoin; ?? 0 covers PHP rooms saved before logN existed.
let seenLogN = null;
function toastNew(s) {
  const n = s.logN ?? 0, fresh = seenLogN == null ? 0 : Math.min(n - seenLogN, s.log.length);
  if (seenLogN == null || n > seenLogN) seenLogN = n;
  for (const m of fresh > 0 ? s.log.slice(-fresh) : []) {
    const box = $('#toasts'), el = Object.assign(document.createElement('div'), { className: 'toast', textContent: m });
    box.append(el);
    while (box.children.length > 4) box.firstChild.remove();
    setTimeout(() => el.remove(), 4500);
  }
}

let msgTimer;
function showError(m) {
  $('#msg').textContent = m;
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => ($('#msg').textContent = ''), 3000);
}

function render() {
  const s = state, cur = s.players[s.turn], myTurn = s.status === 'playing' && cur?.id === me;
  const byId = Object.fromEntries(s.players.map((p) => [p.id, p]));
  renderDice(s); // first: a new roll must start the walk before tokens are drawn
  $('#roomCode').textContent = s.code;
  $('#status').textContent = s.status === 'waiting' ? `Đang chờ người chơi (${s.players.length}/6)…`
    : s.status === 'ended' ? `🏆 ${s.winner} thắng!`
    : myTurn ? 'Đến lượt bạn!' : `Lượt của ${cur.name}`;

  $('#players').replaceChildren(...s.players.map((p, i) => {
    const li = document.createElement('li');
    li.className = (s.status === 'playing' && i === s.turn ? 'turn ' : '') + (p.alive ? '' : 'out');
    li.append(tokenEl(p), document.createElement('span'));
    li.lastChild.textContent = `${p.name}${p.id === me ? ' (bạn)' : ''} — ${p.money}$${p.jail ? ' 🔒 trong tù' : ''}`;
    return li;
  }));

  BOARD.forEach((t, i) => {
    const el = $('#tile' + i), owner = byId[s.owners[i]], h = s.houses?.[i] ?? 0;
    el.style.borderColor = owner ? owner.color : '';
    if (t.type === 'city') el.querySelector('.price').textContent =
      `${h >= HOTEL ? '🏨' : '🏠'.repeat(h)} ${owner ? '' : t.price + '$ · '}thuê ${rentOf(t, h)}$`.trim();
    el.querySelector('.tokens').replaceChildren(...s.players
      .filter((p) => (walk?.id === p.id ? walk.pos === i : p.alive && p.pos === i))
      .map((p) => {
        const t = tokenEl(p);
        if (walk?.id === p.id) t.classList.add('hop');
        return t;
      }));
  });

  const tile = cur && BOARD[cur.pos];
  $('#btnStart').hidden = s.status !== 'waiting';
  $('#btnStart').disabled = s.players[0]?.id !== me || s.players.length < 2;
  $('#btnRoll').disabled = !(myTurn && s.phase === 'roll');
  $('#btnBuy').disabled = !(myTurn && s.phase === 'act' && tile.type === 'city' && !s.owners[cur.pos] && cur.money >= tile.price);
  const lvl = s.houses?.[cur?.pos] ?? 0;
  const canBuild = myTurn && s.phase === 'act' && tile.type === 'city' && s.owners[cur.pos] === me && !s.built
    && lvl < HOTEL && cur.money >= buildCost(tile, lvl);
  $('#btnBuild').disabled = !canBuild;
  $('#btnBuild').textContent = tile?.type !== 'city' || lvl >= HOTEL ? 'Xây nhà'
    : `${lvl >= 3 ? 'Xây khách sạn' : 'Xây nhà'} (${buildCost(tile, lvl)}$)`;
  $('#btnEnd').disabled = !(myTurn && s.phase === 'act');
  $('#btnQuit').disabled = !(s.status === 'playing' && byId[me]?.alive);
  $('#log').replaceChildren(...s.log.slice().reverse().map((m) => Object.assign(document.createElement('li'), { textContent: m })));
}

// Dice: when a new roll arrives (rolls counter changed), shake and flick random faces before showing the result.
const FACE = (n) => String.fromCodePoint(0x267f + n); // ⚀..⚅
let shownRolls = null, rollTimer = null;
function renderDice(s) {
  const el = $('#dice');
  const showResult = () => {
    el.classList.remove('rolling');
    el.removeAttribute('aria-busy');
    const d = state.dice, text = d ? `${FACE(d[0])} ${FACE(d[1])}  = ${d[0] + d[1]}` : '';
    if (el.textContent !== text) el.textContent = text; // rewriting the same text makes screen readers repeat it
  };
  // Only a higher count is a new roll: a late, stale poll response (PHP) must not replay the animation.
  // No animation on first load / rejoin.
  const isNewRoll = shownRolls != null && s.rolls > shownRolls;
  if (shownRolls == null || s.rolls > shownRolls) shownRolls = s.rolls;
  if (isNewRoll && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    startWalk(s);
    clearInterval(rollTimer);
    el.classList.add('rolling');
    el.setAttribute('aria-busy', 'true'); // screen readers announce the result, not every flicker
    let ticks = 0;
    const rnd = () => FACE(1 + Math.floor(Math.random() * 6));
    rollTimer = setInterval(() => {
      if (++ticks > 10) { clearInterval(rollTimer); rollTimer = null; return showResult(); }
      el.textContent = `${rnd()} ${rnd()}`;
    }, 70);
  } else if (!rollTimer) showResult();
}

// Token walk: after the dice settle, step the mover one tile at a time from lastMove.from,
// then hand back to the real position (which may differ, e.g. a chance card sending them to Start).
let walk = null, walkTimer = null;
function startWalk(s) {
  const m = s.lastMove;
  if (!m || !s.dice) return;
  clearInterval(walkTimer);
  const steps = s.dice[0] + s.dice[1];
  let n = 0;
  walk = { id: m.id, pos: m.from };
  walkTimer = setInterval(() => {
    if (rollTimer) return; // wait for the dice animation to finish
    if (++n > steps) { clearInterval(walkTimer); walk = null; }
    else walk.pos = (m.from + n) % BOARD.length;
    render();
  }, 220);
}
