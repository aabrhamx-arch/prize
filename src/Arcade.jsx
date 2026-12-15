import React, { useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowLeft, ArrowRight, CircleHelp, Clock3, Minus, Plus, RefreshCw, Search, ShieldCheck, Sparkles, Ticket, Trophy, Wallet, X, Zap } from 'lucide-react';
import './pool-online.css';

const number = new Intl.NumberFormat('en-US');
const credits = (value) => `${number.format(Number(value || 0))} credits`;

const CATALOG = [
  { id: 'crash', name: 'Skyline Crash', category: 'Fast games', description: 'Watch the live flight climb and cash out before the crash.', icon: 'crash', color: 'lime', max: 'UP TO ×1,000', rank: 1 },
  { id: 'slots', name: 'Lucky Slots', category: 'Fast games', description: 'Spin three reels and line up matching symbols.', icon: 'slots', color: 'violet', max: 'UP TO ×12', rank: 2 },
  { id: 'mines', name: 'Mines', category: 'Risk games', description: 'Choose your tiles, set the risk, and avoid the mines.', icon: 'mines', color: 'lime', max: 'UP TO ×100', rank: 3 },
  { id: 'dice', name: 'Lucky Dice', category: 'Fast games', description: 'Pick a face. One roll decides the round.', icon: 'dice', color: 'blue', max: '×5.7', rank: 4 },
  { id: 'plinko', name: 'Plinko', category: 'Risk games', description: 'Drop a token through the pegs into a prize slot.', icon: 'plinko', color: 'blue', max: 'UP TO ×25', rank: 5 },
  { id: 'roulette', name: 'Roulette', category: 'Fast games', description: 'Call a color or a number on the 37-pocket wheel.', icon: 'roulette', color: 'violet', max: 'UP TO ×36', rank: 6 },
  { id: 'bingo75', name: 'Bingo 75', category: 'Number games', description: 'Mark a classic 75-ball ticket and chase a line.', icon: 'bingo', color: 'lime', max: 'UP TO ×5', rank: 7 },
  { id: 'bingo90', name: 'Bingo 90', category: 'Number games', description: 'A quick 90-ball ticket with three rows of numbers.', icon: 'bingo', color: 'blue', max: 'UP TO ×4', rank: 8 },
];
const CATEGORIES = ['All games', 'Board games', 'Fast games', 'Number games', 'Risk games'];
const BALL_SYMBOLS = { cherry: '🍒', lemon: '🍋', bell: '🔔', star: '⭐', seven: '7️⃣' };

function GameArt({ game }) {
  if (game.icon === 'crash') return <div className="arcade-art-art crash-art"><div className="art-horizon" /><svg viewBox="0 0 480 190" preserveAspectRatio="none"><path className="art-graph-fill" d="M0 178 C85 174 124 171 183 152 S286 130 330 102 S406 78 480 17 L480 190 L0 190Z" /><path className="art-graph-line" d="M0 178 C85 174 124 171 183 152 S286 130 330 102 S406 78 480 17" /></svg><span className="art-plane">✦</span><span className="art-x">×3.46</span></div>;
  if (game.icon === 'bingo') return <div className={`arcade-art-art bingo-art ${game.id}`}><span className="bingo-ball ball-a">{game.id === 'bingo75' ? 'B 12' : '08'}</span><span className="bingo-ball ball-b">{game.id === 'bingo75' ? 'I 27' : '41'}</span><span className="bingo-ball ball-c">{game.id === 'bingo75' ? 'G 52' : '76'}</span><div className="bingo-ticket-mini">{Array.from({ length: game.id === 'bingo75' ? 25 : 27 }, (_, index) => <i key={index} className={index % 4 === 0 ? 'lit' : ''}>{index % 9 + 1}</i>)}</div></div>;
  if (game.icon === 'dice') return <div className="arcade-art-art dice-art"><span className="dice-cube">⚄</span><span className="dice-spark spark-one">✦</span><span className="dice-spark spark-two">✧</span><span className="art-x">ROLL</span></div>;
  if (game.icon === 'roulette') return <div className="arcade-art-art roulette-art"><span className="roulette-wheel-mini"><i>0</i><b>12</b><i>24</i><b>7</b><i>31</i><b>18</b><i>3</i><b>29</b><i>10</i><b>21</b><i>14</i><b>35</b></span><span className="roulette-ball-mini" /></div>;
  if (game.icon === 'slots') return <div className="arcade-art-art slots-art"><span>🍒</span><span>⭐</span><span>7️⃣</span><i className="art-star">✦</i><b>LUCKY SPIN</b></div>;
  if (game.icon === 'plinko') return <div className="arcade-art-art plinko-art"><div className="plinko-pegs">{Array.from({ length: 28 }, (_, index) => <i key={index} />)}</div><span className="plinko-token">●</span><div className="plinko-bins"><i /><i /><i /><i /><i /><i /><i /></div></div>;
  return <div className="arcade-art-art mines-art"><div className="mines-art-grid">{Array.from({ length: 25 }, (_, index) => <i key={index} className={[6, 12, 18].includes(index) ? 'gem' : [3, 21].includes(index) ? 'bomb' : ''}>{[6, 12, 18].includes(index) ? '✦' : [3, 21].includes(index) ? '×' : ''}</i>)}</div><span className="art-x">PICK YOUR PATH</span></div>;
}

function GameCard({ game, index, onOpen, listView }) {
  return <button className={`arcade-catalog-card ${listView ? 'list-view' : ''}`} onClick={() => onOpen(game)}>
    <div className={`arcade-art ${game.color}`}><GameArt game={game} /><span className="arcade-demo-badge">{game.id === 'crash' ? 'LIVE · BIRR' : 'DEMO'}</span><span className="arcade-max-badge">MAX {game.max.replace('UP TO ', '')}</span><span className="arcade-art-count">{String(index + 1).padStart(2, '0')}</span></div>
    <div className="arcade-card-copy"><div><strong>{game.name}</strong><span>{game.category}</span></div><span className="arcade-card-launch"><ArrowRight size={15} /></span></div>
  </button>;
}

function BoardGameCard({ gameCode, onClick, listView = false }) {
  if (gameCode === 'ludo-online') return <button className={`arcade-catalog-card boardgame-catalog-card ${listView ? 'list-view' : ''}`} onClick={onClick}>
    <div className="arcade-art blue"><div style={{ position: 'absolute', inset: '18% 25%', borderRadius: 13, overflow: 'hidden', display: 'grid', gridTemplateColumns: '1fr 1fr', gridTemplateRows: '1fr 1fr', border: '3px solid #dce5ed', boxShadow: '0 8px 18px #0008', transform: 'rotate(-5deg)' }}><i style={{ background: '#e93448' }} /><i style={{ background: '#10a649' }} /><i style={{ background: '#1b93e8' }} /><i style={{ background: '#f5d51c' }} /><b style={{ position: 'absolute', inset: '38% 38%', display: 'grid', placeItems: 'center', borderRadius: '50%', background: '#eff5fa', color: '#17365f', fontSize: 19 }}>🎲</b></div><span className="arcade-demo-badge">ONLINE</span><span className="arcade-max-badge">2 OR 4 PLAYERS</span></div>
    <div className="arcade-card-copy"><div><strong>Ludo</strong><span>Classic board · live multiplayer</span></div><span className="arcade-card-launch"><ArrowRight size={15} /></span></div>
  </button>;
  const chess = gameCode === 'chess';
  const title = chess ? 'Chess' : 'Checkers';
  const pieces = chess ? ['♜', '♞', '♝', '♛', '♚', '♝', '♞', '♜'] : ['⛀', '⛂', '⛀', '⛂', '⛀', '⛂', '⛀', '⛂'];
  return <button className={`arcade-catalog-card boardgame-catalog-card ${listView ? 'list-view' : ''}`} onClick={onClick}>
    <div className={`arcade-art ${chess ? 'blue' : 'green'}`}><div className={`boardgame-preview ${chess ? 'chess-preview' : 'checkers-preview'}`}><div className="boardgame-preview-grid">{Array.from({ length: 64 }, (_, index) => { const row = Math.floor(index / 8); const col = index % 8; const piece = chess ? (row === 0 || row === 7 ? pieces[col] : row === 1 || row === 6 ? '●' : '') : row < 3 || row > 4 ? pieces[(col + row) % pieces.length] : ''; return <i className={(row + col) % 2 ? 'dark-square' : ''} key={index}>{piece}</i>; })}</div></div><span className="arcade-demo-badge">ONLINE</span><span className="arcade-max-badge">2 PLAYERS</span></div>
    <div className="arcade-card-copy"><div><strong>{title}</strong><span>Live rooms · server-validated turns</span></div><span className="arcade-card-launch"><ArrowRight size={15} /></span></div>
  </button>;
}

export default function ArcadePage({ arcadeData, busy, api, profile, gameSettings, onBalanceChange, onPlay, onRefill, onOpenLudo, onOpenPool, onOpenChess, onOpenCheckers }) {
  const [activeGame, setActiveGame] = useState(null);
  const [category, setCategory] = useState('All games');
  const [sort, setSort] = useState('popular');
  const [listView, setListView] = useState(false);
  const [search, setSearch] = useState('');
  const [stake, setStake] = useState('25');
  const [options, setOptions] = useState({});
  const [safeCells, setSafeCells] = useState([]);
  const [round, setRound] = useState(null);
  const [animating, setAnimating] = useState(false);
  const [shownCrashX100, setShownCrashX100] = useState(100);

  const balance = Number(arcadeData?.balance || 0);
  const history = arcadeData?.history || [];
  const refillWait = Number(arcadeData?.refillAvailableIn || 0);
  const refillLabel = arcadeData?.refillAvailable ? 'Refill to 1,000' : balance < 1000 ? refillWait < 3600 ? `Refill in ${Math.max(1, Math.ceil(refillWait / 60))}m` : `Refill in ${Math.ceil(refillWait / 3600)}h` : 'Refill when low';

  useEffect(() => {
    if (!activeGame || activeGame.id !== 'crash' || !round) { setShownCrashX100(100); return undefined; }
    const finishAt = round.result?.crash_x100 || 100;
    if (!animating) { setShownCrashX100(finishAt); return undefined; }
    let frame;
    const started = performance.now();
    const tick = (now) => {
      const progress = Math.min(1, (now - started) / 2600);
      const eased = 1 - ((1 - progress) ** 2.5);
      setShownCrashX100(Math.round(100 + (finishAt - 100) * eased));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [activeGame, round, animating]);

  useEffect(() => {
    if (!activeGame || !round || !animating) return undefined;
    const timer = window.setTimeout(() => setAnimating(false), activeGame.id === 'crash' ? 2700 : 1450);
    return () => window.clearTimeout(timer);
  }, [activeGame, round, animating]);

  useEffect(() => {
    if (activeGame && activeGame.id !== 'crash' && gameSettings?.[activeGame.id] === false) { setActiveGame(null); setRound(null); setAnimating(false); }
  }, [activeGame, gameSettings]);

  if (!arcadeData) return <><div className="arcade-page-head"><span className="eyebrow">FREE-PLAY ARCADE</span><h2>Pick your next game</h2><p>Loading your games and demo credits…</p></div><div className="loading-panel">Preparing your arcade…</div></>;

  const openGame = (game) => {
    setActiveGame(game); setStake(String(Math.min(25, Math.max(balance, 5)))); setSafeCells([]); setRound(null); setAnimating(false);
    setOptions(game.id === 'crash' ? { target_x100: 200 }
      : game.id === 'dice' ? { target: 4 }
        : game.id === 'roulette' ? { guess: 'red' }
          : game.id === 'plinko' ? { rows: 8 }
            : game.id === 'mines' ? { mine_count: 3, pick_count: 2 }
              : {});
  };
  const startRound = async (event) => {
    event.preventDefault(); setRound(null); setAnimating(true);
    try {
      const payload = activeGame.id === 'mines' ? { ...options, safe_picks: safeCells } : options;
      const nextRound = await onPlay(activeGame.id, Number(stake), payload);
      setRound(nextRound);
    } catch (_) { setAnimating(false); }
  };

  if (activeGame?.id === 'crash') return <SkylineCrashRoom api={api} balance={profile?.balance || 0} disabled={gameSettings?.crash === false} onBalanceChange={onBalanceChange} onBack={() => setActiveGame(null)} />;
  if (activeGame) return <ArcadeRoom game={activeGame} balance={balance} history={history} stake={stake} setStake={setStake} options={options} setOptions={setOptions} safeCells={safeCells} setSafeCells={setSafeCells} round={round} animating={animating || busy} shownCrashX100={shownCrashX100} onPlay={startRound} onBack={() => { setActiveGame(null); setRound(null); setAnimating(false); }} />;

  const apiGames = arcadeData.games || CATALOG;
  const library = apiGames.filter((game) => gameSettings?.[game.id] !== false).map((game) => CATALOG.find((item) => item.id === game.id) || game);
  const availableBoardGameCount = ['pool-online', 'ludo-online', 'chess', 'checkers'].filter((key) => gameSettings?.[key] !== false).length;
  const filtered = library.filter((game) => (category === 'All games' || game.category === category) && `${game.name} ${game.category} ${game.description}`.toLowerCase().includes(search.toLowerCase()));
  const ordered = [...filtered].sort((a, b) => sort === 'popular' ? a.rank - b.rank : a.name.localeCompare(b.name));
  const showPool = gameSettings?.['pool-online'] !== false && (category === 'All games' || category === 'Board games') && '8-ball pool billiards cue'.includes(search.trim().toLowerCase());
  const showLudo = gameSettings?.['ludo-online'] !== false && (category === 'All games' || category === 'Board games') && 'ludo classic dice board game'.includes(search.trim().toLowerCase());
  const showChess = gameSettings?.chess !== false && (category === 'All games' || category === 'Board games') && 'chess online chess strategy board game'.includes(search.trim().toLowerCase());
  const showCheckers = gameSettings?.checkers !== false && (category === 'All games' || category === 'Board games') && 'checkers draughts online checkers board game'.includes(search.trim().toLowerCase());
  const lastNet = history.length ? history[0].payout - history[0].stake : null;

  return <div className="arcade-catalog-page">
    <div className="arcade-page-head"><div><span className="eyebrow">AB PRIZE · ARCADE</span><h2>Find your next game</h2><p>Skyline Crash uses your AB Prize wallet. The other arcade games use free demo credits.</p></div><button className="button button-soft arcade-refill" disabled={busy || !arcadeData.refillAvailable} onClick={onRefill}><RefreshCw size={14} /> {refillLabel}</button></div>
    <section className="arcade-balance-strip"><span className="arcade-wallet-orb"><Sparkles size={17} /></span><div><small>DEMO BALANCE</small><strong>{credits(balance)}</strong></div><span className="arcade-wallet-note">Free play only · not Birr · not withdrawable</span><div className="arcade-balance-divider" /><div className="arcade-balance-last"><small>LAST ROUND</small><strong>{lastNet === null ? '—' : `${lastNet > 0 ? '+' : ''}${credits(lastNet)}`}</strong></div></section>
     <div className="arcade-discovery-bar"><nav className="arcade-categories" aria-label="Game categories">{CATEGORIES.map((item) => <button key={item} className={category === item ? 'active' : ''} onClick={() => setCategory(item)}>{item}<small>{item === 'All games' ? library.length + availableBoardGameCount : library.filter((game) => game.category === item).length + (item === 'Board games' ? availableBoardGameCount : 0)}</small></button>)}</nav><label className="arcade-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find a game…" /><kbd>/</kbd></label></div>
     <div className="arcade-sort-row"><span>{ordered.length + Number(showPool) + Number(showLudo) + Number(showChess) + Number(showCheckers)} games</span><div className="arcade-sort-buttons"><button className={sort === 'popular' ? 'active' : ''} onClick={() => setSort('popular')}>By popularity</button><button className={sort === 'alpha' ? 'active' : ''} onClick={() => setSort('alpha')}>Alphabetically</button><i /><button className={`arcade-view-toggle ${!listView ? 'active' : ''}`} onClick={() => setListView(false)} aria-label="Grid view">▦</button><button className={`arcade-view-toggle ${listView ? 'active' : ''}`} onClick={() => setListView(true)} aria-label="List view">☷</button></div></div>
    {ordered.length ? <div className={`arcade-catalog-grid ${listView ? 'list-view' : ''}`}>
      {showPool && <button className={`arcade-catalog-card pool-online-catalog-card ${listView ? 'list-view' : ''}`} onClick={onOpenPool}>
        <div className="arcade-art green"><div className="pool-online-preview"><div className="pool-online-preview-table"><i className="cue" /><i className="eight">8</i><i className="stripe">●</i></div></div><span className="arcade-demo-badge">ONLINE</span><span className="arcade-max-badge">2 PLAYERS</span><span className="arcade-art-count">02</span></div>
        <div className="arcade-card-copy"><div><strong>8-ball Pool</strong><span>Online table · classic game</span></div><span className="arcade-card-launch"><ArrowRight size={15} /></span></div>
      </button>}
      {showLudo && <BoardGameCard gameCode="ludo-online" onClick={onOpenLudo} listView={listView} />}
      {showChess && <BoardGameCard gameCode="chess" onClick={onOpenChess} listView={listView} />}
      {showCheckers && <BoardGameCard gameCode="checkers" onClick={onOpenCheckers} listView={listView} />}
      {ordered.map((game, index) => <GameCard key={game.id} game={game} index={index + 1} onOpen={openGame} listView={listView} />)}
    </div> : (showPool || showLudo || showChess || showCheckers) ? <div className="arcade-catalog-grid">
      {showPool && <button className="arcade-catalog-card pool-online-catalog-card" onClick={onOpenPool}><div className="arcade-art green"><div className="pool-online-preview"><div className="pool-online-preview-table"><i className="cue" /><i className="eight">8</i><i className="stripe">●</i></div></div><span className="arcade-demo-badge">ONLINE</span><span className="arcade-max-badge">2 PLAYERS</span></div><div className="arcade-card-copy"><div><strong>8-ball Pool</strong><span>Online table · classic game</span></div><span className="arcade-card-launch"><ArrowRight size={15} /></span></div></button>}
      {showLudo && <BoardGameCard gameCode="ludo-online" onClick={onOpenLudo} />}
      {showChess && <BoardGameCard gameCode="chess" onClick={onOpenChess} />}
      {showCheckers && <BoardGameCard gameCode="checkers" onClick={onOpenCheckers} />}
    </div> : <div className="empty-card"><div className="empty-icon"><Search size={19} /></div><div><strong>No games found</strong><span>Try a different title or category.</span></div></div>}
    <section className="arcade-history-card"><div className="arcade-section-title"><div><span className="eyebrow">YOUR RECENT PLAYS</span><h3>Round history</h3></div><span>DEMO CREDITS</span></div>{history.length ? <div className="arcade-history-table"><div className="arcade-history-head"><span>GAME</span><span>TIME</span><span>BET</span><span>PAYOUT</span><span>NET</span></div>{history.slice(0, 7).map((item) => { const game = CATALOG.find((entry) => entry.id === item.gameType); const net = item.payout - item.stake; return <div className="arcade-history-table-row" key={item.id}><strong>{game?.name || item.gameType}</strong><span>{new Date(`${item.createdAt}Z`).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span><span>{credits(item.stake)}</span><span>{credits(item.payout)}</span><b className={net >= 0 ? 'positive' : ''}>{net > 0 ? '+' : ''}{credits(net)}</b></div>; })}</div> : <div className="arcade-empty-history"><Sparkles size={18} /><span>Play a demo round to start your history.</span></div>}</section>
  </div>;
}

function SkylineCrashRoom({ api, balance, disabled, onBalanceChange, onBack }) {
  const [live, setLive] = useState(null);
  const [stake, setStake] = useState('25');
  const [autoTarget, setAutoTarget] = useState('');
  const [betMode, setBetMode] = useState('bet');
  const [historyTab, setHistoryTab] = useState('all');
  const [tick, setTick] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [connectionStatus, setConnectionStatus] = useState('connecting');
  const liveRef = React.useRef(null);
  const receivedAt = React.useRef(0);
  const applyLiveSnapshot = React.useCallback((snapshot, receivedAtMs = performance.now()) => {
    const roundId = Number(snapshot?.round?.id);
    const serverNow = Number(snapshot?.serverNow);
    if (!Number.isFinite(roundId) || !Number.isFinite(serverNow)) return false;
    const current = liveRef.current;
    const currentRoundId = Number(current?.round?.id || 0);
    const currentServerNow = Number(current?.serverNow || 0);
    if (roundId < currentRoundId || (roundId === currentRoundId && serverNow < currentServerNow)) return false;
    liveRef.current = snapshot;
    receivedAt.current = receivedAtMs;
    setLive(snapshot);
    onBalanceChange?.(snapshot.balance);
    return true;
  }, [onBalanceChange]);
  useEffect(() => {
    let alive = true;
    let timer;
    let controller;
    const poll = async () => {
      controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 6000);
      try {
        const next = await api('/api/crash/state', { cache: 'no-store', signal: controller.signal });
        if (!alive) return;
        if (!applyLiveSnapshot(next)) throw new Error('The live round response was incomplete.');
        setConnectionStatus('live');
      } catch (_) {
        if (alive) setConnectionStatus('reconnecting');
      } finally {
        window.clearTimeout(timeout);
        if (alive) timer = window.setTimeout(poll, 450);
      }
    };
    poll();
    return () => { alive = false; window.clearTimeout(timer); controller?.abort(); };
  }, [api, applyLiveSnapshot]);
  useEffect(() => {
    const timer = window.setInterval(() => setTick(performance.now()), 50);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (disabled && live && (!live.myBet || live.myBet.status !== 'active')) onBack();
  }, [disabled, live, onBack]);

  const round = live?.round;
  const serverNow = live ? live.serverNow + Math.max(0, tick - receivedAt.current) / 1000 : 0;
  const isCrashed = round?.status === 'crashed';
  const flightHasStarted = round?.status === 'flying' || (round?.status === 'betting' && serverNow >= round.flightStartedAt);
  const isBetting = round?.status === 'betting' && serverNow < round.flightStartedAt;
  const isAwaitingResult = flightHasStarted && !isCrashed && serverNow >= round.crashAt;
  const isFlying = flightHasStarted && !isCrashed && !isAwaitingResult;
  const elapsed = flightHasStarted ? Math.max(0, Math.min(serverNow, round.crashAt) - round.flightStartedAt) : 0;
  const liveX100 = isCrashed ? round.crashX100 : flightHasStarted ? Math.max(100, Math.min(100000, Math.floor(Math.exp(0.06 * elapsed) * 100))) : 100;
  const secondsToFly = isBetting ? Math.max(0, round.flightStartedAt - serverNow) : 0;
  const myBet = live?.myBet;
  const canStake = Number(stake) >= 5 && Number(stake) <= 5000 && Number(stake) <= Number(live?.balance ?? balance);
  const canPlace = canStake && isBetting && !myBet && !sending && (betMode !== 'auto' || Boolean(autoTarget));
  const shownMultiplier = (liveX100 / 100).toFixed(2);
  const chart = crashChartPath(elapsed, liveX100);

  const act = async (path, body = {}) => {
    setSending(true); setError('');
    try {
      const result = await api(path, { method: 'POST', body: JSON.stringify(body) });
      if (applyLiveSnapshot(result)) setConnectionStatus('live');
    } catch (problem) { setError(problem.message || 'That action could not be completed.'); }
    finally { setSending(false); }
  };
  const placeBet = () => act('/api/crash/bet', { stake: Number(stake), autoCashoutX100: betMode === 'auto' && autoTarget ? Math.round(Number(autoTarget) * 100) : null });
  const cashOut = () => act('/api/crash/cashout');
  const buttonLabel = myBet?.status === 'cashed' ? `Cashed out · Br ${number.format(myBet.payout)}`
    : myBet?.status === 'lost' ? `Crashed · Br ${number.format(myBet.stake)} lost`
      : myBet?.status === 'active' && isFlying ? `Cash out · Br ${number.format(Math.floor(myBet.stake * liveX100 / 100))}`
        : myBet?.status === 'active' ? 'Bet placed for this round'
          : isBetting ? 'Place bet'
            : 'Next round';
  const onButton = myBet?.status === 'active' && isFlying ? cashOut : placeBet;
  const betDisabled = sending || !(myBet?.status === 'active' && isFlying) && !canPlace;
  const publicBets = live?.bets || [];
  const currentList = historyTab === 'top'
    ? publicBets.filter((bet) => bet.status === 'cashed').sort((a, b) => b.payout - a.payout)
    : publicBets;
  const adjustStake = (delta) => setStake(String(Math.min(5000, Math.max(5, (Number(stake) || 5) + delta))));

  return <div className="skyline-crash-room">
    <div className="arcade-room-top skyline-reference-nav"><button className="arcade-back-link" onClick={onBack}><ArrowLeft size={15} /> All games</button><span><i className={`arcade-live-dot ${connectionStatus === 'live' ? '' : 'reconnecting'}`} /> {connectionStatus === 'live' ? 'ALWAYS LIVE' : connectionStatus === 'connecting' ? 'CONNECTING…' : 'RECONNECTING'}</span><b>SKYLINE CRASH</b></div>
    <div className="skyline-reference-head"><div><h2>Skyline Crash</h2><p>Live flights · AB Prize wallet · cash out before the crash.</p></div><span className="arcade-room-balance"><Wallet size={15} /> {number.format(Number(live?.balance ?? balance))} <small>Birr</small></span></div>
    <div className="skyline-recent-chips" aria-label="Recent crash multipliers">{(live?.recent || []).slice(0, 4).map((item) => <b key={item.id} className={item.crashX100 >= 200 ? 'high' : 'low'}>{(item.crashX100 / 100).toFixed(2)}x</b>)}</div>
    <div className="skyline-flight-layout">
      <section className={`skyline-flight-card ${round?.status === 'crashed' ? 'crashed' : ''}`}>
        <div className="skyline-flight-top"><span><i className={`arcade-live-dot ${connectionStatus === 'live' ? '' : 'reconnecting'}`} /> {isFlying ? 'FLIGHT LIVE' : isBetting ? 'NEXT FLIGHT' : isCrashed ? 'ROUND RESULT' : isAwaitingResult ? 'VERIFYING RESULT' : 'SYNCING ROUND'}</span><b>ROUND #{round?.id || '—'}</b></div>
        <div className="skyline-chart-wrap"><div className="skyline-chart-grid" /><svg className="skyline-chart" viewBox="0 0 860 330" preserveAspectRatio="none" aria-label="Live multiplier chart"><defs><linearGradient id="crash-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#ffb02e" stopOpacity=".34" /><stop offset="1" stopColor="#ffb02e" stopOpacity="0" /></linearGradient></defs><path d={`${chart} L 860 330 L 0 330 Z`} fill="url(#crash-fill)" /><path d={chart} className="skyline-chart-line" /><text x="36" y="310" className="skyline-axis-label">1.00×</text></svg><span className="skyline-plane" style={{ left: `${chartPosition(elapsed)}%`, bottom: `${chartHeight(liveX100)}%` }}>✈</span><strong className="skyline-multiplier">{shownMultiplier}x</strong><div className="skyline-flight-status">{isBetting ? `Betting closes in ${secondsToFly.toFixed(1)}s` : isFlying ? 'Cash out before the flight ends' : isAwaitingResult ? 'Verifying crash result…' : isCrashed ? `Crashed at ${shownMultiplier}x` : connectionStatus === 'reconnecting' ? 'Reconnecting to live rounds…' : live ? 'Waiting for next round…' : 'Connecting to live rounds…'}</div></div>
        <div className="skyline-proof-row"><span>{live?.betCount || 0} bets in this round</span>{round?.seedCommit && <small>Fairness hash · {round.seedCommit.slice(0, 14)}…</small>}</div>
      </section>
      <div className="skyline-side-stack">
        <aside className="skyline-bet-card skyline-bet-card-reference">
          <div className="skyline-bet-tabs"><button className={betMode === 'bet' ? 'active' : ''} onClick={() => setBetMode('bet')} disabled={Boolean(myBet)}>Bet</button><button className={betMode === 'auto' ? 'active' : ''} onClick={() => setBetMode('auto')} disabled={Boolean(myBet)}>Auto</button></div>
          <div className="skyline-stake-row"><button aria-label="Decrease stake" disabled={Boolean(myBet)} onClick={() => adjustStake(-5)}><Minus size={15} /></button><label><span className="sr-only">Stake amount in Birr</span><input type="number" min="5" max="5000" step="1" value={stake} onChange={(event) => setStake(event.target.value)} disabled={Boolean(myBet)} /><small>Birr</small></label><button aria-label="Increase stake" disabled={Boolean(myBet)} onClick={() => adjustStake(5)}><Plus size={15} /></button></div>
          <div className="skyline-reference-controls"><div className="skyline-reference-presets">{[5, 10, 50, 100].map((value) => <button type="button" key={value} disabled={Boolean(myBet) || value > Number(live?.balance ?? balance)} className={Number(stake) === value ? 'selected' : ''} onClick={() => setStake(String(value))}>{value}</button>)}</div><button className={`skyline-bet-button ${myBet?.status === 'active' && isFlying ? 'cashout' : ''}`} disabled={betDisabled} onClick={onButton}>{sending ? 'Sending…' : myBet?.status === 'active' && isFlying ? `Cash out · ${number.format(Math.floor(myBet.stake * liveX100 / 100))} Br` : myBet?.status === 'active' ? 'Bet placed' : myBet?.status === 'cashed' ? `Cashed · ${number.format(myBet.payout)} Br` : myBet?.status === 'lost' ? 'Lost · next flight' : isBetting ? `Bet · ${number.format(Number(stake) || 0)} Birr` : `Bet next round · ${number.format(Number(stake) || 0)} Birr`}</button></div>
          {betMode === 'auto' && <label className="skyline-auto-target">Auto cash-out target<select value={autoTarget} onChange={(event) => setAutoTarget(event.target.value)} disabled={Boolean(myBet)}><option value="">Choose multiplier</option>{[1.25, 1.5, 2, 3, 5, 10, 25, 50, 100].map((value) => <option key={value} value={value}>×{value.toFixed(2)}</option>)}</select></label>}
          {error && <div className="skyline-action-error" role="alert">{error}</div>}
          {myBet && <div className="skyline-my-bet"><span>YOUR BET</span><strong>Br {number.format(myBet.stake)}</strong><small>{myBet.status === 'active' ? 'In this flight' : myBet.status === 'cashed' ? `Won Br ${number.format(myBet.payout)}` : 'Flight lost'}</small></div>}
        </aside>
        <section className="skyline-round-card"><div><span>ROUND</span><strong>#{round?.id || '—'}</strong></div><div><span>PLAYERS</span><strong>{live?.betCount || 0}</strong></div><div><span>YOUR BALANCE</span><strong>{number.format(Number(live?.balance ?? balance))} Br</strong></div><small>Stakes and cash-outs update your AB Prize wallet.</small></section>
      </div>
    </div>
    <section className="skyline-bets-board"><div className="skyline-bet-board-tabs">{[['all', 'All Bets'], ['previous', 'Previous'], ['top', 'Top']].map(([key, label]) => <button className={historyTab === key ? 'active' : ''} key={key} onClick={() => setHistoryTab(key)}>{label}</button>)}</div>
      {historyTab === 'previous' ? <div className="skyline-flight-results">{(live?.recent || []).map((item) => <div className="skyline-flight-result" key={item.id}><span>Round #{item.id}</span><b className={item.crashX100 >= 200 ? 'high' : 'low'}>{(item.crashX100 / 100).toFixed(2)}x</b><small>Verified round</small></div>)}</div> : currentList.length ? <div className="skyline-bets-table"><div className="skyline-bets-table-head"><span>Player</span><span>Bet Birr</span><span>Multiplier</span><span>Win Birr</span></div>{currentList.map((bet) => <div className="skyline-bets-table-row" key={bet.id}><strong><i>{bet.photoUrl ? <img src={bet.photoUrl} alt="" /> : bet.player.slice(0, 1).toUpperCase()}</i>{bet.player}{bet.isMine && <small>You</small>}</strong><span>{number.format(bet.stake)}</span><span>{bet.cashoutX100 ? `×${(bet.cashoutX100 / 100).toFixed(2)}` : bet.status === 'active' ? 'Flying' : '—'}</span><b className={bet.status === 'cashed' ? 'positive' : ''}>{bet.status === 'cashed' ? number.format(bet.payout) : bet.status === 'lost' ? '0.00' : '—'}</b></div>)}</div> : <div className="skyline-empty-bets"><span>0/0 Bets</span><strong>0.00</strong><small>No bets in this round yet.</small></div>}
    </section>
  </div>;
}

function crashChartPath(elapsed, multiplierX100) {
  const duration = Math.max(0.25, elapsed);
  const steps = Math.max(5, Math.min(44, Math.ceil(duration * 3)));
  const endX = chartPosition(elapsed) / 100 * 860;
  const points = [];
  for (let index = 0; index <= steps; index += 1) {
    const t = duration * index / steps;
    const multiplier = Math.min(multiplierX100, Math.floor(Math.exp(.06 * t) * 100));
    const x = 28 + (endX - 28) * index / steps;
    const y = 292 - Math.min(246, Math.log(Math.max(1, multiplier / 100)) * 66);
    points.push([x, y]);
  }
  if (points.length === 1) points.push([endX, 292]);
  return `M ${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L ')}`;
}
function chartPosition(elapsed) { return Math.min(92, 5 + 87 * Math.max(0, elapsed) / (Math.max(0, elapsed) + 7)); }
function chartHeight(multiplierX100) { return Math.min(79, 7 + Math.log(Math.max(1, multiplierX100 / 100)) * 22); }

function ArcadeRoom({ game, balance, history, stake, setStake, options, setOptions, safeCells, setSafeCells, round, animating, shownCrashX100, onPlay, onBack }) {
  const gameHistory = history.filter((item) => item.gameType === game.id).slice(0, 7);
  const set = (key, value) => setOptions((current) => ({ ...current, [key]: value }));
  const pickedCount = Number(options.pick_count || 2);
  const canPlay = Number(stake) >= 5 && Number(stake) <= Math.min(1000, balance) && (game.id !== 'mines' || safeCells.length === pickedCount);
  return <div className="arcade-room-page">
    <div className="arcade-room-top"><button className="arcade-back-link" onClick={onBack}><ArrowLeft size={15} /> All games</button><span><i className="arcade-live-dot" /> LIVE-STYLE DEMO</span><b>{game.category}</b></div>
    <div className="arcade-room-heading"><div><span className="eyebrow">ARCADE / {game.category.toUpperCase()}</span><h2>{game.name}</h2><p>{game.description}</p></div><span className="arcade-room-balance"><Wallet size={15} /> {credits(balance)}</span></div>
    <div className={game.id === 'crash' ? 'arcade-crash-layout' : 'arcade-room-layout'}>
      <div className="arcade-room-main"><GameStage game={game} round={round} animating={animating} shownCrashX100={shownCrashX100} options={options} safeCells={safeCells} /><RoundHistory history={gameHistory} game={game} /></div>
      <aside className="arcade-control-panel"><div className="arcade-control-heading"><div><span className="eyebrow">PLACE A DEMO BET</span><h3>{animating ? 'Round in progress' : round ? 'Play another round' : 'Set up your round'}</h3></div><span className="demo-pill">DEMO</span></div>
        <label className="arcade-stake-field">Stake in demo credits<span className="arcade-stake-input"><i>DC</i><input required type="number" min="5" max={Math.min(1000, balance)} step="5" value={stake} onChange={(event) => setStake(event.target.value)} /></span><small>Available: {credits(balance)} · 5 to 1,000 per round</small></label>
        <div className="arcade-stake-presets">{[25, 50, 100, 250, 500, 1000].map((value) => <button type="button" key={value} disabled={value > balance} className={Number(stake) === value ? 'selected' : ''} onClick={() => setStake(String(value))}>{value}</button>)}</div>
        <GameOptions game={game} options={options} set={set} safeCells={safeCells} setSafeCells={setSafeCells} pickedCount={pickedCount} />
        <button className="button button-primary arcade-place-bet" disabled={animating || !canPlay} onClick={onPlay}>{animating ? <><span className="arcade-button-pulse" /> Round playing…</> : round ? 'Play again' : 'Place a demo bet'} {!animating && <ArrowRight size={15} />}</button>
        <p className="arcade-money-note"><ShieldCheck size={13} /> This round uses demo credits only. Birr and draw entries are untouched.</p>
      </aside>
    </div>
  </div>;
}

function GameOptions({ game, options, set, safeCells, setSafeCells, pickedCount }) {
  if (game.id === 'crash') return <label className="arcade-option-field">Auto cash-out target<select value={options.target_x100 || 200} onChange={(event) => set('target_x100', Number(event.target.value))}>{[125, 150, 200, 300, 500, 750, 1000].map((value) => <option value={value} key={value}>×{(value / 100).toFixed(2)}</option>)}</select><small>Round pays automatically if it reaches your target.</small></label>;
  if (game.id === 'dice') return <label className="arcade-option-field">Your dice pick<select value={options.target || 4} onChange={(event) => set('target', Number(event.target.value))}>{[1, 2, 3, 4, 5, 6].map((value) => <option value={value} key={value}>Face {value} · pays ×5.7</option>)}</select></label>;
  if (game.id === 'roulette') return <label className="arcade-option-field">Your bet<select value={options.guess || 'red'} onChange={(event) => set('guess', event.target.value)}><option value="red">Red · pays ×2</option><option value="black">Black · pays ×2</option><option value="green">Green · pays ×36</option><optgroup label="Exact number · pays ×36">{Array.from({ length: 37 }, (_, value) => <option value={String(value)} key={value}>Number {value}</option>)}</optgroup></select></label>;
  if (game.id === 'plinko') return <label className="arcade-option-field">Board risk<select value={options.rows || 8} onChange={(event) => set('rows', Number(event.target.value))}><option value="8">8 rows · steadier</option><option value="12">12 rows · higher swings</option></select></label>;
  if (game.id === 'mines') return <><div className="arcade-option-pair"><label className="arcade-option-field">Mines<select value={options.mine_count || 3} onChange={(event) => { set('mine_count', Number(event.target.value)); setSafeCells([]); }}><option value="3">3 · calm</option><option value="5">5 · medium</option><option value="8">8 · spicy</option></select></label><label className="arcade-option-field">Safe picks<select value={pickedCount} onChange={(event) => { const count = Number(event.target.value); set('pick_count', count); setSafeCells((current) => current.slice(0, count)); }}><option value="1">1 tile</option>{[2, 3, 4, 5, 6, 7, 8].map((value) => <option value={value} key={value}>{value} tiles</option>)}</select></label></div><div className="arcade-mine-picker"><span>Pick {pickedCount} different cells</span><div>{Array.from({ length: 25 }, (_, index) => <button type="button" key={index} className={safeCells.includes(index) ? 'selected' : ''} onClick={() => setSafeCells((current) => current.includes(index) ? current.filter((cell) => cell !== index) : current.length < pickedCount ? [...current, index] : current)} aria-label={`Pick cell ${index + 1}`}>{safeCells.includes(index) ? '✓' : ''}</button>)}</div></div></>;
  return null;
}

function GameStage({ game, round, animating, shownCrashX100, options, safeCells }) {
  const outcome = round?.result || {};
  const called = new Set(outcome.called || []);
  const bingoBoard = Array.isArray(outcome.board) ? outcome.board.flat() : Array.from({ length: game.id === 'bingo75' ? 25 : 27 }, (_, index) => index + 1);
  if (game.id === 'crash') return <section className={`arcade-live-stage crash-stage ${animating ? 'is-playing' : ''}`}><div className="arcade-stage-top"><span><i className="arcade-live-dot" /> {animating ? 'ROUND LIVE' : round ? 'ROUND COMPLETE' : 'NEXT ROUND'}</span><span>DEMO FEED · {round ? `#${round.id}` : 'READY'}</span></div><div className="crash-chart"><div className="crash-chart-grid" /><svg viewBox="0 0 860 330" preserveAspectRatio="none"><path className="crash-area" d="M0 300 C120 296 180 290 275 256 S420 231 505 184 S690 144 860 26 L860 330 L0 330Z" /><path className="crash-line" d="M0 300 C120 296 180 290 275 256 S420 231 505 184 S690 144 860 26" /></svg><span className="crash-plane">✦</span><div className="crash-multiplier">×{(shownCrashX100 / 100).toFixed(2)}</div><div className="crash-axis"><span>1.00×</span><span>LIVE MULTIPLIER</span><span>{outcome.won ? 'AUTO CASHED' : outcome.crash_x100 ? 'CRASHED' : 'READY'}</span></div></div><div className="crash-result-strip"><span>{round ? outcome.won ? `Auto cash-out at ×${(outcome.target_x100 / 100).toFixed(2)}` : `Crashed at ×${(outcome.crash_x100 / 100).toFixed(2)}` : 'Place a demo bet to join the next round'}</span><b>{round ? `${credits(round.payout)} payout` : 'Server-run demo'}</b></div></section>;
  return <section className={`arcade-live-stage game-stage stage-${game.id} ${animating ? 'is-playing' : ''}`}><div className="arcade-stage-top"><span><i className="arcade-live-dot" /> {animating ? 'ROUND IN PLAY' : round ? 'ROUND RESULT' : 'READY TO PLAY'}</span><span>{round ? `ROUND #${round.id}` : 'DEMO ROOM'}</span></div><div className="arcade-stage-scene">
    {game.id === 'bingo75' || game.id === 'bingo90' ? <><div className={`stage-bingo-card ${game.id}`}>{bingoBoard.map((value, index) => <span key={index} className={`${value === null ? 'free' : ''} ${called.has(value) ? 'hit' : ''}`}>{value === null ? 'FREE' : value}</span>)}</div><div className="stage-bingo-ball">{outcome.called?.length ? outcome.called[outcome.called.length - 1] : 'B'}</div><p>{round ? `${outcome.matches} matches · ${outcome.lines} lines` : game.id === 'bingo75' ? '75 balls · 5 × 5 card' : '90 balls · 3 × 9 ticket'}</p></>
      : game.id === 'dice' ? <><div className={`stage-die ${animating ? 'rolling' : ''}`}>{round ? outcome.roll : '⚄'}</div><p>{round ? `You picked ${outcome.target}` : `Pick a face · ×5.7 payout`}</p></>
        : game.id === 'roulette' ? <><div className={`stage-wheel ${animating ? 'spinning' : ''}`}><span>{round ? outcome.number : 'AB'}</span></div><p>{round ? `${outcome.color.toUpperCase()} · picked ${outcome.guess}` : 'Red · black · green · or number'}</p></>
          : game.id === 'slots' ? <><div className={`stage-reels ${animating ? 'spinning' : ''}`}>{(outcome.reels || ['cherry', 'star', 'seven']).map((symbol, index) => <span key={index}>{BALL_SYMBOLS[symbol] || '✦'}</span>)}</div><p>{round ? outcome.won ? 'Combination matched' : 'Spin complete' : 'Three reels · match to win'}</p></>
            : game.id === 'plinko' ? <><div className="stage-plinko"><div className="stage-plinko-pegs">{Array.from({ length: 36 }, (_, index) => <i key={index} />)}</div>{round && <div className={`stage-plinko-path ${animating ? 'falling' : ''}`}>{(outcome.path || []).map((step, index) => <i key={index}>{step === 'R' ? '↘' : '↙'}</i>)}</div>}<div className="stage-plinko-bins">{Array.from({ length: 9 }, (_, index) => <i className={round && outcome.slot === index ? 'landed' : ''} key={index}>{round && outcome.slot === index ? '●' : ''}</i>)}</div></div><p>{round ? `Token landed in slot ${outcome.slot} · ×${(round.multiplierBps / 10000).toFixed(2)}` : 'Follow the drop into a prize slot'}</p></>
              : <><div className="stage-mines-grid">{Array.from({ length: 25 }, (_, index) => <span key={index} className={`${outcome.mines?.includes(index) ? 'mine' : ''} ${safeCells.includes(index) ? 'picked' : ''} ${outcome.safe_picks?.includes(index) ? 'revealed' : ''}`}>{outcome.mines?.includes(index) ? '×' : outcome.safe_picks?.includes(index) ? '✓' : safeCells.includes(index) ? '•' : '✦'}</span>)}</div><p>{round ? round.result.won ? 'All picks were clear' : 'A mine was in your path' : `${options.mine_count || 3} mines hidden · pick ${options.pick_count || 2} cells`}</p></>}
  </div>{round && <div className={`stage-round-result ${round.payout >= round.stake ? 'result-up' : ''}`}><span>{outcome.won ? <Trophy size={15} /> : <CircleHelp size={15} />}{outcome.won ? 'Round hit' : 'Round complete'}</span><strong>{round.payout > round.stake ? '+' : ''}{credits(round.payout - round.stake)} net</strong></div>}</section>;
}

function RoundHistory({ history, game }) {
  return <section className="arcade-room-history"><div className="arcade-section-title"><div><span className="eyebrow">YOUR HISTORY</span><h3>{game.name} rounds</h3></div><span>DEMO ONLY</span></div>{history.length ? <div className="arcade-room-history-list">{history.map((item) => { const net = item.payout - item.stake; return <div key={item.id}><strong>#{item.id}</strong><span>{new Date(`${item.createdAt}Z`).toLocaleString()}</span><span>{credits(item.stake)}</span><span>{credits(item.payout)}</span><b className={net >= 0 ? 'positive' : ''}>{net > 0 ? '+' : ''}{credits(net)}</b></div>; })}</div> : <div className="arcade-empty-history"><Sparkles size={18} /><span>Your {game.name} results will appear here.</span></div>}</section>;
}
