# AB Prize Telegram Mini App

A Telegram-ready mini app prototype for contribution-based prize draws. It includes a 3D inspired player dashboard, wallet, Telegram contact flow, referral links, owner-only admin studio, Telebirr proof review, withdrawals and an SQLite ledger.

## Run locally

1. Install Node.js 24.15 or newer. The app uses Node's built-in SQLite module, avoiding a native add-on build.
2. In this folder, run `npm install`.
3. Copy `.env.example` to `.env` and set at least `OWNER_TELEGRAM_ID` for the owner preview. Local development defaults to demo mode, so no Telegram account is needed to explore the screens.
4. Run `npm run dev`.
5. Open `http://localhost:5173`.

The top right **Preview** selector switches between the local owner and player views. Local mode seeds a few example draws and a demo wallet so you can explore the screens. The local database is created at `data/ab-prize.sqlite`; uploaded payment proofs go into `data/proofs/`.

## Configure Telegram

1. Create a bot with Telegram's `@BotFather` and set `BOT_TOKEN` and `BOT_USERNAME` in `.env`.
2. Set `OWNER_TELEGRAM_ID` to the owner's numeric Telegram user ID. The server checks this ID on every owner route; the web page cannot grant itself owner access.
3. Set `WEBAPP_URL` to the public HTTPS URL of the hosted web app and configure that URL as the bot's Main Mini App in `@BotFather` (Bot Settings → Main Mini App). The Telegram Web App SDK is loaded from Telegram in `index.html` so the app can pass signed `initData` to the server.
4. Set `TELEBIRR_RECEIVER_NAME` and `TELEBIRR_RECEIVER_PHONE` to the business's receiving account.
5. In production set `NODE_ENV=production`, `DEV_MODE=false`, build the front end with `npm run build`, then run `npm start`. The Express server serves `dist/` and starts the Telegram bot contact flow when both `BOT_TOKEN` and `WEBAPP_URL` are present.

Use a public HTTPS tunnel during local Telegram testing. When the bot is running, `/start` opens the mini app and offers a Telegram contact sharing button. `/contact` shows the same button. The bot accepts a phone number only when Telegram marks it as the sender's own contact; users cannot type or edit their registered number in the mini app. The owner should also open the bot once with `/start` to receive new top-up and withdrawal notifications.

## Game and money flow

- The owner creates a draw with an entry amount, number of places and pool fee. A draw closes when its final spot is taken.
- The server selects a winner with Node's cryptographic random number generator and credits `entry × places × (100 − fee) / 100`, rounded down to whole birr. The default pool fee is 20%; the retained amount is tracked in the owner studio as fees earned.
- A player submits a Telebirr screenshot for review. Only an owner approval credits the wallet.
- A withdrawal request reserves the balance. Owner approval marks it paid after the owner sends the Telebirr transfer; rejection returns the reserved amount to the player's wallet.
- Referral links use Telegram's `startapp` parameter. Set the bot's main Mini App in BotFather so those links open the game.

## Before hosting

Use a persistent disk for the SQLite database and proof images, set a strong private bot token, and set `DEV_MODE=false`. Back up `data/`. `APP_ORIGIN` can be set to the hosted web app origin. For multiple server instances, replace SQLite and local proof storage with shared database/object storage before scaling.
