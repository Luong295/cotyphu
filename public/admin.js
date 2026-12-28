(() => {
  const el = (id) => document.getElementById(id);
  const timeFormat = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'medium' });
  const num = (value, bad) => ({ text: value.toLocaleString('vi-VN'), className: bad ? 'num bad' : 'num' });

  // Node reports IPv4 clients as ::ffff:1.2.3.4 on a dual-stack socket.
  const plainIp = (source) => source.replace(/^::ffff:/, '');

  // textContent only: paths and names come from users.
  function fill(id, rows, columns) {
    if (!rows.length) rows = [['Chưa có dữ liệu.']];
    el(id).replaceChildren(...rows.map((cells) => {
      const tr = document.createElement('tr');
      for (const cell of cells) {
        const td = document.createElement('td');
        td.textContent = cell.text ?? cell;
        td.className = cell.className || '';
        if (cells.length === 1) td.colSpan = columns;
        tr.append(td);
      }
      return tr;
    }));
  }

  function show(data) {
    el('alerts').hidden = !data.alerts.length;
    el('alerts').replaceChildren(...data.alerts.map(({ type, source }) => {
      const li = document.createElement('li');
      li.textContent = `Bất thường: ${plainIp(source)} – ${type.toLowerCase()} từ 10 lần trong 5 phút qua`;
      return li;
    }));
    fill('calls', data.calls.map((c) => [c.name, num(c.total), num(c.lastMinute), num(c.blocked, c.blocked), num(c.errors, c.errors)]), 5);
    fill('ips', data.ips.map((i) => [plainIp(i.key), { ...num(i.count, i.count >= i.max), text: `${i.count}/${i.max}` }]), 2);
    fill('events', data.events.map((e) => [timeFormat.format(e.lastAt), e.type, e.name, plainIp(e.source), num(e.count), e.detail || '—']), 6);
  }

  async function load() {
    let delay = 5000;
    if (!document.hidden) {
      const message = el('message');
      try {
        const response = await fetch('/api/admin/stats', { cache: 'no-store' });
        const data = await response.json();
        if (!response.ok) {
          // No access: hide the numbers and stop polling.
          if ([401, 403].includes(response.status)) {
            el('report').hidden = true;
            delay = 0;
          } else delay = (Number(response.headers.get('Retry-After')) || 5) * 1000;
          throw new Error(response.status === 401 ? 'Hãy đăng nhập tài khoản quản trị ở trang chơi rồi mở lại trang này.' : data.error);
        }
        show(data);
        el('report').hidden = false;
        message.className = '';
        message.textContent = `Tự cập nhật mỗi 5 giây. Lần cuối: ${timeFormat.format(new Date())}. Số liệu tính từ lúc server khởi động.`;
      } catch (error) {
        message.className = 'error';
        message.textContent = error instanceof TypeError ? 'Mất kết nối tới máy chủ, đang thử lại…' : error.message;
      }
    }
    if (delay) setTimeout(load, delay);
  }
  void load();
})();
