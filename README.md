# AB Prize Telegram Mini App

AB Prize is a Telegram mini app for contribution-based prize draws. The web interface is React/Vite, the API and Telegram bot are Python/Flask, and account, wallet, draw and referral records are stored in SQLite.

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

Then open `http://localhost:8787`. The local database and payment screenshots are saved under `data/`.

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

## Deploy on Render

Use Render's **Python** runtime. Set the build command to:

```sh
pip install -r requirements.txt && npm install && npm run build
```

Set the start command to:

```sh
gunicorn --bind 0.0.0.0:$PORT --workers 1 --threads 8 server.app:app
```

The root `Dockerfile` is also available if you prefer Render's Docker runtime. For the current Render service, change its runtime and build/start commands in Settings → Build → Source before deploying the Python backend.

Set `BOT_TOKEN`, `BOT_USERNAME`, `OWNER_TELEGRAM_ID`, `WEBAPP_URL`, `TELEBIRR_RECEIVER_NAME` and `TELEBIRR_RECEIVER_PHONE` in the service environment. Set `DEV_MODE=false`. Attach a persistent disk mounted at `/app/data` to keep the SQLite database and uploaded payment proof images across deploys; set `DATA_DIR=/app/data` and `DATABASE_PATH=/app/data/ab-prize.sqlite`.

## Environment variables

See `.env.example` for the local configuration. `MIN_WITHDRAWAL_BIRR` defaults to 20. The referral qualification and 5% reward are currently fixed in the API.
