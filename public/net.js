// Socket.IO uses the same HttpOnly session cookie as the account API.
const socket = io({ autoConnect: false, reconnectionDelayMax: 2000 });
let joinArgs = null;

const net = {
  join(room, icon) {
    joinArgs = { room, icon };
    if (socket.connected) socket.emit('join', joinArgs);
    else socket.connect();
  },
  send(type, extra) {
    if (!socket.connected) return showError('Mất kết nối tới máy chủ, vui lòng đợi kết nối lại.');
    socket.emit('action', { ...extra, type });
  },
  disconnect() {
    joinArgs = null;
    socket.disconnect();
  },
  leave() {
    joinArgs = null;
    socket.emit('leave');
  },
};

socket.on('joined', ({ id }) => onJoined(id));
socket.on('state', (s) => { if (joinArgs) onState(s); });
socket.on('error_msg', showError);
// After a dropped connection the server sees a new socket, so join again.
socket.on('connect', () => {
  $('#conn').hidden = true;
  if (joinArgs) socket.emit('join', joinArgs);
});
socket.on('connect_error', (error) => {
  showError(error.message || 'Không thể kết nối phòng.');
  if (!socket.active) {
    $('#conn').hidden = true;
    window.refreshAccount?.();
  }
});
socket.on('disconnect', (reason) => {
  $('#conn').hidden = !socket.active; // only show "reconnecting" when it really is
  if (reason === 'io server disconnect') window.refreshAccount?.();
});
