// Socket.IO uses the same HttpOnly session cookie as the account API.
const socket = io({ autoConnect: false });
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
};

socket.on('joined', ({ id }) => onJoined(id));
socket.on('state', onState);
socket.on('error_msg', showError);
socket.on('connect', () => { if (joinArgs) socket.emit('join', joinArgs); });
socket.on('connect_error', (error) => {
  showError(error.message || 'Không thể kết nối phòng.');
  if (!socket.active) window.refreshAccount?.();
});
socket.on('disconnect', (reason) => {
  if (reason === 'io server disconnect') window.refreshAccount?.();
});
