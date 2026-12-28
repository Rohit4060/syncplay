const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtu.be"]);
const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "ogv"]);
const AUDIO_EXTENSIONS = new Set(["mp3", "wav", "ogg", "m4a", "aac", "flac"]);

function detectMedia(input) {
  if (typeof input !== "string" || input.length > 2048) return { success: false, message: "Enter a valid media URL." };
  let url;
  try { url = new URL(input.trim()); } catch { return { success: false, message: "Enter a valid media URL." }; }
  if (!["http:", "https:"].includes(url.protocol)) return { success: false, message: "Only HTTP and HTTPS media URLs are supported." };
  if (url.username || url.password) return { success: false, message: "URLs containing credentials are not supported." };
  const host = url.hostname.toLowerCase().replace(/\.$/, "");

  if (YOUTUBE_HOSTS.has(host)) {
    let videoId = "";
    if (host === "youtu.be" || host === "www.youtu.be") videoId = url.pathname.split("/").filter(Boolean)[0] || "";
    else if (url.pathname === "/watch") videoId = url.searchParams.get("v") || "";
    else if (/^\/(?:shorts|embed)\//.test(url.pathname)) videoId = url.pathname.split("/")[2] || "";
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return { success: false, message: "That YouTube URL does not contain a valid video." };
    return { success: true, media: { type: "youtube", provider: "YouTube", videoId, url: `https://www.youtube.com/watch?v=${videoId}` } };
  }

  if (host === "instagram.com" || host === "www.instagram.com") {
    const reelId = url.pathname.match(/^\/reel\/([A-Za-z0-9_-]{5,64})\/?$/i)?.[1];
    if (!reelId) return { success: false, message: "Enter a valid Instagram Reel URL." };
    return {
      success: true,
      media: {
        type: "instagram-reel",
        provider: "Instagram Reel",
        reelId,
        url: `https://www.instagram.com/reel/${reelId}/`
      }
    };
  }

  const parts = url.pathname.toLowerCase().split("/").pop().split(".");
  const extension = parts.length > 1 ? parts.pop() : "";
  if (VIDEO_EXTENSIONS.has(extension)) {
    const type = extension === "ogv" ? "video/ogg" : extension === "webm" ? "video/webm" : "video/mp4";
    return { success: true, media: { type: "direct-video", provider: "Direct video", url: url.toString(), mimeType: type } };
  }
  if (AUDIO_EXTENSIONS.has(extension)) {
    const type = ({ mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4", aac: "audio/aac", flac: "audio/flac" })[extension];
    return { success: true, media: { type: "direct-audio", provider: "Direct audio", url: url.toString(), mimeType: type } };
  }
  if (host === "vimeo.com" || host === "www.vimeo.com" || host === "player.vimeo.com") {
    const id = url.pathname.match(/(?:\/video)?\/(\d+)/)?.[1];
    if (!id) return { success: false, message: "That Vimeo URL does not contain a valid video." };
    return { success: true, media: { type: "vimeo", provider: "Vimeo", url: `https://player.vimeo.com/video/${id}` } };
  }
  if (["dailymotion.com", "www.dailymotion.com", "dai.ly"].includes(host)) {
    const id = host === "dai.ly" ? url.pathname.split("/").filter(Boolean)[0] : url.pathname.match(/\/video\/([A-Za-z0-9]+)/)?.[1];
    if (!id || !/^[A-Za-z0-9]+$/.test(id)) return { success: false, message: "That Dailymotion URL does not contain a valid video." };
    return { success: true, media: { type: "dailymotion", provider: "Dailymotion", url: `https://www.dailymotion.com/embed/video/${id}` } };
  }
  return { success: false, message: "Unsupported media URL. Use YouTube, an Instagram Reel, a direct media file, Vimeo, or Dailymotion." };
}

if (typeof module !== "undefined" && module.exports) module.exports = { detectMedia };
if (typeof window !== "undefined") window.SyncPlayMediaDetection = { detectMedia };
