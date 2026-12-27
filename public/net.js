// Node.js version: real-time via Socket.IO.
const socket = io({ reconnectionDelayMax: 2000 });
let joinArgs = null;

const net = {
  join(room, name, token, icon) {
    joinArgs = { room, name, token, icon };
    socket.emit('join', joinArgs);
  },
  leave() {
    joinArgs = null;
    socket.emit('leave');
  },
  send(type, extra) { socket.emit('action', { ...extra, type }); },
};

socket.on('joined', ({ id }) => onJoined(id));
socket.on('state', (s) => { if (joinArgs) onState(s); });
socket.on('error_msg', showError);
// After a dropped connection the server sees a new socket, so join again with the same token.
socket.on('connect', () => {
  $('#conn').hidden = true;
  if (me && joinArgs) socket.emit('join', joinArgs);
});
socket.on('disconnect', () => { $('#conn').hidden = false; });
