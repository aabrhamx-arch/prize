# Python-hosted Telegram games

This project uses Python to serve the Telegram Web App, game rooms, persistent member wallet records, deposit and withdrawal requests, and owner and partner dashboards. The supplied HTML files remain the browser/Telegram Web App interface.

## Run locally

1. Install Python 3.11 or later.
2. Double-click `start-local.bat`. It creates a virtual environment, installs the required packages, and starts the site.
3. Open `http://127.0.0.1:8000` to preview it. Stop the server with Ctrl+C in its window.

For Telegram, copy `.env.example` to `.env`, set `TELEGRAM_BOT_TOKEN` and `OWNER_TELEGRAM_ID`, set `APP_ENV=production`, and deploy this server over HTTPS. Set `DATABASE_URL` to a PostgreSQL connection URL for rooms, wallets, members, payment requests, advertisements, partner permissions, and game controls. The server applies SQL files in `migrations/` at startup. The Telegram Web App cannot open from a local `file://` URL.

This package serves the site and its Telegram Web App API. Point the existing bot's Web App button/menu to the deployed HTTPS URL; this folder does not include the bot's command/message handler source.

## Owner, partner, and wallet controls

The `/owner` dashboard requires a valid Telegram Web App session whose user ID matches `OWNER_TELEGRAM_ID`. It manages member numbers and balances, deposit and withdrawal approvals, one-role Telegram partners, advertisements, the single TeleBirr account, game maintenance switches, wallet history, and open rooms. `/partner` shows each partner only the request type allowed by their assigned role. The owner cannot create, join, start, or connect to a game room. Disabled games display their maintenance message, and the server blocks room creation, joins, starts, and live sockets.

Members receive a stable random member number on first access. Deposit requests need a transaction reference and remain pending until an owner or deposit partner approves them. Withdrawal requests reserve the requested amount from the available balance; approval completes the payment, while rejection returns the reserved amount. Owner balance adjustments are recorded in the ledger.

## Multiplayer and money limitations

All 14 game tiles open a game-specific room setup with its own mode, stake choices, player count, and accent color. Players can create a public or private room, join by room code, and start together. Ludo uses a host-authoritative board state, and XO validates moves on the Python server. The other supplied pages use an ordered WebSocket input relay; pages that use `Math.random` also start from a shared room seed.

The input relay is an initial multiplayer layer: the supplied games still run their original browser-side rules, so physics timing and result validation are not authoritative on the server yet. Room settings, members, wallet balances, ledger entries, and payment requests persist in PostgreSQL when `DATABASE_URL` is set. WebSocket connections remain in process memory, so run one web-service instance and one worker.

The wallet and approval flow is persistent, but this update does not make every game result server-authoritative or automatically charge and settle paid room stakes. Do not treat those room stakes as cash-backed wagers until each game has server-validated result settlement connected to the ledger.

For local browser preview, keep `APP_ENV=development`. On Render, use build command `pip install -r requirements.txt` and start command `uvicorn app:app --host 0.0.0.0 --port $PORT`. Before deploying publicly, set `APP_ENV=production`, fill in the bot token, owner ID, and PostgreSQL URL, and serve the app over HTTPS. `/api/health` reports the database connection state. In production, the server rejects browser guest IDs and validates Telegram Web App initData.
