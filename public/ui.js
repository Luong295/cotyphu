const $ = (s) => document.querySelector(s);
let BOARD = [], state = null, me = null;

const ICONS = ['🐉', '🐯', '🐼', '🦄', '🐃', '🛵', '🚀', '⛵', '🌸', '⚽', '🎸', '🍜'];
const savedIcon = ICONS.includes(localStorage.cotyphuIcon) ? localStorage.cotyphuIcon : ICONS[0];
$('#iconPick').append(...ICONS.map((ic) => {
  const l = document.createElement('label');
  l.innerHTML = '<input type="radio" name="icon"><span></span>';
  Object.assign(l.firstChild, { value: ic, checked: ic === savedIcon });
  l.lastChild.textContent = ic;
  return l;
}));

const fmt = (n) => `${Number(n || 0).toLocaleString('vi-VN')}đ`;
const fmtShort = (n) => {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return `${n}`;
};

// Rule helpers mirrored for UI previews
const HOTEL_LEVEL = 4;
const RESORT_LEVEL = 5;
const INFLATION_ROUND = 25;
const getUpgradeStepCost = (t, fromLevel) => (fromLevel >= HOTEL_LEVEL - 1 ? Math.round(t.houseCost * 1.5) : t.houseCost);
const getBuildCost = (t, cur, target) => {
  let s = 0;
  for (let l = cur; l < target; l++) s += getUpgradeStepCost(t, l);
  return s;
};
const getInvested = (t, lvl = 0) => {
  let s = t.price || 0;
  if (t.type === 'city') for (let l = 0; l < lvl; l++) s += getUpgradeStepCost(t, l);
  return s;
};
const getBuyoutPrice = (t, lvl = 0) => getInvested(t, lvl) * 2;
const getSellHouseVal = (t, lvl) => Math.floor(getUpgradeStepCost(t, lvl - 1) * 0.5);
const getSellTileVal = (t, lvl = 0) => Math.floor(getInvested(t, lvl) * 0.5);

const colorGroups = () => {
  const map = {};
  BOARD.forEach((t, i) => { if (t.type === 'city' && t.group) (map[t.group] ??= []).push(i); });
  return map;
};
const completedGroupsCount = (s, pid) => {
  const map = colorGroups();
  return Object.values(map).filter((idxs) => idxs.every((i) => s.owners[i] === pid)).length;
};
const scenicCount = (s, pid) => BOARD.filter((t, i) => t.type === 'scenic' && s.owners[i] === pid).length;
const sideMonopolyCount = (s, pid) => [0, 1, 2, 3].filter((side) => {
  for (let i = side * 8 + 1; i <= side * 8 + 7; i++) {
    if ((BOARD[i].type === 'city' || BOARD[i].type === 'scenic') && s.owners[i] !== pid) return false;
  }
  return true;
}).length;

const hasGroupMonopoly = (s, pid, grp) => {
  if (!pid || !grp) return false;
  return BOARD.every((t, i) => t.type !== 'city' || t.group !== grp || s.owners[i] === pid);
};

const getRentAt = (s, i) => {
  const ownerId = s.owners[i];
  if (!ownerId) return 0;
  const t = BOARD[i];
  let rent = 0;
  if (t.type === 'city') {
    rent = t.rents[s.houses[i] || 0] ?? t.rents[0];
    if (hasGroupMonopoly(s, ownerId, t.group)) rent *= 2;
  } else if (t.type === 'scenic') {
    rent = t.rents[Math.max(0, scenicCount(s, ownerId) - 1)] ?? t.rents[0];
  }
  if (s.festivalTile === i) rent *= 2;
  if (s.tileRentMod?.[i]) rent *= s.tileRentMod[i];
  if (s.round > INFLATION_ROUND) rent *= 1.5;
  return Math.round(rent);
};

const getNetWorth = (s, p) => {
  let total = p.money;
  BOARD.forEach((t, i) => {
    if (s.owners[i] === p.id) total += getInvested(t, s.houses[i] || 0);
  });
  return total;
};

let S = 8;
function cell(i) {
  if (i <= S) return [1, i + 1];
  if (i <= 2 * S) return [i - S + 1, S + 1];
  if (i <= 3 * S) return [S + 1, 3 * S - i + 1];
  return [4 * S - i + 1, 1];
}

function tokenEl(p) {
  const d = document.createElement('span');
  d.className = 'token';
  d.style.background = p.color;
  d.textContent = p.icon || '';
  d.title = p.name;
  return d;
}

// Load 32-tile Vietnam board
fetch('board.json').then((r) => r.json()).then((b) => {
  BOARD = b;
  S = b.length / 4;
  b.forEach((t, i) => {
    const d = document.createElement('div');
    const isCorner = i % S === 0;
    d.className = `tile ${t.type}${isCorner ? ' corner' : ''}`;
    d.id = 'tile' + i;
    [d.style.gridRow, d.style.gridColumn] = cell(i);
    d.innerHTML = `${t.color ? `<div class="tile-bar" style="background:${t.color}"></div>` : ''}`
      + `<div class="tile-name"></div>`
      + `<div class="tile-pic" aria-hidden="true"></div>`
      + `<div class="tile-houses"></div>`
      + `<div class="tile-price"></div>`
      + `<div class="tokens"></div>`;
    d.querySelector('.tile-name').textContent = t.name;
    d.querySelector('.tile-pic').textContent = t.img || '';
    d.onclick = () => onTileClick(i);
    d.onmouseenter = (e) => onTileHover(i, e);
    d.onmousemove = (e) => moveTooltip(e);
    d.onmouseleave = () => onTileLeave();
    $('#board').append(d);
  });
  if (state) render();
});

// Hover highlight group + tooltip
function onTileHover(i, e) {
  const t = BOARD[i];
  if (t.group) {
    BOARD.forEach((other, idx) => {
      if (other.group === t.group) $('#tile' + idx)?.classList.add('group-highlight');
    });
  }
  showTooltip(i, e);
}
function onTileLeave() {
  document.querySelectorAll('.tile.group-highlight').forEach((el) => el.classList.remove('group-highlight'));
  $('#tileTooltip').hidden = true;
}
function showTooltip(i, e) {
  const t = BOARD[i], s = state, tt = $('#tileTooltip');
  let html = `<div class="tt-title">${t.img || ''} ${t.name}</div>`;
  if (t.type === 'city') {
    const curLvl = s?.houses?.[i] ?? 0;
    const owner = s?.owners?.[i] ? s.players.find((p) => p.id === s.owners[i]) : null;
    html += `<div style="color:#64748b;margin-bottom:4px">Nhóm: ${t.group} · Giá đất: ${fmt(t.price)}</div>`;
    if (owner) html += `<div style="margin-bottom:4px">Chủ: <strong style="color:${owner.color}">${owner.name}</strong></div>`;
    html += `<div class="tt-grid">`;
    ['Đất trống', '1 Nhà', '2 Nhà', '3 Nhà', 'Khách sạn', 'Resort (Cấp 5)'].forEach((lbl, lvl) => {
      const cls = owner && curLvl === lvl ? 'hl' : '';
      html += `<span class="${cls}">${lbl}</span><span class="${cls}">${fmt(t.rents[lvl])}</span>`;
    });
    html += `</div>`;
    if (owner && curLvl < RESORT_LEVEL) {
      html += `<div style="margin-top:5px;color:#b45309">Mua lại (2×): ${fmt(getBuyoutPrice(t, curLvl))}</div>`;
    } else if (owner && curLvl === RESORT_LEVEL) {
      html += `<div style="margin-top:5px;color:#059669">🛡️ Cấp 5 miễn nhiễm Mua lại</div>`;
    }
  } else if (t.type === 'scenic') {
    const owner = s?.owners?.[i] ? s.players.find((p) => p.id === s.owners[i]) : null;
    html += `<div style="color:#64748b;margin-bottom:4px">Danh Thắng · Giá mua: ${fmt(t.price)}</div>`;
    if (owner) html += `<div style="margin-bottom:4px">Chủ: <strong style="color:${owner.color}">${owner.name}</strong></div>`;
    html += `<div class="tt-grid">`;
    t.rents.forEach((r, idx) => {
      html += `<span>Sở hữu ${idx + 1} ô</span><span>${fmt(r)}</span>`;
    });
    html += `</div>`;
  } else {
    html += `<div style="color:#334155">${t.desc || ''}</div>`;
  }
  tt.innerHTML = html;
  tt.hidden = false;
  moveTooltip(e);
}
function moveTooltip(e) {
  const tt = $('#tileTooltip');
  if (tt.hidden) return;
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  const x = Math.min(vw - tt.offsetWidth - 10, e.clientX + 14);
  const y = Math.min(vh - tt.offsetHeight - 10, e.clientY + 14);
  tt.style.left = `${Math.max(8, x)}px`;
  tt.style.top = `${Math.max(8, y)}px`;
}

function onTileClick(i) {
  const s = state;
  if (!s || s.status !== 'playing') return;
  const cur = s.players[s.turn];
  if (cur?.id !== me) return;

  if (s.fsm === 'ROLL_DICE' && cur.pendingWorldTour && i !== cur.pos) {
    net.send('fly_to', { tile: i });
    return;
  }
  if (s.fsm === 'TILE_ACTION' && s.pendingAction === 'FESTIVAL_PICK' && s.owners[i] === me) {
    net.send('pick_festival', { tile: i });
  }
}

// Lobby & Controls
$('#newRoom').onclick = () => {
  $('#room').value = Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0');
};
$('#joinForm').onsubmit = (e) => {
  e.preventDefault();
  const room = $('#room').value.trim().toUpperCase();
  const icon = $('#iconPick input:checked').value;
  localStorage.cotyphuIcon = icon;
  net.join(room, icon);
};
$('#btnAddBot').onclick = () => net.send('add_bot');
$('#btnRemoveBot').onclick = () => net.send('remove_bot');
$('#btnStart').onclick = () => net.send('start');
$('#btnRoll').onclick = () => net.send('roll');
$('#btnBail').onclick = () => net.send('pay_bail');
$('#btnUsePass').onclick = () => net.send('use_pass');
$('#btnQuit').onclick = () => { if (confirm('Bạn chắc chắn muốn đầu hàng?')) net.send('surrender'); };
$('#btnRestart').onclick = () => net.send('restart');
$('#btnExit').onclick = () => {
  const alive = state?.status === 'playing' && state.players.find((p) => p.id === me)?.alive;
  if (alive && !confirm('Thoát giữa ván sẽ tính là đầu hàng. Bạn chắc chắn?')) return;
  net.leave();
  // Forget the old room so the next one starts with fresh animations/toasts.
  me = state = null;
  shownRolls = seenLogN = shownCard = pickKey = null;
  $('#modalBackdrop').hidden = true;
  $('#game').hidden = true;
  $('#lobby').hidden = false;
};
$('#btnLobby').onclick = $('#btnExit').onclick;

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

const afterWalk = (fn) => (walk || rollTimer ? setTimeout(() => afterWalk(fn), 140) : fn());

let deadlineAt = null;
function showTimer() {
  const el = $('#timer');
  if (!el) return;
  if (deadlineAt == null || state?.status !== 'playing') { el.textContent = ''; return; }
  const secs = Math.max(0, Math.ceil((deadlineAt - performance.now()) / 1000));
  el.textContent = `⏳ Tự xử lý sau ${secs}s`;
}
setInterval(showTimer, 250);

// HUD & Board Render
function render() {
  const s = state;
  if (!s) return;
  const cur = s.players[s.turn];
  const myTurn = s.status === 'playing' && cur?.id === me;
  const byId = Object.fromEntries(s.players.map((p) => [p.id, p]));

  renderDice(s);

  $('#roomCode').textContent = s.code;
  $('#roundNum').textContent = s.round || 1;
  $('#inflationBadge').hidden = (s.round || 1) <= INFLATION_ROUND;

  // Center Panels
  $('#waitingPanel').hidden = s.status !== 'waiting';
  $('#playPanel').hidden = s.status !== 'playing';
  $('#winPanel').hidden = s.status !== 'ended';
  $('#btnLobby').hidden = s.status !== 'ended';

  // Mirrors hostOf() in engine/fsm.js.
  const isHost = (s.players.find((p) => p.id === s.hostId && !p.left)
    ?? s.players.find((p) => !p.isBot && !p.left))?.id === me;
  if (s.status === 'waiting') {
    $('#playerCount').textContent = s.players.length;
    $('#btnAddBot').disabled = !isHost || s.players.length >= 4;
    $('#btnRemoveBot').disabled = !isHost || !s.players.some((p) => p.isBot);
    $('#btnStart').disabled = !isHost || s.players.length < 2;
  }

  if (s.status === 'ended') {
    $('#winTitle').textContent = `${s.winner} Chiến Thắng!`;
    $('#winReason').textContent = s.winReason || '';
    $('#btnRestart').hidden = !isHost;
    $('#restartHint').hidden = isHost;
    const messages = {
      saving: 'Đang lưu kết quả vào lịch sử…',
      saved: 'Đã lưu kết quả trận đấu.',
      retrying: 'Chưa lưu được kết quả, máy chủ đang tự thử lại.',
      error: 'Không thể lưu kết quả trận đấu.',
    };
    $('#resultSaveStatus').textContent = messages[s.saveStatus] || '';
    $('#resultSaveStatus').classList.toggle('error', s.saveStatus === 'retrying' || s.saveStatus === 'error');
  }

  // Player HUD Cards (split left & right)
  const hudCards = s.players.map((p, i) => {
    const card = document.createElement('div');
    const ordering = s.status === 'playing' && s.fsm === 'ORDER_ROLL';
    const active = ordering ? s.orderPending.includes(p.id) : s.status === 'playing' && i === s.turn;
    const orderRolls = s.orderRolls?.[p.id];
    card.className = `hud-card${active ? ' active' : ''}${p.alive ? '' : ' out'}`;
    card.style.setProperty('--pcolor', p.color);
    card.dataset.pid = p.id;
    const grpN = completedGroupsCount(s, p.id);
    const scnN = scenicCount(s, p.id);
    const sideN = sideMonopolyCount(s, p.id);
    const netW = getNetWorth(s, p);
    card.innerHTML = `
      <div class="hud-head">
        <div class="hud-avatar" style="background:${p.color}">${p.icon}</div>
        <div style="min-width:0">
          <div class="hud-name">${p.name}${p.id === me ? ' (Bạn)' : ''}</div>
          <div class="hud-sub">${p.isBot ? '🤖 Bot AI' : '👤 Người chơi'}${p.left ? ' · Đã rời' : !p.alive ? ' · Phá sản' : ''}</div>
        </div>
      </div>
      <div class="hud-money">${fmt(p.money)}</div>
      <div class="hud-net">Tài sản ròng: ${fmt(netW)}</div>
      <div class="hud-progress">
        <span class="prog-chip${grpN >= 2 ? ' hot' : ''}">Bộ màu: ${grpN}/3</span>
        <span class="prog-chip${scnN >= 3 ? ' hot' : ''}">Danh thắng: ${scnN}/4</span>
        <span class="prog-chip${sideN >= 1 ? ' hot' : ''}">Cạnh: ${sideN}/1</span>
      </div>
      <div class="hud-badges">
        ${ordering ? `<span class="badge-tag">🎲 ${orderRolls ? orderRolls.join(' → ') : 'Chưa tung'}</span>` : ''}
        ${p.island ? `<span class="badge-tag">🏝️ Đảo Hoang (${p.island})</span>` : ''}
        ${p.pass ? `<span class="badge-tag">🎫 Thẻ thoát đảo ×${p.pass}</span>` : ''}
        ${p.pendingWorldTour ? `<span class="badge-tag">✈️ Sẵn sàng bay</span>` : ''}
      </div>
      ${!p.alive ? `<div class="bankrupt-stamp">BANKRUPT</div>` : ''}`;
    return card;
  });
  $('#hudLeft').replaceChildren(...hudCards.filter((_, i) => i % 2 === 0));
  $('#hudRight').replaceChildren(...hudCards.filter((_, i) => i % 2 === 1));

  // Status Banner & Roll Controls
  if (s.status === 'playing' && s.fsm === 'ORDER_ROLL') {
    const mine = s.orderPending.includes(me);
    const waiting = s.players.filter((p) => s.orderPending.includes(p.id)).map((p) => p.name).join(', ');
    $('#statusBanner').textContent = mine
      ? '🎲 Tung xúc xắc chọn thứ tự — ai cao nhất đi trước!'
      : `⏳ Chờ ${waiting} tung xúc xắc chọn thứ tự`;
    $('#btnRoll').disabled = !mine;
    $('#btnRoll').textContent = '🎲 Tung chọn thứ tự';
    $('#btnBail').hidden = $('#btnUsePass').hidden = true;
  } else if (s.status === 'playing') {
    let banner = myTurn ? '🎯 Đến lượt bạn!' : `⏳ Lượt của ${cur?.name}`;
    if (myTurn && s.fsm === 'ROLL_DICE') {
      if (cur.pendingWorldTour) banner = '✈️ Bấm vào ô bất kỳ để bay (100k) hoặc Tung xúc xắc!';
      else if (cur.island > 0) banner = `🏝️ Đang ở Đảo Hoang (còn ${cur.island} lượt) — Đổ đôi hoặc trả 500k`;
      else if (s.again) banner = '🎲 Đổ đôi! Hãy tung thêm 1 lượt';
    } else if (myTurn && s.fsm === 'TILE_ACTION' && s.pendingAction === 'FESTIVAL_PICK') {
      banner = '🎉 Bấm trực tiếp vào 1 ô đất của bạn trên bàn cờ để ×2 tiền thuê!';
    }
    $('#statusBanner').textContent = banner;

    const canRoll = myTurn && s.fsm === 'ROLL_DICE';
    $('#btnRoll').disabled = !canRoll;
    $('#btnRoll').textContent = s.again ? '🎲 Tung lại (Đổ đôi!)' : '🎲 Tung xúc xắc';
    $('#btnBail').hidden = !(canRoll && cur.island > 0);
    $('#btnBail').disabled = !(canRoll && cur.island > 0 && cur.money >= 500_000);
    $('#btnUsePass').hidden = !(canRoll && cur.island > 0 && cur.pass > 0);
  }

  $('#btnQuit').disabled = !(s.status === 'playing' && byId[me]?.alive);

  // Action Log (newest at top)
  $('#actionLog').replaceChildren(...[...s.log].reverse().map((line) => {
    const li = document.createElement('li');
    li.textContent = line;
    return li;
  }));

  // Board Tiles
  BOARD.forEach((t, i) => {
    const el = $('#tile' + i);
    if (!el) return;
    const owner = byId[s.owners[i]];
    const h = s.houses?.[i] ?? 0;

    el.style.borderColor = owner ? owner.color : '';
    el.classList.toggle('festival-active', s.festivalTile === i);

    const oldBadge = el.querySelector('.festival-badge');
    if (s.festivalTile === i && !oldBadge) {
      el.insertAdjacentHTML('beforeend', '<span class="festival-badge">🎉 ×2</span>');
    } else if (s.festivalTile !== i && oldBadge) {
      oldBadge.remove();
    }

    const housesEl = el.querySelector('.tile-houses');
    if (t.type === 'city' && owner) {
      housesEl.textContent = h === 0 ? '' : h <= 3 ? '🏠'.repeat(h) : h === 4 ? '🏨' : '🏝️';
    } else {
      housesEl.textContent = '';
    }

    const priceEl = el.querySelector('.tile-price');
    priceEl.classList.toggle('owned', Boolean(owner));
    priceEl.style.background = owner ? owner.color : '';
    if (t.type === 'city' || t.type === 'scenic') {
      priceEl.textContent = owner ? `${fmtShort(getRentAt(s, i))}` : fmtShort(t.price);
    } else if (t.type === 'tax') {
      priceEl.textContent = '10%/150k';
    } else if (t.type === 'worldtour') {
      priceEl.textContent = '100k';
    } else {
      priceEl.textContent = '';
    }

    const canPickFly = myTurn && s.fsm === 'ROLL_DICE' && cur.pendingWorldTour && i !== cur.pos;
    const canPickFest = myTurn && s.fsm === 'TILE_ACTION' && s.pendingAction === 'FESTIVAL_PICK' && s.owners[i] === me;
    el.classList.toggle('pickable', Boolean(canPickFly || canPickFest));

    el.querySelector('.tokens').replaceChildren(...s.players
      .filter((p) => (walk?.id === p.id ? walk.pos === i : p.alive && p.pos === i))
      .map((p) => {
        const tok = tokenEl(p);
        if (walk?.id === p.id) tok.classList.add('hop');
        return tok;
      }));
  });

  // Action Modals (delayed until walk finishes)
  if (myTurn && s.fsm === 'TILE_ACTION' && ['BUY_OR_BUILD', 'BUYOUT', 'DEBT_SETTLE'].includes(s.pendingAction)) {
    afterWalk(() => renderActionModal());
  } else {
    $('#modalBackdrop').hidden = true;
  }
}

let selectedHouses = 0, pickKey = null;
// State updates (polls, other players) redraw the dialog: keep the player's pick until a new roll lands.
function resetPick(s, def) {
  const key = `${s.rolls}:${s.turn}:${s.players[s.turn].pos}`;
  if (key !== pickKey) { pickKey = key; selectedHouses = def; }
}
function renderActionModal() {
  const s = state;
  if (!s || s.status !== 'playing') return;
  const cur = s.players[s.turn];
  if (cur?.id !== me || s.fsm !== 'TILE_ACTION') { $('#modalBackdrop').hidden = true; return; }

  const backdrop = $('#modalBackdrop');
  const title = $('#modalTitle');
  const badge = $('#modalBadge');
  const body = $('#modalBody');
  const footer = $('#modalFooter');

  if (s.pendingAction === 'BUY_OR_BUILD') {
    const idx = cur.pos, t = BOARD[idx], owner = s.owners[idx], lvl = s.houses[idx] || 0;
    backdrop.hidden = false;

    if (!owner) {
      title.textContent = `${t.img} Mua ${t.name}`;
      badge.textContent = t.group || 'Bất động sản';
      badge.style.background = t.color || '#334155';

      if (t.type === 'scenic') {
        body.innerHTML = `<p>Giá mua Danh Thắng: <strong>${fmt(t.price)}</strong></p>
          <p>Tiền thuê cơ bản: <strong>${fmt(t.rents[0])}</strong> (tăng mạnh khi sở hữu 2–4 Danh Thắng)</p>`;
        footer.innerHTML = `<button class="secondary" id="mSkip">Bỏ qua</button>
          <button id="mConfirm">Mua ngay (${fmt(t.price)})</button>`;
        $('#mSkip').onclick = () => net.send('skip_action');
        $('#mConfirm').onclick = () => net.send('buy_build', { houses: 0 });
        return;
      }

      // City: buy + 0..3 houses
      resetPick(s, 0);
      const renderPicker = () => {
        const total = t.price + (selectedHouses > 0 ? getBuildCost(t, 0, selectedHouses) : 0);
        body.innerHTML = `
          <div>Giá đất gốc: <strong>${fmt(t.price)}</strong> · Tiền xây mỗi nhà: <strong>${fmt(t.houseCost)}</strong></div>
          <div>Chọn số nhà xây ngay (tối đa 3):</div>
          <div class="house-picker">
            ${[0, 1, 2, 3].map((h) => {
              const cost = t.price + (h > 0 ? getBuildCost(t, 0, h) : 0);
              const dis = cur.money < cost ? 'disabled' : '';
              const sel = selectedHouses === h ? 'selected' : '';
              return `<button type="button" class="house-opt ${sel}" data-h="${h}" ${dis}>
                ${h === 0 ? 'Đất trống' : '🏠'.repeat(h)}
                <small>${fmtShort(cost)}</small>
              </button>`;
            }).join('')}
          </div>
          <div>Tiền thuê sau khi mua: <strong style="color:#059669">${fmt(t.rents[selectedHouses])}</strong></div>
          <div>Tổng thanh toán: <strong style="color:#b45309">${fmt(total)}</strong></div>`;
        body.querySelectorAll('.house-opt').forEach((btn) => {
          btn.onclick = () => { selectedHouses = Number(btn.dataset.h); renderPicker(); };
        });
        footer.innerHTML = `<button class="secondary" id="mSkip">Bỏ qua</button>
          <button id="mConfirm">Xác nhận (${fmt(total)})</button>`;
        $('#mSkip').onclick = () => net.send('skip_action');
        $('#mConfirm').onclick = () => net.send('buy_build', { houses: selectedHouses });
      };
      renderPicker();
      return;
    }

    // Upgrade own city
    title.textContent = `${t.img} Nâng cấp ${t.name}`;
    badge.textContent = `Cấp hiện tại: ${lvl}`;
    badge.style.background = t.color || '#334155';

    if (lvl < 3) {
      const maxAdd = 3 - lvl;
      resetPick(s, 1);
      const renderUp = () => {
        const cost = getBuildCost(t, lvl, lvl + selectedHouses);
        body.innerHTML = `
          <div>Chọn số nhà xây thêm:</div>
          <div class="house-picker">
            ${Array.from({ length: maxAdd }, (_, k) => k + 1).map((add) => {
              const c = getBuildCost(t, lvl, lvl + add);
              const dis = cur.money < c ? 'disabled' : '';
              const sel = selectedHouses === add ? 'selected' : '';
              return `<button type="button" class="house-opt ${sel}" data-h="${add}" ${dis}>
                +${add} 🏠<small>${fmtShort(c)}</small>
              </button>`;
            }).join('')}
          </div>
          <div>Tiền thuê mới: <strong style="color:#059669">${fmt(t.rents[lvl + selectedHouses])}</strong></div>`;
        body.querySelectorAll('.house-opt').forEach((btn) => {
          btn.onclick = () => { selectedHouses = Number(btn.dataset.h); renderUp(); };
        });
        footer.innerHTML = `<button class="secondary" id="mSkip">Không xây</button>
          <button id="mConfirm">Xây (${fmt(cost)})</button>`;
        $('#mSkip').onclick = () => net.send('skip_action');
        $('#mConfirm').onclick = () => net.send('buy_build', { houses: selectedHouses });
      };
      renderUp();
      return;
    }

    const nextLvl = lvl + 1;
    const cost = getBuildCost(t, lvl, nextLvl);
    const nextLabel = nextLvl === 4 ? '🏨 Khách sạn (Cấp 4)' : '🏝️ Khu nghỉ dưỡng (Cấp 5 — Miễn nhiễm Buyout)';
    body.innerHTML = `<p>Nâng cấp lên <strong>${nextLabel}</strong></p>
      <p>Chi phí: <strong>${fmt(cost)}</strong> · Tiền thuê mới: <strong style="color:#059669">${fmt(t.rents[nextLvl])}</strong></p>`;
    footer.innerHTML = `<button class="secondary" id="mSkip">Bỏ qua</button>
      <button id="mConfirm">Nâng cấp (${fmt(cost)})</button>`;
    $('#mSkip').onclick = () => net.send('skip_action');
    $('#mConfirm').onclick = () => net.send('buy_build', { houses: 1 });
    return;
  }

  if (s.pendingAction === 'BUYOUT') {
    const idx = cur.pos, t = BOARD[idx], lvl = s.houses[idx] || 0;
    const owner = s.players.find((p) => p.id === s.owners[idx]);
    const price = getBuyoutPrice(t, lvl);
    backdrop.hidden = false;
    title.textContent = `🤝 Mua lại ${t.name}`;
    badge.textContent = 'Hostile Buyout 2×';
    badge.style.background = '#d97706';
    body.innerHTML = `
      <p>Chủ hiện tại: <strong style="color:${owner?.color}">${owner?.name}</strong> (Cấp ${lvl})</p>
      <p>Giá mua lại (2× giá trị): <strong style="color:#b45309">${fmt(price)}</strong></p>
      <p>Tiền thuê hiện tại của ô: <strong style="color:#059669">${fmt(getRentAt(s, idx))}</strong></p>`;
    footer.innerHTML = `<button class="secondary" id="mSkip">Không mua</button>
      <button class="warn" id="mBuyout">Mua lại ngay (${fmt(price)})</button>`;
    $('#mSkip').onclick = () => net.send('skip_action');
    $('#mBuyout').onclick = () => net.send('buyout');
    return;
  }

  if (s.pendingAction === 'DEBT_SETTLE') {
    backdrop.hidden = false;
    title.textContent = '⚠️ Bán tài sản trả nợ';
    badge.textContent = `Thiếu ${fmt(Math.abs(cur.money))}`;
    badge.style.background = '#dc2626';
    const owned = s.owners.map((o, i) => (o === me ? i : -1)).filter((i) => i >= 0);
    body.innerHTML = `
      <div>Bạn đang âm <strong style="color:#dc2626">${fmt(cur.money)}</strong>. Hãy bán nhà hoặc đất để tiếp tục:</div>
      <div class="debt-list">
        ${owned.map((i) => {
          const t = BOARD[i], lvl = s.houses[i] || 0;
          const hVal = lvl > 0 ? getSellHouseVal(t, lvl) : 0;
          const tVal = getSellTileVal(t, lvl);
          return `<div class="debt-item">
            <div class="debt-item-info"><strong>${t.img} ${t.name}</strong> (Cấp ${lvl})</div>
            <div class="debt-item-actions">
              ${lvl > 0 ? `<button class="sm warn" data-sh="${i}">Bán 1 nhà (+${fmtShort(hVal)})</button>` : ''}
              <button class="sm danger" data-st="${i}">Bán ô (+${fmtShort(tVal)})</button>
            </div>
          </div>`;
        }).join('')}
      </div>`;
    body.querySelectorAll('[data-sh]').forEach((b) => { b.onclick = () => net.send('sell_house', { tile: Number(b.dataset.sh) }); });
    body.querySelectorAll('[data-st]').forEach((b) => { b.onclick = () => net.send('sell_tile', { tile: Number(b.dataset.st) }); });
    footer.innerHTML = `<button class="danger" id="mBankrupt">Tuyên bố phá sản</button>`;
    $('#mBankrupt').onclick = () => { if (confirm('Xác nhận tuyên bố phá sản?')) net.send('declare_bankrupt'); };
  }
}

// Floating money, Chance Card, Toasts, Error
function moneyFx(prev, s) {
  if (!prev || prev.code !== s.code) return;
  for (const p of s.players) {
    const diff = p.money - (prev.players.find((x) => x.id === p.id)?.money ?? p.money);
    if (diff) afterWalk(() => moneyPop(p.id, diff));
  }
}
function moneyPop(id, diff) {
  const card = document.querySelector(`.hud-card[data-pid="${id}"]`);
  if (!card) return;
  const r = card.getBoundingClientRect(), el = document.createElement('div');
  el.className = 'money-pop ' + (diff > 0 ? 'plus' : 'minus');
  el.textContent = `${diff > 0 ? '+' : '−'}${fmt(Math.abs(diff))}`;
  Object.assign(el.style, { left: `${r.left + r.width / 2}px`, top: `${r.top + 8}px` });
  document.body.append(el);
  setTimeout(() => el.remove(), 1550);
}

let shownCard = null;
function cardFx(s) {
  const n = s.card?.n ?? 0;
  if (shownCard != null && n > shownCard) { const c = s.card; afterWalk(() => showCard(c)); }
  if (shownCard == null || n > shownCard) shownCard = n;
}
function showCard(c) {
  if (!state) return;
  const who = state.players.find((p) => p.id === c.id);
  const el = document.createElement('div');
  el.className = 'chance-card';
  el.innerHTML = '<div class="inner"><div class="back"><span>🎁</span><b>CƠ HỘI</b></div>'
    + '<div class="front"><small></small><p></p><strong></strong></div></div>';
  el.querySelector('small').textContent = `${who?.icon ?? ''} ${who?.name ?? ''} rút được`;
  el.querySelector('p').textContent = c.text;
  const amt = el.querySelector('strong');
  amt.textContent = c.delta ? `${c.delta > 0 ? '+' : '−'}${fmt(Math.abs(c.delta))}` : '';
  amt.style.color = c.delta > 0 ? '#16a34a' : '#dc2626';
  document.querySelectorAll('.chance-card').forEach((x) => x.remove());
  document.body.append(el);
  setTimeout(() => el.remove(), 3600);
}

let seenLogN = null;
function toastNew(s) {
  const n = s.logN ?? 0, fresh = seenLogN == null ? 0 : Math.min(n - seenLogN, s.log.length);
  if (seenLogN == null || n > seenLogN) seenLogN = n;
  for (const m of fresh > 0 ? s.log.slice(-fresh) : []) {
    const box = $('#toasts'), el = Object.assign(document.createElement('div'), { className: 'toast', textContent: m });
    box.append(el);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => el.remove(), 4100);
  }
}

let msgTimer;
function showError(m) {
  $('#msg').textContent = m;
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => ($('#msg').textContent = ''), 3200);
}

// Dice & Token Walk Animation
const FACE = (n) => String.fromCodePoint(0x267f + n);
let shownRolls = null, rollTimer = null;
function renderDice(s) {
  const el = $('#dice');
  if (!el) return;
  const showResult = () => {
    el.classList.remove('rolling');
    const d = state.dice, text = d ? `${FACE(d[0])} ${FACE(d[1])} = ${d[0] + d[1]}` : '🎲 🎲';
    if (el.textContent !== text) el.textContent = text;
  };
  const isNewRoll = shownRolls != null && s.rolls > shownRolls;
  if (shownRolls == null || s.rolls > shownRolls) shownRolls = s.rolls;
  if (isNewRoll && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    startWalk(s);
    clearInterval(rollTimer);
    el.classList.add('rolling');
    let ticks = 0;
    const rnd = () => FACE(1 + Math.floor(Math.random() * 6));
    rollTimer = setInterval(() => {
      if (++ticks > 8) { clearInterval(rollTimer); rollTimer = null; return showResult(); }
      el.textContent = `${rnd()} ${rnd()}`;
    }, 65);
  } else if (!rollTimer) showResult();
}

let walk = null, walkTimer = null;
function startWalk(s) {
  const m = s.lastMove;
  if (!m || !s.dice) return;
  clearInterval(walkTimer);
  const steps = s.dice[0] + s.dice[1];
  let n = 0;
  walk = { id: m.id, pos: m.from };
  walkTimer = setInterval(() => {
    if (rollTimer) return;
    if (++n > steps) { clearInterval(walkTimer); walk = null; }
    else walk.pos = (m.from + n) % BOARD.length;
    render();
  }, 170);
}
