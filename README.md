# AB Prize Telegram Mini App

AB Prize is a Telegram mini app for contribution-based prize draws. The web interface is React/Vite, the API and Telegram bot are Python/Flask, and account, wallet, draw and referral records use SQLite locally or PostgreSQL in production. Payment proofs use the database locally and Neon Object Storage when configured.

## Run locally on Windows

Install Python 3.12 or newer and Node.js 20 or newer. In Command Prompt, from this folder:

```bat
py -m venv .venv
.venv\Scripts\activate
python -m pip install -r requirements.txt
npm install
copy .env.example .env
npm run dev
```

Open `http://localhost:5173`. The Vite dev server forwards `/api` requests to Flask on port 8787. Demo mode is enabled for local development by default. Switch the Preview control between the owner and player accounts.

To run only the API after building the frontend:

```bat
npm run build
python server/app.py
```

Then open `http://localhost:8787`. Without `DATABASE_URL`, the local database is saved under `data/`.

## Configure Telegram

1. Create a bot with Telegram's `@BotFather` and set `BOT_TOKEN` and `BOT_USERNAME` in `.env`.
2. Set `OWNER_TELEGRAM_ID` to the owner's numeric Telegram user ID. Only this account can use the owner routes.
3. Set `WEBAPP_URL` to the public HTTPS address of the app and configure it as the bot's Main Mini App in BotFather.
4. Set `TELEBIRR_RECEIVER_NAME` and `TELEBIRR_RECEIVER_PHONE` to the receiving account.
5. Use a public HTTPS tunnel when testing Telegram locally. The bot starts polling when both `BOT_TOKEN` and `WEBAPP_URL` are set. Use one running bot instance to avoid Telegram's getUpdates conflict.

The bot's `/start` command opens the mini app and offers a Telegram contact-sharing button. `/contact` shows the button again. The app only accepts the phone number Telegram sends for the user's own contact. The owner should open the bot once to receive top-up and withdrawal notifications.

## Draws, money and referrals

- The owner creates draws with an entry amount, player count and pool fee. The server selects a winner securely and credits the prize when the final spot is taken.
- A player submits a Telebirr screenshot. The owner approves or rejects each top-up in the owner studio.
- Withdrawals reserve the requested wallet balance. Owner approval marks the withdrawal as paid; rejection returns the balance.
- A referral reward is credited once per invited player when they first enter a draw with an entry of at least Br 100. The inviter receives 5% of that entry.

## Arcade

The player navigation includes eight quick-play demos: Crash, Bingo 75, Bingo 90, Lucky Dice, Roulette, Lucky Slots, Plinko, and Mines. Arcade rounds use a separate demo-credit balance and history; they never read or change the Birr wallet, contribute to prize draws, or create withdrawals. Each player starts with 1,000 demo credits and can refill to 1,000 once every 24 hours when below that amount. Game outcomes and round records are processed and stored by the server.

The Ludo page provides server-authoritative two- and four-player matches. It supports the classic four-corner board, safe squares, sixes to leave the yard, bonus rolls, captures, exact finishes, rankings, and timed turns. Players see a live turn countdown; after a timeout the server rolls once, makes at most one legal move, and passes to the next player. Three missed turns forfeit that player's place; in a two-player match the opponent wins and the stake is settled. Finished pieces stay on the final colored home-lane square beside the center. Game state, seats, events, stake holds, wallet ledger entries, and results are stored in PostgreSQL (SQLite locally). The same signed Telegram WebApp `initData` used by AB Prize authenticates both the API and WebSocket. The Telegram bot has a **Play Ludo** button and a `/ludo` command; a private room link lets another Telegram player join directly.

Ludo code is split by responsibility: `server/ludo/rules.py` contains pure rule transitions, `server/ludo/service.py` handles room and wallet transactions, `server/ludo/realtime.py` tracks WebSocket clients, `server/ludo/migrations/001_ludo.sql` creates the persistent tables, and `src/Ludo.jsx` with `src/ludo.css` implements the responsive Mini App board and lobby. The versioned, idempotent SQL migration runs at backend startup against the configured database.

Birr entry matches are enabled by default. `LUDO_FEE_PERCENT` defaults to 10 (range 0–50), and `LUDO_TURN_SECONDS` defaults to 45 (range 15–300). The entry is charged per player only when every seat is filled. For example, a two-player match with a Br 100 entry creates a Br 200 pot, records a Br 20 (10%) service fee, and credits Br 180 to the winner. Leaving while the room is waiting does not charge an entry. Leaving an active match forfeits the player's place and entry; the remaining players continue, or the other player wins by forfeit in a two-player match. Set `LUDO_PAID_MATCHES=false` to disable paid play.

This deployment keeps live WebSocket connections in one process and persists game state in the database. Keep Gunicorn at one worker unless the connection hub is moved to Redis or a cross-process pub/sub system. The current Render service uses eight threads, so it can keep up to eight WebSocket clients connected at once; each active player uses one thread. Its start command is `gunicorn --bind 0.0.0.0:$PORT --workers 1 --threads 8 server.app:app`. Increase `--threads` only when the instance has enough memory. For local multiplayer, use two browser sessions and switch the **Preview** control between player accounts.

## Deploy on Render

Use Render's **Python** runtime. Set the build command to:

```sh
pip install -r requirements.txt && npm ci --include=dev && npm run build
```

Set the start command to:

```sh
gunicorn --bind 0.0.0.0:$PORT --workers 1 --threads 8 server.app:app
```

The root `Dockerfile` is also available if you prefer Render's Docker runtime. Keep one Gunicorn worker unless you move the WebSocket connection hub to Redis or another cross-process pub/sub system.

Set Render's runtime to **Python 3**. Add `DATABASE_URL` using the Neon production branch's pooled connection string for database `neondb`. The new branch already has a private `uploads` bucket. Create a Neon credential scoped to storage read/write, then set `NEON_STORAGE_ENDPOINT`, `NEON_STORAGE_REGION`, `NEON_STORAGE_BUCKET=uploads`, `NEON_STORAGE_ACCESS_KEY_ID` and `NEON_STORAGE_SECRET_ACCESS_KEY` in Render. Payment proof objects use the private `payment-proofs/` prefix; the admin endpoint reads them from the bucket. Also set `BOT_TOKEN`, `BOT_USERNAME`, `OWNER_TELEGRAM_ID`, `WEBAPP_URL`, `TELEBIRR_RECEIVER_NAME` and `TELEBIRR_RECEIVER_PHONE`; set `DEV_MODE=false` and `NODE_ENV=production`.

The app creates its required tables in the configured database on startup. Do not set `DATABASE_URL` to an empty value in Render; the SQLite fallback is intended for local development. The SQLite database can still be kept on a persistent disk for a standalone self-hosted deployment.

## Environment variables

See `.env.example` for the local configuration. `MIN_WITHDRAWAL_BIRR` defaults to 20. The referral qualification and 5% reward are currently fixed in the API.
