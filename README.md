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

## Online Ludo

The supplied `ludo-classic (5).html` board is served at `public/ludo-online.html` and is also kept playable in standalone mode. In the AB Prize app it runs through a separate online Ludo system: two- or four-player quick matchmaking, private invite rooms, open-room joining, and the source game's 1/2/4-token finish target. The Python server controls the die, validates token moves and safe-square captures, locks each entry when the table fills, and pays the winner after the service fee. Each turn has a 45-second server deadline; the server makes one automatic roll and move at timeout, and a player is removed after three timeouts. A refreshed page reconnects to the persisted match.

Configure this system with `ONLINE_LUDO_PAID_MATCHES`, `ONLINE_LUDO_FEE_PERCENT`, and `ONLINE_LUDO_TURN_SECONDS`. Its persistent match, player, wallet-hold and event tables use the separate `ludo_online_*` namespace. The prior Ludo routes and game service are not used.

## Online 8-ball Pool

The supplied `8-ball-pool (3).html` game is served from `public/pool-online.html` with its canvas table, cue aiming, power and spin controls, ball animation, and sound. AB Prize wraps it in a fresh online system: quick matchmaking, private Telegram invite rooms, open-room joining, reconnect after refresh, match history, and a two-player wallet stake. Each shot is checked and simulated by the Python server; only the server settles the winner payout and service fee. The server gives each shot a deadline and forfeits a match after three timed-out turns by default.

Configure it with `POOL_ONLINE_PAID_MATCHES`, `POOL_ONLINE_FEE_PERCENT`, `POOL_ONLINE_TURN_SECONDS`, and `POOL_ONLINE_TIMEOUT_LIMIT`. Its matches, players, wallet holds, events, and service-fee ledger use the independent `pool_online_*` tables. This is a new integration and does not restore the retired Pool service or routes.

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
