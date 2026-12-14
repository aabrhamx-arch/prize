import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Clock3, Copy, DoorOpen, Flag, LoaderCircle, Plus, RefreshCw, ShieldCheck, Swords, Trophy, Users, Wallet, Wifi, WifiOff } from 'lucide-react';
import './boardgames.css';
import './pool-online.css';
import PlayerAvatar from './PlayerAvatar.jsx';

const money = (value) => `Br ${Number(value || 0).toLocaleString('en-US')}`;

export default function PoolOnlinePage({ api, profile, config, initData, devUser, startParam, onBalanceChange, onOpenTopUp, onBack }) {
  const [snapshot, setSnapshot] = useState(null);
  const [match, setMatch] = useState(null);
  const [busy, setBusy] = useState(false);
  const [socketState, setSocketState] = useState('connecting');
  const [error, setError] = useState('');
  const [entryBirr, setEntryBirr] = useState(100);
  const [clockNow, setClockNow] = useState(() => performance.now());
  const [landscapeFallback, setLandscapeFallback] = useState(false);
  const socketRef = useRef(null);
  const frameRef = useRef(null);
  const landscapeRequestRef = useRef(null);
  const landscapeSessionRef = useRef(false);
  const ownsFullscreenRef = useRef(false);
  const authenticatedRef = useRef(false);
  const matchRef = useRef(null);
  const timeoutSentRef = useRef('');
  const serverClockRef = useRef({ epochSeconds: Date.now() / 1000, monotonicMs: performance.now() });
  const userId = Number(profile?.id);

  const requestPoolLandscape = useCallback(() => {
    if (!window.matchMedia('(max-width: 700px), (max-height: 500px) and (pointer: coarse)').matches) return Promise.resolve();
    if (landscapeRequestRef.current) return landscapeRequestRef.current;

    const task = (async () => {
      const telegram = window.Telegram?.WebApp;
      const orientation = window.screen?.orientation;
      let fullscreenRequest;
      try {
        landscapeSessionRef.current = true;
        if (typeof telegram?.requestFullscreen === 'function') {
          ownsFullscreenRef.current = !telegram.isFullscreen;
          fullscreenRequest = telegram.requestFullscreen();
        } else if (typeof document.documentElement.requestFullscreen === 'function') {
          ownsFullscreenRef.current = !document.fullscreenElement;
          fullscreenRequest = document.documentElement.requestFullscreen();
        }
      } catch { /* Fullscreen is optional in browsers and older Telegram clients. */ }

      if (!orientation || typeof orientation.lock !== 'function') {
        setLandscapeFallback(true);
        return;
      }

      try {
        // Start this in the same user gesture as the Play/Join tap. Some browsers
        // only allow a landscape lock after fullscreen has been requested.
        let lockRequest;
        try { lockRequest = orientation.lock('landscape'); } catch (error) { lockRequest = Promise.reject(error); }
        try { await lockRequest; }
        catch {
          if (fullscreenRequest && typeof fullscreenRequest.then === 'function') {
            await Promise.resolve(fullscreenRequest).catch(() => {});
          } else if (typeof telegram?.onEvent === 'function' && !telegram.isFullscreen) {
            await new Promise((resolve) => {
              let settled = false;
              const finish = () => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                try { telegram.offEvent?.('fullscreenChanged', finish); } catch { /* Optional Telegram event cleanup. */ }
                try { telegram.offEvent?.('fullscreenFailed', finish); } catch { /* Optional Telegram event cleanup. */ }
                resolve();
              };
              const timer = window.setTimeout(finish, 800);
              try {
                telegram.onEvent('fullscreenChanged', finish);
                telegram.onEvent('fullscreenFailed', finish);
              } catch { finish(); }
            });
          }
          await orientation.lock('landscape');
        }
        setLandscapeFallback(false);
        if (orientation.type?.startsWith('landscape')) {
          try { telegram?.lockOrientation?.(); } catch { /* Telegram locking is an additional best-effort hold. */ }
        }
      } catch {
        // Keep the game playable without asking the user to rotate manually.
        setLandscapeFallback(true);
      }
    })();

    landscapeRequestRef.current = task;
    task.finally(() => {
      if (landscapeRequestRef.current === task) landscapeRequestRef.current = null;
    });
    return task;
  }, []);

  const releasePoolLandscape = useCallback(() => {
    if (!landscapeSessionRef.current) return;
    const telegram = window.Telegram?.WebApp;
    try { window.screen?.orientation?.unlock?.(); } catch { /* The lock may not have been granted. */ }
    try { telegram?.unlockOrientation?.(); } catch { /* Older Telegram clients may not expose this method. */ }
    if (ownsFullscreenRef.current) {
      try {
        if (typeof telegram?.exitFullscreen === 'function') telegram.exitFullscreen();
        else document.exitFullscreen?.();
      } catch { /* Fullscreen is optional. */ }
    }
    landscapeRequestRef.current = null;
    landscapeSessionRef.current = false;
    ownsFullscreenRef.current = false;
    setLandscapeFallback(false);
  }, []);

  useEffect(() => () => {
    document.body.classList.remove('pool-mobile-active', 'pool-mobile-rotated');
    if (!landscapeSessionRef.current) return;
    const telegram = window.Telegram?.WebApp;
    try { window.screen?.orientation?.unlock?.(); } catch { /* The lock may not have been granted. */ }
    try { telegram?.unlockOrientation?.(); } catch { /* Older Telegram clients may not expose this method. */ }
    if (ownsFullscreenRef.current) {
      try {
        if (typeof telegram?.exitFullscreen === 'function') telegram.exitFullscreen();
        else document.exitFullscreen?.();
      } catch { /* Fullscreen is optional. */ }
    }
  }, []);

  useEffect(() => { matchRef.current = match; }, [match]);

  const refresh = useCallback(async () => {
    const result = await api('/api/pool-online/bootstrap');
    setSnapshot(result);
    setEntryBirr((current) => Math.min(current, Math.max(0, result.balance)) || 0);
    onBalanceChange?.(result.balance);
    serverClockRef.current = { epochSeconds: Number(result.serverNow || Date.now() / 1000), monotonicMs: performance.now() };
    return result;
  }, [api, onBalanceChange]);

  const postFrame = useCallback((message) => {
    frameRef.current?.contentWindow?.postMessage(message, location.origin);
  }, []);

  const syncFrame = useCallback((next) => {
    if (!next || next.status === 'waiting' || next.status === 'cancelled') return;
    const seat = (next.players || []).findIndex((player) => Number(player.userId) === userId);
    if (seat < 0) return;
    postFrame({ type: 'pool-online-state', match: next, seat });
  }, [postFrame, userId]);

  useEffect(() => { syncFrame(match); }, [match, syncFrame]);

  useEffect(() => {
    let alive = true;
    api('/api/pool-online/bootstrap').then(async (result) => {
      if (!alive) return;
      setSnapshot(result);
      onBalanceChange?.(result.balance);
      serverClockRef.current = { epochSeconds: Number(result.serverNow || Date.now() / 1000), monotonicMs: performance.now() };
      const roomFromUrl = new URLSearchParams(location.search).get('room') || '';
      const roomFromStart = startParam?.startsWith('poolonline_') ? startParam.slice('poolonline_'.length) : '';
      const room = roomFromUrl || roomFromStart;
      if (room) {
        try {
          const existing = await api(`/api/pool-online/matches/${encodeURIComponent(room)}`);
          if (alive) setMatch(existing.match);
        } catch {
          try {
            const joined = await api(`/api/pool-online/matches/${encodeURIComponent(room)}/join`, { method: 'POST', body: '{}' });
            if (alive) setMatch(joined.match);
          } catch (joinError) { if (alive) setError(joinError.message); }
        }
      } else if (alive) setMatch(result.currentMatch || null);
    }).catch((bootstrapError) => { if (alive) setError(bootstrapError.message || 'Could not open 8-ball Pool.'); });
    return () => { alive = false; };
  }, [api, onBalanceChange, startParam]);

  const clearRoomLink = useCallback(() => {
    const url = new URL(location.href);
    url.searchParams.delete('room');
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  useEffect(() => {
    const url = new URL(location.href);
    if (match?.matchId) url.searchParams.set('room', match.matchId);
    else url.searchParams.delete('room');
    url.searchParams.set('game', 'pool-online');
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, [match?.matchId]);

  useEffect(() => {
    let stopped = false;
    let retryTimer;
    let socket;
    const connect = () => {
      if (stopped) return;
      const url = new URL('/api/pool-online/ws', location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(url);
      socketRef.current = socket;
      authenticatedRef.current = false;
      setSocketState('connecting');
      socket.onopen = () => {
        const auth = { type: 'auth', initData };
        if (!initData && config?.devMode) auth.demoUserId = devUser;
        socket.send(JSON.stringify(auth));
      };
      socket.onmessage = (event) => {
        let payload;
        try { payload = JSON.parse(event.data); } catch { return; }
        if (payload.type === 'shot_start') {
          if (matchRef.current?.matchId === payload.matchId) {
            postFrame({ type: 'pool-online-shot-start', turn: payload.turn, seat: payload.seat, shot: payload.shot });
          }
          return;
        }
        if (payload.type === 'authenticated') {
          authenticatedRef.current = true;
          setSocketState('live');
          if (matchRef.current?.matchId) socket.send(JSON.stringify({ type: 'subscribe', matchId: matchRef.current.matchId }));
          return;
        }
        if (payload.type === 'state') {
          const next = payload.match;
          if (!next) return;
          serverClockRef.current = { epochSeconds: Number(next.serverNow || Date.now() / 1000), monotonicMs: performance.now() };
          if (next.status === 'cancelled') {
            setMatch(null);
            setError(next.message || 'The quick match search ended. No entry was charged.');
            clearRoomLink();
            refresh().catch(() => {});
            return;
          }
          timeoutSentRef.current = '';
          setMatch(next);
          syncFrame(next);
          if (next.status === 'active' && matchRef.current?.status === 'waiting') refresh().catch(() => {});
          if (next.status === 'completed') refresh().catch(() => {});
          return;
        }
        if (payload.type === 'error') {
          const message = payload.error || 'The Pool server returned an error.';
          setError(message);
          postFrame({ type: 'pool-online-error', error: message });
          if (matchRef.current) syncFrame(matchRef.current);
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
  }, [initData, config?.devMode, devUser, refresh, syncFrame, postFrame, clearRoomLink]);

  useEffect(() => {
    if (!match?.matchId || !authenticatedRef.current || socketRef.current?.readyState !== WebSocket.OPEN) return;
    socketRef.current.send(JSON.stringify({ type: 'subscribe', matchId: match.matchId }));
  }, [match?.matchId, socketState]);

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(performance.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  const remaining = useMemo(() => {
    const deadline = match?.status === 'waiting' ? match?.searchDeadline : match?.turnDeadline;
    if (!deadline || !['active', 'waiting'].includes(match.status)) return null;
    const now = serverClockRef.current.epochSeconds + (clockNow - serverClockRef.current.monotonicMs) / 1000;
    return Math.max(0, Math.ceil(Number(deadline) - now));
  }, [match?.turnDeadline, match?.searchDeadline, match?.status, clockNow]);

  useEffect(() => {
    if (match?.status !== 'active' || remaining !== 0 || !match.matchId) return;
    const key = `${match.matchId}:${match.turn}`;
    if (timeoutSentRef.current === key) return;
    timeoutSentRef.current = key;
    if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: 'timeout' }));
  }, [match, remaining]);

  useEffect(() => {
    if (match?.status === 'active' && remaining !== null) postFrame({ type: 'pool-online-clock', secondsLeft: remaining });
  }, [match?.status, remaining, postFrame]);

  const sendShot = useCallback((shot) => {
    if (socketRef.current?.readyState !== WebSocket.OPEN || !authenticatedRef.current || !matchRef.current?.matchId) {
      const message = 'Reconnecting to the Pool server. Your shot was not sent.';
      setError(message);
      postFrame({ type: 'pool-online-error', error: message });
      return;
    }
    socketRef.current.send(JSON.stringify({ type: 'shot', shot }));
  }, [postFrame]);

  useEffect(() => {
    const receive = (event) => {
      if (event.origin !== location.origin || event.source !== frameRef.current?.contentWindow) return;
      if (event.data?.type === 'pool-online-ready' && matchRef.current) syncFrame(matchRef.current);
      if (event.data?.type === 'pool-online-shot-start' && socketRef.current?.readyState === WebSocket.OPEN) {
        socketRef.current.send(JSON.stringify({ type: 'shot_start', shot: event.data.shot, turn: event.data.turn }));
      }
      if (event.data?.type === 'pool-online-shot') sendShot(event.data.shot);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [sendShot, syncFrame]);

  const startMatchmaking = async () => {
    requestPoolLandscape();
    setBusy(true); setError('');
    try {
      const result = await api('/api/pool-online/matchmaking', { method: 'POST', body: JSON.stringify({ entryBirr: Number(entryBirr) }) });
      setMatch(result.match);
      if (authenticatedRef.current && socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: 'subscribe', matchId: result.match.matchId }));
      await refresh();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const createRoom = async () => {
    requestPoolLandscape();
    setBusy(true); setError('');
    try {
      const result = await api('/api/pool-online/rooms', { method: 'POST', body: JSON.stringify({ entryBirr: Number(entryBirr) }) });
      setMatch(result.match);
      if (authenticatedRef.current && socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: 'subscribe', matchId: result.match.matchId }));
      await refresh();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const joinRoom = async (roomId) => {
    requestPoolLandscape();
    setBusy(true); setError('');
    try {
      const result = await api(`/api/pool-online/matches/${encodeURIComponent(roomId)}/join`, { method: 'POST', body: '{}' });
      setMatch(result.match);
      if (authenticatedRef.current && socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: 'subscribe', matchId: result.match.matchId }));
      await refresh();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const leaveWaitingRoom = async () => {
    if (!match?.matchId) return;
    setBusy(true);
    try {
      await api(`/api/pool-online/matches/${encodeURIComponent(match.matchId)}/leave`, { method: 'POST', body: '{}' });
      setMatch(null); clearRoomLink(); await refresh();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const shareRoom = async () => {
    if (!match?.matchId) return;
    const bot = config?.botUsername;
    const url = bot ? `https://t.me/${bot}?start=poolonline_${match.matchId}` : `${location.origin}${location.pathname}?game=pool-online&room=${match.matchId}`;
    try { await navigator.clipboard.writeText(url); setError('Invite link copied. Send it to your friend.'); }
    catch { setError(url); }
  };

  const resign = () => {
    if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: 'resign' }));
  };
  const playerSeat = (match?.players || []).findIndex((player) => Number(player.userId) === userId);
  const isActive = match?.status === 'active';
  const isWaiting = match?.status === 'waiting';
  const isComplete = match?.status === 'completed';
  const turnName = match?.players?.[match?.currentPlayerIndex || 0]?.name || 'Waiting';
  const pot = Number(match?.entryBirr || 0) * 2;
  const fee = Math.floor(pot * Number(match?.feePercent || 0) / 100);
  const prize = pot - fee;
  const timeoutLimit = snapshot?.timeoutLimit || config?.poolOnlineTimeoutLimit || 3;

  useEffect(() => {
    if (match?.status === 'completed' || !match) releasePoolLandscape();
  }, [match?.status, match?.matchId, releasePoolLandscape]);

  useEffect(() => {
    if (isActive) requestPoolLandscape();
  }, [isActive, requestPoolLandscape]);

  useEffect(() => {
    const mobile = window.matchMedia('(max-width: 700px), (max-height: 500px) and (pointer: coarse)');
    const updateFullscreen = () => document.body.classList.toggle('pool-mobile-active', Boolean(isActive && mobile.matches));
    const updateRotationFallback = () => document.body.classList.toggle('pool-mobile-rotated', Boolean(isActive && mobile.matches && landscapeFallback && !window.screen?.orientation?.type?.startsWith('landscape')));
    updateFullscreen();
    updateRotationFallback();
    mobile.addEventListener?.('change', updateFullscreen);
    mobile.addEventListener?.('change', updateRotationFallback);
    const orientation = window.screen?.orientation;
    const onOrientationChange = () => {
      if (orientation?.type?.startsWith('landscape')) {
        setLandscapeFallback(false);
        try { window.Telegram?.WebApp?.lockOrientation?.(); } catch { /* Optional Telegram orientation hold. */ }
      }
      updateRotationFallback();
    };
    orientation?.addEventListener?.('change', onOrientationChange);
    return () => {
      mobile.removeEventListener?.('change', updateFullscreen);
      mobile.removeEventListener?.('change', updateRotationFallback);
      orientation?.removeEventListener?.('change', onOrientationChange);
      document.body.classList.remove('pool-mobile-active', 'pool-mobile-rotated');
    };
  }, [isActive, landscapeFallback]);

  return <div className="boardgame-page pool-online-page">
    <div className="boardgame-page-heading"><div><span className="eyebrow">AB PRIZE · LIVE POOL</span><h2>8-ball Pool</h2><p>Play a live two-player match, invite a friend, or join an open table. Each shot is checked by the server.</p></div><div className={`boardgame-live-pill ${socketState}`}><i />{socketState === 'live' ? <><Wifi size={14} /> Connected</> : socketState === 'offline' ? <><WifiOff size={14} /> Reconnecting</> : <><LoaderCircle size={14} className="spin" /> Connecting</>}</div></div>

    {error && <div className={`boardgame-alert ${error.includes('copied') ? 'success' : ''}`}><span>{error}</span><button onClick={() => setError('')}>Dismiss</button></div>}

    {isActive && <section className="boardgame-match-card pool-online-match">
      <div className="pool-mobile-toolbar"><button onClick={onBack} aria-label="Back to lobby"><ArrowLeft size={17} /></button><div className="pool-mobile-turn-copy"><strong>{turnName}{match.currentPlayerIndex === playerSeat ? ' · You' : ''}</strong><small>{match.message || `${money(prize)} prize · ${match.groups?.[playerSeat] === 's' ? 'Solids 1–7' : match.groups?.[playerSeat] === 't' ? 'Stripes 9–15' : 'Open table'}`}</small></div><div className={`pool-mobile-clock ${remaining <= 10 ? 'low' : ''}`}><Clock3 size={14} /><strong>{remaining ?? 0}s</strong></div><button onClick={resign} aria-label="Resign match"><Flag size={15} /></button></div>
      <div className="boardgame-match-top"><div><span className="eyebrow">LIVE 8-BALL POOL · 2 PLAYERS</span><h3>{turnName}{match.currentPlayerIndex === playerSeat ? ' · your shot' : ' to shoot'}</h3><p>{money(pot)} pot · {match.feePercent}% service fee · {money(prize)} to winner</p></div><div className={`boardgame-turn-timer ${remaining <= 10 ? 'low' : ''}`}><Clock3 size={16} /><strong>{remaining ?? 0}s</strong><small>for this shot</small></div></div>
      <div className="boardgame-player-strip pool-online-player-strip">{(match.players || []).map((player, index) => {
        const pocketed = Array.isArray(match.pocketedBySeat?.[index]) ? match.pocketedBySeat[index] : [];
        const group = match.groups?.[index];
        const ballNumbers = group === 's' ? [1, 2, 3, 4, 5, 6, 7] : group === 't' ? [9, 10, 11, 12, 13, 14, 15] : [];
        const pocketedGroupBalls = ballNumbers.filter((number) => match.balls?.some((ball) => Number(ball.n) === number && ball.in));
        const ballsLeft = ballNumbers.length - pocketedGroupBalls.length;
        const ballSummary = group ? `${group === 's' ? 'Solids' : 'Stripes'} · ${ballsLeft === 0 ? '8 next' : `${ballsLeft} left`} · ${pocketedGroupBalls.length} potted` : `Open table · ${pocketed.length} potted`;
        return <div className={`boardgame-player-chip ${index === match.currentPlayerIndex ? 'is-turn' : ''}`} key={player.userId}>
          <PlayerAvatar name={player.name} photoUrl={player.photoUrl} className="boardgame-player-avatar" />
          <strong>{Number(player.userId) === userId ? `${player.name} · You` : player.name}</strong>
          <small>{ballSummary} · {match.missedTurns?.[index] || 0}/{timeoutLimit} timeouts</small>
          {group ? <div className="pool-online-group-balls" aria-label={`${player.name}: ${ballsLeft} ${group === 's' ? 'solid' : 'stripe'} balls left`}>
            {ballNumbers.map((number) => {
              const isPocketed = pocketedGroupBalls.includes(number);
              return <span key={number} className={`pool-online-pocketed-ball ${number > 8 ? 'stripe' : ''} ${isPocketed ? 'is-pocketed' : ''}`} style={{ '--pool-ball-color': ['#fff', '#f1c232', '#2962b8', '#d44843', '#783fa2', '#ef8532', '#31975d', '#8b352e'][number % 8] }} title={`Ball ${number}${isPocketed ? ' · pocketed' : ' · on table'}`}>{number}</span>;
            })}
          </div> : <div className="pool-online-group-balls is-open"><span>Group set after a legal pot</span></div>}
          <div className="pool-online-pocketed-tray" aria-label={`Balls pocketed by ${player.name}`}>
            <span className="pool-online-pocketed-label">Potted by {Number(player.userId) === userId ? 'you' : 'opponent'}</span>
            {pocketed.length ? pocketed.map((number) => <span key={number} className={`pool-online-pocketed-ball ${number === 8 ? 'eight' : ''} ${number > 8 && number < 16 ? 'stripe' : ''}`} style={{ '--pool-ball-color': number === 8 ? '#111318' : ['#fff', '#f1c232', '#2962b8', '#d44843', '#783fa2', '#ef8532', '#31975d', '#8b352e'][number % 8] }} title={`Ball ${number}`}>{number}</span>) : <span className="pool-online-pocketed-empty">—</span>}
            {match.lastShot?.seat === index && match.lastShot?.scratch ? <span className="pool-online-scratch-label">Scratch</span> : null}
          </div>
        </div>;
      })}</div>
      {match.message && <div className="pool-online-game-message">{match.message}</div>}
      <div className="pool-online-rules"><strong>Shot rules</strong><span>Hit your group first and pocket only your group. A scratch or opponent ball hit passes the turn; after a scratch, the incoming player places the cue ball anywhere. At zero, the shot locks and the turn passes.</span></div>
      <div className="pool-online-frame-wrap"><iframe ref={frameRef} title="Online 8-ball Pool table" src="/pool-online.html?online=1&embed=1" onLoad={() => syncFrame(match)} allow="autoplay" /></div>
      <div className="boardgame-match-footer"><span><ShieldCheck size={14} /> Shot physics and match result are checked by the server.</span><button className="boardgame-resign-button" onClick={resign}><Flag size={14} /> Resign match</button></div>
    </section>}

    {isWaiting && <section className="boardgame-wait-card pool-online-wait"><div className="boardgame-wait-icon">🎱</div><span className="eyebrow">ROOM READY</span><h3>Waiting for your opponent</h3><p>Share your room link. The entry is only taken after the second player joins.</p><div className="boardgame-wait-details"><span>Entry per player</span><strong>{money(match.entryBirr)}</strong><span>Room</span><code>{match.matchId}</code><span>Search closes</span><strong>{remaining ?? '∞'}{remaining === null ? '' : 's'}</strong></div><div className="boardgame-action-row"><button className="button button-primary" onClick={shareRoom}><Copy size={15} /> Copy invite link</button><button className="button button-soft" onClick={leaveWaitingRoom} disabled={busy}><DoorOpen size={15} /> Leave room</button></div></section>}

    {isComplete && <section className={`boardgame-result-card ${playerSeat === match.winnerIndex ? 'won' : 'lost'} pool-online-result`}><div className="boardgame-result-icon">{playerSeat === match.winnerIndex ? <Trophy size={26} /> : <Flag size={24} />}</div><span className="eyebrow">{playerSeat === match.winnerIndex ? 'VICTORY' : 'MATCH COMPLETE'}</span><h3>{playerSeat === match.winnerIndex ? 'You won.' : `${match.players?.[match.winnerIndex]?.name || 'Your opponent'} won.`}</h3><p>{match.message || `Winner payout: ${money(match.prizeBirr)}.`}</p><div className="pool-online-result-amount">Winner received <strong>{money(match.prizeBirr)}</strong></div><div className="boardgame-action-row"><button className="button button-primary" onClick={startMatchmaking} disabled={busy}><RefreshCw size={15} /> Find another match</button><button className="button button-soft" onClick={() => { setMatch(null); clearRoomLink(); refresh().catch(() => {}); }}>Back to lobby</button></div></section>}

    {!match && <div className="boardgame-lobby-grid">
      <section className="boardgame-lobby-card boardgame-start-card"><div className="boardgame-card-title"><span className="boardgame-icon pool-online-icon">🎱</span><div><span className="eyebrow">FIND YOUR TABLE</span><h3>Start a match</h3></div></div><p>Quick match pairs you with a player choosing the same entry. Or create a private room and share its Telegram link.</p>
        <label className="boardgame-entry-label">ENTRY PER PLAYER <span className="boardgame-balance-short"><Wallet size={14} /> {money(snapshot?.balance ?? profile?.balance)}</span></label><div className="boardgame-entry-options">{[0, 50, 100, 200, 500, 1000].map((amount) => <button key={amount} className={Number(entryBirr) === amount ? 'selected' : ''} onClick={() => setEntryBirr(amount)}>{amount === 0 ? 'Free' : money(amount)}</button>)}</div><label className="boardgame-custom-entry">Custom entry<input type="number" min="0" max="1000000" step="10" value={entryBirr} onChange={(event) => setEntryBirr(Math.max(0, Math.min(1000000, Number(event.target.value) || 0)))} /></label>
        <div className="boardgame-prize-preview"><span>2 player pot <strong>{money(Number(entryBirr) * 2)}</strong></span><span>Service fee <strong>{snapshot?.feePercent || 0}%</strong></span><span>Winner receives <strong>{money(Math.floor(Number(entryBirr) * 2 * (100 - Number(snapshot?.feePercent || 0)) / 100))}</strong></span></div>
        {Number(entryBirr) > Number(snapshot?.balance ?? profile?.balance ?? 0) && <button className="boardgame-fund-link" onClick={onOpenTopUp}>Add funds to cover this entry <ArrowRight size={14} /></button>}
        <div className="boardgame-action-row"><button className="button button-primary" onClick={startMatchmaking} disabled={busy || (Number(entryBirr) > Number(snapshot?.balance ?? profile?.balance ?? 0))}><Swords size={15} /> {busy ? 'Finding…' : 'Quick match'}</button><button className="button button-soft" onClick={createRoom} disabled={busy || (Number(entryBirr) > Number(snapshot?.balance ?? profile?.balance ?? 0))}><Plus size={15} /> Private room</button></div>
        <small className="boardgame-rules-note"><ShieldCheck size={13} /> 45 seconds for each shot. Three timed-out turns means a forfeit. Refreshing reconnects to your table.</small>
      </section>
      <section className="boardgame-lobby-card boardgame-open-card"><div className="boardgame-card-title"><span className="boardgame-icon open"><Users size={19} /></span><div><span className="eyebrow">OPEN TABLES</span><h3>Join a room</h3></div><button className="boardgame-refresh" onClick={() => refresh().catch((e) => setError(e.message))} aria-label="Refresh rooms"><RefreshCw size={15} /></button></div>{snapshot?.openRooms?.length ? <div className="boardgame-room-list">{snapshot.openRooms.map((room) => <div className="boardgame-room-row" key={room.id}><div><strong>{money(room.entry_birr)} entry</strong><span>1 player · {room.id}</span></div><button className="button button-soft button-small" onClick={() => joinRoom(room.id)} disabled={busy || room.joined}>Join <ArrowRight size={13} /></button></div>)}</div> : <div className="boardgame-empty"><div className="boardgame-empty-icon">🎱</div><strong>No open Pool rooms yet</strong><span>Start a quick match or invite a friend to a private table.</span></div>}
        <div className="boardgame-history"><div className="boardgame-history-title"><span className="eyebrow">YOUR RECENT MATCHES</span><button onClick={() => refresh().catch((e) => setError(e.message))}>Refresh</button></div>{snapshot?.history?.length ? snapshot.history.slice(0, 5).map((item) => <div className="boardgame-history-row" key={item.id}><span className={`boardgame-history-dot ${item.outcome}`} /><strong>{item.outcome === 'win' ? 'Win' : 'Loss'}</strong><span>{money(item.entryBirr)} entry</span><b className={item.netBirr >= 0 ? 'positive' : ''}>{item.netBirr > 0 ? '+' : ''}{money(item.netBirr)}</b></div>) : <div className="boardgame-history-empty">Completed Pool matches will appear here.</div>}</div>
      </section>
    </div>}
    <div className="boardgame-turn-rule"><Clock3 size={15} /> Each shot has a server countdown of {snapshot?.turnSeconds || config?.poolOnlineTurnSeconds || 45} seconds. Three timeouts forfeit the match.</div>
    <div className="boardgame-page-bottom"><button className="button button-soft" onClick={onBack}><ArrowLeft size={15} /> Arcade</button><span>Online 8-ball Pool · 2 players · Birr wallet stakes</span></div>
  </div>;
}
