# Python-hosted Telegram games

This project uses Python to serve the Telegram Web App, game rooms, persistent member wallet records, deposit and withdrawal requests, and owner and partner dashboards. The supplied HTML files remain the browser/Telegram Web App interface.

## Run locally

1. Install Python 3.11 or later.
2. Double-click `start-local.bat`. It creates a virtual environment, installs the required packages, and starts the site.
3. Open `http://127.0.0.1:8000` to preview it. Stop the server with Ctrl+C in its window.

For Telegram, copy `.env.example` to `.env`, set `TELEGRAM_BOT_TOKEN` (or `BOT_TOKEN`), `OWNER_TELEGRAM_ID`, and `DATABASE_URL`, set `APP_ENV=production`, and deploy this server over HTTPS. Set `WEBAPP_URL` to the public HTTPS site URL; Render's `RENDER_EXTERNAL_URL` is used when `WEBAPP_URL` is empty. At startup, the server registers the Telegram webhook and Play menu button without logging the bot token. The server applies SQL files in `migrations/` at startup. The Telegram Web App cannot open from a local `file://` URL.

The Telegram bot handler is part of this server. Its Telegram chat keyboard provides Play, Deposit, Withdraw, Balance, Contact Us, and More. Wallet actions use the same PostgreSQL member and payment records as the web app; deposits choose a saved owner or payment-partner TeleBirr account, and withdrawals are assigned to a configured withdrawal partner. Owners and partners receive dashboard buttons instead of player actions. The More menu also stores the user's English/Amharic preference in PostgreSQL.

## Owner, partner, and wallet controls

The `/owner` dashboard requires a valid Telegram Web App session whose user ID matches `OWNER_TELEGRAM_ID`. It manages member numbers and balances, deposit and withdrawal approvals, one-role Telegram partners, advertisements, the single TeleBirr account, game maintenance switches, wallet history, and open rooms. `/partner` shows each partner only the request type allowed by their assigned role. The owner cannot create, join, start, or connect to a game room. Disabled games display their maintenance message, and the server blocks room creation, joins, starts, and live sockets.

Members receive a stable random member number on first access. Deposit requests need a transaction reference and remain pending until an owner or deposit partner approves them. Withdrawal requests reserve the requested amount from the available balance; approval completes the payment, while rejection returns the reserved amount. Owner balance adjustments are recorded in the ledger.

## Multiplayer and wallet stakes

Game tiles in both the Games and Live tabs open the selected game directly. The user-facing room setup has been retired; legacy `/lobby/{game_id}` links redirect to the game page. Existing server room APIs remain available for compatibility with active sessions and owner moderation.

Creating or joining a paid XO or Pool room atomically moves each entry stake from the member's available wallet balance to locked funds. The server releases the stakes when it records the result: the winner receives 90% of the pot and the 10% service fee is recorded in the wallet ledger; a draw refunds both entries. Waiting rooms have a two-minute countdown; the host can close a room at any time before it starts. Cancelling or expiring a waiting room refunds its locked entries. A Pool turn lasts 180 seconds; three timeouts lose the match. Turning a game off blocks new rooms and refunds waiting-room stakes, while already-started matches can finish.

Room state, wallet balances, ledger entries, and settlements persist in PostgreSQL when `DATABASE_URL` is set. WebSocket connections remain in process memory, so this deployment currently expects one web-service instance and one worker. In production, the server requires Telegram Web App initData and rejects browser guest IDs.

For local browser preview, use `APP_ENV=development` in `.env`. The server defaults to production authentication when `APP_ENV` is omitted. On Render, use build command `pip install -r requirements.txt` and start command `uvicorn app:app --host 0.0.0.0 --port $PORT`. Set the bot token, owner ID, PostgreSQL URL, and `APP_ENV=production`, then serve the app over HTTPS. `/api/health` reports the database connection state.
