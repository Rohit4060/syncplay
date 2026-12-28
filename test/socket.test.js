const test = require("node:test");
const assert = require("node:assert/strict");
const initializeSocket = require("../src/sockets/socket");

function createSocketHarness() {
  const clients = [];
  let connectionHandler;
  const io = {
    on(eventName, handler) {
      if (eventName === "connection") connectionHandler = handler;
    },
    to(roomId) {
      return {
        emit(eventName, payload) {
          for (const client of clients) {
            if (client.rooms.has(roomId)) client.receive(eventName, payload);
          }
        }
      };
    }
  };

  initializeSocket(io);

  function connect(id) {
    const client = {
      id,
      connected: true,
      data: {},
      rooms: new Set([id]),
      serverHandlers: new Map(),
      clientHandlers: new Map(),
      received: [],
      on(eventName, handler) {
        this.serverHandlers.set(eventName, handler);
      },
      listen(eventName, handler) {
        const handlers = this.clientHandlers.get(eventName) || [];
        handlers.push(handler);
        this.clientHandlers.set(eventName, handlers);
      },
      receive(eventName, payload) {
        this.received.push({ eventName, payload });
        for (const handler of this.clientHandlers.get(eventName) || []) handler(payload);
      },
      to(roomId) {
        return {
          emit: (eventName, payload) => {
            for (const peer of clients) {
              if (peer !== this && peer.rooms.has(roomId)) peer.receive(eventName, payload);
            }
          }
        };
      },
      async join(roomId) {
        this.rooms.add(roomId);
      },
      async leave(roomId) {
        this.rooms.delete(roomId);
      },
      request(eventName, ...args) {
        return new Promise((resolve) => {
          const handler = this.serverHandlers.get(eventName);
          assert.equal(typeof handler, "function", `missing server event ${eventName}`);
          const returned = handler(...args, resolve);
          if (returned?.then) returned.catch((error) => resolve({ success: false, message: error.message }));
        });
      },
      async disconnect() {
        this.connected = false;
        await this.serverHandlers.get("disconnect")?.("client disconnect");
      }
    };

    clients.push(client);
    connectionHandler(client);
    return client;
  }

  return { connect };
}

async function createRoom(client) {
  const response = await client.request("room:create");
  assert.equal(response.success, true);
  return response.roomId;
}

async function selectVideo(client, videoId, title = "Test video") {
  return client.request("room:select-video", { videoId, title });
}

async function playback(client, videoId, status, position) {
  return client.request("room:playback-update", { videoId, status, position });
}

test("every room member can select videos and send play, pause, and seek state", async () => {
  const { connect } = createSocketHarness();
  const first = connect("first");
  const second = connect("second");
  const roomId = await createRoom(first);
  assert.equal((await second.request("room:join", roomId)).success, true);

  const firstVideo = "M7lc1UVf-VE";
  const secondVideo = "aqz-KE-bpKQ";
  let firstSelectionCount = 0;
  let secondSelectionCount = 0;
  first.listen("room:video-selected", () => firstSelectionCount++);
  second.listen("room:video-selected", () => secondSelectionCount++);

  assert.equal((await selectVideo(first, firstVideo, "First selection")).success, true);
  assert.equal(secondSelectionCount, 1);
  assert.equal(firstSelectionCount, 0, "sender is excluded from its video selection broadcast");

  assert.equal((await selectVideo(second, secondVideo, "Second selection")).success, true);
  assert.equal(firstSelectionCount, 1);

  const updatesAtFirst = [];
  const updatesAtSecond = [];
  first.listen("room:playback-sync", (state) => updatesAtFirst.push(state));
  second.listen("room:playback-sync", (state) => updatesAtSecond.push(state));
  assert.equal((await playback(first, secondVideo, "playing", 10)).success, true);
  assert.equal((await playback(second, secondVideo, "paused", 17.5)).success, true);
  assert.equal((await playback(first, secondVideo, "playing", 30)).success, true);
  assert.equal((await playback(second, secondVideo, "paused", 4)).success, true);

  assert.deepEqual(updatesAtFirst.map((state) => [state.status, state.position]), [
    ["paused", 17.5], ["paused", 4]
  ]);
  assert.deepEqual(updatesAtSecond.map((state) => [state.status, state.position]), [
    ["playing", 10], ["playing", 30]
  ]);
  assert.ok(updatesAtFirst[1].revision > updatesAtFirst[0].revision);
});

test("late join and reconnect receive the latest room playback snapshot", async () => {
  const { connect } = createSocketHarness();
  const owner = connect("owner");
  const roomId = await createRoom(owner);
  const videoId = "M7lc1UVf-VE";
  assert.equal((await selectVideo(owner, videoId, "Room video")).success, true);
  assert.equal((await playback(owner, videoId, "playing", 82.25)).success, true);

  const lateMember = connect("late");
  const lateJoin = await lateMember.request("room:join", roomId);
  assert.equal(lateJoin.success, true);
  assert.equal(lateJoin.memberCount, 2);
  assert.equal(lateJoin.playbackState.videoId, videoId);
  assert.equal(lateJoin.playbackState.status, "playing");
  assert.equal(lateJoin.playbackState.position, 82.25);

  assert.equal((await playback(owner, videoId, "paused", 24.5)).success, true);
  await lateMember.disconnect();
  const reconnectedMember = connect("reconnected");
  const reconnectJoin = await reconnectedMember.request("room:join", roomId);
  assert.equal(reconnectJoin.success, true);
  assert.equal(reconnectJoin.memberCount, 2, "the disconnected socket is not counted twice");
  assert.deepEqual(
    [reconnectJoin.playbackState.videoId, reconnectJoin.playbackState.status, reconnectJoin.playbackState.position],
    [videoId, "paused", 24.5]
  );
});

test("rooms stay isolated and invalid playback payloads are rejected", async () => {
  const { connect } = createSocketHarness();
  const roomOneOwner = connect("room-one-owner");
  const roomOnePeer = connect("room-one-peer");
  const roomTwoOwner = connect("room-two-owner");
  const roomOne = await createRoom(roomOneOwner);
  assert.equal((await roomOnePeer.request("room:join", roomOne)).success, true);
  const roomTwo = await createRoom(roomTwoOwner);
  assert.notEqual(roomOne, roomTwo);

  let roomTwoEvents = 0;
  roomTwoOwner.listen("room:video-selected", () => roomTwoEvents++);
  roomTwoOwner.listen("room:playback-sync", () => roomTwoEvents++);
  const videoId = "M7lc1UVf-VE";
  await selectVideo(roomOneOwner, videoId);
  await playback(roomOneOwner, videoId, "playing", 3);
  assert.equal(roomTwoEvents, 0);

  assert.equal((await playback(roomTwoOwner, videoId, "playing", 3)).success, false, "room two cannot update room one's selection");
  await selectVideo(roomTwoOwner, "aqz-KE-bpKQ");
  assert.equal((await playback(roomTwoOwner, "bad-video", "playing", 3)).success, false);
  assert.equal((await playback(roomTwoOwner, "aqz-KE-bpKQ", "playing", Number.NaN)).success, false);
  assert.equal((await playback(roomTwoOwner, "aqz-KE-bpKQ", "seeking", 3)).success, false);
});

test("a room without a selected video has no playback snapshot", async () => {
  const { connect } = createSocketHarness();
  const first = connect("empty-owner");
  const roomId = await createRoom(first);
  const joiner = connect("empty-joiner");
  const response = await joiner.request("room:join", roomId);
  assert.equal(response.success, true);
  assert.equal(response.playbackState, null);
});

test("generic media selection and playback snapshots stay room scoped", async () => {
  const { connect } = createSocketHarness();
  const owner = connect("media-owner");
  const peer = connect("media-peer");
  const other = connect("media-other");
  const roomId = await createRoom(owner);
  await peer.request("room:join", roomId);
  const otherRoom = await createRoom(other);
  let peerSelection;
  peer.listen("room:media-selected", (update) => { peerSelection = update; });
  const selected = await owner.request("room:select-media", { url: "https://cdn.example/test.mp4" });
  assert.equal(selected.success, true);
  assert.equal(selected.media.type, "direct-video");
  assert.equal(peerSelection.media.url, "https://cdn.example/test.mp4");
  assert.equal((await owner.request("room:media-playback-update", { type: "direct-video", status: "playing", position: 12 })).success, true);
  const joined = await peer.request("room:join", otherRoom);
  assert.equal(joined.success, false, "room member cannot join another room without leaving");
  const late = connect("media-late");
  const snapshot = await late.request("room:join", roomId);
  assert.equal(snapshot.playbackState.media.type, "direct-video");
  assert.equal(snapshot.playbackState.position, 12);
  assert.equal(snapshot.playbackState.status, "playing");
  assert.equal((await other.request("room:media-playback-update", { type: "direct-video", status: "paused", position: 12 })).success, false);
  assert.equal((await owner.request("room:select-media", { url: "javascript:alert(1)" })).success, false);
});

test("generic media state is restored to a reconnected room member", async () => {
  const { connect } = createSocketHarness();
  const owner = connect("generic-owner");
  const roomId = await createRoom(owner);
  assert.equal((await owner.request("room:select-media", { url: "https://cdn.example/song.mp3" })).success, true);
  assert.equal((await owner.request("room:media-playback-update", { type: "direct-audio", status: "playing", position: 31.5 })).success, true);
  const original = connect("generic-original");
  await original.request("room:join", roomId);
  await original.disconnect();
  const reconnected = connect("generic-reconnected");
  const response = await reconnected.request("room:join", roomId);
  assert.equal(response.playbackState.media.type, "direct-audio");
  assert.equal(response.playbackState.status, "playing");
  assert.equal(response.playbackState.position, 31.5);
});
