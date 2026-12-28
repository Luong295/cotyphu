const SERVER_ERROR = 'Lỗi máy chủ';
const BLOCKED = 'Bị chặn';
const LOGIN_FAILED = 'Đăng nhập sai';

const ALERT_COUNT = 10;
const ALERT_WINDOW = 5 * 60 * 1000;
const MAX_EVENTS = 500;

// shortcut: kept in memory and lost on restart; move to a database table if long-term history is needed.
function createMonitor() {
  const calls = new Map();
  const events = new Map();

  function call(name, now = Date.now()) {
    let entry = calls.get(name);
    if (!entry) calls.set(name, entry = { total: 0, blocked: 0, errors: 0, seconds: new Map() });
    const second = Math.floor(now / 1000);
    for (const key of entry.seconds.keys()) if (key <= second - 60) entry.seconds.delete(key);
    entry.total++;
    entry.seconds.set(second, (entry.seconds.get(second) || 0) + 1);
  }

  function fail(type, name, source, detail = '', now = Date.now()) {
    const entry = calls.get(name);
    if (entry && type === BLOCKED) entry.blocked++;
    if (entry && type === SERVER_ERROR) entry.errors++;
    // Repeats share one row, so a flood of blocked calls cannot push the real errors out of the list.
    const key = JSON.stringify([type, name, source, detail]);
    const event = events.get(key) || { type, name, source, detail, count: 0, times: [] };
    event.count++;
    event.times = [...event.times, now].slice(-ALERT_COUNT);
    events.delete(key);
    events.set(key, event);
    if (events.size > MAX_EVENTS) events.delete(events.keys().next().value);
  }

  function report(now = Date.now()) {
    const second = Math.floor(now / 1000);
    const recent = new Map();
    for (const { type, source, times } of events.values()) {
      const key = JSON.stringify([type, source]);
      const alert = recent.get(key) || { type, source, count: 0 };
      alert.count += times.filter((time) => time > now - ALERT_WINDOW).length;
      recent.set(key, alert);
    }
    return {
      calls: [...calls].map(([name, { total, blocked, errors, seconds }]) => ({
        name, total, blocked, errors,
        lastMinute: [...seconds].reduce((sum, [key, count]) => sum + (key > second - 60 ? count : 0), 0),
      })).sort((a, b) => b.total - a.total),
      alerts: [...recent.values()].filter(({ count }) => count >= ALERT_COUNT).map(({ type, source }) => ({ type, source })),
      events: [...events.values()].reverse().map(({ times, ...event }) => ({ ...event, lastAt: times.at(-1) })),
    };
  }

  return { call, fail, report };
}

module.exports = { createMonitor, SERVER_ERROR, BLOCKED, LOGIN_FAILED };
