const constants = require('./engine/constants');
const rules = require('./engine/rules');
const fsm = require('./engine/fsm');
const { stepBot } = require('./engine/bot');

function tick(g, now = Date.now()) {
  return fsm.tick(g, now, stepBot);
}

module.exports = {
  ...constants,
  ...rules,
  newGame: fsm.newGame,
  publicState: fsm.publicState,
  nextTickAt: fsm.nextTickAt,
  join: fsm.join,
  addBot: fsm.addBot,
  removeBot: fsm.removeBot,
  leave: fsm.leave,
  restart: fsm.restart,
  act: fsm.act,
  tick,
  stepBot,
};
