(function exposeRoomReconnectManager(root) {
  function createRoomReconnectManager() {
    let roomId = null;
    let restorePending = false;
    let restorePromise = null;
    let generation = 0;

    return {
      remember(nextRoomId) {
        roomId = typeof nextRoomId === "string" ? nextRoomId : null;
        restorePending = false;
        restorePromise = null;
        generation += 1;
      },

      unexpectedDisconnect() {
        if (!roomId) return null;
        restorePending = true;
        restorePromise = null;
        generation += 1;
        return roomId;
      },

      forget() {
        roomId = null;
        restorePending = false;
        restorePromise = null;
        generation += 1;
      },

      getRoomId() {
        return roomId;
      },

      restore(restoreRoom) {
        if (!restorePending || !roomId) return Promise.resolve(null);
        if (restorePromise) return restorePromise;

        const targetRoomId = roomId;
        const attemptGeneration = generation;
        const attempt = Promise.resolve()
          .then(() => restoreRoom(targetRoomId))
          .then((result) => {
            if (attemptGeneration !== generation) return { stale: true };
            if (result?.success || result?.roomMissing) {
              roomId = result.success ? targetRoomId : null;
              restorePending = false;
            }
            return result;
          })
          .catch((error) => ({ success: false, error }))
          .finally(() => {
            if (attemptGeneration === generation) restorePromise = null;
          });

        restorePromise = attempt;
        return attempt;
      }
    };
  }

  const api = { createRoomReconnectManager };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.SyncPlayRoomReconnect = api;
})(typeof window !== "undefined" ? window : globalThis);
