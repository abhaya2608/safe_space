// Anonymous 1-on-1 chat server
// Node.js + Express + Socket.IO
//
// Run with: npm install && npm start
// Then open: http://localhost:3000

const path = require("path");
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const db = require("./db");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" }
});

app.use(express.static(path.join(__dirname, "public")));

// ---------- Anonymous name generator ----------
const ADJECTIVES = [
  "Curious","Witty","Quiet","Brave","Clever","Mellow","Swift","Cosmic",
  "Silent","Lucky","Jolly","Mystic","Gentle","Bold","Cheerful","Vivid",
  "Sneaky","Royal","Sunny","Frosty","Daring","Nimble","Plucky","Zen"
];
const ANIMALS = [
  "Fox","Owl","Wolf","Otter","Panda","Tiger","Hawk","Whale","Lynx",
  "Raven","Bear","Falcon","Koala","Heron","Moose","Badger","Eagle",
  "Seal","Crane","Stoat","Marten","Ibex","Puma","Yak"
];
function randomName() {
  const a = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const b = ANIMALS[Math.floor(Math.random() * ANIMALS.length)];
  const n = Math.floor(Math.random() * 99);
  return `${a}${b}${n}`;
}

// ---------- State ----------
// users: socketId -> { name, partnerId, waiting, sessionId }
const users = new Map();
// waiting queue of socket IDs looking for a match
let waitingQueue = [];

function broadcastOnlineCount() {
  io.emit("online-count", io.engine.clientsCount);
}

function removeFromQueue(socketId) {
  waitingQueue = waitingQueue.filter(id => id !== socketId);
}

async function pairUp(socketIdA, socketIdB) {
  const a = users.get(socketIdA);
  const b = users.get(socketIdB);
  if (!a || !b) return;
  a.partnerId = socketIdB;
  b.partnerId = socketIdA;
  a.waiting = false;
  b.waiting = false;

  // Open a session row in Postgres; both users share the same id.
  const sessionId = await db.startSession(a.name, b.name);
  a.sessionId = sessionId;
  b.sessionId = sessionId;

  io.to(socketIdA).emit("matched", { strangerName: b.name });
  io.to(socketIdB).emit("matched", { strangerName: a.name });
  console.log(`[match] ${a.name} <-> ${b.name} (session ${sessionId})`);
}

function disconnectPair(socketId, reason = "left") {
  const u = users.get(socketId);
  if (!u || !u.partnerId) return;
  const partner = users.get(u.partnerId);
  const sessionId = u.sessionId || (partner && partner.sessionId);

  if (partner) {
    io.to(u.partnerId).emit("stranger-left", { reason });
    partner.partnerId = null;
    partner.sessionId = null;
  }
  u.partnerId = null;
  u.sessionId = null;

  // Close out the session row (idempotent in db.js).
  if (sessionId) db.endSession(sessionId, reason);
}

// ---------- Socket.IO handlers ----------
io.on("connection", (socket) => {
  const name = randomName();
  users.set(socket.id, { name, partnerId: null, waiting: false, sessionId: null });
  socket.emit("welcome", { name });
  broadcastOnlineCount();
  console.log(`[connect] ${name} (${socket.id})`);

  // Looking for a stranger
  socket.on("find-stranger", () => {
    const u = users.get(socket.id);
    if (!u) return;
    // If somehow already paired, drop existing pair first
    if (u.partnerId) disconnectPair(socket.id, "left");

    // Try to grab someone from the queue
    while (waitingQueue.length > 0) {
      const otherId = waitingQueue.shift();
      if (otherId === socket.id) continue;
      const other = users.get(otherId);
      if (other && other.waiting && !other.partnerId) {
        pairUp(socket.id, otherId);
        return;
      }
    }
    // Otherwise wait
    u.waiting = true;
    waitingQueue.push(socket.id);
    socket.emit("waiting");
    console.log(`[waiting] ${u.name}`);
  });

  // Cancel search
  socket.on("cancel-search", () => {
    const u = users.get(socket.id);
    if (!u) return;
    u.waiting = false;
    removeFromQueue(socket.id);
  });

  // Send a message
  socket.on("message", (payload) => {
    const u = users.get(socket.id);
    if (!u || !u.partnerId) return;
    const text = String(payload?.text || "").slice(0, 2000);
    if (!text.trim()) return;
    io.to(u.partnerId).emit("message", {
      text,
      ts: Date.now()
    });
    // Fire-and-forget log to Postgres.
    db.logMessage(u.sessionId, u.name, text);
  });

  // Typing indicator
  socket.on("typing", () => {
    const u = users.get(socket.id);
    if (!u || !u.partnerId) return;
    io.to(u.partnerId).emit("stranger-typing");
  });

  // End current chat (but stay connected)
  socket.on("end-chat", () => {
    disconnectPair(socket.id, "left");
  });

  // Socket disconnect
  socket.on("disconnect", () => {
    const u = users.get(socket.id);
    if (u) {
      console.log(`[disconnect] ${u.name}`);
      removeFromQueue(socket.id);
      disconnectPair(socket.id, "disconnected");
      users.delete(socket.id);
    }
    broadcastOnlineCount();
  });
});

const PORT = process.env.PORT || 3000;

// Apply schema before accepting traffic. If Postgres isn't reachable, fail loud.
db.initSchema()
  .then(() => {
    server.listen(PORT, () => {
      console.log(`Anonymous chat server running at http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error("[startup] could not initialize database:", err.message);
    console.error("Check your PG* env vars and that Postgres is running.");
    process.exit(1);
  });
