const path = require("node:path");

// Load the project-root .env file before importing application configuration.
require("dotenv").config({ path: path.join(__dirname, ".env") });

const express = require("express");
const http = require("node:http");
const { Server } = require("socket.io");

const config = require("./src/config/config");
const initializeSocket = require("./src/sockets/socket");
const searchYouTubeVideos = require("./src/services/youtubeService");

const app = express();
const httpServer = http.createServer(app);
const io = new Server(httpServer);

initializeSocket(io);

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/health", (req, res) => {
  res.status(200).json({
    success: true,
    message: "SyncPlay server is running",
    status: "healthy"
  });
});

app.get("/api/youtube/search", async (req, res) => {
  if (typeof req.query.q !== "string") {
    return res.status(400).json({ success: false, message: "Enter a search query." });
  }

  const query = req.query.q.trim();
  if (!query) {
    return res.status(400).json({ success: false, message: "Enter a search query." });
  }
  if (query.length > 100) {
    return res.status(400).json({ success: false, message: "Search queries must be 100 characters or fewer." });
  }

  try {
    const results = await searchYouTubeVideos(query);
    return res.status(200).json({ success: true, results });
  } catch (error) {
    const statusCode = error.statusCode || 502;
    return res.status(statusCode).json({
      success: false,
      message: error.publicMessage || "YouTube search is temporarily unavailable. Please try again."
    });
  }
});

// Return a readable response when no route or static file matches.
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Not found"
  });
});

// Keep unexpected request errors from crashing the server.
app.use((err, req, res, next) => {
  console.error("Request error:", err);

  if (res.headersSent) {
    return next(err);
  }

  res.status(err.status || 500).json({
    success: false,
    message: "An unexpected server error occurred"
  });
});

httpServer.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`Port ${config.PORT} is already in use. Choose another PORT and try again.`);
  } else {
    console.error("HTTP server error:", err);
  }

  process.exitCode = 1;
});

httpServer.listen(config.PORT, () => {
  console.log(`SyncPlay server is running at http://localhost:${config.PORT}`);
});
