# Anonymous Chat

A real-time anonymous 1-on-1 chat app. Two strangers get matched, chat with random anonymous aliases, and can disconnect any time. All chat activity is logged to a local PostgreSQL database.

## Features

- Random 1-on-1 stranger matching
- Auto-generated anonymous aliases (e.g. `CuriousFox42`)
- Typing indicators
- Message timestamps
- Live online user count
- Clean disconnect handling on both sides
- PostgreSQL logging: chat sessions, individual messages, daily aggregate stats

## Tech stack

- Node.js
- Express (static file server)
- Socket.IO (real-time messaging)
- PostgreSQL via `pg` (chat history & analytics)

## Setup

You need Node.js 18+ and PostgreSQL running locally.

### 1. Create the database

```bash
createdb chatlogs
```

Or from `psql`:

```sql
CREATE DATABASE chatlogs;
```

### 2. Configure env vars

Copy `.env.example` to `.env` and fill in your Postgres credentials:

```bash
cp .env.example .env
```

```
PGHOST=localhost
PGPORT=5432
PGUSER=postgres
PGPASSWORD=your-password
PGDATABASE=chatlogs
PORT=3000
```

### 3. Install & run

```bash
npm install
npm start
```

The server will apply `schema.sql` automatically on first start. Then open `http://localhost:3000` in two different browsers (or one regular + one incognito window) to test matching between two real users.

## Project structure

```
anonymous-chat-server/
├── server.js          # Socket.IO server + matching queue
├── db.js              # PostgreSQL pool + session/message helpers
├── schema.sql         # chat_sessions, messages, daily_stats view
├── package.json
├── .env.example
├── public/
│   └── index.html     # Frontend chat UI
└── README.md
```

## Database schema

Three things are persisted:

`chat_sessions` — one row per matched pair.

| column           | type        | notes                                         |
|------------------|-------------|-----------------------------------------------|
| id               | BIGSERIAL   | primary key                                   |
| user_a_name      | TEXT        | the matchmaker (whoever found the partner)    |
| user_b_name      | TEXT        | the matched stranger                          |
| started_at       | TIMESTAMPTZ | when the match happened                       |
| ended_at         | TIMESTAMPTZ | NULL while the chat is still active           |
| duration_seconds | INTEGER     | populated when the session ends               |
| end_reason       | TEXT        | `left` (clicked end) or `disconnected` (closed tab) |

`messages` — one row per message sent.

| column      | type        | notes                                       |
|-------------|-------------|---------------------------------------------|
| id          | BIGSERIAL   | primary key                                 |
| session_id  | BIGINT      | FK → `chat_sessions.id`                     |
| sender_name | TEXT        | which alias sent it                         |
| content     | TEXT        | full message text (max 2000 chars)          |
| sent_at     | TIMESTAMPTZ | server timestamp                            |

`daily_stats` — a view computed on-the-fly. Day, sessions count, completed sessions, avg/max session duration in seconds, and total messages.

### Useful queries

```sql
-- Recent sessions
SELECT id, user_a_name, user_b_name, started_at, duration_seconds, end_reason
FROM chat_sessions
ORDER BY started_at DESC
LIMIT 20;

-- Read a specific conversation
SELECT sender_name, content, sent_at
FROM messages
WHERE session_id = 1
ORDER BY sent_at;

-- Today so far
SELECT * FROM daily_stats WHERE day = CURRENT_DATE;

-- Last 7 days
SELECT * FROM daily_stats WHERE day >= CURRENT_DATE - INTERVAL '7 days';
```

## How matching works

1. A client clicks "Find Stranger" and emits `find-stranger` to the server.
2. The server checks its waiting queue. If someone else is waiting, the two are paired, a new row is inserted into `chat_sessions`, and both clients receive a `matched` event with the other's anonymous name.
3. Otherwise the client is added to the queue and receives a `waiting` event.
4. Every message is relayed between the paired sockets AND written to `messages`.
5. When one side leaves (or disconnects), the session row is updated with `ended_at`, `duration_seconds`, and `end_reason`.

The database writes are fire-and-forget — if Postgres briefly errors, the chat keeps working; only the log entry is missed.

## Deployment

Runs anywhere that supports a long-lived Node process: Railway, Render, Fly.io, a small VPS. Serverless platforms (Vercel, Netlify) won't work because Socket.IO needs persistent WebSocket connections. Set `PORT` via env var if your host requires it.

If you deploy with a remote Postgres, you'll usually want SSL — `pg` supports it via the `PGSSLMODE=require` env var (you may need to add an `ssl` option in `db.js` depending on your provider).

## Production considerations

Before putting this in front of real users you'd want to add:

- **Moderation**: profanity filter, rate limiting, a "report user" button, and a way to ban abusive socket IDs / IPs.
- **HTTPS / WSS**: terminate TLS in front of the Node process.
- **Persistence across instances**: if you scale beyond one server, use the Socket.IO Redis adapter.
- **Abuse limits**: cap message rate per socket (e.g. 5/sec) and message size (already capped at 2000 chars).
- **Privacy & retention**: decide how long you actually want to keep messages. Consider a nightly job that deletes `messages` older than N days while keeping aggregate `chat_sessions` rows for analytics.
- **Content policy**: anonymous chat attracts misuse. Decide your policy upfront and surface it on the welcome screen.

## License

MIT. Do whatever you want with it.
