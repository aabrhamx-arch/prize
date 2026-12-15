import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUpRight, BadgeCheck, Banknote, Bell, Check, CheckCircle2, Eye, EyeOff,
  ChevronRight, CircleHelp, Clock3, Copy, Crown, Gift, Headphones, Info, LayoutDashboard, Link2, LockKeyhole,
  Menu, Plus, RefreshCw, Send, Settings2, ShieldCheck, Sparkles, Ticket, Trophy, Users, Wallet, X, Zap,
} from 'lucide-react';
import './style.css';
import './nova-theme.css';

const tg = window.Telegram?.WebApp;
const ArcadePage = lazy(() => import('./Arcade.jsx'));
const BoardGamePage = lazy(() => import('./BoardGame.jsx'));
const LudoOnlinePage = lazy(() => import('./LudoOnline.jsx'));
const PoolOnlinePage = lazy(() => import('./PoolOnline.jsx'));
tg?.ready?.();
tg?.expand?.();
const formatter = new Intl.NumberFormat('en-US');
const formatBirr = (value) => `Br ${formatter.format(Number(value || 0))}`;
const initials = (name = 'Player') => name.split(' ').slice(0, 2).map((part) => part[0]).join('').toUpperCase();

function App() {
  const [config, setConfig] = useState(null);
  const [devUser, setDevUser] = useState(localStorage.getItem('ab-demo-user-id') || '123456789');
  const [page, setPage] = useState(() => {
    const game = new URLSearchParams(location.search).get('game');
    return game === 'ludo-online' ? 'ludo-online' : game === 'pool-online' ? 'pool-online' : game === 'crash' ? 'arcade' : ['chess', 'checkers'].includes(game) ? game : 'home';
  });
  const [filter, setFilter] = useState('All draws');
  const [data, setData] = useState({ profile: null, games: [], activity: [], isAdmin: false });
  const [referral, setReferral] = useState(null);
  const [adminData, setAdminData] = useState(null);
  const [financeLoading, setFinanceLoading] = useState(false);
  const [drawingGameId, setDrawingGameId] = useState(null);
  const [drawSpin, setDrawSpin] = useState(null);
  const [partnerData, setPartnerData] = useState(null);
  const [arcadeData, setArcadeData] = useState(null);
  const [partnerUsername, setPartnerUsername] = useState('');
  const [partnerPermission, setPartnerPermission] = useState('topups');
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState('');
  const [toastType, setToastType] = useState('success');
  const [toastPlacement, setToastPlacement] = useState('bottom');
  const showToast = (message, type = 'success', placement = 'bottom') => { setToastType(type); setToastPlacement(placement); setToast(message); };
  const [modal, setModal] = useState('');
  const [busy, setBusy] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [balanceVisible, setBalanceVisible] = useState(true);
  const [amount, setAmount] = useState('');
  const [proof, setProof] = useState(null);
  const [reference, setReference] = useState('');
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [payoutAccount, setPayoutAccount] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [newGame, setNewGame] = useState({ title: '', description: '', entryBirr: 200, maxPlayers: 10, feePercent: 20 });
  const initData = tg?.initData || '';

  useEffect(() => {
    const url = new URL(location.href);
    if (page === 'ludo-online') { if (url.searchParams.get('game') !== 'ludo-online') url.searchParams.delete('room'); url.searchParams.set('game', 'ludo-online'); }
    else if (page === 'pool-online') { if (url.searchParams.get('game') !== 'pool-online') url.searchParams.delete('room'); url.searchParams.set('game', 'pool-online'); }
    else if (page === 'chess' || page === 'checkers') { if (url.searchParams.get('game') !== page) url.searchParams.delete('room'); url.searchParams.set('game', page); }
    else { url.searchParams.delete('game'); url.searchParams.delete('room'); }
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, [page]);

  const api = useCallback(async (url, options = {}) => {
    const headers = { ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...(options.headers || {}) };
    if (initData) headers['x-telegram-init-data'] = initData;
    else if (config?.devMode) headers['x-demo-user-id'] = devUser;
    const response = await fetch(url, { ...options, headers });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Something went wrong. Please try again.');
    return result;
  }, [initData, devUser, config?.devMode]);
  const loadData = useCallback(async (showLoader = false) => {
    if (showLoader) setLoading(true);
    try {
      const [bootstrap, cfg] = await Promise.all([api(`/api/bootstrap?ref=${encodeURIComponent(tg?.initDataUnsafe?.start_param?.replace(/^ref_/, '') || new URLSearchParams(location.search).get('ref') || '')}`), config ? Promise.resolve(config) : fetch('/api/config').then((r) => r.json())]);
      setData(bootstrap);
      setConfig(cfg);
      if (bootstrap.isAdmin) {
        setPage('admin');
        setPartnerData(null);
        const admin = await api('/api/admin');
        setAdminData(admin);
      } else if (bootstrap.isPartner) {
        setPage('partner');
        setAdminData(null);
        setPartnerData(await api('/api/partner'));
      } else {
        setAdminData(null);
        setPartnerData(null);
      }
    } catch (error) {
      showToast(error.message, 'error');
    } finally { setLoading(false); }
  }, [api, config]);

  const updateBalance = useCallback((balance) => {
    setData((current) => ({ ...current, profile: current.profile ? { ...current.profile, balance } : current.profile }));
  }, []);

  useEffect(() => {
    fetch('/api/config').then((r) => r.json()).then((cfg) => {
      setConfig(cfg);
      if (cfg.demoOwnerId && !localStorage.getItem('ab-demo-user-id')) setDevUser(cfg.demoOwnerId);
    }).catch(() => showToast('Could not connect to the app server.', 'error'));
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => {
      fetch('/api/config').then((response) => response.json()).then((cfg) => setConfig(cfg)).catch(() => {});
    }, 5000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => { if (config) loadData(true); }, [devUser, config?.devMode]);
  useEffect(() => {
    if (!modal.startsWith('proof-')) { setProofUrl(''); return; }
    let objectUrl = '';
    const headers = {};
    if (initData) headers['x-telegram-init-data'] = initData;
    else if (config?.devMode) headers['x-demo-user-id'] = devUser;
    fetch(`/api/admin/topups/${modal.replace('proof-', '')}/proof`, { headers }).then((response) => {
      if (!response.ok) throw new Error('Could not load this payment screenshot.');
      return response.blob();
    }).then((blob) => { objectUrl = URL.createObjectURL(blob); setProofUrl(objectUrl); }).catch((error) => showToast(error.message, 'error'));
    return () => { if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [modal, initData, devUser, config?.devMode]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), toastPlacement === 'top' ? 3000 : 3600); return () => clearTimeout(timer); }, [toast, toastPlacement]);
  const profile = data.profile;
  const openGames = data.games.filter((game) => game.status === 'open');
  const featuredPrize = openGames.reduce((largest, game) => Math.max(largest, Math.floor(game.entry_birr * game.max_players * (100 - game.fee_percent) / 100)), 0);
  const featuredDraw = openGames[0];
  const games = useMemo(() => filter === 'All draws' ? data.games : filter === 'Open now' ? data.games.filter((game) => game.status === 'open') : filter === 'Waiting for spin' ? data.games.filter((game) => game.status === 'ready') : data.games.filter((game) => game.status === 'completed'), [data.games, filter]);
  const getReferral = async () => { try { setReferral(await api('/api/referral')); setPage('invite'); } catch (error) { showToast(error.message, 'error'); } };
  const joinGame = async (game) => {
    setBusy(true);
    try { const result = await api(`/api/games/${game.id}/join`, { method: 'POST', body: '{}' }); setData((current) => ({ ...current, ...result })); showToast(result.drawReady ? 'The draw is full. Waiting for the owner to spin.' : `You’re in! ${game.title} spot secured.`); }
    catch (error) { showToast(error.message, 'error'); if (error.message.includes('balance')) setPage('wallet'); }
    finally { setBusy(false); }
  };
  const submitTopup = async (event) => {
    event.preventDefault(); setBusy(true);
    try {
      const form = new FormData(); form.append('amount', amount); form.append('reference', reference); if (proof) form.append('proof', proof);
      await api('/api/topups', { method: 'POST', body: form }); await loadData(); showToast('Top up sent for review. Your balance updates after approval.'); setModal(''); setAmount(''); setProof(null); setReference('');
    } catch (error) { showToast(error.message, 'error'); } finally { setBusy(false); }
  };
  const submitWithdrawal = async (event) => {
    event.preventDefault(); setBusy(true);
    try { const result = await api('/api/withdrawals', { method: 'POST', body: JSON.stringify({ amount: Number(withdrawAmount) }) }); setData((current) => ({ ...current, ...result })); showToast('Cash-out request sent. Review takes up to 5 hours.', 'success', 'top'); setModal(''); setWithdrawAmount(''); }
    catch (error) { showToast(error.message, 'error'); } finally { setBusy(false); }
  };
  const savePayout = async (event) => {
    event.preventDefault(); setBusy(true);
    try { const result = await api('/api/settings/payment-method', { method: 'POST', body: JSON.stringify({ method: 'Telebirr', account: payoutAccount }) }); setData((current) => ({ ...current, profile: result.profile })); showToast('Telebirr payout method saved.'); setModal(''); }
    catch (error) { showToast(error.message, 'error'); } finally { setBusy(false); }
  };
  const openAdminPage = (view) => {
    setPage(view);
    setMobileNav(false);
    api('/api/admin').then(setAdminData).catch((error) => showToast(error.message, 'error'));
  };
  const saveGameSettings = async (changes) => {
    setBusy(true);
    try {
      const result = await api('/api/admin/game-settings', { method: 'POST', body: JSON.stringify(changes) });
      setAdminData((current) => ({ ...current, gameSettings: result.gameSettings, crashEdgeBps: result.crashEdgeBps }));
      setConfig((current) => ({ ...current, gameSettings: result.gameSettings, crashEdgeBps: result.crashEdgeBps }));
      showToast('Game settings saved.');
    } catch (error) { showToast(error.message, 'error'); }
    finally { setBusy(false); }
  };
  const adminReview = async (type, id, decision) => {
    setBusy(true);
    try { const result = await api(`/api/admin/${type}/${id}/review`, { method: 'POST', body: JSON.stringify({ decision }) }); if (data.isPartner) setPartnerData(await api('/api/partner')); else setAdminData(await api('/api/admin')); showToast(result.warning || (decision === 'approve' ? 'Request approved.' : 'Request declined.'), result.warning ? 'error' : 'success'); }
    catch (error) { showToast(error.message, 'error'); } finally { setBusy(false); }
  };
  const loadMoreAdminFinance = async () => {
    if (financeLoading || !adminData?.finance?.hasMore) return;
    setFinanceLoading(true);
    try {
      const offset = adminData.finance.events?.length || 0;
      const next = await api(`/api/admin/finance?limit=100&offset=${offset}`);
      setAdminData((current) => ({ ...current, finance: { ...next, events: [...(current?.finance?.events || []), ...next.events] } }));
    } catch (error) { showToast(error.message, 'error'); }
    finally { setFinanceLoading(false); }
  };
  const drawGame = async (game) => {
    if (drawingGameId !== null || drawSpin) return;
    setDrawingGameId(game.id);
    try {
      const result = await api(`/api/admin/games/${game.id}/draw`, { method: 'POST', body: '{}' });
      setDrawSpin({ ...result, gameTitle: game.title });
      await loadData();
    } catch (error) { showToast(error.message, 'error'); }
    finally { setDrawingGameId(null); }
  };
  const createGame = async (event) => {
    event.preventDefault(); setBusy(true);
    try { await api('/api/admin/games', { method: 'POST', body: JSON.stringify(newGame) }); await loadData(); setNewGame({ title: '', description: '', entryBirr: 200, maxPlayers: 10, feePercent: 20 }); showToast('Your new draw is live.'); }
    catch (error) { showToast(error.message, 'error'); } finally { setBusy(false); }
  };
  const copyReferral = async () => { if (!referral?.url) return showToast('Set BOT_USERNAME to create Telegram invite links.', 'error'); await navigator.clipboard.writeText(referral.url); showToast('Invite link copied.'); };
  const createPartner = async (event) => {
    event.preventDefault(); setBusy(true);
    try {
      await api('/api/admin/partners', { method: 'POST', body: JSON.stringify({ username: partnerUsername, permission: partnerPermission }) });
      setAdminData(await api('/api/admin')); setPartnerUsername(''); showToast('Partner access saved.');
    } catch (error) { showToast(error.message, 'error'); } finally { setBusy(false); }
  };
  const removePartner = async (userId) => {
    setBusy(true);
    try { await api(`/api/admin/partners/${userId}/remove`, { method: 'POST', body: '{}' }); setAdminData(await api('/api/admin')); showToast('Partner access removed.'); }
    catch (error) { showToast(error.message, 'error'); } finally { setBusy(false); }
  };
  const openArcade = async () => {
    setPage('arcade'); setMobileNav(false);
    try { setArcadeData(await api('/api/arcade')); }
    catch (error) { showToast(error.message, 'error'); }
  };
  const playArcade = async (gameType, stake, options) => {
    setBusy(true);
    try {
      const result = await api('/api/arcade/play', { method: 'POST', body: JSON.stringify({ gameType, stake, options }) });
      setArcadeData(result.arcade); showToast('Demo round saved. Your Birr wallet was not used.'); return result.round;
    } catch (error) { showToast(error.message, 'error'); throw error; }
    finally { setBusy(false); }
  };
  const refillArcade = async () => {
    setBusy(true);
    try { const result = await api('/api/arcade/refill', { method: 'POST', body: '{}' }); setArcadeData(result.arcade); showToast('Your demo credits are refilled.'); }
    catch (error) { showToast(error.message, 'error'); }
    finally { setBusy(false); }
  };
  const isStaff = Boolean(data.isAdmin || data.isPartner);
  const gameSettings = config?.gameSettings || data.gameSettings || {};
  const gameIsEnabled = (key) => gameSettings[key] !== false;
  const arcadeAvailable = ['crash', 'slots', 'mines', 'dice', 'plinko', 'roulette', 'bingo75', 'bingo90'].some(gameIsEnabled);
  const homeGameLinks = [
    ['draws', 'Prize Draws', 'Choose an open Birr draw', '🎟️', () => setPage('games')],
    ['crash', 'Skyline Crash', 'Watch the live multiplier', '🚀', openArcade],
    ['ludo-online', 'Ludo', 'Play a live table', '🎲', () => setPage('ludo-online')],
    ['pool-online', '8-ball Pool', 'Challenge another player', '🎱', () => setPage('pool-online')],
    ['chess', 'Chess', 'Make your next move', '♟️', () => setPage('chess')],
    ['checkers', 'Checkers', 'Play a live match', '⛀', () => setPage('checkers')],
  ].filter(([key]) => gameIsEnabled(key));
  useEffect(() => {
    if (page !== 'arcade' || arcadeData || isStaff || !config) return;
    api('/api/arcade').then(setArcadeData).catch((error) => showToast(error.message, 'error'));
  }, [page, arcadeData, isStaff, config, api]);
  useEffect(() => {
    if (isStaff || !config?.gameSettings) return;
    const keyForPage = { games: 'draws', 'ludo-online': 'ludo-online', 'pool-online': 'pool-online', chess: 'chess', checkers: 'checkers' }[page];
    if (keyForPage && !gameIsEnabled(keyForPage)) setPage('home');
  }, [config?.gameSettings, page, isStaff]);
  const botLink = config?.botUsername ? `https://t.me/${config.botUsername}?start=contact` : '';
  const sectionTitle = { home: 'Your next moment', games: 'Draws', arcade: 'Arcade', 'ludo-online': 'Online Ludo', 'pool-online': '8-ball Pool', chess: 'Online Chess', checkers: 'Online Checkers', wallet: 'Your wallet', history: 'Activity', invite: 'Bring your people', settings: 'Settings', admin: 'Owner overview', 'admin-members': 'Members', 'admin-create': 'Create draw', 'admin-draws': 'Draws and spin', 'admin-review': 'Payment review', 'admin-finance': 'Financial history', 'admin-game-settings': 'Game settings', 'admin-partners': 'Partners', partner: 'Partner desk' }[page];

  const renderGameCard = (game, featured = false) => {
    const progress = Math.min(100, game.player_count / game.max_players * 100);
    const ticketEstimate = Math.floor(game.entry_birr * game.max_players * (100 - game.fee_percent) / 100);
    return <article className={`game-card ${featured ? 'featured-game' : ''} ${game.status === 'completed' ? 'finished-game' : ''}`} key={game.id}>
      <div className="game-card-top"><div className={`game-glyph ${game.status === 'completed' ? 'muted-glyph' : ''}`}><Ticket size={19} /></div><span className={`state-pill ${game.status === 'open' ? 'state-open' : game.status === 'ready' ? 'state-ready' : 'state-done'}`}><i />{game.status === 'open' ? 'OPEN DRAW' : game.status === 'ready' ? 'WAITING FOR OWNER SPIN' : 'DRAW COMPLETE'}</span><button className="quiet-icon" aria-label="Draw details" onClick={() => setModal(`game-${game.id}`)}><Info size={17} /></button></div>
      <h3>{game.title}</h3><p className="game-description">{game.description || 'One entry. One winner. Your moment starts here.'}</p>
      <div className="prize-row"><div><span className="eyebrow">WINNER TAKES</span><strong>{formatBirr(ticketEstimate)}</strong></div><span className="pool-chip"><Sparkles size={13} /> {game.fee_percent}% pool fee</span></div>
      <div className="progress-meta"><span><Users size={14} /> {game.player_count} / {game.max_players} joined</span><span>{Math.round(progress)}%</span></div><div className="progress-track"><span style={{ width: `${progress}%` }} /></div>
      <div className="game-card-bottom"><div className="entry-price"><span>Entry</span><strong>{formatBirr(game.entry_birr)}</strong></div>{game.status === 'open' ? <button className={`button ${game.joined ? 'button-joined' : 'button-primary'} button-small`} onClick={() => !game.joined && joinGame(game)} disabled={busy || game.joined}>{game.joined ? <><Check size={15} /> Joined</> : <>Join draw <ArrowRight size={15} /></>}</button> : game.status === 'ready' ? <span className="winner-line waiting-draw"><Clock3 size={14} /> Full · waiting for owner spin</span> : <span className="winner-line"><Crown size={14} /> {game.winner_name || 'Winner'} · {formatBirr(game.prize_birr)}</span>}</div>
    </article>;
  };

  return <div className="app-shell">
    <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
      <div className="brand"><div className="brand-mark"><span>AB</span><i /></div><div><strong>AB<span>PRIZE</span></strong><small>YOUR MOMENT STARTS HERE</small></div><button className="close-nav quiet-icon" onClick={() => setMobileNav(false)}><X size={18} /></button></div>
      {!isStaff && <>
        <div className="nav-label">YOUR SPACE</div>
        <nav className="main-nav">
          <NavItem icon={<LayoutDashboard size={18} />} label="Overview" active={page === 'home'} onClick={() => { setPage('home'); setMobileNav(false); }} />
          {gameIsEnabled('draws') && <NavItem icon={<Ticket size={18} />} label="Open draws" badge={openGames.length} active={page === 'games'} onClick={() => { setPage('games'); setMobileNav(false); }} />}
          {(arcadeAvailable || ['ludo-online', 'pool-online', 'chess', 'checkers'].some(gameIsEnabled)) && <NavItem icon={<Zap size={18} />} label="Arcade" active={page === 'arcade'} onClick={openArcade} />}
          {gameIsEnabled('ludo-online') && <NavItem icon={<span aria-hidden="true">🎲</span>} label="Ludo" active={page === 'ludo-online'} onClick={() => { setPage('ludo-online'); setMobileNav(false); }} />}
          {gameIsEnabled('pool-online') && <NavItem icon={<span aria-hidden="true">🎱</span>} label="8-ball Pool" active={page === 'pool-online'} onClick={() => { setPage('pool-online'); setMobileNav(false); }} />}
          {gameIsEnabled('chess') && <NavItem icon={<span aria-hidden="true">♟</span>} label="Chess" active={page === 'chess'} onClick={() => { setPage('chess'); setMobileNav(false); }} />}
          {gameIsEnabled('checkers') && <NavItem icon={<span aria-hidden="true">⛀</span>} label="Checkers" active={page === 'checkers'} onClick={() => { setPage('checkers'); setMobileNav(false); }} />}
          <NavItem icon={<Wallet size={18} />} label="My wallet" active={page === 'wallet'} onClick={() => { setPage('wallet'); setMobileNav(false); }} />
          <NavItem icon={<RefreshCw size={17} />} label="Activity" active={page === 'history'} onClick={() => { setPage('history'); setMobileNav(false); }} />
        </nav>
        <div className="sidebar-divider" /><div className="nav-label">GROW TOGETHER</div>
        <nav className="main-nav"><NavItem icon={<Gift size={18} />} label="Invite friends" active={page === 'invite'} onClick={() => { getReferral(); setMobileNav(false); }} /><NavItem icon={<Settings2 size={18} />} label="Settings" active={page === 'settings'} onClick={() => { setPage('settings'); setMobileNav(false); }} /></nav>
      </>}
      {data.isAdmin && <><div className="sidebar-divider" /><div className="nav-label">OWNER</div><nav className="main-nav owner-workspace-nav"><NavItem icon={<ShieldCheck size={18} />} label="Overview" active={page === 'admin'} onClick={() => openAdminPage('admin')} /><NavItem icon={<Users size={18} />} label="Members" active={page === 'admin-members'} onClick={() => openAdminPage('admin-members')} /><NavItem icon={<Plus size={18} />} label="Create draw" active={page === 'admin-create'} onClick={() => openAdminPage('admin-create')} /><NavItem icon={<Ticket size={18} />} label="Draws & spin" active={page === 'admin-draws'} onClick={() => openAdminPage('admin-draws')} badge={adminData?.games?.filter((game) => game.status === 'ready').length || ''} /><NavItem icon={<Banknote size={18} />} label="Payment review" active={page === 'admin-review'} onClick={() => openAdminPage('admin-review')} badge={adminData ? (adminData.stats.pendingTopups + adminData.stats.pendingWithdrawals || '') : ''} /><NavItem icon={<ArrowUpRight size={18} />} label="Financial history" active={page === 'admin-finance'} onClick={() => openAdminPage('admin-finance')} /><NavItem icon={<Zap size={18} />} label="Game settings" active={page === 'admin-game-settings'} onClick={() => openAdminPage('admin-game-settings')} /><NavItem icon={<Link2 size={18} />} label="Partners" active={page === 'admin-partners'} onClick={() => openAdminPage('admin-partners')} /></nav></>}
      {data.isPartner && <><div className="sidebar-divider" /><div className="nav-label">PARTNER</div><nav className="main-nav"><NavItem icon={<ShieldCheck size={18} />} label="Partner desk" active={page === 'partner'} onClick={() => { setPage('partner'); setMobileNav(false); api('/api/partner').then(setPartnerData).catch((e) => showToast(e.message, 'error')); }} /></nav></>}
      <div className="sidebar-bottom"><div className="support-card"><div className="support-spark"><Headphones size={15} /></div><strong>Need a hand?</strong><span>We’re right here for you.</span><button onClick={() => botLink && window.open(botLink, '_blank')}>Contact support <ArrowRight size={13} /></button></div><div className="sidebar-footer"><span>© AB Prize · 2026</span><button title="Help" onClick={() => setModal('help')}><CircleHelp size={16} /></button></div></div>
    </aside>
    {mobileNav && <button className="nav-scrim" onClick={() => setMobileNav(false)} aria-label="Close navigation" />}
    <main className="main-panel">
      <header className="topbar">
        <div className="header-leading">
          <button className="mobile-menu quiet-icon" onClick={() => setMobileNav(true)} aria-label="Open navigation"><Menu size={20} /></button>
          <div className="header-brand-mark" aria-hidden="true"><span>AB</span><i /></div>
          <div className="title-stack">
            <span className="breadcrumb">AB PRIZE <span>/</span> {data.isAdmin ? 'OWNER AREA' : data.isPartner ? 'PARTNER DESK' : 'PLAYER SPACE'}</span>
            <h1>{sectionTitle}</h1>
          </div>
        </div>
        <nav className="nova-header-nav" aria-label="Main navigation">
          {!isStaff && <>
            <button className={page === 'home' ? 'active' : ''} onClick={() => setPage('home')}>All Games</button>
            {gameIsEnabled('draws') && <button className={page === 'games' ? 'active' : ''} onClick={() => setPage('games')}>Draw Games</button>}
            {arcadeAvailable && <button className={page === 'arcade' ? 'active' : ''} onClick={openArcade}>Casino</button>}
          </>}
          {data.isAdmin && <>
            <button className={page === 'admin' ? 'active' : ''} onClick={() => openAdminPage('admin')}>Overview</button>
            <button className={page === 'admin-members' ? 'active' : ''} onClick={() => openAdminPage('admin-members')}>Members</button>
            <button className={page === 'admin-create' ? 'active' : ''} onClick={() => openAdminPage('admin-create')}>Create Draw</button>
            <button className={page === 'admin-draws' ? 'active' : ''} onClick={() => openAdminPage('admin-draws')}>Draws &amp; Spin</button>
            <button className={page === 'admin-review' ? 'active' : ''} onClick={() => openAdminPage('admin-review')}>Payments</button>
            <button className={page === 'admin-finance' ? 'active' : ''} onClick={() => openAdminPage('admin-finance')}>Finance</button>
            <button className={page === 'admin-game-settings' ? 'active' : ''} onClick={() => openAdminPage('admin-game-settings')}>Games</button>
          </>}
          {data.isPartner && !data.isAdmin && <button className={page === 'partner' ? 'active' : ''} onClick={() => { setPage('partner'); api('/api/partner').then(setPartnerData).catch((error) => showToast(error.message, 'error')); }}>Partner Desk</button>}
        </nav>
        <div className="topbar-actions">
          {config?.devMode && <div className="demo-toggle"><span>PREVIEW</span><button className={devUser === (config.demoOwnerId || '123456789') ? 'selected' : ''} onClick={() => { const id = config.demoOwnerId || '123456789'; setDevUser(id); localStorage.setItem('ab-demo-user-id', id); setPage('home'); }}>Owner</button><button className={devUser !== (config.demoOwnerId || '123456789') ? 'selected' : ''} onClick={() => { const id = config.demoOwnerId === '234567890' ? '345678901' : '234567890'; setDevUser(id); localStorage.setItem('ab-demo-user-id', id); setPage('home'); }}>Player</button></div>}
          {!isStaff && <><div className="header-balance"><span className="header-balance-icon"><Wallet size={15} /></span><div className="header-balance-value"><small>WALLET BALANCE</small><strong>{balanceVisible ? formatBirr(profile?.balance) : '••••••'}</strong></div><button className="quiet-icon balance-visibility" title={balanceVisible ? 'Hide balance' : 'Show balance'} aria-label={balanceVisible ? 'Hide balance' : 'Show balance'} onClick={() => setBalanceVisible((visible) => !visible)}>{balanceVisible ? <Eye size={15} /> : <EyeOff size={15} />}</button></div><button className="header-add-funds" title="Add funds" aria-label="Add funds to wallet" onClick={() => { setAmount(''); setModal('topup'); }}><Plus size={15} /><span>Add funds</span></button></>}
          <button className="icon-button notification" title="Notifications" onClick={() => showToast('You’re all caught up.')}><Bell size={17} /><i /></button>
          {isStaff ? <div className="user-menu staff-user"><span className={`avatar ${profile?.photo_url ? 'avatar-photo' : ''}`}>{initials(profile?.first_name)}{profile?.photo_url && <img src={profile.photo_url} alt="" referrerPolicy="no-referrer" />}</span><span className="user-menu-name"><strong>{profile?.first_name || 'Loading…'}</strong><small>{data.isAdmin ? 'Owner account' : 'Partner account'}</small></span></div> : <button className="user-menu" onClick={() => setPage('settings')}><span className={`avatar ${profile?.photo_url ? 'avatar-photo' : ''}`}>{initials(profile?.first_name)}{profile?.photo_url && <img src={profile.photo_url} alt="" referrerPolicy="no-referrer" />}</span><span className="user-menu-name"><strong>{profile?.first_name || 'Loading…'}</strong><small>Prize player</small></span><ChevronRight size={15} /></button>}
        </div>
      </header>
      <div className="content-wrap">
        {loading && !profile ? <div className="loading-panel"><div className="loader-orbit"><Sparkles size={22} /></div><span>Loading your prize space…</span></div> : <>
        {page === 'home' && <>
          <section className="nova-jackpot-hero">
            <div className="nova-jackpot-copy">
              <div className="nova-jackpot-badge"><span className="live-dot" /> DAILY LUCKY DRAWS <i /> {openGames.length} OPEN</div>
              <h2>{featuredPrize ? <>Jackpot Pool: <em>{formatBirr(featuredPrize)}</em></> : <>Your next prize<br /><em>starts here.</em></>}</h2>
              <p>Pick a live draw, choose your entry, and follow the result from your AB Prize wallet.</p>
              <div className="nova-hero-actions"><button className="button button-primary" onClick={() => setPage('games')}>Browse Draws <ArrowRight size={15} /></button><button className="button button-outline" onClick={() => { setAmount(''); setModal('topup'); }}><Plus size={15} /> Add funds</button></div>
              <div className="nova-jackpot-footnote"><ShieldCheck size={14} /> The owner spins after all draw spots are filled.</div>
            </div>
            <aside className="nova-spotlight-card">
              <span className="nova-spotlight-label">{featuredDraw ? 'FEATURED DRAW' : 'YOUR PRIZE SPACE'}</span>
              <div className="nova-spotlight-art" aria-hidden="true"><span>✦</span><i>AB</i><b>✧</b></div>
              <strong>{featuredDraw?.title || 'Find your next draw'}</strong>
              <p>{featuredDraw ? `${formatBirr(featuredDraw.entry_birr)} entry · ${Math.max(0, featuredDraw.max_players - featuredDraw.player_count)} spots open` : 'New draws appear here when they are published.'}</p>
              <button onClick={() => setPage('games')}>{featuredDraw ? 'View Draw' : 'Explore Games'} <ArrowRight size={14} /></button>
            </aside>
          </section>
          <section className="nova-featured-games">
            <div className="nova-featured-heading"><h2>Featured Games</h2><span>Instant Play <i /> Provably Fair</span></div>
            <div className="nova-featured-grid">{homeGameLinks.map(([key, title, description, icon, action]) => <button className={`nova-featured-tile game-${key.replace(/[^a-z0-9]/gi, '-')}`} key={key} onClick={action}><span className="nova-featured-icon">{icon}</span><strong>{title}</strong><small>{description}</small><ArrowRight size={15} /></button>)}</div>
          </section>
          <section className="stat-strip"><div className="stat-item"><span className="stat-icon lime"><Wallet size={16} /></span><div><small>AVAILABLE BALANCE</small><strong>{formatBirr(profile?.balance)}</strong></div><button title="Open wallet" onClick={() => setPage('wallet')}><ArrowUpRight size={16} /></button></div><div className="stat-separator" /><div className="stat-item"><span className="stat-icon violet"><Trophy size={16} /></span><div><small>YOUR WINS</small><strong>{profile?.wins || 0} <i>prizes</i></strong></div></div><div className="stat-separator" /><div className="stat-item"><span className="stat-icon blue"><Ticket size={16} /></span><div><small>ENTRIES MADE</small><strong>{profile?.games_played || 0} <i>draws</i></strong></div></div><button className="strip-link" onClick={() => setPage('history')}>View activity <ArrowRight size={14} /></button></section>
          <div className="section-heading"><div><span className="eyebrow">YOUR NEXT MOMENT</span><h2>Draws worth a look <span className="heading-count">{openGames.length}</span></h2></div><button className="text-button" onClick={() => setPage('games')}>All draws <ArrowRight size={15} /></button></div>
          {openGames.length ? <div className="game-grid">{openGames.slice(0, 2).map((game, i) => renderGameCard(game, i === 0))}</div> : <div className="empty-card"><div className="empty-icon"><Ticket size={20} /></div><div><strong>No open draws right now</strong><span>Check back soon for your next chance.</span></div>{data.isAdmin && <button className="button button-primary button-small" onClick={() => setPage('admin')}>Create a draw <Plus size={15} /></button>}</div>}
          <section className="bottom-grid"><div className="welcome-card"><div className="welcome-icon"><Zap size={17} /></div><div className="welcome-copy"><span className="eyebrow">GOOD TO KNOW</span><strong>Every draw is one-and-done.</strong><p>When every spot is taken, the owner spins to pick the winner. The winner receives the pool after fees.</p></div><button onClick={() => setModal('how')} aria-label="How it works"><ArrowRight size={16} /></button></div><section className="invite-mini"><div className="invite-mini-art"><span>✦</span><div className="mini-token">AB</div></div><div><span className="eyebrow">BETTER WITH FRIENDS</span><strong>Bring your people.</strong><button onClick={getReferral}>Share an invite <ArrowRight size={14} /></button></div></section></section>
        </>}

        {page === 'games' && gameIsEnabled('draws') && <><PageIntro eyebrow="THE LINEUP" title="Pick a draw" description="Every entry goes into one shared pool. When all places are filled, the owner spins to select the winner." action={<button className="button button-primary" onClick={() => loadData(true)}><RefreshCw size={15} /> Refresh</button>} /><div className="filter-row">{['All draws', 'Open now', 'Waiting for spin', 'Completed'].map((item) => <button className={`filter-chip ${filter === item ? 'active' : ''}`} onClick={() => setFilter(item)} key={item}>{item}{item === 'Open now' && <span>{openGames.length}</span>}</button>)}</div>{games.length ? <div className="game-grid game-grid-wide">{games.map((game, i) => renderGameCard(game, i === 0))}</div> : <div className="empty-card"><div className="empty-icon"><Ticket size={20} /></div><div><strong>No draws in this view</strong><span>Try a different filter or check back later.</span></div></div>}</>}

        {page === 'arcade' && <Suspense fallback={<div className="loading-panel">Opening the arcade…</div>}><ArcadePage arcadeData={arcadeData} busy={busy} api={api} profile={profile} gameSettings={gameSettings} onBalanceChange={updateBalance} onPlay={playArcade} onRefill={refillArcade} onOpenLudo={() => setPage('ludo-online')} onOpenPool={() => setPage('pool-online')} onOpenChess={() => setPage('chess')} onOpenCheckers={() => setPage('checkers')} /></Suspense>}

        {page === 'ludo-online' && !isStaff && gameIsEnabled('ludo-online') && <Suspense fallback={<div className="loading-panel">Opening your Ludo table…</div>}><LudoOnlinePage api={api} profile={profile} config={config} initData={initData} devUser={devUser} startParam={tg?.initDataUnsafe?.start_param || ''} onBalanceChange={updateBalance} onOpenTopUp={() => { setAmount(''); setModal('topup'); }} onBack={() => setPage('arcade')} /></Suspense>}

        {page === 'pool-online' && !isStaff && gameIsEnabled('pool-online') && <Suspense fallback={<div className="loading-panel">Opening your Pool table…</div>}><PoolOnlinePage api={api} profile={profile} config={config} initData={initData} devUser={devUser} startParam={tg?.initDataUnsafe?.start_param || ''} onBalanceChange={updateBalance} onOpenTopUp={() => { setAmount(''); setModal('topup'); }} onBack={() => setPage('arcade')} /></Suspense>}

        {(page === 'chess' || page === 'checkers') && !isStaff && gameIsEnabled(page) && <Suspense fallback={<div className="loading-panel">Opening your game room…</div>}><BoardGamePage gameCode={page} api={api} profile={profile} config={config} initData={initData} devUser={devUser} startParam={tg?.initDataUnsafe?.start_param || ''} onBalanceChange={updateBalance} onOpenTopUp={() => { setAmount(''); setModal('topup'); }} onBack={() => setPage('arcade')} /></Suspense>}


        {page === 'wallet' && <><PageIntro eyebrow="MONEY MOVES" title="Your wallet" description="Top up by Telebirr, keep an eye on your balance, and cash out when you’re ready." action={<button className="button button-primary" onClick={() => { setAmount(''); setModal('topup'); }}><Plus size={16} /> Top up</button>} /><div className="wallet-layout"><section className="balance-card"><div className="balance-card-orb" /><div className="balance-card-head"><span>AB PRIZE WALLET</span><span className="secure-label"><ShieldCheck size={14} /> SECURE</span></div><div className="balance-label">AVAILABLE BALANCE</div><div className="balance-number">{formatBirr(profile?.balance)}</div><div className="balance-card-bottom"><span>Owner: {profile?.first_name}</span><span>•••• {profile?.telegram_id?.slice(-4)}</span></div><div className="balance-actions"><button className="button button-lime" onClick={() => { setAmount(''); setModal('topup'); }}><ArrowDownLeft size={16} /> Add funds</button><button className="button button-outline" onClick={() => { setWithdrawAmount(''); setModal('withdraw'); }}><ArrowUpRight size={16} /> Withdraw</button></div></section><section className="wallet-info"><div className="info-panel-heading"><div><span className="eyebrow">YOUR PAYMENT SETUP</span><h3>Easy in. Easy out.</h3></div><span className="verified-icon"><BadgeCheck size={17} /></span></div><div className="payment-detail"><span className="payment-logo">T</span><div><small>TOP UP METHOD</small><strong>Telebirr <i>· Manual review</i></strong></div><button onClick={() => setModal('topup')}><ChevronRight size={16} /></button></div><div className="payment-detail"><span className="payment-logo payout">↗</span><div><small>WITHDRAW METHOD</small><strong>{profile?.payout_method || 'Add a payment method'}</strong>{profile?.payout_account && <small>{profile.payout_account}</small>}</div><button onClick={() => { setPayoutAccount(profile?.payout_account || ''); setModal('payout'); }}><ChevronRight size={16} /></button></div><div className="wallet-note"><Clock3 size={15} /><span>Withdraw requests are reviewed by our team within <strong>5 hours.</strong></span></div></section></div><section className="transactions-panel"><div className="panel-heading"><div><span className="eyebrow">RECENT MOVES</span><h3>Wallet activity</h3></div><button className="text-button" onClick={() => setPage('history')}>Full history <ArrowRight size={14} /></button></div><ActivityList items={data.activity.slice(0, 5)} /></section></>}

        {page === 'history' && <><PageIntro eyebrow="YOUR TRACK RECORD" title="Activity" description="A clear view of your entries, top ups, wins and withdrawals." action={<button className="button button-soft" onClick={() => loadData(true)}><RefreshCw size={15} /> Refresh</button>} /><section className="transactions-panel history-panel"><ActivityList items={data.activity} /></section>{!data.activity.length && <div className="empty-card"><div className="empty-icon"><RefreshCw size={20} /></div><div><strong>Your story starts here</strong><span>Wallet activity will appear as you play.</span></div><button className="button button-primary button-small" onClick={() => setPage('games')}>Browse draws <ArrowRight size={14} /></button></div>}</>}

        {page === 'invite' && <><PageIntro eyebrow="GROW TOGETHER" title="Bring your people" description="Invite friends to AB Prize and earn a share when they join their first qualifying draw." /><section className="referral-card"><div className="referral-art"><div className="ref-orbit ref-orbit-one" /><div className="ref-orbit ref-orbit-two" /><div className="ref-prize-token">AB</div><span className="ref-spark s1">✦</span><span className="ref-spark s2">✳</span></div><div className="referral-copy"><span className="eyebrow">YOUR PERSONAL INVITE</span><h2>Good things travel.</h2><p>Earn {referral?.rewardPercent ?? config?.referralRewardPercent ?? 5}% of the first draw your friend enters with an entry of at least {formatBirr(referral?.minEntryBirr ?? config?.referralMinEntryBirr ?? 100)}. A {formatBirr(100)} entry earns you {formatBirr(5)} once per friend.</p><div className="referral-link-box"><Link2 size={16} /><span>{referral?.url || 'Setting up your Telegram link…'}</span><button onClick={copyReferral}><Copy size={15} /> Copy</button></div><div className="referral-stats"><div><strong>{referral?.referrals || 0}</strong><small>FRIENDS JOINED</small></div><div><strong>{referral?.qualified || 0}</strong><small>QUALIFIED</small></div><div><strong>{formatBirr(referral?.rewardedBirr || 0)}</strong><small>REWARDS EARNED</small></div></div></div></section>{!config?.botUsername && <p className="setup-inline"><Info size={15} /> Add your Telegram bot username to the server’s .env file to enable invite links.</p>}</>}

        {page === 'settings' && <><PageIntro eyebrow="YOUR ACCOUNT" title="Settings" description="Manage how you get paid and how your Telegram account connects to AB Prize." /><div className="settings-grid"><section className="settings-card"><div className="settings-card-head"><div className="settings-icon"><Users size={17} /></div><div><span className="eyebrow">TELEGRAM PROFILE</span><h3>Your contact</h3></div></div><div className="profile-preview"><span className={`avatar avatar-large ${profile?.photo_url ? 'avatar-photo' : ''}`}>{initials(profile?.first_name)}{profile?.photo_url && <img src={profile.photo_url} alt="" referrerPolicy="no-referrer" />}</span><div><strong>{profile?.first_name}</strong><span>@{profile?.username || `telegram_${profile?.telegram_id?.slice(-4)}`}</span></div><span className={`connected-pill ${profile?.phone ? 'connected' : ''}`}><i />{profile?.phone ? 'CONNECTED' : 'NOT CONNECTED'}</span></div><div className="settings-helper">{profile?.phone ? <><CheckCircle2 size={16} /> Phone number linked: {profile.phone}. Change it through the bot to keep it tied to your Telegram account.</> : <><Info size={16} /> Connect your own Telegram contact through the bot to enable money moves. Your number can’t be edited here.</>}</div><button className="button button-soft full-button" onClick={() => botLink ? window.open(botLink, '_blank') : setToast('Set BOT_USERNAME and WEBAPP_URL in .env to connect the Telegram bot.')} disabled={!botLink}>{profile?.phone ? 'Change contact in Telegram bot' : 'Connect Telegram contact'} <ArrowRight size={15} /></button></section><section className="settings-card"><div className="settings-card-head"><div className="settings-icon payout-icon"><Banknote size={17} /></div><div><span className="eyebrow">GET PAID</span><h3>Withdrawal method</h3></div></div><div className="payment-method-tile"><span className="payment-logo">T</span><div><strong>{profile?.payout_method || 'No method added'}</strong><span>{profile?.payout_account || 'Add your Telebirr number for withdrawals'}</span></div><button className="quiet-icon" onClick={() => { setPayoutAccount(profile?.payout_account || ''); setModal('payout'); }}><ArrowRight size={16} /></button></div><p className="settings-helper plain">Your payout method is used for every withdrawal request. The admin team sends funds manually after reviewing it.</p><button className="button button-soft full-button" onClick={() => { setPayoutAccount(profile?.payout_account || ''); setModal('payout'); }}>{profile?.payout_method ? 'Edit payment method' : 'Add payment method'} <ArrowRight size={15} /></button></section><section className="settings-card referral-settings"><div className="settings-card-head"><div className="settings-icon invite-icon"><Gift size={17} /></div><div><span className="eyebrow">SHARE AB PRIZE</span><h3>Your invite link</h3></div></div><p>Give your friends a direct path to the game.</p><button className="button button-soft full-button" onClick={getReferral}>Manage invite link <ArrowRight size={15} /></button></section></div></>}

        {page === 'admin' && data.isAdmin && <OwnerOverviewPage adminData={adminData} onNavigate={openAdminPage} onRefresh={() => loadData()} />}
        {page === 'admin-members' && data.isAdmin && <OwnerMembersPage users={adminData?.users || []} />}
        {page === 'admin-create' && data.isAdmin && <OwnerCreateDrawPage newGame={newGame} setNewGame={setNewGame} busy={busy} onCreate={createGame} />}
        {page === 'admin-draws' && data.isAdmin && <OwnerDrawsPage games={adminData?.games || []} drawingGameId={drawingGameId} onDraw={drawGame} />}
        {page === 'admin-review' && data.isAdmin && <OwnerReviewPage adminData={adminData} busy={busy} onReview={adminReview} onProof={(id) => setModal(`proof-${id}`)} />}
        {page === 'admin-finance' && data.isAdmin && <><PageIntro eyebrow="OWNER LEDGER" title="Financial history" description="Service fees, commissions, wallet movements, top-ups and withdrawals across every game." action={<button className="button button-soft" onClick={() => loadData()}><RefreshCw size={15} /> Refresh</button>} /><AdminFinanceHistory finance={adminData?.finance} onLoadMore={loadMoreAdminFinance} loading={financeLoading} /></>}
        {page === 'admin-partners' && data.isAdmin && <OwnerPartnersSection partners={adminData?.partners || []} username={partnerUsername} setUsername={setPartnerUsername} permission={partnerPermission} setPermission={setPartnerPermission} busy={busy} onCreate={createPartner} onRemove={removePartner} />}
        {page === 'admin-game-settings' && data.isAdmin && <OwnerGameSettingsPage enabledGames={adminData?.gameSettings || gameSettings} edgeBps={adminData?.crashEdgeBps ?? config?.crashEdgeBps ?? 300} busy={busy} onSave={saveGameSettings} />}
        {page === 'partner' && data.isPartner && partnerData && <PartnerDesk partnerData={partnerData} busy={busy} onReview={adminReview} onProof={(id) => setModal(`proof-${id}`)} />}
        </>}
      </div>
      <footer className="main-footer"><span>MADE FOR YOUR MOMENT <i>✦</i></span><div><span>Secure account</span><span>·</span><span>Clear play</span><span>·</span><button onClick={() => setModal('how')}>How it works</button></div></footer>
    </main>

    {drawSpin && <DrawResultOverlay draw={drawSpin} onClose={() => { const result = drawSpin; setDrawSpin(null); showToast(`${result.winnerName} won ${formatBirr(result.prizeBirr)}. Service fee: ${formatBirr(result.serviceFeeBirr)}. The next round is open.`); }} />}
      {modal && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setModal('')}><section className={`modal-card ${modal.startsWith('proof-') ? 'proof-modal' : ''}`}>
      <button className="modal-close quiet-icon" onClick={() => setModal('')}><X size={19} /></button>
      {modal === 'topup' && <><div className="modal-icon lime-icon"><ArrowDownLeft size={19} /></div><span className="eyebrow">ADD TO YOUR WALLET</span><h2>Top up with Telebirr</h2><p>Send Telebirr to our account, then attach your payment screenshot. The owner reviews it before your balance changes.</p><form className="field-form" onSubmit={submitTopup}><label>Amount in birr<input required type="number" min="10" max="1000000" placeholder="e.g. 500" value={amount} onChange={(e) => setAmount(e.target.value)} /></label><div className="receiver-box"><span>PAY TO {config?.receiverName?.toUpperCase()}</span><strong>{config?.receiverPhone || 'Set TELEBIRR_RECEIVER_PHONE'}</strong></div><label>Transaction reference<input required maxLength="100" placeholder="Telebirr receipt reference" value={reference} onChange={(e) => setReference(e.target.value)} /></label><label className="upload-label">Payment screenshot<input required type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setProof(e.target.files?.[0] || null)} /><span className="upload-box"><Plus size={17} />{proof ? proof.name : 'Choose a screenshot'}<small>JPG, PNG or WEBP · max 5 MB</small></span></label><button className="button button-primary full-button" disabled={busy}>{busy ? 'Sending…' : 'Submit for review'} <ArrowRight size={15} /></button></form></>}
      {modal === 'withdraw' && <><div className="modal-icon blue-icon"><ArrowUpRight size={19} /></div><span className="eyebrow">CASH OUT</span><h2>Withdraw your winnings</h2><p>Your request is queued for review. Once approved, the owner sends the money to your saved Telebirr account.</p><div className="withdraw-available"><span>AVAILABLE</span><strong>{formatBirr(profile?.balance)}</strong></div><form className="field-form" onSubmit={submitWithdrawal}><label>Amount in birr<input required type="number" min={config?.minWithdrawal || 20} max={profile?.balance || 0} placeholder={`Minimum ${config?.minWithdrawal || 20}`} value={withdrawAmount} onChange={(e) => setWithdrawAmount(e.target.value)} /></label><div className="modal-note"><Clock3 size={15} /> Reviews usually take up to 5 hours.</div><button className="button button-primary full-button" disabled={busy}>{busy ? 'Sending…' : 'Request withdrawal'} <ArrowRight size={15} /></button></form></>}
      {modal === 'payout' && <><div className="modal-icon blue-icon"><Banknote size={19} /></div><span className="eyebrow">PAYMENT SETTINGS</span><h2>Telebirr payout</h2><p>Save the Telebirr phone number where you want to receive withdrawals. Keep it current.</p><form className="field-form" onSubmit={savePayout}><label>Payment method<input value="Telebirr" disabled /></label><label>Telebirr mobile number<input required type="tel" autoComplete="tel" placeholder="+251 9… or 09…" value={payoutAccount} onChange={(e) => setPayoutAccount(e.target.value)} /></label><button className="button button-primary full-button" disabled={busy}>{busy ? 'Saving…' : 'Save payment method'} <Check size={15} /></button></form></>}
      {modal === 'how' && <><div className="modal-icon lime-icon"><Sparkles size={19} /></div><span className="eyebrow">HOW IT WORKS</span><h2>Simple, from entry to win.</h2><div className="how-steps"><HowStep number="01" title="Pick your draw" text="Choose an open draw and check the entry and available spots." /><HowStep number="02" title="Add your entry" text="The entry amount comes from your AB Prize wallet." /><HowStep number="03" title="One winner is picked" text="When all places are filled, the owner spins to select the winner. The winner gets the pool after the listed fee." /><HowStep number="04" title="Request your payout" text="Save your Telebirr account and request a withdrawal from your wallet." /></div><button className="button button-primary full-button" onClick={() => { setModal(''); setPage('games'); }}>Browse draws <ArrowRight size={15} /></button></>}
      {modal === 'help' && <><div className="modal-icon blue-icon"><Headphones size={19} /></div><span className="eyebrow">WE’RE HERE</span><h2>Need a hand?</h2><p>Questions about a payment or your account? Message the AB Prize Telegram bot and the owner can take a look.</p><button className="button button-primary full-button" onClick={() => botLink && window.open(botLink, '_blank')} disabled={!botLink}>Open Telegram bot <Send size={15} /></button></>}
      {modal.startsWith('game-') && (() => { const game = data.games.find((g) => `game-${g.id}` === modal); return game ? <><div className="modal-icon lime-icon"><Ticket size={19} /></div><span className="eyebrow">DRAW DETAILS</span><h2>{game.title}</h2><p>{game.description || 'One entry. One winner. Your moment starts here.'}</p><div className="detail-pairs"><span>Entry amount</span><strong>{formatBirr(game.entry_birr)}</strong><span>Places</span><strong>{game.max_players}</strong><span>Pool fee</span><strong>{game.fee_percent}%</strong><span>Winner receives</span><strong>{formatBirr(Math.floor(game.entry_birr * game.max_players * (100 - game.fee_percent) / 100))}</strong></div><button className="button button-primary full-button" disabled={game.status !== 'open' || game.joined || busy} onClick={() => { setModal(''); joinGame(game); }}>{game.joined ? 'You already joined' : game.status === 'open' ? 'Join this draw' : game.status === 'ready' ? 'Waiting for owner spin' : 'Draw complete'} <ArrowRight size={15} /></button></> : null; })()}
      {modal.startsWith('proof-') && (() => { const id = modal.replace('proof-', ''); const request = (adminData?.topups || partnerData?.topups || []).find((item) => String(item.id) === id); return <><span className="eyebrow">TOP UP #{id}</span><h2>Payment proof</h2><p>{request?.first_name} · {formatBirr(request?.amount)} · {request?.phone || (request?.telegram_id ? `Telegram ${request.telegram_id}` : '')}</p>{proofUrl ? <img className="proof-image" src={proofUrl} alt="Top up proof" /> : <div className="loading-panel proof-loading">Loading payment screenshot…</div>}<div className="proof-actions"><button className="button button-soft" onClick={() => setModal('')}>Close</button><button className="button button-danger" onClick={() => { setModal(''); adminReview('topups', id, 'reject'); }}>Decline</button><button className="button button-primary" onClick={() => { setModal(''); adminReview('topups', id, 'approve'); }}><Check size={15} /> Approve</button></div></>; })()}
    </section></div>}
    {toast && <div className={`toast ${toastType === 'error' ? 'toast-error' : ''} ${toastPlacement === 'top' ? 'toast-top' : ''}`} role={toastType === 'error' ? 'alert' : 'status'}><span>{toastType === 'error' ? <X size={16} /> : <CheckCircle2 size={16} />}</span>{toast}<button onClick={() => setToast('')} aria-label="Dismiss notification"><X size={15} /></button></div>}
  </div>;
}

function OwnerOverviewPage({ adminData, onNavigate, onRefresh }) {
  const stats = adminData?.stats || {};
  const finance = adminData?.finance?.summary || {};
  const ready = (adminData?.games || []).filter((game) => game.status === 'ready').length;
  return <>
    <PageIntro eyebrow="PRIVATE OWNER AREA" title="Owner overview" description="Your control room. Open each section for members, draws, reviews, fees and partner access." action={<button className="button button-soft" onClick={onRefresh}><RefreshCw size={15} /> Refresh</button>} />
    <div className="admin-stats">{[['MEMBERS', stats.users || 0, <Users size={16} />, 'admin-members'], ['OPEN DRAWS', stats.activeGames || 0, <Ticket size={16} />, 'admin-draws'], ['NET SERVICE FEES', formatBirr(finance.netServiceFees ?? stats.feeRevenue), <Banknote size={16} />, 'admin-finance'], ['PENDING REQUESTS', (stats.pendingTopups || 0) + (stats.pendingWithdrawals || 0), <ArrowDownLeft size={16} />, 'admin-review'], ['FULL DRAWS TO SPIN', ready, <RefreshCw size={16} />, 'admin-draws']].map(([label, value, icon, page]) => <button className="admin-stat owner-stat-link" key={label} onClick={() => onNavigate(page)}><span className="stat-icon blue">{icon}</span><div><small>{label}</small><strong>{value}</strong></div><ArrowRight size={14} /></button>)}</div>
    <div className="owner-shortcut-grid">{[['Members', 'All registered players and account balances', 'admin-members', <Users size={17} />], ['Create draw', 'Set entry cost, places and service fee', 'admin-create', <Plus size={17} />], ['Draws and spin', `${ready} full draws waiting for owner spin`, 'admin-draws', <Ticket size={17} />], ['Payment review', 'Approve top-ups and withdrawals', 'admin-review', <Banknote size={17} />], ['Financial history', 'See fees, commissions and wallet ledger', 'admin-finance', <ArrowUpRight size={17} />], ['Partners', 'Manage delegated owner access', 'admin-partners', <Link2 size={17} />]].map(([title, text, page, icon]) => <button key={page} className="owner-shortcut" onClick={() => onNavigate(page)}><span>{icon}</span><strong>{title}</strong><small>{text}</small><ArrowRight size={14} /></button>)}</div>
  </>;
}

const OWNER_GAME_CONTROLS = [
  ['draws', 'Prize draws', 'The owner-created entry draws shown to players.'],
  ['crash', 'Skyline Crash', 'Live multiplier rounds with real AB Prize wallet stakes.'],
  ['slots', 'Lucky Slots', 'Arcade slot demo.'], ['mines', 'Mines', 'Arcade Mines demo.'],
  ['dice', 'Lucky Dice', 'Arcade dice demo.'], ['plinko', 'Plinko', 'Arcade Plinko demo.'],
  ['roulette', 'Roulette', 'Arcade Roulette demo.'], ['bingo75', 'Bingo 75', 'Arcade 75-ball Bingo demo.'],
  ['bingo90', 'Bingo 90', 'Arcade 90-ball Bingo demo.'], ['ludo-online', 'Ludo', 'Online multiplayer Ludo.'],
  ['pool-online', '8-ball Pool', 'Online multiplayer pool.'], ['chess', 'Chess', 'Online multiplayer chess.'],
  ['checkers', 'Checkers', 'Online multiplayer checkers.'],
];

function OwnerGameSettingsPage({ enabledGames, edgeBps, busy, onSave }) {
  const [edge, setEdge] = useState((Number(edgeBps ?? 300) || 0) / 10000);
  useEffect(() => setEdge((Number(edgeBps ?? 300) || 0) / 10000), [edgeBps]);
  return <>
    <PageIntro eyebrow="OWNER CONTROLS" title="Game settings" description="Enable a game to show it to players. Disabled games disappear from player navigation and the arcade; new game actions are blocked." />
    <section className="admin-card skyline-edge-settings">
      <div className="panel-heading"><div><span className="eyebrow">SKYLINE CRASH</span><h3>House EDGE</h3></div><strong className="skyline-edge-value">{Number(edge).toFixed(3)}</strong></div>
      <p>Current EDGE is used for new crash rounds. Existing rounds keep the EDGE they started with. 0.030 means 3%.</p>
      <label className="skyline-edge-control"><span>0.000</span><input type="range" min="0" max="0.5" step="0.001" value={edge} onChange={(event) => setEdge(Number(event.target.value))} /><span>0.500</span></label>
      <div className="skyline-edge-actions"><label>EDGE <input type="number" min="0" max="0.5" step="0.001" value={edge} onChange={(event) => setEdge(Math.max(0, Math.min(0.5, Number(event.target.value))))} /></label><button className="button button-primary" disabled={busy} onClick={() => onSave({ crashEdge: Number(edge).toFixed(3) })}>Save EDGE</button></div>
    </section>
    <section className="admin-card owner-game-controls"><div className="panel-heading"><div><span className="eyebrow">PLAYER VISIBILITY</span><h3>All games</h3></div><span className="review-count">{OWNER_GAME_CONTROLS.filter(([key]) => enabledGames?.[key] !== false).length} enabled</span></div>
      <div className="owner-game-control-list">{OWNER_GAME_CONTROLS.map(([key, name, description]) => { const enabled = enabledGames?.[key] !== false; return <div className="owner-game-control-row" key={key}><div><strong>{name}</strong><small>{description}</small></div><button className={`game-visibility-switch ${enabled ? 'enabled' : ''}`} type="button" aria-pressed={enabled} disabled={busy} onClick={() => onSave({ enabledGames: { [key]: !enabled } })}><i />{enabled ? 'Enabled' : 'Disabled'}</button></div>; })}</div>
    </section>
  </>;
}

function OwnerCreateDrawPage({ newGame, setNewGame, busy, onCreate }) {
  return <><PageIntro eyebrow="OWNER CONTROLS" title="Create a draw" description="Configure a new draw. When every place fills, it waits here until you spin for the winner." /><section className="admin-card create-draw-card"><div className="panel-heading"><div><span className="eyebrow">MAKE A NEW MOMENT</span><h3>Draw settings</h3></div><span className="owner-only"><LockKeyhole size={13} /> OWNER</span></div><form className="field-form" onSubmit={onCreate}><label>Draw name<input required maxLength="60" placeholder="e.g. Friday night draw" value={newGame.title} onChange={(e) => setNewGame({ ...newGame, title: e.target.value })} /></label><label>Short description<input maxLength="180" placeholder="A quick line for the game card" value={newGame.description} onChange={(e) => setNewGame({ ...newGame, description: e.target.value })} /></label><div className="field-two"><label>Entry amount <span className="input-with-prefix"><i>Br</i><input required type="number" min="1" value={newGame.entryBirr} onChange={(e) => setNewGame({ ...newGame, entryBirr: Number(e.target.value) })} /></span></label><label>Player spots<input required type="number" min="2" max="10000" value={newGame.maxPlayers} onChange={(e) => setNewGame({ ...newGame, maxPlayers: Number(e.target.value) })} /></label></div><label>Pool fee <span className="range-line"><input type="range" min="0" max="50" value={newGame.feePercent} onChange={(e) => setNewGame({ ...newGame, feePercent: Number(e.target.value) })} /><b>{newGame.feePercent}%</b></span><small className="field-hint">Winner receives {formatBirr(Math.floor(newGame.entryBirr * newGame.maxPlayers * (100 - newGame.feePercent) / 100))} when all places fill.</small></label><button className="button button-primary full-button" disabled={busy}><Plus size={16} /> Publish draw</button></form></section></>;
}

function OwnerDrawsPage({ games, drawingGameId, onDraw }) {
  return <><PageIntro eyebrow="OWNER DRAW CONTROL" title="Draws and spin" description="Full draws stay ready until you spin. The wheel shows entrant names and stops on the secure random winner." /><OwnerReadyDraws games={games} drawingGameId={drawingGameId} onDraw={onDraw} /><OwnerDrawArchive games={games} /></>;
}

function OwnerDrawArchive({ games }) {
  return <section className="admin-card admin-games owner-draw-archive"><div className="panel-heading"><div><span className="eyebrow">ALL DRAWS</span><h3>Draw records</h3></div><span className="review-count">{games.length} total</span></div><div className="table-scroll"><table><thead><tr><th>DRAW</th><th>STATUS</th><th>ENTRIES</th><th>ENTRY</th><th>WINNER</th><th>PRIZE</th></tr></thead><tbody>{games.map((game) => <tr key={game.id}><td>{game.title}</td><td>{game.status === 'ready' ? 'Waiting for owner spin' : game.status}</td><td>{game.player_count}/{game.max_players}</td><td>{formatBirr(game.entry_birr)}</td><td>{game.winner_name || '—'}</td><td>{game.status === 'completed' ? formatBirr(game.prize_birr) : '—'}</td></tr>)}</tbody></table>{!games.length && <div className="admin-empty">No draws created yet.</div>}</div></section>;
}

function OwnerReviewPage({ adminData, busy, onReview, onProof }) {
  const topups = adminData?.topups || [];
  const withdrawals = adminData?.withdrawals || [];
  const pendingTopups = topups.filter((item) => item.status === 'pending');
  const pendingWithdrawals = withdrawals.filter((item) => item.status === 'pending');
  return <><PageIntro eyebrow="OWNER APPROVALS" title="Payment review" description="Review every pending top-up and withdrawal request." /><div className="admin-columns owner-review-columns">
    <section className="admin-card review-card"><div className="panel-heading"><div><span className="eyebrow">TOP UPS</span><h3>{pendingTopups.length} pending</h3></div></div><div className="review-list">{pendingTopups.map((item) => <div className="review-item" key={`topup-${item.id}`}><span className="review-type topup-review"><ArrowDownLeft size={16} /></span><div className="review-main"><strong>{item.first_name} <small>· top up</small></strong><span>#{item.id} · {item.phone || `TG ${item.telegram_id}`}</span><button onClick={() => onProof(item.id)}>View payment proof <ArrowRight size={13} /></button></div><div className="review-action"><strong>{formatBirr(item.amount)}</strong><div><button className="approve-button" disabled={busy} title="Approve top up" onClick={() => onReview('topups', item.id, 'approve')}><Check size={15} /></button><button className="decline-button" disabled={busy} title="Decline top up" onClick={() => onReview('topups', item.id, 'reject')}><X size={15} /></button></div></div></div>)}{!pendingTopups.length && <div className="admin-empty">No top-ups need review.</div>}</div></section>
    <section className="admin-card review-card"><div className="panel-heading"><div><span className="eyebrow">WITHDRAWALS</span><h3>{pendingWithdrawals.length} pending</h3></div></div><div className="review-list">{pendingWithdrawals.map((item) => <div className="review-item" key={`withdrawal-${item.id}`}><span className="review-type withdrawal-review"><ArrowUpRight size={16} /></span><div className="review-main"><strong>{item.first_name} <small>· withdrawal</small></strong><span>{item.method} · {item.account}</span><span>Requested {new Date(`${item.created_at}Z`).toLocaleString()}</span></div><div className="review-action"><strong>{formatBirr(item.amount)}</strong><div><button className="approve-button" disabled={busy} title="Mark paid" onClick={() => onReview('withdrawals', item.id, 'approve')}><Check size={15} /></button><button className="decline-button" disabled={busy} title="Decline and refund" onClick={() => onReview('withdrawals', item.id, 'reject')}><X size={15} /></button></div></div></div>)}{!pendingWithdrawals.length && <div className="admin-empty">No withdrawals need review.</div>}</div></section>
  </div></>;
}

function OwnerMembersPage({ users }) {
  return <><PageIntro eyebrow="OWNER DIRECTORY" title="Members" description="All registered players, wallet balances, draw activity and Telegram contacts." /><section className="admin-card users-card"><div className="panel-heading"><div><span className="eyebrow">MEMBER RECORDS</span><h3>Players</h3></div><span className="review-count">{users.length} accounts</span></div><div className="table-scroll"><table><thead><tr><th>PLAYER</th><th>TELEGRAM</th><th>CONTACT</th><th>WALLET</th><th>ENTRIES</th><th>WINS</th></tr></thead><tbody>{users.map((player) => <tr key={player.id}><td><span className="table-avatar">{initials(player.first_name)}</span>{player.first_name}</td><td>@{player.username || player.telegram_id}</td><td>{player.phone || 'Not connected'}</td><td>{formatBirr(player.balance)}</td><td>{player.games_played}</td><td>{player.wins}</td></tr>)}</tbody></table>{!users.length && <div className="admin-empty">No players registered yet.</div>}</div></section></>;
}

function OwnerPartnersSection({ partners, username, setUsername, permission, setPermission, busy, onCreate, onRemove }) {
  return <section className="owner-partners-section">
    <div className="panel-heading"><div><span className="eyebrow">OWNER TOOLS</span><h3>Partner access</h3></div><span className="review-count">{partners.length} active</span></div>
    <div className="partner-layout">
      <section className="admin-card partner-create-card">
        <div className="panel-heading"><div><span className="eyebrow">ONE ROLE PER PERSON</span><h3>Grant partner access</h3></div><span className="owner-only"><LockKeyhole size={13} /> OWNER</span></div>
        <p className="partner-note">The person must open AB Prize once before you can find their Telegram username.</p>
        <form className="field-form" onSubmit={onCreate}>
          <label>Telegram username<span className="partner-username-input"><i>@</i><input required autoComplete="off" maxLength="33" placeholder="username" value={username} onChange={(event) => setUsername(event.target.value)} /></span></label>
          <label>Single permission<select value={permission} onChange={(event) => setPermission(event.target.value)}><option value="topups">Approve or decline top-ups</option><option value="withdrawals">Handle withdrawals</option></select></label>
          <button className="button button-primary full-button" disabled={busy}><Users size={16} /> Save partner access</button>
        </form>
      </section>
      <section className="admin-card partner-list-card">
        <div className="panel-heading"><div><span className="eyebrow">CURRENT ACCESS</span><h3>Assigned partners</h3></div><span className="review-count">{partners.length} active</span></div>
        {partners.length ? <div className="partner-list">{partners.map((partner) => <div className="partner-row" key={partner.user_id}><span className="table-avatar">{initials(partner.first_name)}</span><div className="partner-identity"><strong>{partner.first_name}</strong><span>@{partner.username || partner.telegram_id}</span></div><span className={`partner-permission ${partner.permission}`}>{partner.permission === 'topups' ? 'Top-ups' : 'Withdrawals'}</span><button className="button button-soft partner-remove" disabled={busy} onClick={() => onRemove(partner.user_id)}>Remove</button></div>)}</div> : <div className="admin-empty"><Users size={18} /><span>No partners have access yet.</span></div>}
      </section>
    </div>
  </section>;
}

function PartnerDesk({ partnerData, busy, onReview, onProof }) {
  const isTopups = partnerData.permission === 'topups';
  const items = isTopups ? partnerData.topups || [] : partnerData.withdrawals || [];
  return <>
    <PageIntro eyebrow="ASSIGNED REVIEW QUEUE" title={isTopups ? 'Top-up desk' : 'Withdrawal desk'} description={isTopups ? 'Check the payment screenshot and reference, then approve or decline each pending top-up.' : 'Send the requested Telebirr payment to the player, then mark it sent. Declining returns the amount to their wallet.'} action={<span className={`partner-permission ${partnerData.permission}`}>{isTopups ? 'TOP-UPS ONLY' : 'WITHDRAWALS ONLY'}</span>} />
    <section className="admin-card partner-queue-card"><div className="panel-heading"><div><span className="eyebrow">PENDING REQUESTS</span><h3>{items.length} to review</h3></div><span className="review-count">Your assigned queue</span></div>
      {items.length ? <div className="partner-queue">{items.map((item) => <article className="partner-task" key={item.id}><span className={`review-type ${isTopups ? 'topup-review' : 'withdrawal-review'}`}>{isTopups ? <ArrowDownLeft size={17} /> : <ArrowUpRight size={17} />}</span><div className="partner-task-main"><strong>{item.first_name} <small>· {isTopups ? 'top-up request' : 'withdrawal request'}</small></strong><span>{isTopups ? `Telebirr · ${item.phone || 'No phone on file'} · Ref ${item.reference || 'not provided'}` : `${item.method} · ${item.account}`}</span><span>Submitted {new Date(`${item.created_at}Z`).toLocaleString()}</span>{isTopups && <button className="partner-proof-link" onClick={() => onProof(item.id)}>View payment proof <ArrowRight size={13} /></button>}</div><div className="partner-task-actions"><strong>{formatBirr(item.amount)}</strong><div><button className="approve-button" disabled={busy} title={isTopups ? 'Approve top-up' : 'Mark sent'} onClick={() => onReview(isTopups ? 'topups' : 'withdrawals', item.id, 'approve')}><Check size={15} /></button><button className="decline-button" disabled={busy} title={isTopups ? 'Decline top-up' : 'Reject and refund'} onClick={() => onReview(isTopups ? 'topups' : 'withdrawals', item.id, 'reject')}><X size={15} /></button></div><small>{isTopups ? 'Approve' : 'Mark sent'} / {isTopups ? 'decline' : 'reject'}</small></div></article>)}</div> : <div className="admin-empty"><CheckCircle2 size={19} /><span>All caught up. New requests will appear here.</span></div>}
    </section>
  </>;
}

function AdminFinanceHistory({ finance, onLoadMore, loading }) {
  const summary = finance?.summary || {};
  const events = finance?.events || [];
  const amount = (value) => `${Number(value) < 0 ? '−' : '+'}${formatBirr(Math.abs(Number(value || 0)))}`;
  return <section className="admin-card finance-history-card">
    <div className="panel-heading"><div><span className="eyebrow">OWNER FINANCIAL RECORD</span><h3>All money history</h3></div><span className="review-count">{finance?.total || 0} records</span></div>
    <div className="finance-summary-grid">
      <div><small>GROSS SERVICE FEES</small><strong>{formatBirr(summary.grossServiceFees)}</strong></div>
      <div><small>REFERRAL COMMISSIONS</small><strong className="finance-outflow">{formatBirr(summary.referralCommissions)}</strong></div>
      <div><small>NET SERVICE FEES</small><strong className="finance-net">{formatBirr(summary.netServiceFees)}</strong></div>
      <div><small>APPROVED TOP UPS</small><strong>{formatBirr(summary.approvedTopups)}</strong></div>
      <div><small>PAID WITHDRAWALS</small><strong>{formatBirr(summary.paidWithdrawals)}</strong></div>
    </div>
    <div className="finance-source-list">{(summary.feeSources || []).map((source) => <div key={source.source}><span>{source.source}</span><strong>{formatBirr(source.amount)}</strong></div>)}</div>
    <div className="table-scroll finance-table-scroll"><table className="finance-table"><thead><tr><th>DATE</th><th>PLAYER / SOURCE</th><th>TYPE AND DETAILS</th><th>STATUS</th><th>AMOUNT</th></tr></thead><tbody>{events.map((event) => <tr key={event.event_key}><td>{event.created_at ? new Date(`${event.created_at}Z`).toLocaleString() : '—'}</td><td>{event.player || 'AB Prize'}</td><td><strong>{event.category}</strong><small>{event.details || '—'}</small></td><td><span className={`finance-status ${String(event.status).toLowerCase()}`}>{event.status}</span></td><td className={Number(event.amount) < 0 ? 'finance-outflow' : 'finance-inflow'}>{amount(event.amount)}</td></tr>)}</tbody></table>{!events.length && <div className="admin-empty">Financial activity will appear here.</div>}</div>
    {finance?.hasMore && <button className="button button-soft finance-load-more" disabled={loading} onClick={onLoadMore}>{loading ? <><RefreshCw size={14} className="spin-icon" /> Loading history…</> : <>Load older records <ArrowDownLeft size={14} /></>}</button>}
  </section>;
}

function OwnerReadyDraws({ games, drawingGameId, onDraw }) {
  const ready = games.filter((game) => game.status === 'ready');
  return <section className="admin-card owner-ready-draws"><div className="panel-heading"><div><span className="eyebrow">OWNER SPIN REQUIRED</span><h3>Full draws waiting</h3></div><span className="review-count">{ready.length} ready</span></div>
    {ready.length ? <div className="ready-draw-list">{ready.map((game) => <article className="ready-draw-row" key={game.id}><span className="ready-draw-icon"><Ticket size={18} /></span><div className="ready-draw-info"><strong>{game.title}</strong><span>{game.player_count}/{game.max_players} entries · {formatBirr(game.entry_birr)} each · {game.fee_percent}% service fee</span><small>Winner receives {formatBirr(game.prize_birr || Math.floor(game.entry_birr * game.max_players * (100 - game.fee_percent) / 100))}</small></div><button className="button button-primary ready-spin-button" disabled={drawingGameId !== null} onClick={() => onDraw(game)}>{drawingGameId === game.id ? <><RefreshCw size={15} className="spin-icon" /> Spinning…</> : <><RefreshCw size={15} /> Spin to select winner</>}</button></article>)}</div> : <div className="admin-empty"><Clock3 size={18} /><span>A full draw will wait here for your spin. A fresh round opens after each winner is selected.</span></div>}
  </section>;
}

function DrawResultOverlay({ draw, onClose }) {
  const canvasRef = useRef(null);
  const participants = draw.participants || [];
  const count = participants.length;
  const sliceAngle = 360 / Math.max(count, 1);
  const targetRotation = 360 * 7 - (Number(draw.winnerIndex || 0) + 0.5) * sliceAngle;
  const [rotation, setRotation] = useState(0);
  const [finished, setFinished] = useState(false);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !count) return;
    const size = 720;
    const center = size / 2;
    const radius = center - 8;
    const ctx = canvas.getContext('2d');
    canvas.width = size;
    canvas.height = size;
    ctx.clearRect(0, 0, size, size);
    const colors = ['#10d928', '#20d9c7', '#11a5fa', '#1970ed', '#d832ec', '#ff6b00', '#27e3b9', '#147cf4'];
    const startAt = -Math.PI / 2;
    const step = Math.PI * 2 / count;
    const fontSize = Math.max(4, Math.min(15, 460 / count));
    participants.forEach((person, index) => {
      const start = startAt + index * step;
      const end = start + step;
      ctx.beginPath();
      ctx.moveTo(center, center);
      ctx.arc(center, center, radius, start, end);
      ctx.closePath();
      ctx.fillStyle = colors[index % colors.length];
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.9)';
      ctx.lineWidth = count > 160 ? 0.35 : 1.5;
      ctx.stroke();
      const middle = start + step / 2;
      const labelRadius = radius * 0.70;
      const x = center + Math.cos(middle) * labelRadius;
      const y = center + Math.sin(middle) * labelRadius;
      let textAngle = middle + Math.PI / 2;
      if (textAngle > Math.PI / 2 && textAngle < Math.PI * 1.5) textAngle += Math.PI;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(textAngle);
      ctx.fillStyle = '#fff';
      ctx.font = `700 ${fontSize}px Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0,0,0,.45)';
      ctx.shadowBlur = 2;
      ctx.fillText(String(person.name || 'Player').slice(0, 22), 0, 0, Math.max(18, radius * 0.5));
      ctx.restore();
    });
    ctx.beginPath();
    ctx.arc(center, center, radius, 0, Math.PI * 2);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 5;
    ctx.stroke();
  }, [participants, count]);
  useEffect(() => {
    setRotation(0);
    setFinished(false);
    const frame = window.requestAnimationFrame(() => setRotation(targetRotation));
    const timer = window.setTimeout(() => setFinished(true), 6500);
    return () => { window.cancelAnimationFrame(frame); window.clearTimeout(timer); };
  }, [targetRotation]);
  return <div className="draw-wheel-backdrop"><section className="draw-wheel-dialog" role="dialog" aria-modal="true" aria-label="Prize draw result">
    <div className="draw-wheel-heading"><div><span className="eyebrow">OWNER DRAW · {draw.gameTitle}</span><h2>{finished ? 'Winner selected' : 'The name wheel is spinning'}</h2></div>{finished && <button className="quiet-icon" onClick={onClose} aria-label="Close winner result"><X size={20} /></button>}</div>
    <div className="draw-wheel-stage"><div className="draw-wheel-pointer" /><div className="draw-wheel-rotor" style={{ transform: `rotate(${rotation}deg)` }}><canvas ref={canvasRef} aria-label={`Spin wheel with ${count} player names`} /></div><div className={`draw-wheel-hub ${finished ? 'winner' : ''}`}>{finished ? <><Trophy size={22} /><strong>{draw.winnerName}</strong></> : <strong>SPIN</strong>}</div></div>
    <div className="draw-wheel-result">{finished ? <><span>{draw.winnerName} wins</span><strong>{formatBirr(draw.prizeBirr)}</strong><small>Service fee · {formatBirr(draw.serviceFeeBirr)} · Next round is ready</small></> : <><span>{count} eligible player names</span><strong>Drawing winner…</strong><small>All entries are included in the server-selected result.</small></>}</div>
    <div className="draw-wheel-players"><span>Names on this spin</span><div>{participants.map((person, index) => <small key={`${person.userId}-${index}`}>{person.name}</small>)}</div></div>
    {finished && <button className="button button-primary full-button" onClick={onClose}>Close · next round is open <ArrowRight size={15} /></button>}
  </section></div>;
}

function NavItem({ icon, label, active, badge, onClick }) { return <button className={`nav-item ${active ? 'active' : ''}`} onClick={onClick}>{icon}<span>{label}</span>{badge !== undefined && badge !== '' && <small>{badge}</small>}</button>; }
function PageIntro({ eyebrow, title, description, action }) { return <section className="page-intro"><div><span className="eyebrow">{eyebrow}</span><h2>{title}</h2><p>{description}</p></div>{action}</section>; }
function ActivityList({ items }) {
  if (!items?.length) return <div className="empty-activity"><div className="empty-icon"><RefreshCw size={18} /></div><strong>Nothing to show yet</strong><span>Your wallet activity will appear here.</span></div>;
  return <div className="activity-list">{items.map((item) => { const plus = item.amount > 0; const kind = item.kind; const icon = kind === 'entry' ? <Ticket size={16} /> : kind === 'prize' ? <Trophy size={16} /> : kind === 'referral_reward' ? <Gift size={16} /> : kind.startsWith('withdrawal') ? <ArrowUpRight size={16} /> : <ArrowDownLeft size={16} />; return <div className="activity-row" key={item.id}><span className={`activity-icon ${kind}`}>{icon}</span><div className="activity-detail"><strong>{item.description}</strong><span>{new Date(`${item.created_at}Z`).toLocaleString()}</span></div><span className={`activity-amount ${plus ? 'positive' : ''}`}>{kind === 'withdrawal_paid' ? 'SENT' : kind === 'topup_pending' ? 'IN REVIEW' : `${plus ? '+' : ''}${formatBirr(item.amount)}`}</span><span className={`activity-state ${kind}`}>{kind === 'withdrawal_pending' || kind === 'topup_pending' ? 'PENDING' : kind === 'withdrawal_paid' ? 'PAID' : kind === 'withdrawal_refund' ? 'RETURNED' : kind === 'referral_reward' ? 'REWARD' : 'COMPLETE'}</span></div>; })}</div>;
}
function HowStep({ number, title, text }) { return <div className="how-step"><span>{number}</span><div><strong>{title}</strong><p>{text}</p></div></div>; }

createRoot(document.getElementById('root')).render(<App />);
