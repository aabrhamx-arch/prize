import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BadgeCheck, Clock3, Coins, Copy, Gamepad2, History, Link2, LockKeyhole, Plus, RefreshCw, ShieldCheck, Swords, Trophy, Users, Volume2, VolumeX, Wifi, WifiOff, X } from 'lucide-react';
import './ludo.css';
import { ClassicLudoBoard, CLASSIC_BOARD_PREVIEW, ClassicLudoDie, PIPS } from './ClassicLudo';

function timestampMs(value) {
  if (!value) return 0;
  const text = String(value).trim();
  let normalized = /^\d{4}-\d{2}-\d{2} \d/.test(text) ? text.replace(' ', 'T') : text;
  if (/T\d{2}:\d{2}:\d{2}/.test(normalized)) {
    normalized = normalized.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
    normalized = normalized.replace(/([+-]\d{2})$/, '$1:00');
    if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(normalized)) normalized += 'Z';
  }
  const timestamp = Date.parse(normalized);
  return Number.isFinite(timestamp) ? timestamp : 0;
}

export default function LudoPage({ api, profile, config, initData, devUser, startParam, onBalanceChange, onOpenTopUp, onOpenLocalGame }) {
  const [snapshot, setSnapshot] = useState(null);
  const [match, setMatch] = useState(null);
  const [matchMode, setMatchMode] = useState('quick');
  const matchRef = useRef(null);
  const [seatCount, setSeatCount] = useState(2);
  const [finishTarget, setFinishTarget] = useState(2);
  const [entryBirr, setEntryBirr] = useState(100);
  const [busy, setBusy] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [muted, setMuted] = useState(false);
  const [message, setMessage] = useState('');
  const [bootstrapError, setBootstrapError] = useState('');
  const [transactionsOpen, setTransactionsOpen] = useState(false);
  const [transactionsTab, setTransactionsTab] = useState('wins');
  const [leavePrompt, setLeavePrompt] = useState(false);
  const [clockNow, setClockNow] = useState(() => performance.now());
  const [serverClock, setServerClock] = useState(() => ({ epochSeconds: Date.now() / 1000, monotonicMs: performance.now() }));
  const [socketState, setSocketState] = useState('connecting');
  const [dieHistory, setDieHistory] = useState([]);
  const socketRef = useRef(null);
  const rollTimerRef = useRef(null);
  const audioRef = useRef(null);
  const authenticatedRef = useRef(false);
  const lastDieEventRef = useRef('');
  const lastSfxEventRef = useRef('');
  const animatedDieEventRef = useRef('');
  const userId = Number(profile?.id);
  const syncServerClock = useCallback((serverNow) => {
    const epochSeconds = Number(serverNow);
    if (Number.isFinite(epochSeconds) && epochSeconds > 0) {
      const monotonicMs = performance.now();
      setClockNow(monotonicMs);
      setServerClock({ epochSeconds, monotonicMs });
    }
  }, []);
  const playClassicTone = useCallback((frequency = 360, duration = 0.1, type = 'triangle') => {
    if (muted || typeof window === 'undefined') return;
    try {
      const AudioContextImpl = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextImpl) return;
      if (!audioRef.current) audioRef.current = new AudioContextImpl();
      const context = audioRef.current;
      if (context.state === 'suspended') context.resume();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const startAt = context.currentTime;
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, startAt);
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(80, frequency * 0.62), startAt + duration);
      gain.gain.setValueAtTime(0.08, startAt);
      gain.gain.exponentialRampToValueAtTime(0.001, startAt + duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(startAt);
      oscillator.stop(startAt + duration + 0.02);
    } catch { /* Audio is optional; gameplay must work when sound is blocked. */ }
  }, [muted]);
  const paid = Boolean(snapshot?.paidMatches ?? config?.ludoPaidMatches);
  const feePercent = Number(snapshot?.feePercent ?? config?.ludoFeePercent ?? 10);
  const selectedEntry = Math.max(0, Math.floor(Number(entryBirr) || 0));
  const selectedPot = selectedEntry * seatCount;
  const selectedFee = Math.floor(selectedPot * feePercent / 100);
  const selectedPrize = selectedPot - selectedFee;
  const myMatchPlayer = match?.players?.find((player) => player.userId === userId);
  const alreadyFinished = myMatchPlayer?.rank != null;
  const current = match?.players?.[match.currentPlayerIndex];
  const isMyTurn = current?.userId === userId;
  const displayDie = match?.dice ?? match?.lastEvent?.autoRoll ?? (['rolled', 'no_move', 'three_sixes'].includes(match?.lastEvent?.type) ? match.lastEvent.value : null);

  useEffect(() => { matchRef.current = match; }, [match]);

  useEffect(() => {
    lastDieEventRef.current = '';
    animatedDieEventRef.current = '';
    window.clearTimeout(rollTimerRef.current);
    setRolling(false);
    setDieHistory([]);
  }, [match?.matchId]);

  useEffect(() => {
    const event = match?.lastEvent;
    if (!event || (!['rolled', 'no_move', 'three_sixes', 'turn_timeout'].includes(event.type) && event.autoRoll == null)) return;
    const value = Number(event.autoRoll ?? event.value);
    if (!Number.isInteger(value) || value < 1 || value > 6) return;
    const key = `${match.matchId}:${match.turn}:${event.type}:${event.userId}:${value}`;
    if (lastDieEventRef.current === key) return;
    lastDieEventRef.current = key;
    const player = match.players?.find((item) => item.userId === event.userId);
    setDieHistory((items) => [...items, { value, color: event.color || player?.color || current?.color || 'red' }].slice(-3));
    playClassicTone(520 + value * 24, 0.09, 'square');
  }, [match?.matchId, match?.turn, match?.lastEvent, match?.players, current?.color, playClassicTone]);

  useEffect(() => {
    const event = match?.lastEvent;
    if (!event || !['captured', 'home', 'match_complete', 'moved'].includes(event.type)) return;
    const key = `${match?.matchId}:${match?.turn}:${event.type}:${event.userId}:${event.token}:${event.to}`;
    if (lastSfxEventRef.current === key) return;
    lastSfxEventRef.current = key;
    if (event.type === 'captured') playClassicTone(245, 0.16);
    else if (event.type === 'home' || event.type === 'match_complete') playClassicTone(760, 0.2, 'sine');
    else playClassicTone(250, 0.08);
  }, [match?.lastEvent, playClassicTone]);

  useEffect(() => () => window.clearTimeout(rollTimerRef.current), []);
  useEffect(() => () => { if (audioRef.current && audioRef.current.state !== 'closed') audioRef.current.close(); }, []);

  const refresh = useCallback(async () => {
    setBootstrapError('');
    try {
      const result = await api('/api/ludo/bootstrap');
      syncServerClock(result.serverNow ?? result.currentMatch?.serverNow);
      setSnapshot(result);
      setMatch((currentMatch) => currentMatch || result.currentMatch || null);
      onBalanceChange?.(result.balance);
      return result;
    } catch (error) {
      setBootstrapError(error.message || 'Could not load your Ludo table. Check your connection and try again.');
      throw error;
    }
  }, [api, onBalanceChange, syncServerClock]);

  useEffect(() => {
    let alive = true;
    api('/api/ludo/bootstrap').then((result) => {
      if (!alive) return;
      syncServerClock(result.serverNow ?? result.currentMatch?.serverNow);
      setSnapshot(result);
      setMatch(result.currentMatch || null);
      setMatchMode(result.currentMatch?.isPublic === false ? 'private' : 'quick');
      onBalanceChange?.(result.balance);
      const room = new URLSearchParams(location.search).get('room') || (startParam?.startsWith('ludo_') ? startParam.slice(5) : '');
      if (room) {
        setMatchMode('private');
        api(`/api/ludo/matches/${encodeURIComponent(room)}/join`, { method: 'POST', body: '{}' })
          .then((response) => { if (alive) setMatch(response.match); })
          .catch((error) => { if (alive) setMessage(error.message); });
      }
    }).catch((error) => {
      if (alive) setBootstrapError(error.message || 'Could not load your Ludo table. Check your connection and try again.');
    });
    return () => { alive = false; };
  }, [api, onBalanceChange, startParam, syncServerClock]);

  useEffect(() => {
    let stopped = false;
    let retryTimer;
    let socket;
    const connect = () => {
      if (stopped) return;
      const socketUrl = new URL('/api/ludo/ws', location.href);
      socketUrl.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(socketUrl);
      socketRef.current = socket;
      authenticatedRef.current = false;
      setSocketState('connecting');
      socket.onopen = () => {
        const credentials = { type: 'auth', initData };
        if (!initData && config?.devMode) credentials.demoUserId = devUser;
        socket.send(JSON.stringify(credentials));
      };
      socket.onmessage = (event) => {
        let payload;
        try { payload = JSON.parse(event.data); } catch { return; }
        if (payload.type === 'authenticated') {
          authenticatedRef.current = true;
          setSocketState('live');
        } else if (payload.type === 'state' && payload.match) {
          syncServerClock(payload.match.serverNow);
          const event = payload.match.lastEvent;
          const hasDieOutcome = ['rolled', 'no_move', 'three_sixes'].includes(event?.type) || event?.autoRoll != null;
          if (hasDieOutcome) {
            const dieValue = Number(event.autoRoll ?? event.value ?? payload.match.dice);
            const animationKey = `${payload.match.matchId}:${payload.match.turn}:${event.type}:${event.userId}:${dieValue}`;
            if (animatedDieEventRef.current !== animationKey) {
              animatedDieEventRef.current = animationKey;
              setRolling(true);
              window.clearTimeout(rollTimerRef.current);
              rollTimerRef.current = window.setTimeout(() => setRolling(false), 950);
            }
          }
          if (payload.match.status === 'waiting' && !payload.match.players?.some((player) => player.userId === userId)) {
            setMatch(null);
            refresh().catch(() => {});
            return;
          }
          const ownPlayer = payload.match.players?.find((player) => player.userId === userId);
          if (payload.match.status === 'active' && ownPlayer?.rank != null) {
            setMatch(null);
            socket.send(JSON.stringify({ type: 'unsubscribe' }));
            refresh().catch(() => {});
            return;
          }
          const previousStatus = matchRef.current?.status;
          setMatch(payload.match);
          setMatchMode(payload.match.isPublic === false ? 'private' : 'quick');
          if ((previousStatus === 'waiting' && payload.match.status === 'active') || (previousStatus === 'active' && payload.match.status === 'completed')) refresh().catch(() => {});
        } else if (payload.type === 'error') {
          setRolling(false);
          window.clearTimeout(rollTimerRef.current);
          const errorMessage = payload.error || 'The game connection returned an error.';
          if (/not your turn|turn expired/i.test(errorMessage)) setMessage('');
          else setMessage(errorMessage);
        }
      };
      socket.onerror = () => setSocketState('offline');
      socket.onclose = () => {
        authenticatedRef.current = false;
        if (!stopped) { setSocketState('offline'); retryTimer = window.setTimeout(connect, 1500); }
      };
    };
    connect();
    return () => { stopped = true; clearTimeout(retryTimer); socket?.close(); socketRef.current = null; };
  }, [initData, devUser, config?.devMode, refresh, userId, syncServerClock]);

  useEffect(() => {
    if (!match?.matchId || !authenticatedRef.current || socketRef.current?.readyState !== WebSocket.OPEN) return;
    socketRef.current.send(JSON.stringify({ type: 'subscribe', matchId: match.matchId }));
  }, [match?.matchId, socketState]);

  useEffect(() => {
    if (!message) return undefined;
    const timer = setTimeout(() => setMessage(''), 5000);
    return () => clearTimeout(timer);
  }, [message]);

  const startMatch = async (privateRoom = false) => {
    setBusy(true); setMessage('');
    setMatchMode(privateRoom ? 'private' : 'quick');
    try {
      const response = await api(privateRoom ? '/api/ludo/rooms' : '/api/ludo/matchmaking', {
        method: 'POST', body: JSON.stringify({ players: seatCount, entryBirr: paid ? Number(entryBirr || 0) : 0, finishTarget }),
      });
      setMatch(response.match);
      setMatchMode(response.match.isPublic === false ? 'private' : 'quick');
      await refresh();
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };

  const joinRoom = async (roomId) => {
    setBusy(true); setMessage('');
    setMatchMode('private');
    try {
      const response = await api(`/api/ludo/matches/${encodeURIComponent(roomId)}/join`, { method: 'POST', body: '{}' });
      setMatch(response.match); setMatchMode(response.match.isPublic === false ? 'private' : 'quick'); await refresh();
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };

  const sendAction = (action) => {
    const socket = socketRef.current;
    if (socket?.readyState !== WebSocket.OPEN || !authenticatedRef.current) {
      setMessage('Reconnecting to the game server. Try again in a moment.'); return;
    }
    socket.send(JSON.stringify({ type: 'action', action }));
  };

  const rollDice = () => {
    if (match?.status !== 'active' || !isMyTurn || turnSecondsLeft <= 0 || match.dice != null || rolling || socketState !== 'live') return;
    setRolling(true);
    playClassicTone(330, 0.12, 'square');
    window.clearTimeout(rollTimerRef.current);
    rollTimerRef.current = window.setTimeout(() => setRolling(false), 2500);
    sendAction({ type: 'roll' });
  };

  const copyInvite = async () => {
    const url = config?.botUsername
      ? `https://t.me/${config.botUsername.replace(/^@/, '')}?start=ludo_${match.matchId}`
      : (() => { const direct = new URL(location.href); direct.searchParams.set('game', 'ludo'); direct.searchParams.set('room', match.matchId); return direct.toString(); })();
    try { await navigator.clipboard.writeText(url); setMessage('Invite link copied. Send it to your Telegram friend.'); }
    catch { setMessage(url); }
  };

  const copyRoomId = async () => {
    try { await navigator.clipboard.writeText(match.matchId); setMessage('Game ID copied. Send it to your friend.'); }
    catch { setMessage(`Game ID: ${match.matchId}`); }
  };

  const leaveRoom = async () => {
    setLeavePrompt(false);
    setBusy(true);
    try {
      await api(`/api/ludo/matches/${encodeURIComponent(match.matchId)}/leave`, { method: 'POST', body: '{}' });
      socketRef.current?.send(JSON.stringify({ type: 'unsubscribe' }));
      setMatch(null);
      setMatchMode('quick');
      await refresh();
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };

  const openRoom = async (room) => joinRoom(room.id);
  const walletBalance = snapshot?.balance ?? profile?.balance ?? 0;
  const waiting = match?.status === 'waiting';
  const active = match?.status === 'active';
  const completed = match?.status === 'completed';
  const historyRows = snapshot?.history || [];
  const historySummary = {
    wins: historyRows.filter((item) => item.outcome === 'win').length,
    losses: historyRows.filter((item) => item.outcome === 'loss').length,
    net: historyRows.reduce((total, item) => total + Number(item.netBirr || 0), 0),
  };
  const turnDeadline = Number(match?.turnDeadline || 0);
  const estimatedServerNow = serverClock.epochSeconds + (clockNow - serverClock.monotonicMs) / 1000;
  const turnSecondsLeft = active && turnDeadline ? Math.max(0, Math.ceil(turnDeadline - estimatedServerNow)) : Number(snapshot?.turnSeconds || 180);
  const turnExpired = active && turnSecondsLeft <= 0;
  const rollEnabled = active && isMyTurn && !turnExpired && match?.dice == null && !rolling && socketState === 'live';
  const rollButtonLabel = turnExpired
    ? 'Auto-playing this turn…'
    : !isMyTurn
    ? 'Waiting for your turn'
    : match?.dice != null
      ? 'Choose a highlighted token'
      : socketState === 'live'
        ? 'Roll the die'
        : 'Reconnecting to game';
  const isPrivateMatch = match?.isPublic !== undefined ? !match.isPublic : matchMode === 'private';
  const fallbackSearchDeadline = timestampMs(match?.createdAt) / 1000 + 120;
  const searchDeadline = Number(match?.searchDeadline) || fallbackSearchDeadline;
  const searchSecondsLeft = Math.max(0, Math.ceil(searchDeadline - estimatedServerNow));
  const searchTimeLabel = `${Math.floor(searchSecondsLeft / 60)}:${String(searchSecondsLeft % 60).padStart(2, '0')}`;
  const turnLabel = `${String(Math.floor(turnSecondsLeft / 60)).padStart(2, '0')}:${String(turnSecondsLeft % 60).padStart(2, '0')}`;
  useEffect(() => {
    if (!waiting && !active) return undefined;
    const updateClock = () => setClockNow(performance.now());
    updateClock();
    const timer = window.setInterval(updateClock, 250);
    document.addEventListener('visibilitychange', updateClock);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', updateClock);
    };
  }, [waiting, active, match?.matchId]);

  useEffect(() => {
    if (!active || !isMyTurn || !turnExpired || socketState !== 'live') return undefined;
    const socket = socketRef.current;
    const requestServerAutoPlay = () => {
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'timeout' }));
    };
    requestServerAutoPlay();
    const retry = window.setInterval(requestServerAutoPlay, 1500);
    return () => window.clearInterval(retry);
  }, [active, isMyTurn, turnExpired, socketState, match?.matchId, turnDeadline]);

  const openHistoricalMatch = async (historyMatch) => {
    try {
      const result = await api(`/api/ludo/matches/${encodeURIComponent(historyMatch.id)}`);
      setMatch(result.match);
      setMatchMode(result.match.isPublic === false ? 'private' : 'quick');
      setTransactionsOpen(false);
    } catch (error) { setMessage(error.message); }
  };

  if (!snapshot) return <div className="loading-panel ludo-bootstrap-state">
    {bootstrapError ? <><span role="alert">{bootstrapError}</span><button className="button button-lime" onClick={() => refresh().catch(() => {})}><RefreshCw size={15} /> Try again</button></> : <><div className="loader-orbit"><Gamepad2 size={22} /></div><span>Setting up your Ludo table…</span></>}
  </div>;

  return <div className="ludo-page">
    {!active && <div className="ludo-page-head"><div><span className="eyebrow"><i className="ludo-live-dot" /> AB PRIZE · CLASSIC LUDO</span><h2>Ludo</h2><p>Choose a table, roll the die, and race every token home.</p></div><div className={`ludo-connection ${socketState}`}><i />{socketState === 'live' ? <><Wifi size={14} /> Connected</> : <><WifiOff size={14} /> Reconnecting</>}</div></div>}

    {!active && <div className="ludo-wallet-strip"><span className="ludo-wallet-icon"><ShieldCheck size={19} /></span><div><small>AVAILABLE BALANCE</small><strong>Br {Number(walletBalance).toLocaleString('en-US')}</strong></div>{snapshot.lockedStake > 0 && <span className="ludo-locked"><LockKeyhole size={13} /> Br {Number(snapshot.lockedStake).toLocaleString('en-US')} locked</span>}<div className="ludo-wallet-actions"><button type="button" className="ludo-fund-button" onClick={onOpenTopUp}><Plus size={15} /><span>Add funds</span></button><button type="button" onClick={() => setTransactionsOpen(true)} aria-label="Open Ludo transactions"><Coins size={15} /><span>Transactions</span></button><button type="button" onClick={() => refresh().catch((error) => setMessage(error.message))} aria-label="Refresh Ludo balance"><RefreshCw size={15} /></button></div></div>}

    {message && <div className="ludo-message" role="status">{message}</div>}

    {!match && <div className="ludo-lobby-grid">
      <section className="ludo-panel ludo-create-panel"><div className="ludo-panel-title"><span className="ludo-panel-icon"><Swords size={18} /></span><div><span className="eyebrow">FIND YOUR TABLE</span><h3>Start a match</h3></div></div>
        <p>Quick match seats you with players looking for the same game. Create a private room to invite people with a link.</p>
        <div className="ludo-mode-picker"><span>PLAYERS</span><div>{[2,4].map((count) => <button key={count} type="button" className={seatCount === count ? 'selected' : ''} onClick={() => setSeatCount(count)}><Users size={14} />{count} players</button>)}</div></div>
        <div className="ludo-mode-picker"><span>GAME ENDS WHEN</span><div>{[1,2].map((count) => <button key={count} type="button" className={finishTarget === count ? 'selected' : ''} onClick={() => setFinishTarget(count)}><Trophy size={14} />{count} pin{count === 1 ? '' : 's'} finishes</button>)}</div></div>
        {paid && <div className="ludo-stake-picker"><label className="ludo-entry-field">Entry per player <span><i>Br</i><input type="number" min="0" max="1000000" step="1" value={entryBirr} onChange={(event) => setEntryBirr(event.target.value)} /></span></label><div className="ludo-stake-presets">{[0, 10, 20, 50, 100, 200, 500].map((amount) => <button type="button" key={amount} className={selectedEntry === amount ? 'selected' : ''} onClick={() => setEntryBirr(amount)}>{amount === 0 ? 'Free' : `${amount} Br`}</button>)}</div><div className="ludo-payout-breakdown"><div><span>Entry each</span><b>Br {selectedEntry.toLocaleString('en-US')}</b></div><div><span>Total pot</span><b>Br {selectedPot.toLocaleString('en-US')}</b></div><div><span>Service fee ({feePercent}%)</span><b>− Br {selectedFee.toLocaleString('en-US')}</b></div><div className="winner-payout"><span>Winner receives</span><b>Br {selectedPrize.toLocaleString('en-US')}</b></div><small>Entry is charged only when the table fills. Leave before the match starts to return to the lobby without a charge.</small></div></div>}
        {!paid && <div className="ludo-free-note"><BadgeCheck size={15} /> Free matches are on. Paid entries are disabled in this deployment.</div>}
        <div className="ludo-lobby-actions"><button className="button button-lime" disabled={busy} onClick={() => startMatch(false)}><Gamepad2 size={16} />{busy ? 'Finding players…' : 'Find a quick match'}</button><button className="button button-soft" disabled={busy} onClick={() => startMatch(true)}><Link2 size={15} /> Create invite room</button></div>
        <div className="ludo-rules-note"><LockKeyhole size={14} /><span>Roll a six to leave home. The first player to bring {finishTarget} pin{finishTarget === 1 ? '' : 's'} home wins. The server checks every move.</span></div>
        <button type="button" className="ludo-local-link" onClick={onOpenLocalGame}><Gamepad2 size={14} /> Play the supplied local game on this device</button>
      </section>
      <section className="ludo-panel ludo-open-rooms"><div className="ludo-panel-title"><span className="ludo-panel-icon blue"><Users size={18} /></span><div><span className="eyebrow">OPEN TABLES</span><h3>Join a room</h3></div><button className="quiet-icon" title="Refresh rooms" onClick={() => refresh().catch((error) => setMessage(error.message))}><RefreshCw size={15} /></button></div>
        {snapshot.openRooms?.length ? <div className="ludo-room-list">{snapshot.openRooms.map((room) => { const pot = Number(room.entry_birr) * Number(room.seat_count); const prize = pot - Math.floor(pot * feePercent / 100); return <article className="ludo-room-row" key={room.id}><div className="ludo-room-avatars">{Array.from({ length: room.players }, (_, index) => <i key={index} className={`room-avatar room-color-${index}`} />)}<i className="room-empty" /></div><div className="ludo-room-copy"><strong>{room.seat_count}-player table</strong><span>{room.players}/{room.seat_count} seats · {room.finish_target}-pin finish · {room.entry_birr ? `Br ${room.entry_birr} each · Br ${prize} prize` : 'Free match'}</span></div><button className="button button-soft button-small" disabled={busy || room.joined} onClick={() => openRoom(room)}>{room.joined ? 'Joined' : 'Join'} <ArrowRight size={13} /></button></article>; })}</div> : <div className="ludo-empty-rooms"><span className="empty-dice">⚄</span><strong>No public tables are waiting</strong><small>Start a quick match or share a private room link.</small></div>}
        {snapshot.history?.length > 0 && <div className="ludo-recent-history"><span className="eyebrow">RECENT MATCHES</span>{snapshot.history.slice(0, 4).map((item) => <div key={item.id}><span className={`history-color ${item.color}`} /><strong>{item.rank === 1 ? '1st place' : item.rank ? `${item.rank}${item.rank === 2 ? 'nd' : item.rank === 3 ? 'rd' : 'th'} place` : 'Finished'}</strong><small>{item.seatCount}-player · {item.entryBirr ? `Br ${item.entryBirr}` : 'Free'}</small></div>)}</div>}
      </section>
    </div>}

    {waiting && <section className={`ludo-search-screen ${isPrivateMatch ? 'private-search' : 'quick-search'}`}>
      <div className="ludo-search-backdrop"><ClassicLudoBoard match={CLASSIC_BOARD_PREVIEW} userId={-99} onMove={() => {}} /></div>
      <div className="ludo-search-content">
        <div className="ludo-search-spinner"><i /><b /><span /></div>
        <span className="ludo-search-kicker">{isPrivateMatch ? 'FRIEND ROOM' : 'QUICK MATCH'}</span>
        <h3>{isPrivateMatch ? 'Waiting for your friends…' : 'Looking for opponents…'}</h3>
        <p>{isPrivateMatch ? 'Send your game ID or invite link. The match starts when every seat is filled.' : 'We’re finding players for the same table. Keep this screen open while we search.'}</p>
        {match.entryBirr > 0 && <div className="ludo-waiting-stake"><span>Br {Number(match.entryBirr).toLocaleString('en-US')} each</span><i>·</i><span>Br {(Number(match.entryBirr) * Number(match.seatCount)).toLocaleString('en-US')} pot</span><i>·</i><b>Br {Math.floor(Number(match.entryBirr) * Number(match.seatCount) * (100 - Number(match.feePercent)) / 100).toLocaleString('en-US')} to winner</b></div>}
        <div className="ludo-search-timer"><Clock3 size={16} /><strong>{searchTimeLabel}</strong><span>{searchSecondsLeft ? 'remaining' : 'Still searching'}</span></div>
        {!isPrivateMatch && <div className="ludo-search-progress"><i style={{ width: `${Math.min(100, Math.max(4, (120 - searchSecondsLeft) / 1.2))}%` }} /></div>}
        {isPrivateMatch && <div className="ludo-room-code-card"><small>SHARE THIS GAME ID TO PLAY WITH A FRIEND</small><button type="button" onClick={copyRoomId}><span><i>GAME ID</i><strong>{match.matchId}</strong></span><b aria-label="Copy game ID"><Copy size={18} /></b></button><button type="button" className="ludo-invite-link" onClick={copyInvite}><Link2 size={14} /> Copy Telegram invite link</button></div>}
        {isPrivateMatch && snapshot.history?.length > 0 && <div className="ludo-other-games"><div className="ludo-other-games-title"><strong>My other games</strong><button onClick={() => { setTransactionsTab('history'); setTransactionsOpen(true); }}>View history <ArrowRight size={13} /></button></div>{snapshot.history.slice(0, 2).map((item) => <div className="ludo-other-game-row" key={item.id}><span className={`ludo-history-avatar ${item.color}`}>{item.color?.slice(0, 1).toUpperCase()}</span><div><strong>{item.rank === 1 ? 'Winner' : item.rank ? `${item.rank}${item.rank === 2 ? 'nd' : item.rank === 3 ? 'rd' : 'th'} place` : 'Finished'}</strong><small>#{String(item.id).slice(-8)} · {item.seatCount}-player</small></div><b>{item.rank === 1 ? `+${Math.floor(item.entryBirr * item.seatCount * (100 - item.feePercent) / 100)} Br` : `${item.entryBirr ? `${item.entryBirr} Br entry` : 'Free'}`}</b><button type="button" onClick={() => openHistoricalMatch(item)}>Open</button></div>)}</div>}
        <button className="ludo-back-to-lobby" disabled={busy} onClick={leaveRoom}><ArrowLeft size={17} /> Back to Lobby</button>
      </div>
    </section>}

    {active && <section className="classic-game-frame">
      <header className="classic-game-top">
        <button type="button" className="classic-back" onClick={() => alreadyFinished ? leaveRoom() : setLeavePrompt(true)} aria-label="Leave Ludo match"><ArrowLeft size={20} /></button>
        <div className="classic-brand"><small>AB PRIZE</small><strong>Ludo</strong></div>
        <div className="classic-game-top-actions">
          <span className="classic-balance-pill"><small>BALANCE</small><b>Br {Number(walletBalance).toLocaleString('en-US')}</b></span>
          <button type="button" className="classic-fund-button" onClick={onOpenTopUp} aria-label="Add funds"><Plus size={19} /></button>
          <button type="button" onClick={copyInvite} aria-label="Invite a friend"><Copy size={17} /></button>
          <button type="button" onClick={() => setTransactionsOpen(true)} aria-label="Open Ludo transactions"><Coins size={16} /></button>
          <button type="button" onClick={() => setMuted((value) => !value)} aria-label={muted ? 'Enable sound' : 'Mute sound'}>{muted ? <VolumeX size={16} /> : <Volume2 size={16} />}</button>
        </div>
      </header>

      <div className="classic-match-title">
        <span className="classic-eyebrow">{match.seatCount}-PLAYER CLASSIC LUDO · {match.entryBirr ? `BR ${Number(match.entryBirr).toLocaleString('en-US')} ENTRY EACH` : 'FREE PLAY'}</span>
        <strong>{turnExpired ? 'Auto-playing this turn…' : isMyTurn ? 'Your turn' : `${current?.name || 'Opponent'} is playing`}</strong>
        <small>{match.entryBirr > 0 ? `Pot Br ${(match.entryBirr * match.seatCount).toLocaleString('en-US')} · ${match.feePercent}% service fee · Br ${Math.floor(match.entryBirr * match.seatCount * (100 - match.feePercent) / 100).toLocaleString('en-US')} winner prize` : ''}{match.entryBirr > 0 ? ' · ' : ''}First to {match.finishTarget || 4} pin{(match.finishTarget || 4) === 1 ? '' : 's'} home wins.</small>
      </div>

      <div className="classic-turn-summary">
        <span className="classic-turn-player"><i className={current?.color || 'red'} />{turnExpired ? 'Auto-play running' : isMyTurn ? 'You are up' : `${current?.name || 'Opponent'} is up`}</span>
        <span className={`classic-turn-clock ${turnSecondsLeft <= 10 ? 'urgent' : ''}`} aria-live="polite"><Clock3 size={16} />{turnLabel}</span>
        <span className="classic-turn-number">TURN {match.turn || 1}</span>
      </div>

      <div className="classic-game-message" role="status">{match.lastEvent?.message || 'Roll the die to begin.'}</div>
      <ClassicLudoBoard match={match} userId={userId} turnSecondsLeft={turnSecondsLeft} rolling={rolling} onMove={(token) => sendAction({ type: 'move', token })} />

      <div className="classic-game-controls">
        <div className="classic-current-player control-player">
          <span className={`classic-player-avatar ${current?.color || 'red'}`}>{current?.name?.slice(0, 1)?.toUpperCase() || '?'}</span>
          <span><strong>{current?.userId === userId ? 'You' : current?.name || 'Player'}</strong><small>{current?.color || 'Ludo'} · {isMyTurn ? 'Your move' : 'Waiting'}</small></span>
        </div>
        <div className="classic-roll-history control-history" aria-label="Recent dice rolls">
          {dieHistory.map((roll, index) => <span className={`classic-roll-history-item ${roll.color}`} key={`${match.matchId}-${index}-${roll.value}`} title={`${roll.value} rolled`}><span className="classic-history-die">{Array.from({ length: 9 }, (_, dot) => <i key={dot} className={(PIPS[roll.value] || []).includes(dot) ? 'pip' : ''} />)}</span></span>)}
        </div>
        <div className="classic-die-action control-die">
          <div className={`classic-die-timer ${turnSecondsLeft <= 10 ? 'urgent' : ''}`} aria-live="polite"><strong>{turnLabel}</strong><small>{Number(current?.missedTurns || 0)}/1 missed turn</small></div>
          <ClassicLudoDie value={displayDie} rolling={rolling} enabled={rollEnabled} onClick={rollDice} autoPlayed={Boolean(match.lastEvent?.autoPlayed)} />
          <small>{rollButtonLabel}</small>
        </div>
      </div>

      <footer className="classic-game-footer">
        <span>Goal: all 4 pieces home</span>
        <button type="button" onClick={() => setTransactionsOpen(true)}><Coins size={14} /> Activity</button>
        <button type="button" onClick={copyInvite}><Link2 size={14} /> Invite</button>
        <button type="button" className="classic-leave" onClick={() => alreadyFinished ? leaveRoom() : setLeavePrompt(true)}><ArrowLeft size={14} />{alreadyFinished ? 'Exit' : 'Leave'}</button>
      </footer>
    </section>}

    {completed && <section className="classic-result-card"><div className="classic-result-crown">👑</div><span className="classic-eyebrow">MATCH COMPLETE</span><h3>{match.players?.find((player) => player.userId === match.winnerId)?.userId === userId ? 'You won the table!' : `${match.players?.find((player) => player.userId === match.winnerId)?.name || 'A player'} won the table.`}</h3><p>{match.entryBirr ? `Br ${Math.floor(match.entryBirr * match.seatCount * (100 - match.feePercent) / 100).toLocaleString('en-US')} prize has been added to the winner’s wallet.` : 'The match was recorded in your Ludo history.'}</p><div className="classic-result-rankings">{match.rankings?.map((player) => <div key={player.userId}><b>{player.rank}</b><i className={player.color} /><strong>{player.name}{player.userId === userId ? ' · You' : ''}</strong><small>{player.rank === 1 ? 'WINNER' : 'FINISHED'}</small></div>)}</div><button className="button button-lime" onClick={() => { setMatch(null); refresh().catch((error) => setMessage(error.message)); }}><Gamepad2 size={15} /> Find another match</button></section>}

    {!match && <div className="ludo-rules-footer"><div><ShieldCheck size={16} /><span><strong>Fair play</strong><small>Rolls, captures and turns are handled by the AB Prize game server.</small></span></div><div><Clock3 size={16} /><span><strong>Turn timer</strong><small>Each player has 3 minutes for a turn. Missing the deadline forfeits their seat; in a 2-player match, the opponent wins, and 4-player matches continue.</small></span></div></div>}

    {leavePrompt && <div className="ludo-leave-backdrop"><section className="ludo-leave-dialog" role="dialog" aria-modal="true" aria-labelledby="ludo-leave-title"><span className="eyebrow">LEAVE MATCH</span><h3 id="ludo-leave-title">Leave this table?</h3><p>{match?.entryBirr > 0 ? `This counts as a forfeit. Your Br ${Number(match.entryBirr).toLocaleString('en-US')} entry stays in the prize pot.` : 'This counts as a forfeit. Your place will be given to the remaining players.'}</p><div><button type="button" className="button button-soft" onClick={() => setLeavePrompt(false)}>Stay in game</button><button type="button" className="button button-leave-confirm" disabled={busy} onClick={leaveRoom}>{busy ? 'Leaving…' : 'Forfeit and leave'}</button></div></section></div>}

    {transactionsOpen && <div className="ludo-transactions-backdrop" onClick={() => setTransactionsOpen(false)}>
      <section className="ludo-transactions-modal" role="dialog" aria-modal="true" aria-labelledby="ludo-transactions-title" onClick={(event) => event.stopPropagation()}>
        <header><div className="ludo-transactions-heading-icon"><Coins size={22} /></div><div><h3 id="ludo-transactions-title">Transactions</h3><small>LUDO ACTIVITY</small></div><button type="button" aria-label="Close transactions" onClick={() => setTransactionsOpen(false)}><X size={22} /></button></header>
        <nav className="ludo-transactions-tabs"><button className={transactionsTab === 'wins' ? 'active' : ''} onClick={() => setTransactionsTab('wins')}><Trophy size={15} /> Recent wins</button><button className={transactionsTab === 'history' ? 'active' : ''} onClick={() => setTransactionsTab('history')}><History size={15} /> My History</button></nav>
        <div className="ludo-transactions-list">
          <div className="ludo-history-summary"><div><strong>{historySummary.wins}</strong><small>YOUR WINS</small></div><div><strong>{historySummary.losses}</strong><small>YOUR LOSSES</small></div><div><strong className={historySummary.net < 0 ? 'negative' : 'positive'}>{historySummary.net > 0 ? '+' : historySummary.net < 0 ? '−' : ''}{Math.abs(historySummary.net).toLocaleString('en-US')} Br</strong><small>NET RESULT</small></div></div>
          {transactionsTab === 'wins' && (snapshot.recentWins?.length ? snapshot.recentWins.map((item) => <article className="ludo-transaction-row" key={item.id}><span className={`ludo-transaction-avatar ${item.color}`}>{item.name?.slice(0, 1) || 'P'}</span><div><strong>{item.isSelf ? 'You won' : item.name}</strong><small>{item.isSelf ? `${item.name} · ` : ''}Round #{item.roundId} · Ludo</small></div><b>+{Number(item.prizeBirr).toLocaleString('en-US')} Br</b></article>) : <div className="ludo-transactions-empty"><Trophy size={24} /><strong>No recent wins yet</strong><span>Public match prizes will appear here.</span></div>)}
          {transactionsTab === 'history' && <>
            {historyRows.length ? historyRows.map((item) => {
              const entry = Number(item.entryBirr || 0);
              const prize = Number(item.prizeBirr || 0);
              const label = item.outcome === 'win' ? 'You won' : item.outcome === 'loss' ? 'You lost' : item.outcome === 'cancelled' ? 'Match cancelled' : 'Match finished';
              const detail = item.outcome === 'win' ? `Entry Br ${entry.toLocaleString('en-US')} · Net +${Math.max(0, Number(item.netBirr || 0)).toLocaleString('en-US')} Br` : item.outcome === 'loss' ? `Entry Br ${entry.toLocaleString('en-US')} · no prize` : `${item.seatCount}-player · ${entry ? `Br ${entry}` : 'Free'}`;
              const amount = item.outcome === 'win' ? `+${prize.toLocaleString('en-US')} Br prize` : item.outcome === 'loss' && entry ? `−${entry.toLocaleString('en-US')} Br` : item.outcome === 'cancelled' ? 'Cancelled' : 'Free match';
              return <article className="ludo-transaction-row" key={item.id}><span className={`ludo-transaction-avatar ${item.color}`}>{item.color?.slice(0, 1).toUpperCase() || 'L'}</span><div><strong>{label}</strong><small>Round #{String(item.id).slice(-8)} · {detail}</small></div><b className={item.outcome === 'loss' ? 'negative' : item.outcome === 'win' ? 'positive' : ''}>{amount}</b></article>;
            }) : <div className="ludo-transactions-empty"><History size={24} /><strong>Your history is empty</strong><span>Wins, losses, entry amounts and prizes will show here.</span></div>}
          </>}
        </div>
      </section>
    </div>}
  </div>;
}
