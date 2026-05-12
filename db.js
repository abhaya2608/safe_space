// PostgreSQL access for the anonymous chat server.
// All write operations are fire-and-forget from the server's perspective
// (errors are logged but don't break the chat experience).

const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");
require("dotenv").config();

const pool = new Pool({
  host:     process.env.PGHOST     || "localhost",
  port:     parseInt(process.env.PGPORT || "5432", 10),
  user:     process.env.PGUSER     || "postgres",
  password: process.env.PGPASSWORD || "",
  database: process.env.PGDATABASE || "chatlogs",
  max: 10,
  idleTimeoutMillis: 30_000,
});

pool.on("error", (err) => {
  console.error("[db] idle client error:", err.message);
});

// Apply schema.sql at startup. Safe to call repeatedly — uses IF NOT EXISTS.
async function initSchema() {
  const sql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  await pool.query(sql);
  console.log("[db] schema ready");
}

// Insert a new chat session row when two strangers are paired.
// Returns the new session id (BIGINT, returned as string by pg).
async function startSession(nameA, nameB) {
  try {
    const r = await pool.query(
      `INSERT INTO chat_sessions (user_a_name, user_b_name)
       VALUES ($1, $2)
       RETURNING id`,
      [nameA, nameB]
    );
    return r.rows[0].id;
  } catch (err) {
    console.error("[db] startSession failed:", err.message);
    return null;
  }
}

// Log a single message. Called for every message sent inside an active session.
async function logMessage(sessionId, sender, content) {
  if (!sessionId) return;
  try {
    await pool.query(
      `INSERT INTO messages (session_id, sender_name, content)
       VALUES ($1, $2, $3)`,
      [sessionId, sender, content]
    );
  } catch (err) {
    console.error("[db] logMessage failed:", err.message);
  }
}

// Close out a session — set ended_at, compute duration, record why it ended.
// The `AND ended_at IS NULL` guard makes this idempotent: if both sides
// trigger end, we still only record the first one.
async function endSession(sessionId, reason) {
  if (!sessionId) return;
  try {
    await pool.query(
      `UPDATE chat_sessions
         SET ended_at         = NOW(),
             duration_seconds = EXTRACT(EPOCH FROM (NOW() - started_at))::INT,
             end_reason       = $2
       WHERE id = $1
         AND ended_at IS NULL`,
      [sessionId, reason]
    );
  } catch (err) {
    console.error("[db] endSession failed:", err.message);
  }
}

module.exports = { pool, initSchema, startSession, logMessage, endSession };
