const { randomBytes } = require("node:crypto");
const { detectMedia } = require("../services/mediaDetectionService");

// Each room ID maps to the socket IDs of its connected members.
const rooms = new Map();
const roomPlayback = new Map();

function createRoomId() {
  let roomId;
  do {
    roomId = randomBytes(4).toString("hex").toUpperCase();
  } while (rooms.has(roomId));
  return roomId;
}

function sendResponse(acknowledge, response) {
  if (typeof acknowledge === "function") {
    acknowledge(response);
  }
}

function normalizeRoomId(value) {
  if (typeof value !== "string") {
    return null;
  }

  const roomId = value.trim().toUpperCase();
  return /^[A-F0-9]{8}$/.test(roomId) ? roomId : null;
}

function broadcastMemberCount(io, roomId) {
  const members = rooms.get(roomId);
  if (members) {
    io.to(roomId).emit("room:members", { roomId, memberCount: members.size });
  }
}

async function removeSocketFromRoom(io, socket) {
  const roomId = socket.data.roomId;
  if (!roomId) {
    return null;
  }

  const members = rooms.get(roomId);
  if (members) {
    members.delete(socket.id);
    if (members.size === 0) {
      rooms.delete(roomId);
      roomPlayback.delete(roomId);
    }
  }

  socket.data.roomId = null;
  try {
    await socket.leave(roomId);
  } catch (error) {
    console.error(`Could not remove socket ${socket.id} from Socket.IO room ${roomId}:`, error);
  }

  if (rooms.has(roomId)) {
    broadcastMemberCount(io, roomId);
  }
  return roomId;
}

function initializeSocket(io) {
  io.on("connection", (socket) => {
    console.log(`User connected: ${socket.id}`);
    socket.data.roomId = null;
    socket.data.roomActionInProgress = false;

    socket.on("room:create", async (acknowledge) => {
      if (socket.data.roomActionInProgress) {
        sendResponse(acknowledge, { success: false, message: "A room action is already in progress. Please try again." });
        return;
      }
      if (socket.data.roomId) {
        sendResponse(acknowledge, { success: false, message: "Leave your current room before creating another one." });
        return;
      }

      socket.data.roomActionInProgress = true;
      let roomId;
      try {
        roomId = createRoomId();
        const members = new Set();
        // Reserve the ID before awaiting so concurrent creates cannot reuse it.
        rooms.set(roomId, members);
        await socket.join(roomId);
        if (!socket.connected) {
          await socket.leave(roomId);
          rooms.delete(roomId);
          return;
        }
        members.add(socket.id);
        socket.data.roomId = roomId;
        broadcastMemberCount(io, roomId);
        sendResponse(acknowledge, { success: true, message: "Room created successfully.", roomId, memberCount: members.size });
      } catch (error) {
        if (roomId && rooms.get(roomId)?.size === 0) {
          rooms.delete(roomId);
        }
        console.error("Could not create room:", error);
        sendResponse(acknowledge, { success: false, message: "The room could not be created. Please try again." });
      } finally {
        socket.data.roomActionInProgress = false;
      }
    });

    socket.on("room:join", async (incomingRoomId, acknowledge) => {
      if (socket.data.roomActionInProgress) {
        sendResponse(acknowledge, { success: false, message: "A room action is already in progress. Please try again." });
        return;
      }
      if (socket.data.roomId) {
        sendResponse(acknowledge, { success: false, message: "Leave your current room before joining another one." });
        return;
      }

      const roomId = normalizeRoomId(incomingRoomId);
      if (!roomId) {
        sendResponse(acknowledge, { success: false, message: "Enter a valid 8-character room ID." });
        return;
      }

      const members = rooms.get(roomId);
      if (!members) {
        sendResponse(acknowledge, { success: false, message: "That room does not exist. Check the room ID and try again." });
        return;
      }

      socket.data.roomActionInProgress = true;
      try {
        await socket.join(roomId);
        if (!socket.connected || rooms.get(roomId) !== members) {
          await socket.leave(roomId);
          sendResponse(acknowledge, { success: false, message: "That room is no longer available. Try joining again." });
          return;
        }
        members.add(socket.id);
        socket.data.roomId = roomId;
        broadcastMemberCount(io, roomId);
        sendResponse(acknowledge, {
          success: true,
          message: "You joined the room.",
          roomId,
          memberCount: members.size,
          playbackState: roomPlayback.get(roomId) || null
        });
      } catch (error) {
        console.error(`Could not join room ${roomId}:`, error);
        sendResponse(acknowledge, { success: false, message: "The room could not be joined. Please try again." });
      } finally {
        socket.data.roomActionInProgress = false;
      }
    });

    socket.on("room:leave", async (acknowledge) => {
      if (socket.data.roomActionInProgress) {
        sendResponse(acknowledge, { success: false, message: "A room action is already in progress. Please try again." });
        return;
      }
      const roomId = socket.data.roomId;
      if (!roomId) {
        sendResponse(acknowledge, { success: false, message: "You are not in a room." });
        return;
      }

      socket.data.roomActionInProgress = true;
      try {
        await removeSocketFromRoom(io, socket);
        const closed = !rooms.has(roomId);
        sendResponse(acknowledge, {
          success: true,
          message: closed ? "You left the room. It is now closed." : "You left the room.",
          roomId
        });
      } finally {
        socket.data.roomActionInProgress = false;
      }
    });

    socket.on("room:select-video", (selection, acknowledge) => {
      const roomId = socket.data.roomId;
      const members = roomId ? rooms.get(roomId) : null;

      if (!roomId || !members || !members.has(socket.id) || !socket.rooms.has(roomId)) {
        sendResponse(acknowledge, {
          success: false,
          message: "Join a room before selecting a video."
        });
        return;
      }

      const videoId = selection && typeof selection === "object" ? selection.videoId : null;
      if (typeof videoId !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
        sendResponse(acknowledge, {
          success: false,
          message: "That YouTube video ID is not valid."
        });
        return;
      }

      const title = typeof selection.title === "string" ? selection.title.trim().slice(0, 200) : "";
      const previousPlayback = roomPlayback.get(roomId);
      const playbackState = {
        roomId,
        videoId,
        title: title || "YouTube video",
        status: "paused",
        position: 0,
        updatedAt: Date.now(),
        revision: (previousPlayback?.revision || 0) + 1
      };
      roomPlayback.set(roomId, playbackState);
      const update = {
        roomId,
        videoId,
        title: playbackState.title,
        playbackState
      };

      // socket.to() broadcasts to this room while excluding the selecting socket.
      socket.to(roomId).emit("room:video-selected", update);
      sendResponse(acknowledge, {
        success: true,
        message: "Video selected for this room.",
        ...update
      });
    });

    socket.on("room:select-media", (selection, acknowledge) => {
      const roomId = socket.data.roomId;
      const members = roomId ? rooms.get(roomId) : null;
      if (!roomId || !members?.has(socket.id) || !socket.rooms.has(roomId)) {
        sendResponse(acknowledge, { success: false, message: "Join a room before selecting media." });
        return;
      }
      const result = detectMedia(selection?.url);
      if (!result.success) {
        sendResponse(acknowledge, result);
        return;
      }
      const media = result.media;
      const title = typeof selection.title === "string" ? selection.title.trim().slice(0, 200) : "";
      const previous = roomPlayback.get(roomId);
      const playbackState = {
        roomId, media, title: title || media.provider, status: "paused", position: 0,
        updatedAt: Date.now(), revision: (previous?.revision || 0) + 1
      };
      roomPlayback.set(roomId, playbackState);
      const update = { roomId, media, title: playbackState.title, playbackState };
      socket.to(roomId).emit("room:media-selected", update);
      sendResponse(acknowledge, { success: true, message: "Media selected for this room.", ...update });
    });

    socket.on("room:media-playback-update", (payload, acknowledge) => {
      const roomId = socket.data.roomId;
      const members = roomId ? rooms.get(roomId) : null;
      if (!roomId || !members?.has(socket.id) || !socket.rooms.has(roomId)) {
        sendResponse(acknowledge, { success: false, message: "Join a room before syncing playback." });
        return;
      }
      if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
          !["direct-video", "direct-audio"].includes(payload.type) ||
          !["playing", "paused", "buffering", "ended"].includes(payload.status) ||
          typeof payload.position !== "number" || !Number.isFinite(payload.position) || payload.position < 0 || payload.position > 86400) {
        sendResponse(acknowledge, { success: false, message: "That playback update is not valid." });
        return;
      }
      const current = roomPlayback.get(roomId);
      if (!current || current.media?.type !== payload.type) {
        sendResponse(acknowledge, { success: false, message: "Select this media in the room before syncing playback." });
        return;
      }
      const playbackState = { ...current, status: payload.status, position: Math.round(payload.position * 100) / 100, updatedAt: Date.now(), revision: current.revision + 1 };
      roomPlayback.set(roomId, playbackState);
      socket.to(roomId).emit("room:media-playback-sync", playbackState);
      sendResponse(acknowledge, { success: true, playbackState });
    });

    socket.on("room:playback-update", (payload, acknowledge) => {
      const roomId = socket.data.roomId;
      const members = roomId ? rooms.get(roomId) : null;
      if (!roomId || !members || !members.has(socket.id) || !socket.rooms.has(roomId)) {
        sendResponse(acknowledge, { success: false, message: "Join a room before syncing playback." });
        return;
      }

      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        sendResponse(acknowledge, { success: false, message: "Playback update must be an object." });
        return;
      }

      const { videoId, status, position } = payload;
      if (typeof videoId !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
        sendResponse(acknowledge, { success: false, message: "That YouTube video ID is not valid." });
        return;
      }
      if (!["playing", "paused", "buffering", "ended"].includes(status)) {
        sendResponse(acknowledge, { success: false, message: "That playback status is not supported." });
        return;
      }
      if (typeof position !== "number" || !Number.isFinite(position) || position < 0 || position > 86400) {
        sendResponse(acknowledge, { success: false, message: "Playback position must be between 0 and 86400 seconds." });
        return;
      }

      const current = roomPlayback.get(roomId);
      if (!current || current.videoId !== videoId) {
        sendResponse(acknowledge, { success: false, message: "Select this video in the room before syncing playback." });
        return;
      }

      const playbackState = {
        roomId,
        videoId,
        title: current.title,
        status,
        position: Math.round(position * 100) / 100,
        updatedAt: Date.now(),
        revision: current.revision + 1
      };
      roomPlayback.set(roomId, playbackState);

      // Broadcast to room peers only. Socket.IO excludes the sender from this broadcast.
      socket.to(roomId).emit("room:playback-sync", playbackState);
      sendResponse(acknowledge, { success: true, playbackState });
    });

    socket.on("disconnect", async () => {
      const roomId = await removeSocketFromRoom(io, socket);
      if (roomId) {
        console.log(`User ${socket.id} left room ${roomId} after disconnecting.`);
      }
      console.log(`User disconnected: ${socket.id}`);
    });
  });
}

module.exports = initializeSocket;
