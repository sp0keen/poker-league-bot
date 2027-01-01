'use strict';

// The scoreboard validates access and identifies the host. All tournament
// mutations are performed through the authenticated host panel.
function createBoardControl({playerName}) {
  return ({ownerId,state},request) => {
    if (request.action !== 'options') return {error:'Открой пульт хоста для управления турниром.'};
    return {hostName:state.players?.[ownerId] || playerName(ownerId) || 'Хост'};
  };
}
module.exports = { createBoardControl };
