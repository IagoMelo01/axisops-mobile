function isOnlineState(state) {
  if (!state || typeof state !== 'object') {
    return false;
  }

  if (state.isConnected === false) {
    return false;
  }

  if (Object.prototype.hasOwnProperty.call(state, 'isInternetReachable')) {
    if (state.isInternetReachable === false) {
      return false;
    }
  }

  return true;
}

function getNextOnlineState(prevOnline, nextState) {
  const online = isOnlineState(nextState);
  return {
    online,
    changed: typeof prevOnline === 'boolean' ? prevOnline !== online : true,
  };
}

module.exports = {
  isOnlineState,
  getNextOnlineState,
};
