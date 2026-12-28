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

test("detects eligible Instagram Reel URL forms and canonicalizes query parameters", () => {
  const plain = detectMedia("https://www.instagram.com/reel/C7aB8cD9eF0/");
  assert.equal(plain.success, true);
  assert.deepEqual(plain.media, {
    type: "instagram-reel",
    provider: "Instagram Reel",
    reelId: "C7aB8cD9eF0",
    url: "https://www.instagram.com/reel/C7aB8cD9eF0/"
  });
  const withQuery = detectMedia("https://www.instagram.com/reel/C7aB8cD9eF0/?igsh=abc123&source=share");
  assert.equal(withQuery.success, true);
  assert.equal(withQuery.media.reelId, "C7aB8cD9eF0");
  assert.equal(withQuery.media.url, plain.media.url);
});

test("rejects invalid Instagram hosts, paths, and Reel IDs", () => {
  for (const url of [
    "https://www.instagram.com/reel/",
    "https://www.instagram.com/reel/short/extra/",
    "https://www.instagram.com/p/C7aB8cD9eF0/",
    "https://instagram.com.evil.example/reel/C7aB8cD9eF0/",
    "https://www.instagram.com/reel/abc%2Fdef/"
  ]) assert.equal(detectMedia(url).success, false, url);
});

test("serves the detector to the browser and exposes the same detection API", () => {
  const source = fs.readFileSync(path.join(__dirname, "../public/js/mediaDetectionService.js"), "utf8");
  const browser = { URL };
  vm.runInNewContext(source, { window: browser, URL });
  assert.equal(typeof browser.SyncPlayMediaDetection.detectMedia, "function");
  assert.equal(browser.SyncPlayMediaDetection.detectMedia("https://www.youtube.com/watch?v=M7lc1UVf-VE&list=PL1234567890").media.videoId, "M7lc1UVf-VE");
});

test("applies a valid Instagram iframe height and ignores invalid attributes", () => {
  const source = fs.readFileSync(path.join(__dirname, "../public/js/instagramEmbedUtils.js"), "utf8");
  const browser = {};
  vm.runInNewContext(source, { window: browser, Number });
  const applyDeclaredHeight = browser.SyncPlayInstagramEmbed.applyDeclaredHeight;
  const iframe = (height) => ({
    style: {},
    getAttribute: (name) => name === "height" ? height : null
  });

  const valid = iframe("728");
  assert.equal(applyDeclaredHeight(valid), true);
  assert.equal(valid.style.height, "728px");

  for (const invalidHeight of [null, "", "0", "-20", "728px", "not-a-number"]) {
    const invalid = iframe(invalidHeight);
    assert.equal(applyDeclaredHeight(invalid), false, String(invalidHeight));
    assert.equal(invalid.style.height, undefined);
  }
  assert.equal(applyDeclaredHeight(null), false);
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
  assert.equal(detectMedia("https://www.instagram.com/reel/abc/").success, false);
});
