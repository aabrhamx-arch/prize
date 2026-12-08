import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import multer from 'multer';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const dataDir = path.resolve(root, process.env.DATA_DIR || 'data');
const uploadDir = path.join(dataDir, 'proofs');
fs.mkdirSync(uploadDir, { recursive: true });

const PORT = Number(process.env.PORT || 8787);
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const BOT_USERNAME = (process.env.BOT_USERNAME || '').replace(/^@/, '');
const OWNER_ID = String(process.env.OWNER_TELEGRAM_ID || '123456789');
const DEV_MODE = process.env.NODE_ENV === 'development' && process.env.DEV_MODE !== 'false';
const REFERRAL_MIN_ENTRY_BIRR = 100;
const REFERRAL_REWARD_PERCENT = 5;
const DB_PATH = path.resolve(root, process.env.DATABASE_PATH || 'data/ab-prize.sqlite');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id TEXT NOT NULL UNIQUE,
    first_name TEXT NOT NULL DEFAULT 'Player',
    username TEXT,
    phone TEXT,
    payout_method TEXT NOT NULL DEFAULT '',
    payout_account TEXT NOT NULL DEFAULT '',
    referral_code TEXT NOT NULL UNIQUE,
    referred_by TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS wallets (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    balance INTEGER NOT NULL DEFAULT 0 CHECK(balance >= 0)
  );
  CREATE TABLE IF NOT EXISTS games (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    entry_birr INTEGER NOT NULL CHECK(entry_birr > 0),
    max_players INTEGER NOT NULL CHECK(max_players > 1),
    fee_percent INTEGER NOT NULL DEFAULT 20 CHECK(fee_percent BETWEEN 0 AND 50),
    status TEXT NOT NULL DEFAULT 'open',
    winner_user_id INTEGER REFERENCES users(id),
    prize_birr INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS game_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER NOT NULL REFERENCES games(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(game_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    amount INTEGER NOT NULL,
    kind TEXT NOT NULL,
    description TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS topups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    amount INTEGER NOT NULL CHECK(amount > 0),
    proof_filename TEXT NOT NULL,
    reference TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TEXT,
    reviewed_by TEXT
  );
  CREATE TABLE IF NOT EXISTS withdrawals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    amount INTEGER NOT NULL CHECK(amount > 0),
    method TEXT NOT NULL,
    account TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TEXT,
    reviewed_by TEXT
  );
  CREATE TABLE IF NOT EXISTS treasury (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    balance INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS treasury_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER NOT NULL REFERENCES games(id),
    amount INTEGER NOT NULL,
    description TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS referral_rewards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    inviter_user_id INTEGER NOT NULL REFERENCES users(id),
    invited_user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
    game_id INTEGER NOT NULL REFERENCES games(id),
    qualifying_entry_birr INTEGER NOT NULL,
    reward_birr INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  INSERT OR IGNORE INTO treasury (id, balance) VALUES (1, 0);
`);

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', process.env.APP_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-telegram-init-data, x-demo-user-id');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

function randomCode() { return crypto.randomBytes(5).toString('hex'); }
function ensureUser(telegramUser, referredBy = '') {
  const telegramId = String(telegramUser.id);
  let user = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(telegramId);
  if (!user) {
    let code = randomCode();
    while (db.prepare('SELECT 1 FROM users WHERE referral_code = ?').get(code)) code = randomCode();
    const ref = referredBy && referredBy !== code
      ? db.prepare('SELECT referral_code FROM users WHERE referral_code = ?').get(referredBy)?.referral_code || null
      : null;
    const result = db.prepare(`INSERT INTO users (telegram_id, first_name, username, referral_code, referred_by)
      VALUES (?, ?, ?, ?, ?)`).run(telegramId, String(telegramUser.first_name || 'Player').slice(0, 80), telegramUser.username || null, code, ref);
    db.prepare('INSERT INTO wallets (user_id, balance) VALUES (?, 0)').run(result.lastInsertRowid);
    if (DEV_MODE) {
      db.prepare("UPDATE users SET phone = '+251911234567', payout_method = 'Telebirr', payout_account = '+251911234567' WHERE id = ?").run(result.lastInsertRowid);
      db.prepare('UPDATE wallets SET balance = 2500 WHERE user_id = ?').run(result.lastInsertRowid);
      db.prepare("INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, 2500, 'topup', 'Local demo wallet credit')").run(result.lastInsertRowid);
    }
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(result.lastInsertRowid);
  } else if ((telegramUser.first_name && user.first_name !== telegramUser.first_name) || user.username !== (telegramUser.username || null)) {
    db.prepare('UPDATE users SET first_name = ?, username = ? WHERE id = ?').run(String(telegramUser.first_name || user.first_name).slice(0, 80), telegramUser.username || null, user.id);
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  }
  return user;
}

if (DEV_MODE && db.prepare('SELECT COUNT(*) AS n FROM games').get().n === 0) {
  const addDemoGame = db.prepare('INSERT INTO games (title, description, entry_birr, max_players, fee_percent) VALUES (?, ?, ?, ?, 20)');
  addDemoGame.run('The 10 spot', 'A quick circle. Ten entries, one winner.', 200, 10);
  addDemoGame.run('Big circle', 'A little entry. A bigger pool.', 10, 100);
  addDemoGame.run('After-hours pick', 'One winner from a close-knit draw.', 100, 10);
}

function verifyInitData(initData) {
  if (!BOT_TOKEN || !initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const checkString = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const calculated = crypto.createHmac('sha256', secret).update(checkString).digest('hex');
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(calculated, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const authDate = Number(params.get('auth_date') || 0);
  if (!authDate || Date.now() / 1000 - authDate > 86400) return null;
  try { return JSON.parse(params.get('user') || 'null'); } catch { return null; }
}

function auth(req, res, next) {
  const tgUser = verifyInitData(req.get('x-telegram-init-data') || '');
  if (tgUser?.id) {
    req.user = ensureUser(tgUser, req.query.ref || req.body?.ref || '');
    req.isAdmin = String(tgUser.id) === OWNER_ID;
    return next();
  }
  if (DEV_MODE && req.get('x-demo-user-id')) {
    const id = String(req.get('x-demo-user-id'));
    const demo = { id, first_name: id === OWNER_ID ? 'AB Prize Owner' : `Player ${id.slice(-3)}`, username: `demo_${id.slice(-3)}` };
    req.user = ensureUser(demo, req.query.ref || req.body?.ref || '');
    req.isAdmin = id === OWNER_ID;
    return next();
  }
  return res.status(401).json({ error: BOT_TOKEN ? 'Open this app from Telegram to continue.' : 'Telegram login is not configured yet.' });
}
function admin(req, res, next) {
  if (!req.isAdmin) return res.status(403).json({ error: 'Owner access only.' });
  next();
}
function intInRange(value, min, max) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= min && number <= max ? number : null;
}
function transaction(callback) {
  return (...args) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = callback(...args);
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
}
function userSummary(userId) {
  return db.prepare(`SELECT u.id, u.telegram_id, u.first_name, u.username, u.phone, u.payout_method, u.payout_account,
      u.referral_code, u.created_at, w.balance,
      (SELECT COUNT(*) FROM game_entries ge WHERE ge.user_id = u.id) AS games_played,
      (SELECT COUNT(*) FROM games g WHERE g.winner_user_id = u.id) AS wins
    FROM users u JOIN wallets w ON w.user_id = u.id WHERE u.id = ?`).get(userId);
}
function gameList(userId) {
  return db.prepare(`SELECT g.*, u.first_name AS winner_name,
    (SELECT COUNT(*) FROM game_entries e WHERE e.game_id = g.id) AS player_count,
    EXISTS(SELECT 1 FROM game_entries e WHERE e.game_id = g.id AND e.user_id = ?) AS joined
    FROM games g LEFT JOIN users u ON u.id = g.winner_user_id ORDER BY CASE g.status WHEN 'open' THEN 0 ELSE 1 END, g.id DESC`).all(userId);
}
function activity(userId) {
  return db.prepare(`SELECT * FROM (
    SELECT id, amount, kind, description, created_at FROM ledger WHERE user_id = ?
    UNION ALL
    SELECT -id AS id, 0 AS amount, 'topup_pending' AS kind, 'Telebirr top up waiting for owner review' AS description, created_at
      FROM topups WHERE user_id = ? AND status = 'pending'
  ) ORDER BY created_at DESC, id DESC LIMIT 20`).all(userId, userId);
}

app.get('/api/config', (_req, res) => res.json({
  devMode: DEV_MODE,
  demoOwnerId: DEV_MODE ? OWNER_ID : '',
  botUsername: BOT_USERNAME,
  receiverPhone: process.env.TELEBIRR_RECEIVER_PHONE || '',
  receiverName: process.env.TELEBIRR_RECEIVER_NAME || 'AB Prize',
  minWithdrawal: Number(process.env.MIN_WITHDRAWAL_BIRR || 20),
  referralMinEntryBirr: REFERRAL_MIN_ENTRY_BIRR,
  referralRewardPercent: REFERRAL_REWARD_PERCENT,
}));

function notifyOwner(message) {
  if (!BOT_TOKEN || !/^\d+$/.test(OWNER_ID)) return;
  fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: OWNER_ID, text: message }),
  }).catch((error) => console.error('Could not notify the owner:', error.message));
}

app.get('/api/bootstrap', auth, (req, res) => {
  res.json({ profile: userSummary(req.user.id), games: gameList(req.user.id), activity: activity(req.user.id), isAdmin: req.isAdmin });
});

app.post('/api/games/:id/join', auth, (req, res) => {
  const gameId = intInRange(req.params.id, 1, 2_000_000_000);
  if (!gameId) return res.status(400).json({ error: 'Invalid game.' });
  const join = transaction(() => {
    const game = db.prepare('SELECT * FROM games WHERE id = ?').get(gameId);
    if (!game || game.status !== 'open') throw new Error('This draw is already closed.');
    const existing = db.prepare('SELECT 1 FROM game_entries WHERE game_id = ? AND user_id = ?').get(gameId, req.user.id);
    if (existing) throw new Error('You already have a spot in this draw.');
    const count = db.prepare('SELECT COUNT(*) AS n FROM game_entries WHERE game_id = ?').get(gameId).n;
    if (count >= game.max_players) throw new Error('This draw is full.');
    const wallet = db.prepare('SELECT balance FROM wallets WHERE user_id = ?').get(req.user.id);
    if (wallet.balance < game.entry_birr) throw new Error('Your wallet balance is too low. Top up to join.');
    db.prepare('UPDATE wallets SET balance = balance - ? WHERE user_id = ?').run(game.entry_birr, req.user.id);
    db.prepare('INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, ?, ?)').run(req.user.id, -game.entry_birr, 'entry', `${game.title} entry`);
    db.prepare('INSERT INTO game_entries (game_id, user_id) VALUES (?, ?)').run(gameId, req.user.id);
    if (game.entry_birr >= REFERRAL_MIN_ENTRY_BIRR) {
      const invitee = db.prepare('SELECT referred_by, first_name FROM users WHERE id = ?').get(req.user.id);
      const inviter = invitee.referred_by
        ? db.prepare('SELECT id FROM users WHERE referral_code = ?').get(invitee.referred_by)
        : null;
      const alreadyRewarded = db.prepare('SELECT 1 FROM referral_rewards WHERE invited_user_id = ?').get(req.user.id);
      if (inviter && inviter.id !== req.user.id && !alreadyRewarded) {
        const reward = Math.floor(game.entry_birr * REFERRAL_REWARD_PERCENT / 100);
        db.prepare('INSERT INTO referral_rewards (inviter_user_id, invited_user_id, game_id, qualifying_entry_birr, reward_birr) VALUES (?, ?, ?, ?, ?)')
          .run(inviter.id, req.user.id, gameId, game.entry_birr, reward);
        db.prepare('UPDATE wallets SET balance = balance + ? WHERE user_id = ?').run(reward, inviter.id);
        db.prepare('INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, ?, ?)')
          .run(inviter.id, reward, 'referral_reward', `Referral reward: ${invitee.first_name} joined ${game.title}`);
        db.prepare('UPDATE treasury SET balance = balance - ? WHERE id = 1').run(reward);
        db.prepare('INSERT INTO treasury_ledger (game_id, amount, description) VALUES (?, ?, ?)')
          .run(gameId, -reward, `Referral reward to ${invitee.first_name}`);
      }
    }
    const newCount = count + 1;
    if (newCount === game.max_players) {
      const entries = db.prepare('SELECT user_id FROM game_entries WHERE game_id = ? ORDER BY id').all(gameId);
      const winner = entries[crypto.randomInt(entries.length)].user_id;
      const prize = Math.floor(game.entry_birr * game.max_players * (100 - game.fee_percent) / 100);
      const retainedFee = game.entry_birr * game.max_players - prize;
      db.prepare("UPDATE games SET status = 'completed', winner_user_id = ?, prize_birr = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?").run(winner, prize, gameId);
      db.prepare('UPDATE wallets SET balance = balance + ? WHERE user_id = ?').run(prize, winner);
      db.prepare('INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, ?, ?)').run(winner, prize, 'prize', `Won ${game.title}`);
      db.prepare('UPDATE treasury SET balance = balance + ? WHERE id = 1').run(retainedFee);
      db.prepare('INSERT INTO treasury_ledger (game_id, amount, description) VALUES (?, ?, ?)').run(gameId, retainedFee, `${game.title} pool fee`);
    }
    return newCount === game.max_players;
  });
  try { const completed = join(); res.json({ ok: true, completed, profile: userSummary(req.user.id), games: gameList(req.user.id), activity: activity(req.user.id) }); }
  catch (error) { res.status(400).json({ error: error.message }); }
});

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => cb(null, `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`),
});
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 }, fileFilter: (_req, file, cb) => {
  cb(null, ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype));
} });
app.post('/api/topups', auth, upload.single('proof'), (req, res) => {
  if (!req.user.phone) return res.status(400).json({ error: 'Connect your Telegram contact with the bot before requesting a top up.' });
  const amount = intInRange(req.body.amount, 10, 1_000_000);
  if (!amount) return res.status(400).json({ error: 'Enter an amount from 10 to 1,000,000 birr.' });
  if (!req.file) return res.status(400).json({ error: 'Add a clear Telebirr payment screenshot (JPG, PNG or WEBP, up to 5 MB).' });
  const result = db.prepare('INSERT INTO topups (user_id, amount, proof_filename, reference) VALUES (?, ?, ?, ?)')
    .run(req.user.id, amount, req.file.filename, String(req.body.reference || '').slice(0, 100));
  notifyOwner(`AB Prize: top up request #${result.lastInsertRowid}\nPlayer: ${req.user.first_name} (${req.user.telegram_id})\nAmount: Br ${amount}\nOpen Owner Studio to review the payment proof.`);
  res.json({ ok: true, id: result.lastInsertRowid });
});

app.post('/api/withdrawals', auth, (req, res) => {
  const amount = intInRange(req.body.amount, Number(process.env.MIN_WITHDRAWAL_BIRR || 20), 1_000_000);
  if (!amount) return res.status(400).json({ error: `Minimum withdrawal is ${Number(process.env.MIN_WITHDRAWAL_BIRR || 20)} birr.` });
  const user = userSummary(req.user.id);
  if (!user.phone) return res.status(400).json({ error: 'Connect your Telegram contact with the bot before withdrawing.' });
  if (!user.payout_method || !user.payout_account) return res.status(400).json({ error: 'Add a payout method in Settings first.' });
  const create = transaction(() => {
    const wallet = db.prepare('SELECT balance FROM wallets WHERE user_id = ?').get(req.user.id);
    if (wallet.balance < amount) throw new Error('Your available wallet balance is too low.');
    db.prepare('UPDATE wallets SET balance = balance - ? WHERE user_id = ?').run(amount, req.user.id);
    db.prepare('INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, ?, ?)').run(req.user.id, -amount, 'withdrawal_pending', 'Withdrawal request submitted');
    const withdrawal = db.prepare('INSERT INTO withdrawals (user_id, amount, method, account) VALUES (?, ?, ?, ?)').run(req.user.id, amount, user.payout_method, user.payout_account);
    notifyOwner(`AB Prize: withdrawal request #${withdrawal.lastInsertRowid}\nPlayer: ${req.user.first_name} (${req.user.telegram_id})\nAmount: Br ${amount}\nSend to: ${user.payout_method} ${user.payout_account}\nReview in Owner Studio within 5 hours.`);
  });
  try { create(); res.json({ ok: true, profile: userSummary(req.user.id), activity: activity(req.user.id) }); }
  catch (error) { res.status(400).json({ error: error.message }); }
});

app.post('/api/settings/payment-method', auth, (req, res) => {
  const method = String(req.body.method || 'Telebirr');
  const account = String(req.body.account || '').trim().replace(/\s+/g, '');
  if (!['Telebirr'].includes(method)) return res.status(400).json({ error: 'Choose Telebirr.' });
  if (!/^\+?[0-9]{9,15}$/.test(account)) return res.status(400).json({ error: 'Enter a valid Telebirr mobile number.' });
  db.prepare('UPDATE users SET payout_method = ?, payout_account = ? WHERE id = ?').run(method, account, req.user.id);
  res.json({ ok: true, profile: userSummary(req.user.id) });
});

app.get('/api/referral', auth, (req, res) => {
  const code = req.user.referral_code;
  const url = BOT_USERNAME ? `https://t.me/${BOT_USERNAME}?startapp=ref_${code}` : '';
  const referrals = db.prepare('SELECT COUNT(*) AS n FROM users WHERE referred_by = ?').get(code).n;
  const qualified = db.prepare('SELECT COUNT(*) AS n FROM referral_rewards WHERE inviter_user_id = ?').get(req.user.id).n;
  const rewardedBirr = db.prepare('SELECT COALESCE(SUM(reward_birr), 0) AS n FROM referral_rewards WHERE inviter_user_id = ?').get(req.user.id).n;
  res.json({ code, url, referrals, qualified, rewardedBirr, minEntryBirr: REFERRAL_MIN_ENTRY_BIRR, rewardPercent: REFERRAL_REWARD_PERCENT });
});

app.get('/api/admin', auth, admin, (_req, res) => {
  const users = db.prepare(`SELECT u.id, u.telegram_id, u.first_name, u.username, u.phone, u.payout_method, u.payout_account, u.created_at,
    w.balance, (SELECT COUNT(*) FROM game_entries e WHERE e.user_id = u.id) games_played,
    (SELECT COUNT(*) FROM games g WHERE g.winner_user_id = u.id) wins FROM users u JOIN wallets w ON w.user_id = u.id ORDER BY u.id DESC LIMIT 250`).all();
  const topups = db.prepare(`SELECT t.*, u.first_name, u.telegram_id, u.phone FROM topups t JOIN users u ON u.id=t.user_id ORDER BY CASE t.status WHEN 'pending' THEN 0 ELSE 1 END, t.id DESC LIMIT 100`).all();
  const withdrawals = db.prepare(`SELECT x.*, u.first_name, u.telegram_id, u.phone FROM withdrawals x JOIN users u ON u.id=x.user_id ORDER BY CASE x.status WHEN 'pending' THEN 0 ELSE 1 END, x.id DESC LIMIT 100`).all();
  const stats = {
    users: db.prepare('SELECT COUNT(*) n FROM users').get().n,
    activeGames: db.prepare("SELECT COUNT(*) n FROM games WHERE status='open'").get().n,
    pendingTopups: db.prepare("SELECT COUNT(*) n FROM topups WHERE status='pending'").get().n,
    pendingWithdrawals: db.prepare("SELECT COUNT(*) n FROM withdrawals WHERE status='pending'").get().n,
    feeRevenue: db.prepare('SELECT COALESCE(SUM(amount), 0) AS n FROM treasury_ledger').get().n,
  };
  res.json({ users, topups, withdrawals, stats, games: gameList(-1) });
});

app.post('/api/admin/games', auth, admin, (req, res) => {
  const title = String(req.body.title || '').trim().slice(0, 60);
  const description = String(req.body.description || '').trim().slice(0, 180);
  const entry = intInRange(req.body.entryBirr, 1, 100_000);
  const players = intInRange(req.body.maxPlayers, 2, 10_000);
  const fee = intInRange(req.body.feePercent ?? 20, 0, 50);
  if (!title || !entry || !players || fee === null) return res.status(400).json({ error: 'Add a title, entry amount, player count, and a fee between 0% and 50%.' });
  const result = db.prepare('INSERT INTO games (title, description, entry_birr, max_players, fee_percent) VALUES (?, ?, ?, ?, ?)').run(title, description, entry, players, fee);
  res.json({ ok: true, id: result.lastInsertRowid });
});

function proofFile(req, res) {
  const file = db.prepare('SELECT proof_filename FROM topups WHERE id = ?').get(Number(req.params.id));
  if (!file) return res.sendStatus(404);
  res.sendFile(path.join(uploadDir, file.proof_filename));
}
app.get('/api/admin/topups/:id/proof', auth, admin, proofFile);
app.post('/api/admin/topups/:id/review', auth, admin, (req, res) => {
  const id = intInRange(req.params.id, 1, 2_000_000_000);
  const decision = req.body.decision;
  if (!id || !['approve', 'reject'].includes(decision)) return res.status(400).json({ error: 'Invalid review action.' });
  const review = transaction(() => {
    const topup = db.prepare('SELECT * FROM topups WHERE id = ?').get(id);
    if (!topup || topup.status !== 'pending') throw new Error('This request has already been reviewed.');
    db.prepare('UPDATE topups SET status = ?, reviewed_at = CURRENT_TIMESTAMP, reviewed_by = ? WHERE id = ?').run(decision === 'approve' ? 'approved' : 'rejected', OWNER_ID, id);
    if (decision === 'approve') {
      db.prepare('UPDATE wallets SET balance = balance + ? WHERE user_id = ?').run(topup.amount, topup.user_id);
      db.prepare('INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, ?, ?)').run(topup.user_id, topup.amount, 'topup', 'Telebirr top up approved');
    }
  });
  try { review(); res.json({ ok: true }); } catch (error) { res.status(400).json({ error: error.message }); }
});

app.post('/api/admin/withdrawals/:id/review', auth, admin, (req, res) => {
  const id = intInRange(req.params.id, 1, 2_000_000_000);
  const decision = req.body.decision;
  if (!id || !['approve', 'reject'].includes(decision)) return res.status(400).json({ error: 'Invalid review action.' });
  const review = transaction(() => {
    const withdrawal = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id);
    if (!withdrawal || withdrawal.status !== 'pending') throw new Error('This request has already been reviewed.');
    db.prepare('UPDATE withdrawals SET status = ?, reviewed_at = CURRENT_TIMESTAMP, reviewed_by = ? WHERE id = ?').run(decision === 'approve' ? 'approved' : 'rejected', OWNER_ID, id);
    if (decision === 'reject') {
      db.prepare('UPDATE wallets SET balance = balance + ? WHERE user_id = ?').run(withdrawal.amount, withdrawal.user_id);
      db.prepare('INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, ?, ?)').run(withdrawal.user_id, withdrawal.amount, 'withdrawal_refund', 'Withdrawal request declined — balance returned');
    } else {
      db.prepare('INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, ?, ?)').run(withdrawal.user_id, 0, 'withdrawal_paid', 'Withdrawal paid by admin');
    }
  });
  try { review(); res.json({ ok: true }); } catch (error) { res.status(400).json({ error: error.message }); }
});

const dist = path.join(root, 'dist');
if (fs.existsSync(path.join(dist, 'index.html'))) {
  app.use(express.static(dist));
  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'API route not found.' });
    res.sendFile(path.join(dist, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => res.status(503).send('Frontend build is missing. Set the Render build command to npm install && npm run build.'));
}

app.listen(PORT, () => console.log(`AB Prize API listening on http://localhost:${PORT}`));

if (BOT_TOKEN && process.env.WEBAPP_URL) {
  import('telegraf').then(({ Telegraf, Markup }) => {
    const bot = new Telegraf(BOT_TOKEN);
    const webUrl = process.env.WEBAPP_URL;
    const replyKeys = (ctx) => Markup.keyboard([[Markup.button.webApp('🎟 Open AB Prize', webUrl)], [Markup.button.contactRequest('📲 Share / update my contact')]]).resize();
    bot.start(async (ctx) => {
      const payload = String(ctx.startPayload || '');
      const ref = payload.startsWith('ref_') ? `?ref=${encodeURIComponent(payload.slice(4))}` : '';
      await ctx.reply('Welcome to AB Prize. Open the mini app to see draws, your wallet and your account.', {
        ...replyKeys(ctx),
        reply_markup: Markup.keyboard([[Markup.button.webApp('🎟 Open AB Prize', `${webUrl}${ref}`)], [Markup.button.contactRequest('📲 Share / update my contact')]]).resize().reply_markup,
      });
    });
    bot.command('contact', (ctx) => ctx.reply('Tap below to share your Telegram phone number. To keep your account secure, Telegram only sends the contact attached to your account.', replyKeys(ctx)));
    bot.on('contact', async (ctx) => {
      const contact = ctx.message.contact;
      if (String(contact.user_id) !== String(ctx.from.id)) return ctx.reply('For account security, please share your own Telegram contact using the button below.', replyKeys(ctx));
      const tg = ctx.from;
      const user = ensureUser({ id: tg.id, first_name: tg.first_name, username: tg.username });
      db.prepare('UPDATE users SET phone = ? WHERE id = ?').run(contact.phone_number, user.id);
      await ctx.reply('Your Telegram contact is connected. You can now use top ups and withdrawals in AB Prize.', Markup.removeKeyboard());
    });
    bot.launch().then(() => console.log('Telegram bot contact flow started')).catch((error) => console.error('Telegram bot failed to start:', error.message));
    process.once('SIGINT', () => bot.stop('SIGINT'));
    process.once('SIGTERM', () => bot.stop('SIGTERM'));
  }).catch(() => console.log('Telegram bot requires: npm install telegraf'));
}
