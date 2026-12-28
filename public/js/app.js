const healthStatus = document.getElementById("health-status");
const socketStatus = document.getElementById("socket-status");
const createRoomButton = document.getElementById("create-room");
const joinRoomButton = document.getElementById("join-room");
const leaveRoomButton = document.getElementById("leave-room");
const copyRoomButton = document.getElementById("copy-room");
const roomIdInput = document.getElementById("room-id");
const currentRoom = document.getElementById("current-room");
const memberCount = document.getElementById("member-count");
const roomMessage = document.getElementById("room-message");
const youtubeSearchForm = document.getElementById("youtube-search-form");
const youtubeQueryInput = document.getElementById("youtube-query");
const youtubeSearchButton = document.getElementById("youtube-search-button");
const youtubeSearchStatus = document.getElementById("youtube-search-status");
const youtubeSearchResults = document.getElementById("youtube-search-results");
const selectedVideoStatus = document.getElementById("selected-video-status");
const selectedVideoTitle = document.getElementById("selected-video-title");
const playerStatus = document.getElementById("player-status");
const playbackStateLabel = document.getElementById("playback-state");
const syncStatusLabel = document.getElementById("sync-status");
const mediaUrlForm = document.getElementById("media-url-form");
const mediaUrlInput = document.getElementById("media-url");
const mediaUrlPlayButton = document.getElementById("media-url-play");
const mediaUrlStatus = document.getElementById("media-url-status");
const mediaSourceLabel = document.getElementById("media-source");
const universalPlayerHost = document.getElementById("universal-player");
const roomReconnectManager = window.SyncPlayRoomReconnect.createRoomReconnectManager();

let activeRoomId = null;
let isWorking = false;
let searchInProgress = false;
let selectedVideoId = null;
let youtubePlayer = null;
let youtubePlayerReady = false;
let pendingVideoSelection = null;
let pendingRemotePlayback = null;
let remoteCommand = null;
let playbackRevision = 0;
let lastSample = null;
let lastHeartbeatAt = 0;
let activeMedia = null;
let mediaAdapter = null;
let mediaRevision = 0;
let applyingRemoteMedia = false;
let remoteMediaCommandUntil = 0;
let lastMediaHeartbeatAt = 0;
let instagramEmbedScriptPromise = null;
let instagramEmbedObserver = null;
let manualLeaveInProgress = false;

function setStatus(statusElement, text, state) {
  statusElement.textContent = text;
  statusElement.parentElement.querySelector(".status-dot").className = `status-dot status-dot-${state}`;
}

async function checkBackendHealth() {
  try {
    const response = await fetch("/health");

    if (!response.ok) {
      throw new Error(`Health request failed with HTTP ${response.status}`);
    }

    const health = await response.json();
    setStatus(healthStatus, `${health.status}: ${health.message}`, "healthy");
    console.info("Backend health check succeeded:", health);
  } catch (error) {
    setStatus(healthStatus, "Unavailable", "error");
    console.error("Backend health check failed:", error);
  }
}

checkBackendHealth();

const socket = io();

function setPlayerStatus(message, kind = "info") {
  playerStatus.textContent = message;
  playerStatus.className = `player-status player-status-${kind}`;
}

function setPlaybackState(status) {
  const labels = { playing: "Playing", paused: "Paused", buffering: "Buffering", ended: "Ended" };
  playbackStateLabel.textContent = `Playback: ${labels[status] || "No video selected"}`;
}

function playerStatusName(value) {
  const states = window.YT?.PlayerState;
  if (!states) return null;
  if (value === states.PLAYING) return "playing";
  if (value === states.PAUSED) return "paused";
  if (value === states.BUFFERING) return "buffering";
  if (value === states.ENDED) return "ended";
  return null;
}

function playerPosition() {
  try {
    const position = youtubePlayer?.getCurrentTime();
    return Number.isFinite(position) && position >= 0 ? position : 0;
  } catch {
    return 0;
  }
}

function sendPlaybackUpdate(status, position = playerPosition()) {
  if (!activeRoomId || !selectedVideoId || !socket.connected) return;
  socket.timeout(4000).emit("room:playback-update", {
    videoId: selectedVideoId,
    status,
    position
  }, (error, response) => {
    if (error || !response?.success) {
      syncStatusLabel.textContent = "Sync: Waiting to reach the room.";
      return;
    }
    playbackRevision = Math.max(playbackRevision, response.playbackState?.revision || 0);
    syncStatusLabel.textContent = "Sync: Connected to room playback.";
  });
}

function remoteTarget(state) {
  const elapsed = state.status === "playing" ? Math.max(0, (Date.now() - state.updatedAt) / 1000) : 0;
  return Math.max(0, state.position + elapsed);
}

function applyRemotePlayback(state) {
  if (!state || !youtubePlayerReady || !youtubePlayer) {
    pendingRemotePlayback = state;
    return;
  }
  if (state.videoId !== selectedVideoId) {
    pendingRemotePlayback = state;
    cueSelectedVideo({ videoId: state.videoId, title: state.title || "YouTube video" }, true);
    return;
  }
  if (youtubePlayer.getPlayerState() === window.YT.PlayerState.UNSTARTED) {
    pendingRemotePlayback = state;
    syncStatusLabel.textContent = "Sync: Waiting for the YouTube player to load.";
    return;
  }
  if (!["playing", "paused", "buffering", "ended"].includes(state.status)) return;
  setPlaybackState(state.status);
  if (state.status === "buffering") {
    pendingRemotePlayback = null;
    syncStatusLabel.textContent = "Sync: A room member is buffering.";
    return;
  }
  if (youtubePlayer.getPlayerState() === window.YT.PlayerState.BUFFERING) {
    pendingRemotePlayback = state;
    syncStatusLabel.textContent = "Sync: Waiting for the local player to finish buffering.";
    return;
  }
  const target = remoteTarget(state);
  const current = playerPosition();
  const playerState = youtubePlayer.getPlayerState();
  const shouldPlay = state.status === "playing";
  const alreadyPlaying = playerState === window.YT.PlayerState.PLAYING;
  const alreadyPaused = playerState === window.YT.PlayerState.PAUSED || playerState === window.YT.PlayerState.CUED;

  // Avoid seeking during normal playback. Correct only meaningful drift or a state change.
  if (Math.abs(current - target) > 1.35 || (!shouldPlay && !alreadyPaused) || (shouldPlay && !alreadyPlaying)) {
    remoteCommand = { status: state.status, target, expiresAt: Date.now() + 5000 };
    try {
      if (Math.abs(current - target) > 1.35) youtubePlayer.seekTo(target, true);
      if (shouldPlay) youtubePlayer.playVideo();
      else if (state.status === "paused") youtubePlayer.pauseVideo();
      else if (state.status === "ended") youtubePlayer.pauseVideo();
      syncStatusLabel.textContent = "Sync: Applying room playback.";
    } catch (error) {
      remoteCommand = null;
      syncStatusLabel.textContent = "Sync: Player is not ready yet.";
      console.warn("Could not apply room playback:", error);
    }
  } else {
    syncStatusLabel.textContent = "Sync: In step with the room.";
  }
  pendingRemotePlayback = null;
  lastSample = { position: playerPosition(), at: Date.now() };
}

function receivePlaybackState(state) {
  if (!activeRoomId || state?.roomId !== activeRoomId || !Number.isInteger(state.revision) || state.revision <= playbackRevision) return;
  if (typeof state.videoId !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(state.videoId) || !Number.isFinite(state.position) || state.position < 0 || state.position > 86400) return;
  playbackRevision = state.revision;
  if (state.videoId !== selectedVideoId) {
    selectedVideoStatus.textContent = `Selected for your room: ${state.title || "YouTube video"}`;
  }
  applyRemotePlayback(state);
}

function monitorPlayback() {
  if (!youtubePlayerReady || !youtubePlayer || !selectedVideoId) return;
  const now = Date.now();
  const current = playerPosition();
  const stateName = playerStatusName(youtubePlayer.getPlayerState());
  if (remoteCommand) {
    const closeToTarget = Math.abs(current - remoteCommand.target) < 1.25;
    if ((closeToTarget && stateName === remoteCommand.status) || now > remoteCommand.expiresAt) remoteCommand = null;
  }
  if (stateName !== "playing" && stateName !== "paused") {
    lastSample = { position: current, at: now };
    return;
  }
  if (!lastSample) {
    lastSample = { position: current, at: now };
    return;
  }
  const elapsed = (now - lastSample.at) / 1000;
  const expected = stateName === "playing" ? lastSample.position + elapsed : lastSample.position;
  const difference = Math.abs(current - expected);
  const seekThreshold = stateName === "playing" ? 2.1 : 0.8;
  const heartbeatDue = stateName === "playing" && now - lastHeartbeatAt > 8000;
  if (!remoteCommand && (difference > seekThreshold || heartbeatDue)) {
    sendPlaybackUpdate(stateName, current);
    lastHeartbeatAt = now;
    if (difference > seekThreshold) syncStatusLabel.textContent = "Sync: Sending seek position.";
  }
  lastSample = { position: current, at: now };
}

window.setInterval(monitorPlayback, 500);

function cueSelectedVideo(selection, preserveRemotePlayback = false) {
  clearUniversalPlayer();
  document.querySelector(".youtube-player-frame")?.classList.remove("show-universal");
  mediaSourceLabel.textContent = "Source · YouTube";
  selectedVideoId = selection.videoId;
  if (!preserveRemotePlayback) pendingRemotePlayback = null;
  remoteCommand = null;
  lastSample = null;
  selectedVideoTitle.textContent = selection.title || "YouTube video";
  setPlaybackState("paused");
  pendingVideoSelection = selection;
  setPlayerStatus("Loading the selected video…", "loading");

  if (!youtubePlayerReady || !youtubePlayer) {
    return;
  }

  try {
    // Cueing loads the video without starting playback. The viewer uses YouTube's controls to play.
    console.info("[SyncPlay] Calling YouTube cueVideoById.");
    youtubePlayer.cueVideoById(selection.videoId);
    pendingVideoSelection = null;
  } catch (error) {
    setPlayerStatus("The video could not be loaded. Try selecting it again.", "error");
    console.error("YouTube player could not cue the selected video:", error);
  }
}

function handleYouTubePlayerError(errorCode) {
  const messages = {
    2: "YouTube rejected this video ID. Select another video.",
    5: "This video could not be played in the current player.",
    100: "This video is unavailable, private, or has been removed.",
    101: "The video owner does not allow this video to be embedded.",
    150: "The video owner does not allow this video to be embedded.",
    153: "YouTube could not verify the page making this player request."
  };

  setPlayerStatus(messages[errorCode] || "YouTube could not load this video. Try another video.", "error");
  console.warn("YouTube player reported an error:", errorCode);
}

function initializeYouTubePlayer() {
  if (youtubePlayer || !window.YT?.Player) {
    return;
  }

  try {
    youtubePlayer = new window.YT.Player("youtube-player", {
      playerVars: {
        autoplay: 0,
        controls: 1,
        playsinline: 1,
        origin: window.location.origin
      },
      events: {
        onReady() {
          youtubePlayerReady = true;
          console.info("[SyncPlay] YouTube player onReady fired.");
          if (pendingVideoSelection) {
            const preserveSnapshot = pendingRemotePlayback?.videoId === pendingVideoSelection.videoId;
            cueSelectedVideo(pendingVideoSelection, preserveSnapshot);
          } else if (!selectedVideoId) {
            setPlayerStatus("Join a room and select a video to begin.");
          }
          if (pendingRemotePlayback) applyRemotePlayback(pendingRemotePlayback);
        },
        onStateChange(event) {
          const status = playerStatusName(event.data);
          console.info("[SyncPlay] YouTube player onStateChange.", { code: event.data, status });
          let appliedQueuedPlayback = false;
          if (event.data === window.YT.PlayerState.CUED) {
            setPlayerStatus("Video ready. Use the YouTube player controls to start playback.", "success");
          } else if (event.data === window.YT.PlayerState.BUFFERING) {
            setPlayerStatus("Loading video…", "loading");
          }
          if (pendingRemotePlayback && ["playing", "paused"].includes(status)) {
            const queuedPlayback = pendingRemotePlayback;
            pendingRemotePlayback = null;
            applyRemotePlayback(queuedPlayback);
            appliedQueuedPlayback = true;
          } else if (event.data === window.YT.PlayerState.CUED && pendingRemotePlayback) {
            const queuedPlayback = pendingRemotePlayback;
            pendingRemotePlayback = null;
            applyRemotePlayback(queuedPlayback);
            appliedQueuedPlayback = true;
          }
          if (status) {
            setPlaybackState(status);
            const isRemoteTransition = remoteCommand && (
              status === remoteCommand.status ||
              (remoteCommand.status === "ended" && status === "paused") ||
              status === "buffering"
            ) || appliedQueuedPlayback;
            lastSample = { position: playerPosition(), at: Date.now() };
            if (isRemoteTransition) {
              syncStatusLabel.textContent = "Sync: Applying room playback.";
            } else if (activeRoomId && selectedVideoId) {
              sendPlaybackUpdate(status, lastSample.position);
              lastHeartbeatAt = Date.now();
            }
          }
        },
        onError(event) {
          console.error("[SyncPlay] YouTube player onError.", { code: event.data });
          handleYouTubePlayerError(event.data);
        },
        onAutoplayBlocked() {
          setPlayerStatus("Autoplay was blocked. Use the YouTube player controls to start playback.", "info");
        }
      }
    });
    console.info("[SyncPlay] YouTube player constructed.");
  } catch (error) {
    setPlayerStatus("The YouTube player could not be initialized. Refresh and try again.", "error");
    console.error("Could not initialize the YouTube player:", error);
  }
}

function loadYouTubeIframeApi() {
  if (window.YT?.Player) {
    console.info("[SyncPlay] YouTube IFrame Player API loaded.");
    initializeYouTubePlayer();
    return;
  }

  window.onYouTubeIframeAPIReady = () => {
    console.info("[SyncPlay] YouTube IFrame Player API loaded.");
    initializeYouTubePlayer();
  };
  const script = document.createElement("script");
  script.src = "https://www.youtube.com/iframe_api";
  script.async = true;
  script.onerror = () => {
    console.error("[SyncPlay] YouTube IFrame Player API failed to load.");
    setPlayerStatus("The YouTube player API could not be loaded. Check your connection and refresh.", "error");
  };
  document.head.append(script);

  window.setTimeout(() => {
    if (!youtubePlayerReady) {
      console.error("[SyncPlay] YouTube player did not fire onReady within 15 seconds.");
      setPlayerStatus("The YouTube player did not become ready in time. Check your connection and try again.", "error");
    }
  }, 15000);
}

loadYouTubeIframeApi();

function setMediaUrlStatus(message, kind = "info") {
  mediaUrlStatus.textContent = message;
  mediaUrlStatus.className = `search-status search-status-${kind}`;
}

function createNativeAdapter(kind, media) {
  const element = document.createElement(kind === "direct-video" ? "video" : "audio");
  element.controls = true;
  element.preload = "metadata";
  element.playsInline = true;
  element.src = media.url;
  element.setAttribute("aria-label", kind === "direct-video" ? "Shared video" : "Shared audio");
  element.addEventListener("waiting", () => setPlayerStatus("Media is buffering…", "loading"));
  element.addEventListener("canplay", () => setPlayerStatus("Media ready. Use the player controls to play.", "success"));
  element.addEventListener("error", () => setPlayerStatus("The media could not be loaded. Check the URL, access, and browser format support.", "error"));
  const remoteEvent = () => applyingRemoteMedia || Date.now() < remoteMediaCommandUntil;
  element.addEventListener("play", () => { setPlaybackState("playing"); if (!remoteEvent()) sendMediaPlayback("playing"); });
  element.addEventListener("pause", () => { if (!element.ended) { setPlaybackState("paused"); if (!remoteEvent()) sendMediaPlayback("paused"); } });
  element.addEventListener("ended", () => { setPlaybackState("ended"); if (!remoteEvent()) sendMediaPlayback("ended"); });
  element.addEventListener("seeked", () => { if (!remoteEvent() && !element.paused) sendMediaPlayback("playing"); });
  element.addEventListener("loadedmetadata", () => {
    const duration = Number.isFinite(element.duration) ? element.duration : 0;
    playbackStateLabel.textContent = `Playback: ${element.paused ? "Paused" : "Playing"} · ${formatMediaTime(element.currentTime)} / ${formatMediaTime(duration)}`;
  });
  element.addEventListener("timeupdate", () => {
    const duration = Number.isFinite(element.duration) ? element.duration : 0;
    playbackStateLabel.textContent = `Playback: ${element.paused ? "Paused" : "Playing"} · ${formatMediaTime(element.currentTime)} / ${formatMediaTime(duration)}`;
  });
  universalPlayerHost.replaceChildren(element);
  return {
    element,
    loadMedia() { element.load(); },
    play() { return element.play(); },
    pause() { element.pause(); },
    seek(seconds) { if (Number.isFinite(seconds)) element.currentTime = Math.max(0, seconds); },
    getCurrentTime() { return Number.isFinite(element.currentTime) ? element.currentTime : 0; },
    getDuration() { return Number.isFinite(element.duration) ? element.duration : 0; },
    getPlaybackState() { return element.ended ? "ended" : element.paused ? "paused" : "playing"; },
    destroy() { element.pause(); element.removeAttribute("src"); element.load(); element.remove(); }
  };
}

function formatMediaTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "--:--";
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function clearUniversalPlayer() {
  disconnectInstagramEmbedObserver();
  if (mediaAdapter) mediaAdapter.destroy();
  mediaAdapter = null;
  activeMedia = null;
  universalPlayerHost.replaceChildren();
  universalPlayerHost.classList.remove("universal-player-audio", "universal-player-embed", "universal-player-instagram");
}

function disconnectInstagramEmbedObserver() {
  if (!instagramEmbedObserver) return;
  instagramEmbedObserver.disconnect();
  instagramEmbedObserver = null;
}

function loadInstagramEmbedScript() {
  if (window.instgrm?.Embeds?.process) return Promise.resolve();
  if (instagramEmbedScriptPromise) return instagramEmbedScriptPromise;

  instagramEmbedScriptPromise = new Promise((resolve, reject) => {
    let script = document.getElementById("instagram-embed-script");
    const timeout = window.setTimeout(() => reject(new Error("Instagram embed script timed out.")), 12000);
    const finish = (error) => {
      window.clearTimeout(timeout);
      if (error) reject(error);
      else if (window.instgrm?.Embeds?.process) resolve();
      else reject(new Error("Instagram embed script did not initialize."));
    };

    if (!script) {
      script = document.createElement("script");
      script.id = "instagram-embed-script";
      script.src = "https://www.instagram.com/embed.js";
      script.async = true;
      script.addEventListener("load", () => finish(), { once: true });
      script.addEventListener("error", () => finish(new Error("Instagram embed script failed to load.")), { once: true });
      document.head.append(script);
    } else {
      script.addEventListener("load", () => finish(), { once: true });
      script.addEventListener("error", () => finish(new Error("Instagram embed script failed to load.")), { once: true });
    }
  });

  return instagramEmbedScriptPromise;
}

function renderInstagramReel(media) {
  disconnectInstagramEmbedObserver();
  universalPlayerHost.classList.add("universal-player-embed", "universal-player-instagram");
  const blockquote = document.createElement("blockquote");
  blockquote.className = "instagram-media";
  blockquote.dataset.instgrmPermalink = media.url;
  blockquote.dataset.instgrmVersion = "14";
  blockquote.style.width = "100%";
  blockquote.style.maxWidth = "540px";
  blockquote.style.margin = "0 auto";
  const link = document.createElement("a");
  link.href = media.url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "View this Reel on Instagram";
  blockquote.append(link);
  universalPlayerHost.append(blockquote);
  setPlayerStatus("Loading the official Instagram Reel embed…", "loading");
  syncStatusLabel.textContent = "Sync: Reel selection is shared. Instagram playback controls are not synchronized.";

  loadInstagramEmbedScript().then(() => {
    if (activeMedia?.type !== "instagram-reel" || activeMedia.url !== media.url) return;

    const applyIframeHeight = () => {
      if (activeMedia?.type !== "instagram-reel" || activeMedia.url !== media.url) {
        disconnectInstagramEmbedObserver();
        return;
      }

      const instagramFrame = universalPlayerHost.querySelector("iframe");
      if (!window.SyncPlayInstagramEmbed.applyDeclaredHeight(instagramFrame)) return;
      disconnectInstagramEmbedObserver();
    };

    instagramEmbedObserver = new MutationObserver(applyIframeHeight);
    instagramEmbedObserver.observe(universalPlayerHost, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["height"]
    });
    window.instgrm.Embeds.process();
    applyIframeHeight();
    setPlayerStatus("Instagram embed requested. If the Reel does not appear, it may be private, removed, or unavailable for embedding. You can open it on Instagram.", "info");
  }).catch((error) => {
    if (activeMedia?.type !== "instagram-reel" || activeMedia.url !== media.url) return;
    setPlayerStatus("Instagram could not load this Reel embed. The Reel may be private, removed, or embedding may not be permitted. You can open it on Instagram.", "error");
    console.warn("Instagram Reel embed could not be loaded:", error);
  });
}

function renderSharedMedia(selection) {
  const media = selection?.media;
  if (!media || typeof media.type !== "string") return false;
  if (mediaAdapter) mediaAdapter.destroy();
  if (youtubePlayerReady && youtubePlayer) {
    try { youtubePlayer.pauseVideo(); } catch { /* Player may be changing sources. */ }
  }
  selectedVideoId = null;
  pendingRemotePlayback = null;
  activeMedia = media;
  document.querySelector(".youtube-player-frame")?.classList.add("show-universal");
  mediaRevision = selection.playbackState?.revision || 0;
  selectedVideoTitle.textContent = selection.title || media.provider || "Shared media";
  mediaSourceLabel.textContent = `Source · ${media.provider || media.type}`;
  disconnectInstagramEmbedObserver();
  universalPlayerHost.replaceChildren();
  universalPlayerHost.classList.remove("universal-player-audio", "universal-player-embed", "universal-player-instagram");
  if (media.type === "direct-video" || media.type === "direct-audio") {
    if (media.type === "direct-audio") universalPlayerHost.classList.add("universal-player-audio");
    mediaAdapter = createNativeAdapter(media.type, media);
    setPlayerStatus("Loading media…", "loading");
  } else if (media.type === "vimeo" || media.type === "dailymotion") {
    universalPlayerHost.classList.add("universal-player-embed");
    const frame = document.createElement("iframe");
    frame.src = media.url;
    frame.title = `${media.provider} embedded player`;
    frame.allow = "autoplay; fullscreen; picture-in-picture";
    frame.allowFullscreen = true;
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    frame.sandbox = "allow-scripts allow-same-origin allow-presentation allow-forms";
    universalPlayerHost.append(frame);
    setPlayerStatus(`${media.provider} embed loaded. Playback controls cannot be synchronized by SyncPlay.`, "info");
  } else if (media.type === "instagram-reel") {
    renderInstagramReel(media);
  } else {
    setPlayerStatus("Unsupported media source.", "error");
    return false;
  }
  setPlaybackState(selection.playbackState?.status || "paused");
  if (media.type !== "instagram-reel") {
    syncStatusLabel.textContent = media.type === "direct-video" || media.type === "direct-audio"
      ? "Sync: Connected to room playback."
      : "Sync: Media selection is shared. This provider does not expose supported synchronized controls.";
  }
  return true;
}

function sendMediaPlayback(status, position = mediaAdapter?.getCurrentTime() || 0) {
  if (!activeRoomId || !activeMedia || !["direct-video", "direct-audio"].includes(activeMedia.type) || !socket.connected) return;
  socket.timeout(4000).emit("room:media-playback-update", { type: activeMedia.type, status, position }, (error, response) => {
    if (!error && response?.success) {
      mediaRevision = Math.max(mediaRevision, response.playbackState?.revision || 0);
      syncStatusLabel.textContent = "Sync: Connected to room playback.";
    }
  });
}

function applyMediaPlayback(state) {
  if (!state || !activeMedia || !mediaAdapter || !["direct-video", "direct-audio"].includes(activeMedia.type)) return;
  const elapsed = state.status === "playing" ? Math.max(0, (Date.now() - state.updatedAt) / 1000) : 0;
  const target = state.position + elapsed;
  const element = mediaAdapter.element;
  applyingRemoteMedia = true;
  remoteMediaCommandUntil = Date.now() + 1500;
  if (Math.abs(mediaAdapter.getCurrentTime() - target) > 1.25) mediaAdapter.seek(target);
  if (state.status === "playing" && element.paused) mediaAdapter.play().catch(() => setPlayerStatus("Playback was blocked by browser autoplay policy. Press Play to continue.", "info"));
  else if (state.status !== "playing" && !element.paused) mediaAdapter.pause();
  setPlaybackState(state.status);
  syncStatusLabel.textContent = "Sync: Applying room playback.";
  window.setTimeout(() => { applyingRemoteMedia = false; }, 1500);
}

function receiveMediaPlayback(state) {
  if (!activeRoomId || state?.roomId !== activeRoomId || !Number.isInteger(state.revision) || state.revision <= mediaRevision || !state.media) return;
  if (!activeMedia || activeMedia.url !== state.media.url || activeMedia.type !== state.media.type) renderSharedMedia(state);
  mediaRevision = state.revision;
  applyMediaPlayback(state);
}

mediaUrlForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const result = window.SyncPlayMediaDetection.detectMedia(mediaUrlInput.value);
  if (!result.success) { setMediaUrlStatus(result.message || "Unsupported media URL.", "error"); return; }
  if (!activeRoomId) { setMediaUrlStatus("Join a room before sharing media.", "error"); return; }
  if (!socket.connected) { setMediaUrlStatus("Reconnect to SyncPlay before sharing media.", "error"); return; }
  const media = result.media;
  if (media.type === "youtube") {
    setMediaUrlStatus("Loading this YouTube video for your room…", "loading");
    requestRoomVideoSelection({ videoId: media.videoId, title: "YouTube video" });
    return;
  }
  mediaUrlPlayButton.disabled = true;
  setMediaUrlStatus("Sharing media with your room…", "loading");
  socket.timeout(5000).emit("room:select-media", { url: media.url }, (error, response) => {
    mediaUrlPlayButton.disabled = false;
    if (error || !response?.success) { setMediaUrlStatus(response?.message || "The room did not confirm the media selection.", "error"); return; }
    renderSharedMedia(response);
    mediaRevision = response.playbackState?.revision || mediaRevision;
    setMediaUrlStatus("Media selected for everyone in the room.", "success");
  });
});

socket.on("room:media-selected", (selection) => {
  if (!activeRoomId || selection?.roomId !== activeRoomId) return;
  if (renderSharedMedia(selection)) setMediaUrlStatus("A room member selected shared media.", "success");
});
socket.on("room:media-playback-sync", receiveMediaPlayback);

function requestRoomVideoSelection(selection) {
  if (!activeRoomId) {
    setPlayerStatus("Join a room before selecting a video for the room.", "error");
    return;
  }
  if (!socket.connected) {
    setPlayerStatus("Reconnect to SyncPlay before selecting a video.", "error");
    return;
  }
  if (typeof selection?.videoId !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(selection.videoId)) {
    setPlayerStatus("This search result has an invalid YouTube video ID.", "error");
    return;
  }

  setPlayerStatus("Sending this video to your room…", "loading");
  socket.timeout(5000).emit("room:select-video", {
    videoId: selection.videoId,
    title: selection.title
  }, (error, response) => {
    if (error) {
      setPlayerStatus("The room did not confirm the video selection. Please try again.", "error");
      setMediaUrlStatus("The room did not confirm the YouTube selection.", "error");
      return;
    }
    if (!response?.success) {
      setPlayerStatus(response?.message || "This video could not be selected for the room.", "error");
      setMediaUrlStatus(response?.message || "This YouTube video could not be selected.", "error");
      return;
    }

    cueSelectedVideo(response);
    playbackRevision = response.playbackState?.revision || playbackRevision;
    setPlaybackState("paused");
    syncStatusLabel.textContent = "Sync: Connected to room playback.";
    selectedVideoStatus.textContent = `Selected for your room: ${response.title}`;
    setMediaUrlStatus("YouTube video selected for everyone in the room.", "success");
    console.info("Selected YouTube video for room:", { roomId: response.roomId, videoId: response.videoId });
  });
}

function showRoomMessage(message, kind = "info") {
  roomMessage.textContent = message;
  roomMessage.className = `room-message room-message-${kind}`;
}

function updateRoomControls() {
  const connected = socket.connected;
  createRoomButton.disabled = !connected || Boolean(activeRoomId) || isWorking;
  joinRoomButton.disabled = !connected || Boolean(activeRoomId) || isWorking || !roomIdInput.value.trim();
  roomIdInput.disabled = !connected || Boolean(activeRoomId) || isWorking;
  leaveRoomButton.disabled = !connected || !activeRoomId || isWorking;
  copyRoomButton.disabled = !activeRoomId;
}

function showActiveRoom(roomId, count) {
  activeRoomId = roomId;
  currentRoom.textContent = roomId;
  memberCount.textContent = String(count);
  updateRoomControls();
}

function clearActiveRoom() {
  if (youtubePlayerReady && youtubePlayer) {
    try { youtubePlayer.pauseVideo(); } catch { /* The player may be unloading. */ }
  }
  activeRoomId = null;
  clearUniversalPlayer();
  document.querySelector(".youtube-player-frame")?.classList.remove("show-universal");
  mediaSourceLabel.textContent = "";
  currentRoom.textContent = "Not in a room";
  memberCount.textContent = "—";
  selectedVideoId = null;
  pendingRemotePlayback = null;
  remoteCommand = null;
  playbackRevision = 0;
  selectedVideoTitle.textContent = "No video selected";
  selectedVideoStatus.textContent = "";
  setPlaybackState(null);
  syncStatusLabel.textContent = "Sync: Waiting for a room video.";
  updateRoomControls();
}

function requestRoomEvent(eventName, payload) {
  return new Promise((resolve, reject) => {
    const handleResponse = (error, response) => {
      if (error) {
        reject(new Error("The server did not respond. Please try again."));
        return;
      }
      resolve(response);
    };

    if (payload === undefined) {
      socket.timeout(5000).emit(eventName, handleResponse);
    } else {
      socket.timeout(5000).emit(eventName, payload, handleResponse);
    }
  });
}

async function runRoomAction(action) {
  isWorking = true;
  updateRoomControls();

  try {
    const response = await action();
    if (!response || !response.success) {
      showRoomMessage(response?.message || "The room action could not be completed.", "error");
      return null;
    }
    showRoomMessage(response.message, "success");
    return response;
  } catch (error) {
    showRoomMessage(error.message, "error");
    console.error("Room action failed:", error);
    return null;
  } finally {
    isWorking = false;
    updateRoomControls();
  }
}

createRoomButton.addEventListener("click", async () => {
  const response = await runRoomAction(() => requestRoomEvent("room:create"));
  if (response?.success) {
    showActiveRoom(response.roomId, response.memberCount);
    roomReconnectManager.remember(response.roomId);
    console.info("Created SyncPlay room:", response.roomId);
  }
});

async function joinRoom() {
  const requestedRoomId = roomIdInput.value.trim();
  if (!requestedRoomId) {
    showRoomMessage("Enter a room ID to join.", "error");
    return;
  }

  const response = await runRoomAction(() => requestRoomEvent("room:join", requestedRoomId));
  if (response?.success) {
    roomIdInput.value = "";
    showActiveRoom(response.roomId, response.memberCount);
    roomReconnectManager.remember(response.roomId);
    if (response.playbackState?.media) {
      renderSharedMedia(response.playbackState);
      mediaRevision = response.playbackState.revision || 0;
      applyMediaPlayback(response.playbackState);
    } else if (response.playbackState) receivePlaybackState(response.playbackState);
    else syncStatusLabel.textContent = "Sync: Waiting for a room video.";
    console.info("Joined SyncPlay room:", response.roomId);
  }
}

function restoreRoomSnapshot(snapshot) {
  if (snapshot?.media) {
    const sameMedia = activeMedia?.type === snapshot.media.type && activeMedia?.url === snapshot.media.url;
    if (!sameMedia) renderSharedMedia(snapshot);
    else {
      selectedVideoTitle.textContent = snapshot.title || snapshot.media.provider || "Shared media";
      mediaRevision = snapshot.revision || 0;
    }
    mediaRevision = snapshot.revision || 0;
    applyMediaPlayback(snapshot);
    return;
  }

  if (snapshot?.videoId) {
    playbackRevision = snapshot.revision || 0;
    selectedVideoStatus.textContent = `Selected for your room: ${snapshot.title || "YouTube video"}`;
    selectedVideoTitle.textContent = snapshot.title || "YouTube video";
    applyRemotePlayback(snapshot);
    return;
  }

  clearUniversalPlayer();
  document.querySelector(".youtube-player-frame")?.classList.remove("show-universal");
  selectedVideoId = null;
  selectedVideoTitle.textContent = "No video selected";
  mediaSourceLabel.textContent = "";
  setPlaybackState(null);
  syncStatusLabel.textContent = "Sync: Waiting for a room video.";
}

async function restoreRoomAfterReconnect(roomId) {
  if (!socket.connected) return { success: false, retry: true };

  let response;
  try {
    response = await requestRoomEvent("room:join", roomId);
  } catch (error) {
    if (!socket.connected) return { success: false, retry: true, error };
    return { success: false, roomMissing: true, message: error.message };
  }

  if (!response?.success) {
    const roomMissing = /room does not exist|no longer available/i.test(response?.message || "");
    return { success: false, roomMissing, message: response?.message || "The room could not be restored." };
  }
  if (response.roomId !== roomId) return { success: false, roomMissing: true, message: "The room could not be restored." };

  showActiveRoom(response.roomId, response.memberCount);
  restoreRoomSnapshot(response.playbackState);
  showRoomMessage("Room connection restored.", "success");
  return { success: true, roomId: response.roomId };
}

async function restoreRoomOnConnect() {
  const result = await roomReconnectManager.restore(restoreRoomAfterReconnect);
  if (!result || result.success || result.retry) return;

  roomReconnectManager.forget();
  clearActiveRoom();
  if (result.roomMissing) {
    showRoomMessage("The room ended while you were disconnected. Create or join another room.", "error");
  } else {
    showRoomMessage("Could not restore the room. Please join it again.", "error");
  }
}

joinRoomButton.addEventListener("click", joinRoom);
roomIdInput.addEventListener("input", updateRoomControls);
roomIdInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !joinRoomButton.disabled) {
    joinRoom();
  }
});

leaveRoomButton.addEventListener("click", async () => {
  manualLeaveInProgress = true;
  roomReconnectManager.forget();
  const response = await runRoomAction(() => requestRoomEvent("room:leave"));
  if (response?.success) {
    clearActiveRoom();
    pendingRemotePlayback = null;
    remoteCommand = null;
    playbackRevision = 0;
    setPlaybackState(null);
    syncStatusLabel.textContent = "Sync: Waiting for a room video.";
    console.info("Left SyncPlay room:", response.roomId);
  } else if (socket.connected) {
    manualLeaveInProgress = false;
    clearActiveRoom();
    showRoomMessage("The leave request did not finish. You will not be rejoined automatically.", "error");
  } else {
    clearActiveRoom();
    showRoomMessage("You left the room. The connection is still reconnecting.", "info");
  }
  manualLeaveInProgress = false;
});

copyRoomButton.addEventListener("click", async () => {
  if (!activeRoomId) {
    return;
  }

  try {
    await navigator.clipboard.writeText(activeRoomId);
    showRoomMessage("Room ID copied to the clipboard.", "success");
  } catch (error) {
    showRoomMessage("Clipboard access is unavailable. Select and copy the room ID above.", "error");
    console.error("Could not copy room ID:", error);
  }
});

socket.on("connect", () => {
  setStatus(socketStatus, "Connected", "healthy");
  updateRoomControls();
  console.info("Connected to SyncPlay live server:", socket.id);
  restoreRoomOnConnect();
});

socket.on("disconnect", (reason) => {
  const roomToRestore = roomReconnectManager.unexpectedDisconnect();
  setStatus(socketStatus, "Connection lost — reconnecting...", "error");
  if (manualLeaveInProgress) {
    clearActiveRoom();
    showRoomMessage("You left the room. The connection is reconnecting.", "info");
  } else if (roomToRestore) {
    showRoomMessage("Connection lost — reconnecting to your room...", "error");
  }
  updateRoomControls();
  console.warn("Disconnected from SyncPlay live server:", reason);
});

socket.on("connect_error", (error) => {
  setStatus(socketStatus, "Connection error — retrying...", "error");
  if (roomReconnectManager.getRoomId()) showRoomMessage("Connection lost — reconnecting to your room...", "error");
  updateRoomControls();
  console.error("Could not connect to SyncPlay live server:", error);
});

socket.on("room:members", (update) => {
  if (update?.roomId === activeRoomId && Number.isInteger(update.memberCount)) {
    memberCount.textContent = String(update.memberCount);
    console.info("Room member count updated:", update);
  }
});

updateRoomControls();

function setSearchStatus(message, kind = "info") {
  youtubeSearchStatus.textContent = message;
  youtubeSearchStatus.className = `search-status search-status-${kind}`;
}

function createSearchResultCard(video) {
  const card = document.createElement("article");
  card.className = "video-result";

  if (video.thumbnailUrl) {
    const thumbnail = document.createElement("img");
    thumbnail.className = "video-thumbnail";
    thumbnail.src = video.thumbnailUrl;
    thumbnail.alt = "";
    thumbnail.loading = "lazy";
    card.append(thumbnail);
  }

  const details = document.createElement("div");
  details.className = "video-details";

  const title = document.createElement("h3");
  title.textContent = video.title;

  const channel = document.createElement("p");
  channel.className = "video-channel";
  channel.textContent = video.channelName;

  const description = document.createElement("p");
  description.className = "video-description";
  description.textContent = video.description;

  const playButton = document.createElement("button");
  playButton.className = "button button-secondary video-play-button";
  playButton.type = "button";
  playButton.textContent = "Play";
  playButton.addEventListener("click", () => {
    window.dispatchEvent(new CustomEvent("syncplay:video-selected", {
      detail: { videoId: video.videoId, title: video.title }
    }));
  });

  details.append(title, channel, description, playButton);
  card.append(details);
  return card;
}

youtubeSearchForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (searchInProgress) {
    return;
  }

  const query = youtubeQueryInput.value.trim();
  if (!query) {
    setSearchStatus("Enter a search term to find videos.", "error");
    youtubeQueryInput.focus();
    return;
  }
  if (query.length > 100) {
    setSearchStatus("Search queries must be 100 characters or fewer.", "error");
    return;
  }

  searchInProgress = true;
  youtubeSearchButton.disabled = true;
  youtubeQueryInput.disabled = true;
  youtubeSearchResults.replaceChildren();
  setSearchStatus("Searching YouTube…", "loading");

  try {
    const params = new URLSearchParams({ q: query });
    const response = await fetch(`/api/youtube/search?${params.toString()}`);
    const body = await response.json();

    if (!response.ok || !body.success) {
      throw new Error(body.message || "Search failed. Please try again.");
    }

    if (!Array.isArray(body.results) || body.results.length === 0) {
      setSearchStatus("No videos found. Try a different search.", "empty");
      return;
    }

    youtubeSearchResults.replaceChildren(...body.results.map(createSearchResultCard));
    setSearchStatus(`${body.results.length} video${body.results.length === 1 ? "" : "s"} found.`, "success");
    console.info("YouTube search completed:", { query, resultCount: body.results.length });
  } catch (error) {
    setSearchStatus(error.message || "Search failed. Check your connection and try again.", "error");
    console.error("YouTube search failed:", error);
  } finally {
    searchInProgress = false;
    youtubeSearchButton.disabled = false;
    youtubeQueryInput.disabled = false;
  }
});

window.addEventListener("syncplay:video-selected", (event) => {
  requestRoomVideoSelection(event.detail || {});
});

socket.on("room:video-selected", (selection) => {
  if (!activeRoomId || selection?.roomId !== activeRoomId) {
    return;
  }
  if (typeof selection.videoId !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(selection.videoId)) {
    setPlayerStatus("A room member sent an invalid video selection.", "error");
    return;
  }

  cueSelectedVideo(selection);
  if (selection.playbackState) receivePlaybackState(selection.playbackState);
  else {
    setPlaybackState("paused");
    syncStatusLabel.textContent = "Sync: Video selected. Waiting for playback.";
  }
  selectedVideoStatus.textContent = `Selected for your room: ${selection.title || "YouTube video"}`;
  console.info("Room member selected a YouTube video:", { roomId: selection.roomId, videoId: selection.videoId });
});

socket.on("room:playback-sync", receivePlaybackState);
