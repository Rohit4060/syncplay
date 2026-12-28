const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { detectMedia } = require("../src/services/mediaDetectionService");

test("detects supported YouTube URL forms", () => {
  for (const url of [
    "https://www.youtube.com/watch?v=M7lc1UVf-VE",
    "https://www.youtube.com/watch?v=M7lc1UVf-VE&list=PL1234567890",
    "https://youtu.be/M7lc1UVf-VE?t=4",
    "https://youtube.com/shorts/M7lc1UVf-VE",
    "https://www.youtube.com/embed/M7lc1UVf-VE"
  ]) assert.equal(detectMedia(url).media.videoId, "M7lc1UVf-VE");
});

test("serves the detector to the browser and exposes the same detection API", () => {
  const source = fs.readFileSync(path.join(__dirname, "../public/js/mediaDetectionService.js"), "utf8");
  const browser = { URL };
  vm.runInNewContext(source, { window: browser, URL });
  assert.equal(typeof browser.SyncPlayMediaDetection.detectMedia, "function");
  assert.equal(browser.SyncPlayMediaDetection.detectMedia("https://www.youtube.com/watch?v=M7lc1UVf-VE&list=PL1234567890").media.videoId, "M7lc1UVf-VE");
});

test("detects direct video and audio extensions without treating web pages as files", () => {
  assert.equal(detectMedia("https://cdn.example/movie.mp4").media.type, "direct-video");
  assert.equal(detectMedia("https://cdn.example/movie.webm").media.mimeType, "video/webm");
  assert.equal(detectMedia("https://cdn.example/movie.ogv").media.mimeType, "video/ogg");
  for (const extension of ["mp3", "wav", "ogg", "m4a", "aac", "flac"]) {
    assert.equal(detectMedia(`https://cdn.example/track.${extension}`).media.type, "direct-audio");
  }
  assert.equal(detectMedia("https://example.com/watch/movie").success, false);
});

test("rejects malformed and unsafe protocols", () => {
  assert.equal(detectMedia("not a URL").success, false);
  assert.equal(detectMedia("javascript:alert(1)").success, false);
  assert.equal(detectMedia("data:video/mp4;base64,AAAA").success, false);
  assert.equal(detectMedia("file:///tmp/movie.mp4").success, false);
});

test("builds trusted official embed URLs for supported providers", () => {
  assert.equal(detectMedia("https://vimeo.com/12345678").media.url, "https://player.vimeo.com/video/12345678");
  assert.equal(detectMedia("https://www.dailymotion.com/video/x123abc").media.url, "https://www.dailymotion.com/embed/video/x123abc");
  assert.equal(detectMedia("https://dai.ly/x123abc").media.provider, "Dailymotion");
  assert.equal(detectMedia("https://www.instagram.com/reel/example/").success, false);
});
