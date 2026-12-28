(function exposeInstagramEmbedUtils(global) {
  function applyDeclaredHeight(iframe) {
    if (!iframe || !iframe.style || typeof iframe.getAttribute !== "function") return false;

    const heightAttribute = iframe.getAttribute("height");
    if (typeof heightAttribute !== "string" || !/^\s*\d+(?:\.\d+)?\s*$/.test(heightAttribute)) return false;

    const height = Number(heightAttribute);
    if (!Number.isFinite(height) || height <= 0) return false;

    iframe.style.height = `${height}px`;
    return true;
  }

  global.SyncPlayInstagramEmbed = Object.freeze({ applyDeclaredHeight });
})(window);
