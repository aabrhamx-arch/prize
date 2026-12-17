# Python-hosted Telegram games

This project uses Python to serve the game site, show game-specific room settings, create/join rooms, and provide an owner-only room control page. The supplied HTML files remain the browser/Telegram Web App interface; a browser cannot run a Python game screen directly.

## Run locally

1. Install Python 3.11 or later.
2. Double-click `start-local.bat`. It creates a virtual environment, installs the required packages, and starts the site.
3. Open `http://127.0.0.1:8000` to preview it. Stop the server with Ctrl+C in its window.

For Telegram, copy `.env.example` to `.env`, set `TELEGRAM_BOT_TOKEN` and `OWNER_TELEGRAM_ID`, set `APP_ENV=production`, and deploy this server over HTTPS. The Telegram Web App cannot open from a local `file://` URL.

This package serves the site and its Telegram Web App API. Point the existing bot's Web App button/menu to the deployed HTTPS URL; this folder does not include the bot's command/message handler source.

## Multiplayer status

All 14 game tiles open a game-specific room setup with its own mode, stake choices, player count, and accent color. Players can create a public or private room, join by room code, and start together. Ludo uses a host-authoritative board state, and XO validates moves on the Python server. The other supplied pages use an ordered WebSocket input relay; pages that use `Math.random` also start from a shared room seed.

The input relay is an initial multiplayer layer: the supplied games still run their original browser-side rules, so physics timing and result validation are not authoritative on the server yet. Rooms are held in memory and disappear when the Python process restarts. Run one server worker for this in-memory version. The room interface does not process deposits, withdrawals, or real-money balances.

The `/owner` page lists active rooms and lets the bot owner close them. It requires a valid Telegram Web App session whose user ID matches `OWNER_TELEGRAM_ID`.

For local browser preview, keep `APP_ENV=development`. Before deploying publicly, set `APP_ENV=production`, fill in the bot token and owner ID, and serve the app over HTTPS. In production, the server rejects browser guest IDs and validates Telegram Web App initData.
