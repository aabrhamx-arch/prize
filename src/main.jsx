import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUpRight, BadgeCheck, Banknote, Bell, Check, CheckCircle2, Eye, EyeOff,
  ChevronRight, CircleHelp, Clock3, Copy, Crown, Gift, Headphones, Info, LayoutDashboard, Link2, LockKeyhole,
  Menu, Plus, RefreshCw, Send, Settings2, ShieldCheck, Sparkles, Ticket, Trophy, Users, Wallet, X, Zap,
} from 'lucide-react';
import './style.css';

const tg = window.Telegram?.WebApp;
tg?.ready?.();
tg?.expand?.();
const formatter = new Intl.NumberFormat('en-US');
const formatBirr = (value) => `Br ${formatter.format(Number(value || 0))}`;
const formatCredits = (value) => `${formatter.format(Number(value || 0))} credits`;
const initials = (name = 'Player') => name.split(' ').slice(0, 2).map((part) => part[0]).join('').toUpperCase();

function App() {
  const [config, setConfig] = useState(null);
  const [devUser, setDevUser] = useState(localStorage.getItem('ab-demo-user-id') || '123456789');
  const [page, setPage] = useState('home');
  const [filter, setFilter] = useState('All draws');
  const [data, setData] = useState({ profile: null, games: [], activity: [], isAdmin: false });
  const [referral, setReferral] = useState(null);
  const [adminData, setAdminData] = useState(null);
  const [partnerData, setPartnerData] = useState(null);
  const [arcadeData, setArcadeData] = useState(null);
  const [partnerUsername, setPartnerUsername] = useState('');
  const [partnerPermission, setPartnerPermission] = useState('topups');
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState('');
  const [toastType, setToastType] = useState('success');
  const showToast = (message, type = 'success') => { setToastType(type); setToast(message); };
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

  useEffect(() => {
    fetch('/api/config').then((r) => r.json()).then((cfg) => {
      setConfig(cfg);
      if (cfg.demoOwnerId && !localStorage.getItem('ab-demo-user-id')) setDevUser(cfg.demoOwnerId);
    }).catch(() => showToast('Could not connect to the app server.', 'error'));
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
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), 3600); return () => clearTimeout(timer); }, [toast]);
  const profile = data.profile;
  const openGames = data.games.filter((game) => game.status === 'open');
  const games = useMemo(() => filter === 'All draws' ? data.games : filter === 'Open now' ? data.games.filter((game) => game.status === 'open') : data.games.filter((game) => game.status === 'completed'), [data.games, filter]);
  const getReferral = async () => { try { setReferral(await api('/api/referral')); setPage('invite'); } catch (error) { showToast(error.message, 'error'); } };
  const joinGame = async (game) => {
    setBusy(true);
    try { const result = await api(`/api/games/${game.id}/join`, { method: 'POST', body: '{}' }); setData((current) => ({ ...current, ...result })); showToast(result.completed ? 'Draw complete! Check the winner below.' : `You’re in! ${game.title} spot secured.`); }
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
    try { const result = await api('/api/withdrawals', { method: 'POST', body: JSON.stringify({ amount: Number(withdrawAmount) }) }); setData((current) => ({ ...current, ...result })); showToast('Withdrawal requested. It will be reviewed within 5 hours.'); setModal(''); setWithdrawAmount(''); }
    catch (error) { showToast(error.message, 'error'); } finally { setBusy(false); }
  };
  const savePayout = async (event) => {
    event.preventDefault(); setBusy(true);
    try { const result = await api('/api/settings/payment-method', { method: 'POST', body: JSON.stringify({ method: 'Telebirr', account: payoutAccount }) }); setData((current) => ({ ...current, profile: result.profile })); showToast('Telebirr payout method saved.'); setModal(''); }
    catch (error) { showToast(error.message, 'error'); } finally { setBusy(false); }
  };
  const adminReview = async (type, id, decision) => {
    setBusy(true);
    try { const result = await api(`/api/admin/${type}/${id}/review`, { method: 'POST', body: JSON.stringify({ decision }) }); if (data.isPartner) setPartnerData(await api('/api/partner')); else setAdminData(await api('/api/admin')); showToast(result.warning || (decision === 'approve' ? 'Request approved.' : 'Request declined.'), result.warning ? 'error' : 'success'); }
    catch (error) { showToast(error.message, 'error'); } finally { setBusy(false); }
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
  const botLink = config?.botUsername ? `https://t.me/${config.botUsername}?start=contact` : '';
  const sectionTitle = { home: 'Your next moment', games: 'Draws', arcade: 'Arcade', wallet: 'Your wallet', history: 'Activity', invite: 'Bring your people', settings: 'Settings', admin: 'Owner studio', partners: 'Partners', partner: 'Partner desk' }[page];

  const renderGameCard = (game, featured = false) => {
    const progress = Math.min(100, game.player_count / game.max_players * 100);
    const ticketEstimate = Math.floor(game.entry_birr * game.max_players * (100 - game.fee_percent) / 100);
    return <article className={`game-card ${featured ? 'featured-game' : ''} ${game.status === 'completed' ? 'finished-game' : ''}`} key={game.id}>
      <div className="game-card-top"><div className={`game-glyph ${game.status === 'completed' ? 'muted-glyph' : ''}`}><Ticket size={19} /></div><span className={`state-pill ${game.status === 'open' ? 'state-open' : 'state-done'}`}><i />{game.status === 'open' ? 'OPEN DRAW' : 'DRAW COMPLETE'}</span><button className="quiet-icon" aria-label="Draw details" onClick={() => setModal(`game-${game.id}`)}><Info size={17} /></button></div>
      <h3>{game.title}</h3><p className="game-description">{game.description || 'One entry. One winner. Your moment starts here.'}</p>
      <div className="prize-row"><div><span className="eyebrow">WINNER TAKES</span><strong>{formatBirr(ticketEstimate)}</strong></div><span className="pool-chip"><Sparkles size={13} /> {game.fee_percent}% pool fee</span></div>
      <div className="progress-meta"><span><Users size={14} /> {game.player_count} / {game.max_players} joined</span><span>{Math.round(progress)}%</span></div><div className="progress-track"><span style={{ width: `${progress}%` }} /></div>
      <div className="game-card-bottom"><div className="entry-price"><span>Entry</span><strong>{formatBirr(game.entry_birr)}</strong></div>{game.status === 'open' ? <button className={`button ${game.joined ? 'button-joined' : 'button-primary'} button-small`} onClick={() => !game.joined && joinGame(game)} disabled={busy || game.joined}>{game.joined ? <><Check size={15} /> Joined</> : <>Join draw <ArrowRight size={15} /></>}</button> : <span className="winner-line"><Crown size={14} /> {game.winner_name || 'Winner'} · {formatBirr(game.prize_birr)}</span>}</div>
    </article>;
  };

  return <div className="app-shell">
    <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
      <div className="brand"><div className="brand-mark"><span>AB</span><i /></div><div><strong>AB<span>PRIZE</span></strong><small>YOUR MOMENT STARTS HERE</small></div><button className="close-nav quiet-icon" onClick={() => setMobileNav(false)}><X size={18} /></button></div>
      {!isStaff && <>
        <div className="nav-label">YOUR SPACE</div>
        <nav className="main-nav">
          <NavItem icon={<LayoutDashboard size={18} />} label="Overview" active={page === 'home'} onClick={() => { setPage('home'); setMobileNav(false); }} />
          <NavItem icon={<Ticket size={18} />} label="Open draws" badge={openGames.length} active={page === 'games'} onClick={() => { setPage('games'); setMobileNav(false); }} />
          <NavItem icon={<Zap size={18} />} label="Arcade" active={page === 'arcade'} onClick={openArcade} />
          <NavItem icon={<Wallet size={18} />} label="My wallet" active={page === 'wallet'} onClick={() => { setPage('wallet'); setMobileNav(false); }} />
          <NavItem icon={<RefreshCw size={17} />} label="Activity" active={page === 'history'} onClick={() => { setPage('history'); setMobileNav(false); }} />
        </nav>
        <div className="sidebar-divider" /><div className="nav-label">GROW TOGETHER</div>
        <nav className="main-nav"><NavItem icon={<Gift size={18} />} label="Invite friends" active={page === 'invite'} onClick={() => { getReferral(); setMobileNav(false); }} /><NavItem icon={<Settings2 size={18} />} label="Settings" active={page === 'settings'} onClick={() => { setPage('settings'); setMobileNav(false); }} /></nav>
      </>}
      {data.isAdmin && <><div className="sidebar-divider" /><div className="nav-label">OWNER</div><nav className="main-nav"><NavItem icon={<ShieldCheck size={18} />} label="Owner studio" active={page === 'admin'} onClick={() => { setPage('admin'); setMobileNav(false); api('/api/admin').then(setAdminData).catch((e) => showToast(e.message, 'error')); }} badge={adminData ? (adminData.stats.pendingTopups + adminData.stats.pendingWithdrawals || '') : ''} /><NavItem icon={<Users size={18} />} label="Partners" active={page === 'partners'} onClick={() => { setPage('partners'); setMobileNav(false); api('/api/admin').then(setAdminData).catch((e) => showToast(e.message, 'error')); }} /></nav></>}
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
        <div className="topbar-actions">
          {config?.devMode && <div className="demo-toggle"><span>PREVIEW</span><button className={devUser === (config.demoOwnerId || '123456789') ? 'selected' : ''} onClick={() => { const id = config.demoOwnerId || '123456789'; setDevUser(id); localStorage.setItem('ab-demo-user-id', id); setPage('home'); }}>Owner</button><button className={devUser !== (config.demoOwnerId || '123456789') ? 'selected' : ''} onClick={() => { const id = config.demoOwnerId === '234567890' ? '345678901' : '234567890'; setDevUser(id); localStorage.setItem('ab-demo-user-id', id); setPage('home'); }}>Player</button></div>}
          {!isStaff && <><div className="header-balance"><span className="header-balance-icon"><Wallet size={15} /></span><div className="header-balance-value"><small>WALLET BALANCE</small><strong>{balanceVisible ? formatBirr(profile?.balance) : '••••••'}</strong></div><button className="quiet-icon balance-visibility" title={balanceVisible ? 'Hide balance' : 'Show balance'} aria-label={balanceVisible ? 'Hide balance' : 'Show balance'} onClick={() => setBalanceVisible((visible) => !visible)}>{balanceVisible ? <Eye size={15} /> : <EyeOff size={15} />}</button></div><button className="header-add-funds" title="Add funds" aria-label="Add funds to wallet" onClick={() => { setAmount(''); setModal('topup'); }}><Plus size={15} /><span>Add funds</span></button></>}
          <button className="icon-button notification" title="Notifications" onClick={() => showToast('You’re all caught up.')}><Bell size={17} /><i /></button>
          {isStaff ? <div className="user-menu staff-user"><span className="avatar">{initials(profile?.first_name)}</span><span className="user-menu-name"><strong>{profile?.first_name || 'Loading…'}</strong><small>{data.isAdmin ? 'Owner account' : 'Partner account'}</small></span></div> : <button className="user-menu" onClick={() => setPage('settings')}><span className="avatar">{initials(profile?.first_name)}</span><span className="user-menu-name"><strong>{profile?.first_name || 'Loading…'}</strong><small>Prize player</small></span><ChevronRight size={15} /></button>}
        </div>
      </header>
      <div className="content-wrap">
        {loading && !profile ? <div className="loading-panel"><div className="loader-orbit"><Sparkles size={22} /></div><span>Loading your prize space…</span></div> : <>
        {page === 'home' && <>
          <section className="hero-card"><div className="hero-grid" /><div className="hero-copy"><div className="hero-overline"><span className="live-dot" /> MADE FOR YOUR MOMENT</div><h2>Small chance.<br /><em>Big feeling.</em></h2><p>Find a draw that feels right, make your entry, and let the moment find you.</p><button className="button button-lime" onClick={() => setPage('games')}>Explore open draws <ArrowRight size={16} /></button><div className="hero-footnote"><LockKeyhole size={13} /> Each draw closes when all spots are filled</div></div><div className="hero-object" aria-hidden="true"><div className="orbit orbit-one" /><div className="orbit orbit-two" /><div className="floating-token"><div className="token-face"><span>AB</span><small>PRIZE</small></div></div><div className="spark spark-one">✦</div><div className="spark spark-two">✳</div><div className="spark spark-three">·</div><div className="shadow-disc" /></div><div className="hero-index"><span>01</span><i /></div></section>
          <section className="stat-strip"><div className="stat-item"><span className="stat-icon lime"><Wallet size={16} /></span><div><small>AVAILABLE BALANCE</small><strong>{formatBirr(profile?.balance)}</strong></div><button title="Open wallet" onClick={() => setPage('wallet')}><ArrowUpRight size={16} /></button></div><div className="stat-separator" /><div className="stat-item"><span className="stat-icon violet"><Trophy size={16} /></span><div><small>YOUR WINS</small><strong>{profile?.wins || 0} <i>prizes</i></strong></div></div><div className="stat-separator" /><div className="stat-item"><span className="stat-icon blue"><Ticket size={16} /></span><div><small>ENTRIES MADE</small><strong>{profile?.games_played || 0} <i>draws</i></strong></div></div><button className="strip-link" onClick={() => setPage('history')}>View activity <ArrowRight size={14} /></button></section>
          <div className="section-heading"><div><span className="eyebrow">YOUR NEXT MOMENT</span><h2>Draws worth a look <span className="heading-count">{openGames.length}</span></h2></div><button className="text-button" onClick={() => setPage('games')}>All draws <ArrowRight size={15} /></button></div>
          {openGames.length ? <div className="game-grid">{openGames.slice(0, 2).map((game, i) => renderGameCard(game, i === 0))}</div> : <div className="empty-card"><div className="empty-icon"><Ticket size={20} /></div><div><strong>No open draws right now</strong><span>Check back soon for your next chance.</span></div>{data.isAdmin && <button className="button button-primary button-small" onClick={() => setPage('admin')}>Create a draw <Plus size={15} /></button>}</div>}
          <section className="bottom-grid"><div className="welcome-card"><div className="welcome-icon"><Zap size={17} /></div><div className="welcome-copy"><span className="eyebrow">GOOD TO KNOW</span><strong>Every draw is one-and-done.</strong><p>When every spot is taken, one player is picked. The winner receives 80% of the pool.</p></div><button onClick={() => setModal('how')} aria-label="How it works"><ArrowRight size={16} /></button></div><section className="invite-mini"><div className="invite-mini-art"><span>✦</span><div className="mini-token">AB</div></div><div><span className="eyebrow">BETTER WITH FRIENDS</span><strong>Bring your people.</strong><button onClick={getReferral}>Share an invite <ArrowRight size={14} /></button></div></section></section>
        </>}

        {page === 'games' && <><PageIntro eyebrow="THE LINEUP" title="Pick a draw" description="Every entry goes into one shared pool. One player takes home 80% when all places are filled." action={<button className="button button-primary" onClick={() => loadData(true)}><RefreshCw size={15} /> Refresh</button>} /><div className="filter-row">{['All draws', 'Open now', 'Completed'].map((item) => <button className={`filter-chip ${filter === item ? 'active' : ''}`} onClick={() => setFilter(item)} key={item}>{item}{item === 'Open now' && <span>{openGames.length}</span>}</button>)}</div>{games.length ? <div className="game-grid game-grid-wide">{games.map((game, i) => renderGameCard(game, i === 0))}</div> : <div className="empty-card"><div className="empty-icon"><Ticket size={20} /></div><div><strong>No draws in this view</strong><span>Try a different filter or check back later.</span></div></div>}</>}

        {page === 'arcade' && <ArcadePage arcadeData={arcadeData} busy={busy} onPlay={playArcade} onRefill={refillArcade} />}

        {page === 'wallet' && <><PageIntro eyebrow="MONEY MOVES" title="Your wallet" description="Top up by Telebirr, keep an eye on your balance, and cash out when you’re ready." action={<button className="button button-primary" onClick={() => { setAmount(''); setModal('topup'); }}><Plus size={16} /> Top up</button>} /><div className="wallet-layout"><section className="balance-card"><div className="balance-card-orb" /><div className="balance-card-head"><span>AB PRIZE WALLET</span><span className="secure-label"><ShieldCheck size={14} /> SECURE</span></div><div className="balance-label">AVAILABLE BALANCE</div><div className="balance-number">{formatBirr(profile?.balance)}</div><div className="balance-card-bottom"><span>Owner: {profile?.first_name}</span><span>•••• {profile?.telegram_id?.slice(-4)}</span></div><div className="balance-actions"><button className="button button-lime" onClick={() => { setAmount(''); setModal('topup'); }}><ArrowDownLeft size={16} /> Add funds</button><button className="button button-outline" onClick={() => { setWithdrawAmount(''); setModal('withdraw'); }}><ArrowUpRight size={16} /> Withdraw</button></div></section><section className="wallet-info"><div className="info-panel-heading"><div><span className="eyebrow">YOUR PAYMENT SETUP</span><h3>Easy in. Easy out.</h3></div><span className="verified-icon"><BadgeCheck size={17} /></span></div><div className="payment-detail"><span className="payment-logo">T</span><div><small>TOP UP METHOD</small><strong>Telebirr <i>· Manual review</i></strong></div><button onClick={() => setModal('topup')}><ChevronRight size={16} /></button></div><div className="payment-detail"><span className="payment-logo payout">↗</span><div><small>WITHDRAW METHOD</small><strong>{profile?.payout_method || 'Add a payment method'}</strong>{profile?.payout_account && <small>{profile.payout_account}</small>}</div><button onClick={() => { setPayoutAccount(profile?.payout_account || ''); setModal('payout'); }}><ChevronRight size={16} /></button></div><div className="wallet-note"><Clock3 size={15} /><span>Withdraw requests are reviewed by our team within <strong>5 hours.</strong></span></div></section></div><section className="transactions-panel"><div className="panel-heading"><div><span className="eyebrow">RECENT MOVES</span><h3>Wallet activity</h3></div><button className="text-button" onClick={() => setPage('history')}>Full history <ArrowRight size={14} /></button></div><ActivityList items={data.activity.slice(0, 5)} /></section></>}

        {page === 'history' && <><PageIntro eyebrow="YOUR TRACK RECORD" title="Activity" description="A clear view of your entries, top ups, wins and withdrawals." action={<button className="button button-soft" onClick={() => loadData(true)}><RefreshCw size={15} /> Refresh</button>} /><section className="transactions-panel history-panel"><ActivityList items={data.activity} /></section>{!data.activity.length && <div className="empty-card"><div className="empty-icon"><RefreshCw size={20} /></div><div><strong>Your story starts here</strong><span>Wallet activity will appear as you play.</span></div><button className="button button-primary button-small" onClick={() => setPage('games')}>Browse draws <ArrowRight size={14} /></button></div>}</>}

        {page === 'invite' && <><PageIntro eyebrow="GROW TOGETHER" title="Bring your people" description="Invite friends to AB Prize and earn a share when they join their first qualifying draw." /><section className="referral-card"><div className="referral-art"><div className="ref-orbit ref-orbit-one" /><div className="ref-orbit ref-orbit-two" /><div className="ref-prize-token">AB</div><span className="ref-spark s1">✦</span><span className="ref-spark s2">✳</span></div><div className="referral-copy"><span className="eyebrow">YOUR PERSONAL INVITE</span><h2>Good things travel.</h2><p>Earn {referral?.rewardPercent ?? config?.referralRewardPercent ?? 5}% of the first draw your friend enters with an entry of at least {formatBirr(referral?.minEntryBirr ?? config?.referralMinEntryBirr ?? 100)}. A {formatBirr(100)} entry earns you {formatBirr(5)} once per friend.</p><div className="referral-link-box"><Link2 size={16} /><span>{referral?.url || 'Setting up your Telegram link…'}</span><button onClick={copyReferral}><Copy size={15} /> Copy</button></div><div className="referral-stats"><div><strong>{referral?.referrals || 0}</strong><small>FRIENDS JOINED</small></div><div><strong>{referral?.qualified || 0}</strong><small>QUALIFIED</small></div><div><strong>{formatBirr(referral?.rewardedBirr || 0)}</strong><small>REWARDS EARNED</small></div></div></div></section>{!config?.botUsername && <p className="setup-inline"><Info size={15} /> Add your Telegram bot username to the server’s .env file to enable invite links.</p>}</>}

        {page === 'settings' && <><PageIntro eyebrow="YOUR ACCOUNT" title="Settings" description="Manage how you get paid and how your Telegram account connects to AB Prize." /><div className="settings-grid"><section className="settings-card"><div className="settings-card-head"><div className="settings-icon"><Users size={17} /></div><div><span className="eyebrow">TELEGRAM PROFILE</span><h3>Your contact</h3></div></div><div className="profile-preview"><span className="avatar avatar-large">{initials(profile?.first_name)}</span><div><strong>{profile?.first_name}</strong><span>@{profile?.username || `telegram_${profile?.telegram_id?.slice(-4)}`}</span></div><span className={`connected-pill ${profile?.phone ? 'connected' : ''}`}><i />{profile?.phone ? 'CONNECTED' : 'NOT CONNECTED'}</span></div><div className="settings-helper">{profile?.phone ? <><CheckCircle2 size={16} /> Phone number linked: {profile.phone}. Change it through the bot to keep it tied to your Telegram account.</> : <><Info size={16} /> Connect your own Telegram contact through the bot to enable money moves. Your number can’t be edited here.</>}</div><button className="button button-soft full-button" onClick={() => botLink ? window.open(botLink, '_blank') : setToast('Set BOT_USERNAME and WEBAPP_URL in .env to connect the Telegram bot.')} disabled={!botLink}>{profile?.phone ? 'Change contact in Telegram bot' : 'Connect Telegram contact'} <ArrowRight size={15} /></button></section><section className="settings-card"><div className="settings-card-head"><div className="settings-icon payout-icon"><Banknote size={17} /></div><div><span className="eyebrow">GET PAID</span><h3>Withdrawal method</h3></div></div><div className="payment-method-tile"><span className="payment-logo">T</span><div><strong>{profile?.payout_method || 'No method added'}</strong><span>{profile?.payout_account || 'Add your Telebirr number for withdrawals'}</span></div><button className="quiet-icon" onClick={() => { setPayoutAccount(profile?.payout_account || ''); setModal('payout'); }}><ArrowRight size={16} /></button></div><p className="settings-helper plain">Your payout method is used for every withdrawal request. The admin team sends funds manually after reviewing it.</p><button className="button button-soft full-button" onClick={() => { setPayoutAccount(profile?.payout_account || ''); setModal('payout'); }}>{profile?.payout_method ? 'Edit payment method' : 'Add payment method'} <ArrowRight size={15} /></button></section><section className="settings-card referral-settings"><div className="settings-card-head"><div className="settings-icon invite-icon"><Gift size={17} /></div><div><span className="eyebrow">SHARE AB PRIZE</span><h3>Your invite link</h3></div></div><p>Give your friends a direct path to the game.</p><button className="button button-soft full-button" onClick={getReferral}>Manage invite link <ArrowRight size={15} /></button></section></div></>}

        {page === 'admin' && data.isAdmin && <><PageIntro eyebrow="PRIVATE OWNER AREA" title="Owner studio" description="Your control room for running draws, reviewing money moves and keeping track of players." action={<button className="button button-soft" onClick={() => { api('/api/admin').then(setAdminData).catch((e) => setToast(e.message)); loadData(); }}><RefreshCw size={15} /> Refresh</button>} /><div className="admin-stats">{[['PLAYERS', adminData?.stats.users || 0, <Users size={16} />], ['OPEN DRAWS', adminData?.stats.activeGames || 0, <Ticket size={16} />], ['NET FEES', formatBirr(adminData?.stats.feeRevenue || 0), <Banknote size={16} />], ['TOP UPS TO REVIEW', adminData?.stats.pendingTopups || 0, <ArrowDownLeft size={16} />], ['WITHDRAWALS TO REVIEW', adminData?.stats.pendingWithdrawals || 0, <ArrowUpRight size={16} />]].map(([label, value, icon]) => <div className="admin-stat" key={label}><span className="stat-icon blue">{icon}</span><div><small>{label}</small><strong>{value}</strong></div></div>)}</div><div className="admin-columns"><section className="admin-card create-draw-card"><div className="panel-heading"><div><span className="eyebrow">MAKE A NEW MOMENT</span><h3>Create a draw</h3></div><span className="owner-only"><LockKeyhole size={13} /> OWNER</span></div><form className="field-form" onSubmit={createGame}><label>Draw name<input required maxLength="60" placeholder="e.g. Friday night draw" value={newGame.title} onChange={(e) => setNewGame({ ...newGame, title: e.target.value })} /></label><label>Short description<input maxLength="180" placeholder="A quick line for the game card" value={newGame.description} onChange={(e) => setNewGame({ ...newGame, description: e.target.value })} /></label><div className="field-two"><label>Entry amount <span className="input-with-prefix"><i>Br</i><input required type="number" min="1" value={newGame.entryBirr} onChange={(e) => setNewGame({ ...newGame, entryBirr: Number(e.target.value) })} /></span></label><label>Player spots<input required type="number" min="2" max="10000" value={newGame.maxPlayers} onChange={(e) => setNewGame({ ...newGame, maxPlayers: Number(e.target.value) })} /></label></div><label>Pool fee <span className="range-line"><input type="range" min="0" max="50" value={newGame.feePercent} onChange={(e) => setNewGame({ ...newGame, feePercent: Number(e.target.value) })} /><b>{newGame.feePercent}%</b></span><small className="field-hint">Winner receives {formatBirr(Math.floor(newGame.entryBirr * newGame.maxPlayers * (100 - newGame.feePercent) / 100))} if every spot fills.</small></label><button className="button button-primary full-button" disabled={busy}><Plus size={16} /> Publish draw</button></form></section><section className="admin-card review-card"><div className="panel-heading"><div><span className="eyebrow">NEEDS YOUR EYES</span><h3>Money to review</h3></div><span className="review-count">{(adminData?.stats.pendingTopups || 0) + (adminData?.stats.pendingWithdrawals || 0)} pending</span></div><div className="admin-tabs"><span>TOP UPS <b>{adminData?.stats.pendingTopups || 0}</b></span><span>WITHDRAWALS <b>{adminData?.stats.pendingWithdrawals || 0}</b></span></div><div className="review-list">{(adminData?.topups || []).filter((x) => x.status === 'pending').slice(0, 3).map((item) => <div className="review-item" key={`t${item.id}`}><span className="review-type topup-review"><ArrowDownLeft size={16} /></span><div className="review-main"><strong>{item.first_name} <small>· top up</small></strong><span>#{item.id} · {item.phone || `TG ${item.telegram_id}`}</span><button onClick={() => setModal(`proof-${item.id}`)}>View payment proof <ArrowRight size={13} /></button></div><div className="review-action"><strong>{formatBirr(item.amount)}</strong><div><button className="approve-button" title="Approve top up" onClick={() => adminReview('topups', item.id, 'approve')}><Check size={15} /></button><button className="decline-button" title="Decline top up" onClick={() => adminReview('topups', item.id, 'reject')}><X size={15} /></button></div></div></div>)}{(adminData?.withdrawals || []).filter((x) => x.status === 'pending').slice(0, 3).map((item) => <div className="review-item" key={`w${item.id}`}><span className="review-type withdrawal-review"><ArrowUpRight size={16} /></span><div className="review-main"><strong>{item.first_name} <small>· withdraw</small></strong><span>{item.method} · {item.account}</span><span>Requested {new Date(`${item.created_at}Z`).toLocaleString()}</span></div><div className="review-action"><strong>{formatBirr(item.amount)}</strong><div><button className="approve-button" title="Mark paid" onClick={() => adminReview('withdrawals', item.id, 'approve')}><Check size={15} /></button><button className="decline-button" title="Decline and refund" onClick={() => adminReview('withdrawals', item.id, 'reject')}><X size={15} /></button></div></div></div>)}{!adminData?.stats.pendingTopups && !adminData?.stats.pendingWithdrawals && <div className="admin-empty"><CheckCircle2 size={19} /><span>All caught up. New requests will appear here.</span></div>}</div></section></div><section className="admin-card users-card"><div className="panel-heading"><div><span className="eyebrow">THE COMMUNITY</span><h3>Players</h3></div><span className="review-count">{adminData?.users?.length || 0} accounts</span></div><div className="table-scroll"><table><thead><tr><th>PLAYER</th><th>TELEGRAM</th><th>CONTACT</th><th>WALLET</th><th>ENTRIES</th><th>WINS</th></tr></thead><tbody>{(adminData?.users || []).slice(0, 12).map((player) => <tr key={player.id}><td><span className="table-avatar">{initials(player.first_name)}</span>{player.first_name}</td><td>@{player.username || player.telegram_id}</td><td>{player.phone || 'Not connected'}</td><td>{formatBirr(player.balance)}</td><td>{player.games_played}</td><td>{player.wins}</td></tr>)}</tbody></table>{!adminData?.users?.length && <div className="admin-empty">No players registered yet.</div>}</div></section><section className="admin-card admin-games"><div className="panel-heading"><div><span className="eyebrow">ON THE BOARD</span><h3>Recent draws</h3></div></div><div className="admin-game-list">{(adminData?.games || []).slice(0, 5).map((game) => <div key={game.id}><span className={`tiny-game-status ${game.status}`} /><strong>{game.title}</strong><span>{game.player_count}/{game.max_players} places</span><b>{formatBirr(game.entry_birr)} entry</b><span>{game.status === 'open' ? 'Open' : `Won by ${game.winner_name || 'player'}`}</span></div>)}</div></section></>}
        {page === 'partners' && data.isAdmin && <PartnersPage partners={adminData?.partners || []} username={partnerUsername} setUsername={setPartnerUsername} permission={partnerPermission} setPermission={setPartnerPermission} busy={busy} onCreate={createPartner} onRemove={removePartner} />}
        {page === 'partner' && data.isPartner && partnerData && <PartnerDesk partnerData={partnerData} busy={busy} onReview={adminReview} onProof={(id) => setModal(`proof-${id}`)} />}
        </>}
      </div>
      <footer className="main-footer"><span>MADE FOR YOUR MOMENT <i>✦</i></span><div><span>Secure account</span><span>·</span><span>Clear play</span><span>·</span><button onClick={() => setModal('how')}>How it works</button></div></footer>
    </main>

    {modal && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setModal('')}><section className={`modal-card ${modal.startsWith('proof-') ? 'proof-modal' : ''}`}>
      <button className="modal-close quiet-icon" onClick={() => setModal('')}><X size={19} /></button>
      {modal === 'topup' && <><div className="modal-icon lime-icon"><ArrowDownLeft size={19} /></div><span className="eyebrow">ADD TO YOUR WALLET</span><h2>Top up with Telebirr</h2><p>Send Telebirr to our account, then attach your payment screenshot. The owner reviews it before your balance changes.</p><form className="field-form" onSubmit={submitTopup}><label>Amount in birr<input required type="number" min="10" max="1000000" placeholder="e.g. 500" value={amount} onChange={(e) => setAmount(e.target.value)} /></label><div className="receiver-box"><span>PAY TO {config?.receiverName?.toUpperCase()}</span><strong>{config?.receiverPhone || 'Set TELEBIRR_RECEIVER_PHONE'}</strong></div><label>Transaction reference<input required maxLength="100" placeholder="Telebirr receipt reference" value={reference} onChange={(e) => setReference(e.target.value)} /></label><label className="upload-label">Payment screenshot<input required type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setProof(e.target.files?.[0] || null)} /><span className="upload-box"><Plus size={17} />{proof ? proof.name : 'Choose a screenshot'}<small>JPG, PNG or WEBP · max 5 MB</small></span></label><button className="button button-primary full-button" disabled={busy}>{busy ? 'Sending…' : 'Submit for review'} <ArrowRight size={15} /></button></form></>}
      {modal === 'withdraw' && <><div className="modal-icon blue-icon"><ArrowUpRight size={19} /></div><span className="eyebrow">CASH OUT</span><h2>Withdraw your winnings</h2><p>Your request is queued for review. Once approved, the owner sends the money to your saved Telebirr account.</p><div className="withdraw-available"><span>AVAILABLE</span><strong>{formatBirr(profile?.balance)}</strong></div><form className="field-form" onSubmit={submitWithdrawal}><label>Amount in birr<input required type="number" min={config?.minWithdrawal || 20} max={profile?.balance || 0} placeholder={`Minimum ${config?.minWithdrawal || 20}`} value={withdrawAmount} onChange={(e) => setWithdrawAmount(e.target.value)} /></label><div className="modal-note"><Clock3 size={15} /> Reviews usually take up to 5 hours.</div><button className="button button-primary full-button" disabled={busy}>{busy ? 'Sending…' : 'Request withdrawal'} <ArrowRight size={15} /></button></form></>}
      {modal === 'payout' && <><div className="modal-icon blue-icon"><Banknote size={19} /></div><span className="eyebrow">PAYMENT SETTINGS</span><h2>Telebirr payout</h2><p>Save the Telebirr phone number where you want to receive withdrawals. Keep it current.</p><form className="field-form" onSubmit={savePayout}><label>Payment method<input value="Telebirr" disabled /></label><label>Telebirr mobile number<input required type="tel" autoComplete="tel" placeholder="+251 9… or 09…" value={payoutAccount} onChange={(e) => setPayoutAccount(e.target.value)} /></label><button className="button button-primary full-button" disabled={busy}>{busy ? 'Saving…' : 'Save payment method'} <Check size={15} /></button></form></>}
      {modal === 'how' && <><div className="modal-icon lime-icon"><Sparkles size={19} /></div><span className="eyebrow">HOW IT WORKS</span><h2>Simple, from entry to win.</h2><div className="how-steps"><HowStep number="01" title="Pick your draw" text="Choose an open draw and check the entry and available spots." /><HowStep number="02" title="Add your entry" text="The entry amount comes from your AB Prize wallet." /><HowStep number="03" title="One winner is picked" text="When all places are filled, the draw closes automatically. The winner gets the pool after the listed fee." /><HowStep number="04" title="Request your payout" text="Save your Telebirr account and request a withdrawal from your wallet." /></div><button className="button button-primary full-button" onClick={() => { setModal(''); setPage('games'); }}>Browse draws <ArrowRight size={15} /></button></>}
      {modal === 'help' && <><div className="modal-icon blue-icon"><Headphones size={19} /></div><span className="eyebrow">WE’RE HERE</span><h2>Need a hand?</h2><p>Questions about a payment or your account? Message the AB Prize Telegram bot and the owner can take a look.</p><button className="button button-primary full-button" onClick={() => botLink && window.open(botLink, '_blank')} disabled={!botLink}>Open Telegram bot <Send size={15} /></button></>}
      {modal.startsWith('game-') && (() => { const game = data.games.find((g) => `game-${g.id}` === modal); return game ? <><div className="modal-icon lime-icon"><Ticket size={19} /></div><span className="eyebrow">DRAW DETAILS</span><h2>{game.title}</h2><p>{game.description || 'One entry. One winner. Your moment starts here.'}</p><div className="detail-pairs"><span>Entry amount</span><strong>{formatBirr(game.entry_birr)}</strong><span>Places</span><strong>{game.max_players}</strong><span>Pool fee</span><strong>{game.fee_percent}%</strong><span>Winner receives</span><strong>{formatBirr(Math.floor(game.entry_birr * game.max_players * (100 - game.fee_percent) / 100))}</strong></div><button className="button button-primary full-button" disabled={game.status !== 'open' || game.joined || busy} onClick={() => { setModal(''); joinGame(game); }}>{game.joined ? 'You already joined' : game.status === 'open' ? 'Join this draw' : 'Draw complete'} <ArrowRight size={15} /></button></> : null; })()}
      {modal.startsWith('proof-') && (() => { const id = modal.replace('proof-', ''); const request = (adminData?.topups || partnerData?.topups || []).find((item) => String(item.id) === id); return <><span className="eyebrow">TOP UP #{id}</span><h2>Payment proof</h2><p>{request?.first_name} · {formatBirr(request?.amount)} · {request?.phone || (request?.telegram_id ? `Telegram ${request.telegram_id}` : '')}</p>{proofUrl ? <img className="proof-image" src={proofUrl} alt="Top up proof" /> : <div className="loading-panel proof-loading">Loading payment screenshot…</div>}<div className="proof-actions"><button className="button button-soft" onClick={() => setModal('')}>Close</button><button className="button button-danger" onClick={() => { setModal(''); adminReview('topups', id, 'reject'); }}>Decline</button><button className="button button-primary" onClick={() => { setModal(''); adminReview('topups', id, 'approve'); }}><Check size={15} /> Approve</button></div></>; })()}
    </section></div>}
    {toast && <div className={`toast ${toastType === 'error' ? 'toast-error' : ''}`} role={toastType === 'error' ? 'alert' : 'status'}><span>{toastType === 'error' ? <X size={16} /> : <CheckCircle2 size={16} />}</span>{toast}<button onClick={() => setToast('')} aria-label="Dismiss notification"><X size={15} /></button></div>}
  </div>;
}

function PartnersPage({ partners, username, setUsername, permission, setPermission, busy, onCreate, onRemove }) {
  return <>
    <PageIntro eyebrow="DELEGATED ACCESS" title="Partners" description="Give a registered Telegram account exactly one job: review top-ups or handle withdrawals." />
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
  </>;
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

const ARCADE_META = [
  { id: 'crash', name: 'Crash', category: 'Timing', description: 'Pick a cash-out target and see if the multiplier gets there.', icon: 'crash', color: 'lime' },
  { id: 'bingo75', name: 'Bingo 75', category: 'Number draw', description: 'Mark a classic 75-ball ticket and chase a line.', icon: 'bingo', color: 'blue' },
  { id: 'bingo90', name: 'Bingo 90', category: 'Number draw', description: 'A quick 90-ball ticket with three rows of numbers.', icon: 'bingo', color: 'violet' },
  { id: 'dice', name: 'Lucky Dice', category: 'Quick pick', description: 'Choose a face. One roll decides the round.', icon: 'dice', color: 'lime' },
  { id: 'roulette', name: 'Roulette', category: 'Quick pick', description: 'Call a color or a number on the 37-pocket wheel.', icon: 'roulette', color: 'blue' },
  { id: 'slots', name: 'Lucky Slots', category: 'Quick pick', description: 'Spin three reels and line up matching symbols.', icon: 'slots', color: 'violet' },
  { id: 'plinko', name: 'Plinko', category: 'Drop', description: 'Follow a token down the pegs into a prize slot.', icon: 'plinko', color: 'blue' },
  { id: 'mines', name: 'Mines', category: 'Pick a path', description: 'Choose your tiles, set the risk, and avoid the mines.', icon: 'mines', color: 'lime' },
];

function ArcadeGlyph({ game, large = false }) {
  const icon = game.icon === 'crash' ? <Zap size={large ? 27 : 20} />
    : game.icon === 'bingo' ? <Ticket size={large ? 27 : 20} />
      : game.icon === 'dice' ? <CircleHelp size={large ? 27 : 20} />
        : game.icon === 'roulette' ? <CircleHelp size={large ? 27 : 20} />
          : game.icon === 'slots' ? <Sparkles size={large ? 27 : 20} />
            : game.icon === 'plinko' ? <ArrowDownLeft size={large ? 27 : 20} />
              : <ShieldCheck size={large ? 27 : 20} />;
  return <span className={`arcade-glyph ${game.color || ''} ${large ? 'large' : ''}`}>{icon}</span>;
}

function ArcadePage({ arcadeData, busy, onPlay, onRefill }) {
  const [selectedGame, setSelectedGame] = useState(null);
  const [stake, setStake] = useState('25');
  const [options, setOptions] = useState({});
  const [safeCells, setSafeCells] = useState([]);
  const [round, setRound] = useState(null);
  if (!arcadeData) return <><PageIntro eyebrow="FREE PLAY" title="Arcade" description="Loading your games and demo credits…" /><div className="loading-panel">Preparing your arcade…</div></>;

  const balance = Number(arcadeData.balance || 0);
  const refillWait = Number(arcadeData.refillAvailableIn || 0);
  const refillLabel = arcadeData.refillAvailable ? 'Refill to 1,000' : balance < 1000 ? refillWait < 3600 ? `Refill in ${Math.max(1, Math.ceil(refillWait / 60))}m` : `Refill in ${Math.ceil(refillWait / 3600)}h` : 'Refill when low';
  const openGame = (game) => {
    setSelectedGame(game); setStake(String(Math.min(25, Math.max(balance, 5)))); setSafeCells([]); setRound(null);
    setOptions(game.id === 'crash' ? { target_x100: 200 }
      : game.id === 'dice' ? { target: 4 }
        : game.id === 'roulette' ? { guess: 'red' }
          : game.id === 'plinko' ? { rows: 8 }
            : game.id === 'mines' ? { mine_count: 3, pick_count: 2 }
              : {});
  };
  const startRound = async (event) => {
    event.preventDefault(); setRound(null);
    try {
      const finalOptions = selectedGame.id === 'mines' ? { ...options, safe_picks: safeCells } : options;
      setRound(await onPlay(selectedGame.id, Number(stake), finalOptions));
    } catch (_) { /* The app toast reports request errors. */ }
  };
  const catalog = (arcadeData.games || ARCADE_META).map((game) => ARCADE_META.find((item) => item.id === game.id) || game);
  const pickedCount = Number(options.pick_count || 2);

  return <>
    <PageIntro eyebrow="FREE-PLAY ARCADE" title="Pick a game" description="Eight quick games, styled for AB Prize. Arcade credits stay separate from your Birr wallet." action={<button className="button button-soft arcade-refill" disabled={busy || !arcadeData.refillAvailable} onClick={onRefill}><RefreshCw size={14} /> {refillLabel}</button>} />
    <section className="arcade-wallet-strip"><span className="arcade-wallet-orb"><Sparkles size={17} /></span><div><small>YOUR ARCADE BALANCE</small><strong>{formatCredits(balance)}</strong></div><span className="arcade-wallet-note">Demo credits only · not Birr · not withdrawable</span></section>
    <div className="arcade-game-grid">{catalog.map((game, index) => <button className={`arcade-game-card arcade-card-${game.color || 'lime'}`} key={game.id} onClick={() => openGame(game)}><div className="arcade-card-top"><ArcadeGlyph game={game} /><span className="arcade-card-index">0{index + 1}</span></div><span className="eyebrow">{game.category}</span><strong>{game.name}</strong><p>{game.description}</p><span className="arcade-play-link">Play demo <ArrowRight size={14} /></span></button>)}</div>
    <section className="admin-card arcade-history-card"><div className="panel-heading"><div><span className="eyebrow">YOUR ARCADE LOG</span><h3>Recent rounds</h3></div><span className="review-count">DEMO CREDITS</span></div>{arcadeData.history?.length ? <div className="arcade-history-list">{arcadeData.history.slice(0, 8).map((item) => { const game = ARCADE_META.find((entry) => entry.id === item.gameType); const net = item.payout - item.stake; return <div className="arcade-history-row" key={item.id}><span className="arcade-history-icon"><ArcadeGlyph game={game || ARCADE_META[0]} /></span><div><strong>{game?.name || item.gameType}</strong><small>{new Date(`${item.createdAt}Z`).toLocaleString()}</small></div><span className="arcade-history-stake">Stake {formatCredits(item.stake)}</span><b className={net >= 0 ? 'positive' : ''}>{net > 0 ? '+' : ''}{formatCredits(net)}</b></div>; })}</div> : <div className="admin-empty"><Sparkles size={18} /><span>Your demo rounds will show up here.</span></div>}</section>
    {selectedGame && <div className="modal-backdrop arcade-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setSelectedGame(null)}><form className="modal-card arcade-modal" onSubmit={startRound}><button type="button" className="modal-close quiet-icon" onClick={() => setSelectedGame(null)} aria-label="Close game"><X size={19} /></button><div className="arcade-modal-intro"><ArcadeGlyph game={selectedGame} large /><span className="eyebrow">{selectedGame.category} · DEMO ROUND</span><h2>{selectedGame.name}</h2><p>{selectedGame.description}</p></div>
      <label className="arcade-stake-field">Demo-credit stake<span className="arcade-stake-input"><i>DC</i><input required type="number" min="5" max={Math.min(1000, balance)} step="5" value={stake} onChange={(event) => setStake(event.target.value)} /></span><small>Available: {formatCredits(balance)} · This does not use your Birr balance.</small></label>
      <ArcadeGameOptions game={selectedGame} options={options} setOptions={setOptions} safeCells={safeCells} setSafeCells={setSafeCells} pickedCount={pickedCount} />
      {round && <ArcadeOutcome round={round} game={selectedGame} />}
      <div className="arcade-modal-actions"><button type="button" className="button button-soft" onClick={() => setSelectedGame(null)}>Back to arcade</button><button className="button button-primary" disabled={busy || Number(stake) < 5 || Number(stake) > Math.min(1000, balance) || (selectedGame.id === 'mines' && safeCells.length !== pickedCount)}>{busy ? 'Rolling…' : round ? 'Play again' : 'Play round'} <ArrowRight size={15} /></button></div>
    </form></div>}
  </>;
}

function ArcadeGameOptions({ game, options, setOptions, safeCells, setSafeCells, pickedCount }) {
  const set = (key, value) => setOptions((current) => ({ ...current, [key]: value }));
  if (game.id === 'crash') return <label className="arcade-option-field">Cash-out target<select value={options.target_x100 || 200} onChange={(event) => set('target_x100', Number(event.target.value))}>{[125, 150, 200, 300, 500, 750, 1000].map((value) => <option value={value} key={value}>{(value / 100).toFixed(2)}×</option>)}</select></label>;
  if (game.id === 'dice') return <label className="arcade-option-field">Pick a dice face<select value={options.target || 4} onChange={(event) => set('target', Number(event.target.value))}>{[1, 2, 3, 4, 5, 6].map((value) => <option value={value} key={value}>Face {value}</option>)}</select></label>;
  if (game.id === 'roulette') return <label className="arcade-option-field">Choose a color or number<select value={options.guess || 'red'} onChange={(event) => set('guess', event.target.value)}><option value="red">Red · 2×</option><option value="black">Black · 2×</option><option value="green">Green · 36×</option><optgroup label="Exact number · 36×">{Array.from({ length: 37 }, (_, value) => <option value={String(value)} key={value}>{value}</option>)}</optgroup></select></label>;
  if (game.id === 'plinko') return <label className="arcade-option-field">Peg rows<select value={options.rows || 8} onChange={(event) => set('rows', Number(event.target.value))}><option value="8">8 rows · quicker</option><option value="12">12 rows · wider swings</option></select></label>;
  if (game.id === 'mines') return <><div className="arcade-option-grid"><label className="arcade-option-field">Mines<select value={options.mine_count || 3} onChange={(event) => { set('mine_count', Number(event.target.value)); setSafeCells([]); }}><option value="3">3 · calm</option><option value="5">5 · medium</option><option value="8">8 · spicy</option></select></label><label className="arcade-option-field">Safe tiles to pick<select value={pickedCount} onChange={(event) => { const count = Number(event.target.value); set('pick_count', count); setSafeCells((current) => current.slice(0, count)); }}><option value="1">1 tile</option>{[2, 3, 4, 5, 6, 7, 8].map((value) => <option value={value} key={value}>{value} tiles</option>)}</select></label></div><div className="arcade-mines-picker"><span>Pick {pickedCount} different tiles</span><div>{Array.from({ length: 25 }, (_, index) => <button type="button" key={index} className={safeCells.includes(index) ? 'picked' : ''} onClick={() => setSafeCells((current) => current.includes(index) ? current.filter((cell) => cell !== index) : current.length < pickedCount ? [...current, index] : current)} aria-label={`Choose tile ${index + 1}`}>{safeCells.includes(index) ? '✓' : ''}</button>)}</div></div></>;
  return null;
}

function ArcadeOutcome({ round, game }) {
  const outcome = round.result || {};
  const net = round.payout - round.stake;
  return <div className={`arcade-outcome ${outcome.won ? 'outcome-hit' : 'outcome-miss'}`}><div className="arcade-outcome-head"><div><span className="eyebrow">ROUND #{round.id}</span><strong>{outcome.won ? 'Nice hit' : 'Next round'}</strong></div><div><b className={net >= 0 ? 'positive' : ''}>{net > 0 ? '+' : ''}{formatCredits(net)}</b><small>net demo credits</small></div></div>
    {game.id === 'crash' && <div className="arcade-result-feature"><strong>×{(outcome.crash_x100 / 100).toFixed(2)}</strong><span>crash point · target ×{(outcome.target_x100 / 100).toFixed(2)}</span></div>}
    {game.id === 'dice' && <div className="arcade-result-feature"><strong className="dice-result">{outcome.roll}</strong><span>{outcome.roll === outcome.target ? 'Your picked face!' : `You picked ${outcome.target}`}</span></div>}
    {game.id === 'roulette' && <div className="arcade-result-feature"><strong className={`roulette-result ${outcome.color}`}>{outcome.number}</strong><span>{outcome.color} · you picked {outcome.guess}</span></div>}
    {game.id === 'slots' && <div className="arcade-reels">{(outcome.reels || []).map((symbol, index) => <span key={index}>{({ cherry: '🍒', lemon: '🍋', bell: '🔔', star: '⭐', seven: '7️⃣' })[symbol] || symbol}</span>)}</div>}
    {(game.id === 'bingo75' || game.id === 'bingo90') && <><div className={`arcade-bingo-board ${game.id}`}>{(outcome.board || []).flatMap((row, rowIndex) => row.map((number, colIndex) => <span key={`${rowIndex}-${colIndex}`} className={`${number === null ? 'free' : ''} ${outcome.called?.includes(number) ? 'called' : ''}`}>{number === null ? 'FREE' : number}</span>))}</div><div className="arcade-called-numbers">{(outcome.called || []).map((number) => <span key={number}>{number}</span>)}</div><small className="arcade-result-caption">{outcome.matches} numbers matched · {outcome.lines} completed lines</small></>}
    {game.id === 'plinko' && <div className="arcade-plinko-result"><div>{(outcome.path || []).map((step, index) => <i key={index}>{step === 'R' ? '↘' : '↙'}</i>)}</div><strong>Slot {outcome.slot} · ×{(round.multiplierBps / 10000).toFixed(2)}</strong></div>}
    {game.id === 'mines' && <div className="arcade-mines-result">{Array.from({ length: 25 }, (_, index) => <span key={index} className={`${outcome.mines?.includes(index) ? 'mine' : ''} ${outcome.safe_picks?.includes(index) ? 'picked' : ''}`}>{outcome.mines?.includes(index) ? '✦' : outcome.safe_picks?.includes(index) ? '✓' : ''}</span>)}</div>}
    <div className="arcade-payout-line"><span>Gross payout</span><strong>{formatCredits(round.payout)}</strong><span>Stake</span><strong>−{formatCredits(round.stake)}</strong></div>
  </div>;
}

function NavItem({ icon, label, active, badge, onClick }) { return <button className={`nav-item ${active ? 'active' : ''}`} onClick={onClick}>{icon}<span>{label}</span>{badge !== undefined && badge !== '' && <small>{badge}</small>}</button>; }
function PageIntro({ eyebrow, title, description, action }) { return <section className="page-intro"><div><span className="eyebrow">{eyebrow}</span><h2>{title}</h2><p>{description}</p></div>{action}</section>; }
function ActivityList({ items }) {
  if (!items?.length) return <div className="empty-activity"><div className="empty-icon"><RefreshCw size={18} /></div><strong>Nothing to show yet</strong><span>Your wallet activity will appear here.</span></div>;
  return <div className="activity-list">{items.map((item) => { const plus = item.amount > 0; const kind = item.kind; const icon = kind === 'entry' ? <Ticket size={16} /> : kind === 'prize' ? <Trophy size={16} /> : kind === 'referral_reward' ? <Gift size={16} /> : kind.startsWith('withdrawal') ? <ArrowUpRight size={16} /> : <ArrowDownLeft size={16} />; return <div className="activity-row" key={item.id}><span className={`activity-icon ${kind}`}>{icon}</span><div className="activity-detail"><strong>{item.description}</strong><span>{new Date(`${item.created_at}Z`).toLocaleString()}</span></div><span className={`activity-amount ${plus ? 'positive' : ''}`}>{kind === 'withdrawal_paid' ? 'SENT' : kind === 'topup_pending' ? 'IN REVIEW' : `${plus ? '+' : ''}${formatBirr(item.amount)}`}</span><span className={`activity-state ${kind}`}>{kind === 'withdrawal_pending' || kind === 'topup_pending' ? 'PENDING' : kind === 'withdrawal_paid' ? 'PAID' : kind === 'withdrawal_refund' ? 'RETURNED' : kind === 'referral_reward' ? 'REWARD' : 'COMPLETE'}</span></div>; })}</div>;
}
function HowStep({ number, title, text }) { return <div className="how-step"><span>{number}</span><div><strong>{title}</strong><p>{text}</p></div></div>; }

createRoot(document.getElementById('root')).render(<App />);
