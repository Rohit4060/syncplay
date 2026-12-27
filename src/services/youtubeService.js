const YOUTUBE_SEARCH_URL = "https://www.googleapis.com/youtube/v3/search";

function createSearchError(statusCode, publicMessage) {
  const error = new Error(publicMessage);
  error.statusCode = statusCode;
  error.publicMessage = publicMessage;
  return error;
}

async function searchYouTubeVideos(query) {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    throw createSearchError(503, "YouTube search is not configured on the server.");
  }

  const url = new URL(YOUTUBE_SEARCH_URL);
  url.search = new URLSearchParams({
    key: apiKey,
    part: "snippet",
    type: "video",
    videoEmbeddable: "true",
    maxResults: "10",
    q: query
  }).toString();

  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  } catch {
    throw createSearchError(502, "YouTube search is temporarily unavailable. Please try again.");
  }

  if (!response.ok) {
    let reason = "";
    try {
      const errorBody = await response.json();
      reason = errorBody?.error?.errors?.[0]?.reason || "";
    } catch {
      // The response may not contain JSON; do not expose upstream response text.
    }

    if (["quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded"].includes(reason)) {
      throw createSearchError(503, "YouTube search quota has been reached. Please try again later.");
    }

    if (response.status === 400) {
      throw createSearchError(502, "YouTube could not process this search. Please try a different query.");
    }

    throw createSearchError(502, "YouTube search is temporarily unavailable. Please try again.");
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw createSearchError(502, "YouTube returned an unexpected response. Please try again.");
  }

  return (Array.isArray(data.items) ? data.items : []).flatMap((item) => {
    const videoId = item?.id?.videoId;
    const snippet = item?.snippet;
    if (typeof videoId !== "string" || !snippet) {
      return [];
    }

    const thumbnails = snippet.thumbnails || {};
    const thumbnail = thumbnails.high || thumbnails.medium || thumbnails.default || thumbnails.standard || thumbnails.maxres;

    return [{
      videoId,
      title: typeof snippet.title === "string" ? snippet.title : "Untitled video",
      description: typeof snippet.description === "string" ? snippet.description : "",
      channelName: typeof snippet.channelTitle === "string" ? snippet.channelTitle : "Unknown channel",
      thumbnailUrl: typeof thumbnail?.url === "string" ? thumbnail.url : ""
    }];
  });
}

module.exports = searchYouTubeVideos;
