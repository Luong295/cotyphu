(() => {
  const el = (id) => document.getElementById(id);
  const authPanel = el('authPanel');
  const form = el('authForm');
  const loginTab = el('loginTab');
  const registerTab = el('registerTab');
  const submit = el('authSubmit');
  const password = el('authPassword');
  const errorMessage = el('authError');
  const historyPanel = el('historyPanel');
  const historyButton = el('historyBtn');
  let mode = 'login';
  let account = null;
  let loading = false;
  let historyRequest = 0;
  let currentPage = 1;

  async function api(url, body) {
    const options = { credentials: 'same-origin', cache: 'no-store' };
    if (body !== undefined) {
      options.method = 'POST';
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(body);
    }
    const response = await fetch(url, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || 'Không thể kết nối máy chủ.');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function setError(message) {
    errorMessage.textContent = message || '';
    errorMessage.hidden = !message;
  }

  function switchMode(nextMode) {
    if (loading) return;
    mode = nextMode;
    const registering = mode === 'register';
    loginTab.className = registering ? 'secondary' : 'primary';
    registerTab.className = registering ? 'primary' : 'secondary';
    loginTab.setAttribute('aria-pressed', String(!registering));
    registerTab.setAttribute('aria-pressed', String(registering));
    submit.textContent = registering ? 'Tạo tài khoản' : 'Đăng nhập';
    password.autocomplete = registering ? 'new-password' : 'current-password';
    password.value = '';
    setError('');
  }

  function showAccount(user) {
    account = user || null;
    el('authLoading').hidden = true;
    authPanel.hidden = Boolean(account);
    el('accountPanel').hidden = !account;
    el('joinForm').hidden = !account;
    el('name').value = account?.username || '';
    el('accountUsername').textContent = account?.username || '';
    if (!account) {
      historyRequest++;
      net.disconnect();
      state = null;
      me = null;
      el('lobby').hidden = false;
      el('game').hidden = true;
      el('modalBackdrop').hidden = true;
      historyPanel.hidden = true;
      historyButton.setAttribute('aria-expanded', 'false');
      el('historyRows').replaceChildren();
      for (const id of ['statTotal', 'statWins', 'statLosses']) el(id).textContent = '—';
      setError('');
    }
  }

  async function refreshAccount() {
    try {
      const data = await api('/api/auth/me');
      showAccount(data.user);
    } catch (error) {
      showAccount(null);
      if (error.status !== 401) setError('Không thể kiểm tra tài khoản. Vui lòng thử lại.');
    }
  }
  window.refreshAccount = refreshAccount;

  loginTab.addEventListener('click', () => switchMode('login'));
  registerTab.addEventListener('click', () => switchMode('register'));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (loading) return;
    loading = true;
    submit.disabled = loginTab.disabled = registerTab.disabled = true;
    setError('');
    const credentials = { username: el('authUsername').value.trim(), password: password.value };
    try {
      const data = await api(`/api/auth/${mode}`, credentials);
      showAccount(data.user);
      setError('');
    } catch (error) {
      setError(error.message);
    } finally {
      password.value = '';
      submit.disabled = loginTab.disabled = registerTab.disabled = false;
      loading = false;
    }
  });

  el('logoutBtn').addEventListener('click', async () => {
    const button = el('logoutBtn');
    button.disabled = true;
    try {
      await api('/api/auth/logout', {});
      // Reload clears the previous game's UI and any in-memory client state.
      window.location.reload();
    } catch (error) {
      showError(error.message);
    } finally { button.disabled = false; }
  });

  const timeFormat = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
  function cell(text, className) {
    const td = document.createElement('td');
    td.textContent = text;
    if (className) td.className = className;
    return td;
  }

  async function loadHistory(page) {
    if (!account || historyPanel.hidden) return;
    const requestId = ++historyRequest;
    const message = el('historyMessage');
    message.hidden = false;
    message.classList.remove('error');
    message.textContent = 'Đang tải lịch sử…';
    el('historyRefresh').disabled = true;
    el('historyPrev').disabled = el('historyNext').disabled = true;
    try {
      const data = await api(`/api/history?page=${page}`);
      if (requestId !== historyRequest) return;
      currentPage = data.page;
      el('statTotal').textContent = data.stats.total;
      el('statWins').textContent = data.stats.wins;
      el('statLosses').textContent = data.stats.losses;
      el('historyRows').replaceChildren(...data.games.map((match) => {
        const row = document.createElement('tr');
        const detail = document.createElement('td');
        const room = document.createElement('strong');
        room.textContent = match.room_code;
        const when = document.createElement('small');
        const end = match.ended_at ? new Date(match.ended_at) : null;
        when.textContent = end && !isNaN(end) ? timeFormat.format(end) : '—';
        detail.append(room, when);
        row.append(detail, cell(match.result === 'win' ? 'Thắng' : 'Thua', match.result === 'win' ? 'match-win' : 'match-loss'),
          cell(match.final_money == null ? '—' : `${Number(match.final_money).toLocaleString('vi-VN')} đ`));
        return row;
      }));
      el('historyTableWrap').hidden = !data.games.length;
      message.hidden = data.games.length > 0;
      message.textContent = data.stats.total ? 'Không có trận đấu ở trang này.' : 'Bạn chưa có trận đấu hoàn thành.';
      el('historyPage').textContent = `Trang ${data.page}/${data.totalPages}`;
      el('historyPrev').disabled = data.page <= 1;
      el('historyNext').disabled = data.page >= data.totalPages;
    } catch (error) {
      if (requestId !== historyRequest) return;
      if (error.status === 401) return showAccount(null);
      el('historyTableWrap').hidden = true;
      message.hidden = false;
      message.classList.add('error');
      message.textContent = error.message;
    } finally {
      if (requestId === historyRequest) el('historyRefresh').disabled = false;
    }
  }

  historyButton.addEventListener('click', () => {
    historyPanel.hidden = !historyPanel.hidden;
    historyButton.setAttribute('aria-expanded', String(!historyPanel.hidden));
    if (!historyPanel.hidden) loadHistory(1);
    else historyRequest++;
  });
  el('historyRefresh').addEventListener('click', () => loadHistory(currentPage));
  el('historyPrev').addEventListener('click', () => loadHistory(Math.max(1, currentPage - 1)));
  el('historyNext').addEventListener('click', () => loadHistory(currentPage + 1));
  void refreshAccount();
})();
