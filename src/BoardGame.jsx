import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Clock3, Copy, Crown, DoorOpen, Flag, Link2, LoaderCircle, Plus, RefreshCw, ShieldCheck, Swords, Trophy, Users, Wallet, Wifi, WifiOff } from 'lucide-react';
import './boardgames.css';

const money = (value) => `Br ${Number(value || 0).toLocaleString('en-US')}`;
const TITLE = { chess: 'Chess', checkers: 'Checkers' };

export default function BoardGamePage({ gameCode, api, profile, config, initData, devUser, startParam, onBalanceChange, onOpenTopUp, onBack }) {
  const title = TITLE[gameCode] || 'Board game';
  const [snapshot, setSnapshot] = useState(null);
  const [match, setMatch] = useState(null);
  const [busy, setBusy] = useState(false);
  const [socketState, setSocketState] = useState('connecting');
  const [error, setError] = useState('');
  const [entryBirr, setEntryBirr] = useState(100);
  const [clockNow, setClockNow] = useState(() => performance.now());
  const socketRef = useRef(null);
  const frameRef = useRef(null);
  const authenticatedRef = useRef(false);
  const matchRef = useRef(null);
  const timeoutSentRef = useRef('');
  const serverClockRef = useRef({ epochSeconds: Date.now() / 1000, monotonicMs: performance.now() });
  const userId = Number(profile?.id);

  useEffect(() => { matchRef.current = match; }, [match]);

  const refresh = useCallback(async () => {
    const result = await api(`/api/boardgames/bootstrap?game=${gameCode}`);
    setSnapshot(result);
    setEntryBirr((current) => Math.min(current, Math.max(0, result.balance)) || 0);
    onBalanceChange?.(result.balance);
    serverClockRef.current = { epochSeconds: Number(result.serverNow || Date.now() / 1000), monotonicMs: performance.now() };
    return result;
  }, [api, gameCode, onBalanceChange]);

  useEffect(() => {
    let alive = true;
    api(`/api/boardgames/bootstrap?game=${gameCode}`).then(async (result) => {
      if (!alive) return;
      setSnapshot(result);
      onBalanceChange?.(result.balance);
      serverClockRef.current = { epochSeconds: Number(result.serverNow || Date.now() / 1000), monotonicMs: performance.now() };
      const roomFromUrl = new URLSearchParams(location.search).get('room') || '';
      const roomFromStart = startParam?.startsWith(`${gameCode}_`) ? startParam.slice(gameCode.length + 1) : '';
      const room = roomFromUrl || roomFromStart;
      if (room) {
        try {
          const joined = await api(`/api/boardgames/matches/${encodeURIComponent(room)}`);
          if (alive) setMatch(joined.match);
        } catch {
          try {
            const joined = await api(`/api/boardgames/${gameCode}/matches/${encodeURIComponent(room)}/join`, { method: 'POST', body: '{}' });
            if (alive) setMatch(joined.match);
          } catch (joinError) { if (alive) setError(joinError.message); }
        }
      } else if (alive) setMatch(result.currentMatch || null);
    }).catch((bootstrapError) => { if (alive) setError(bootstrapError.message || `Could not open ${title}.`); });
    return () => { alive = false; };
  }, [api, gameCode, onBalanceChange, startParam, title]);

  const postFrame = useCallback((message) => {
    frameRef.current?.contentWindow?.postMessage(message, location.origin);
  }, []);

  const syncFrame = useCallback((next) => {
    if (!next || next.status === 'waiting' || next.status === 'cancelled') return;
    const seat = (next.players || []).findIndex((player) => Number(player.userId) === userId);
    if (seat < 0) return;
    const now = serverClockRef.current.epochSeconds + (performance.now() - serverClockRef.current.monotonicMs) / 1000;
    postFrame({ type: 'boardgame-state', match: next, seat, secondsLeft: Math.max(0, Math.ceil((Number(next.turnDeadline || now) - now))) });
  }, [postFrame, userId]);

  useEffect(() => { syncFrame(match); }, [match, syncFrame]);

  useEffect(() => {
    let stopped = false;
    let retryTimer;
    let socket;
    const connect = () => {
      if (stopped) return;
      const url = new URL('/api/boardgames/ws', location.href);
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
          const message = payload.error || `The ${title} server returned an error.`;
          setError(message);
          postFrame({ type: 'boardgame-error', error: message });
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
  }, [initData, config?.devMode, devUser, refresh, syncFrame, title, postFrame]);

  useEffect(() => {
    if (!match?.matchId || !authenticatedRef.current || socketRef.current?.readyState !== WebSocket.OPEN) return;
    socketRef.current.send(JSON.stringify({ type: 'subscribe', matchId: match.matchId }));
  }, [match?.matchId, socketState]);

  const clearRoomLink = useCallback(() => {
    const url = new URL(location.href);
    url.searchParams.delete('room');
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  useEffect(() => {
    const url = new URL(location.href);
    if (match?.matchId) url.searchParams.set('room', match.matchId);
    else url.searchParams.delete('room');
    url.searchParams.set('game', gameCode);
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, [match?.matchId, gameCode]);

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(performance.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  const remaining = useMemo(() => {
    if (!match?.turnDeadline || !['active', 'waiting'].includes(match.status)) return null;
    const now = serverClockRef.current.epochSeconds + (clockNow - serverClockRef.current.monotonicMs) / 1000;
    return Math.max(0, Math.ceil(Number(match.turnDeadline) - now));
  }, [match?.turnDeadline, match?.status, clockNow]);

  useEffect(() => {
    if (match?.status !== 'active' || remaining !== 0 || !match.matchId) return;
    const key = `${match.matchId}:${match.turn}`;
    if (timeoutSentRef.current === key) return;
    timeoutSentRef.current = key;
    if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: 'timeout' }));
  }, [match, remaining]);

  const sendAction = useCallback((message) => {
    if (socketRef.current?.readyState !== WebSocket.OPEN || !authenticatedRef.current || !matchRef.current?.matchId) {
      const reconnectMessage = 'Reconnecting to the game server. Your move was not sent.';
      setError(reconnectMessage);
      postFrame({ type: 'boardgame-error', error: reconnectMessage });
      return;
    }
    socketRef.current.send(JSON.stringify({ type: 'move', action: message.action }));
  }, [postFrame]);

  useEffect(() => {
    if (match?.status === 'active' && remaining !== null) postFrame({ type: 'boardgame-clock', secondsLeft: remaining });
  }, [match?.status, remaining, postFrame]);

  useEffect(() => {
    const receive = (event) => {
      if (event.origin !== location.origin || event.source !== frameRef.current?.contentWindow) return;
      if (event.data?.type === 'boardgame-ready' && matchRef.current) syncFrame(matchRef.current);
      if (event.data?.type === 'boardgame-action') sendAction(event.data);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [sendAction, syncFrame]);

  const refreshRooms = async () => {
    const result = await refresh();
    setSnapshot(result);
  };

  const startMatchmaking = async () => {
    setBusy(true); setError('');
    try {
      const result = await api(`/api/boardgames/${gameCode}/matchmaking`, { method: 'POST', body: JSON.stringify({ entryBirr: Number(entryBirr) }) });
      setMatch(result.match);
      if (authenticatedRef.current && socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: 'subscribe', matchId: result.match.matchId }));
      await refresh();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const createRoom = async () => {
    setBusy(true); setError('');
    try {
      const result = await api(`/api/boardgames/${gameCode}/rooms`, { method: 'POST', body: JSON.stringify({ entryBirr: Number(entryBirr) }) });
      setMatch(result.match);
      if (authenticatedRef.current && socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: 'subscribe', matchId: result.match.matchId }));
      await refresh();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const joinRoom = async (roomId) => {
    setBusy(true); setError('');
    try {
      const result = await api(`/api/boardgames/${gameCode}/matches/${encodeURIComponent(roomId)}/join`, { method: 'POST', body: '{}' });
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
      await api(`/api/boardgames/matches/${encodeURIComponent(match.matchId)}/leave`, { method: 'POST', body: '{}' });
      setMatch(null); clearRoomLink(); await refresh();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const shareRoom = async () => {
    if (!match?.matchId) return;
    const bot = config?.botUsername;
    const url = bot ? `https://t.me/${bot}?start=${gameCode}_${match.matchId}` : `${location.origin}${location.pathname}?game=${gameCode}&room=${match.matchId}`;
    try { await navigator.clipboard.writeText(url); setError('Invite link copied. Send it to your friend.'); }
    catch { setError(url); }
  };

  const playerSeat = (match?.players || []).findIndex((player) => Number(player.userId) === userId);
  const isActive = match?.status === 'active';
  const isWaiting = match?.status === 'waiting';
  const isComplete = match?.status === 'completed';
  const turnName = match?.players?.[match?.currentPlayerIndex || 0]?.name || 'Waiting';
  const pot = Number(match?.entryBirr || 0) * 2;
  const fee = Math.floor(pot * Number(match?.feePercent || 0) / 100);
  const prize = pot - fee;

  return <div className="boardgame-page">
    <div className="boardgame-page-heading"><div><span className="eyebrow">AB PRIZE · ONLINE TABLES</span><h2>{title}</h2><p>Play a live two-player match, invite someone to a private room, or join an open table.</p></div><div className={`boardgame-live-pill ${socketState}`}><i />{socketState === 'live' ? <><Wifi size={14} /> Connected</> : socketState === 'offline' ? <><WifiOff size={14} /> Reconnecting</> : <><LoaderCircle size={14} className="spin" /> Connecting</>}</div></div>

    {error && <div className={`boardgame-alert ${error.includes('copied') ? 'success' : ''}`}><span>{error}</span><button onClick={() => setError('')}>Dismiss</button></div>}

    {isActive && <section className="boardgame-match-card">
      <div className="boardgame-match-top"><div><span className="eyebrow">LIVE {title.toUpperCase()} · 2 PLAYERS</span><h3>{turnName} to move</h3><p>{money(pot)} pot · {match.feePercent}% service fee · {money(prize)} to winner</p></div><div className="boardgame-turn-timer"><Clock3 size={16} /><strong>{remaining ?? 0}s</strong><small>for this turn</small></div></div>
      <div className="boardgame-player-strip">{(match.players || []).map((player, index) => <div className={`boardgame-player-chip ${index === match.currentPlayerIndex ? 'is-turn' : ''}`} key={player.userId}><span>{index === 0 ? (gameCode === 'chess' ? '♔' : 'Cream') : (gameCode === 'chess' ? '♚' : 'Orange')}</span><strong>{Number(player.userId) === userId ? `${player.name} · You` : player.name}</strong><small>{gameCode === 'chess' ? (index === 0 ? 'White' : 'Black') : (index === 0 ? 'Cream' : 'Orange')}{match.missedTurns?.[index] ? ` · ${match.missedTurns[index]}/3 missed turns` : ''}</small></div>)}</div>
      <div className="boardgame-frame-wrap"><iframe ref={frameRef} title={`${title} game board`} src={`/${gameCode}-online.html?online=1`} onLoad={() => syncFrame(match)} allow="fullscreen" /></div>
      <div className="boardgame-match-footer"><span><ShieldCheck size={14} /> Moves are checked by the game server.</span><button className="boardgame-resign-button" onClick={() => { if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: 'resign' })); }}> <Flag size={14} /> Resign match</button></div>
    </section>}

    {isWaiting && <section className="boardgame-wait-card"><div className="boardgame-wait-icon"><Users size={24} /></div><span className="eyebrow">ROOM READY</span><h3>Waiting for your opponent</h3><p>Share the room link with a friend. The entry is only taken when the second player joins.</p><div className="boardgame-wait-details"><span>Entry per player</span><strong>{money(match.entryBirr)}</strong><span>Room</span><code>{match.matchId}</code><span>Search closes</span><strong>{remaining ?? '∞'}{remaining === null ? '' : 's'}</strong></div><div className="boardgame-action-row"><button className="button button-primary" onClick={shareRoom}><Copy size={15} /> Copy invite link</button><button className="button button-soft" onClick={leaveWaitingRoom} disabled={busy}><DoorOpen size={15} /> Leave room</button></div></section>}

    {isComplete && <section className={`boardgame-result-card ${match.result === 'draw' ? 'draw' : playerSeat === match.winnerIndex ? 'won' : 'lost'}`}><div className="boardgame-result-icon">{match.result === 'draw' ? <Swords size={25} /> : playerSeat === match.winnerIndex ? <Trophy size={26} /> : <Flag size={24} />}</div><span className="eyebrow">{match.result === 'draw' ? 'MATCH DRAW' : playerSeat === match.winnerIndex ? 'VICTORY' : 'MATCH COMPLETE'}</span><h3>{match.result === 'draw' ? 'A draw.' : playerSeat === match.winnerIndex ? 'You won.' : `${match.players?.[match.winnerIndex]?.name || 'Your opponent'} won.`}</h3><p>{match.message || (match.result === 'draw' ? 'Your entry was returned.' : `Winner payout: ${money(match.prizeBirr)}.`)}</p><div className="boardgame-action-row"><button className="button button-primary" onClick={startMatchmaking} disabled={busy}><RefreshCw size={15} /> Find another match</button><button className="button button-soft" onClick={() => { setMatch(null); clearRoomLink(); refresh().catch(() => {}); }}>Back to lobby</button></div></section>}

    {!match && <div className="boardgame-lobby-grid">
      <section className="boardgame-lobby-card boardgame-start-card"><div className="boardgame-card-title"><span className="boardgame-icon"><Swords size={19} /></span><div><span className="eyebrow">FIND YOUR TABLE</span><h3>Start a match</h3></div></div><p>Quick match seats you with someone choosing the same entry. Or create a private room and share its link.</p>
        <label className="boardgame-entry-label">ENTRY PER PLAYER <span className="boardgame-balance-short"><Wallet size={14} /> {money(snapshot?.balance ?? profile?.balance)}</span></label><div className="boardgame-entry-options">{[0, 50, 100, 200, 500, 1000].map((amount) => <button key={amount} className={Number(entryBirr) === amount ? 'selected' : ''} onClick={() => setEntryBirr(amount)}>{amount === 0 ? 'Free' : money(amount)}</button>)}</div><label className="boardgame-custom-entry">Custom entry<input type="number" min="0" max="1000000" step="10" value={entryBirr} onChange={(event) => setEntryBirr(Math.max(0, Math.min(1000000, Number(event.target.value) || 0)))} /></label>
        <div className="boardgame-prize-preview"><span>2 player pot <strong>{money(Number(entryBirr) * 2)}</strong></span><span>Service fee <strong>{snapshot?.feePercent || 0}%</strong></span><span>Winner receives <strong>{money(Math.floor(Number(entryBirr) * 2 * (100 - Number(snapshot?.feePercent || 0)) / 100))}</strong></span></div>
        {Number(entryBirr) > Number(snapshot?.balance ?? profile?.balance ?? 0) && <button className="boardgame-fund-link" onClick={onOpenTopUp}>Add funds to cover this entry <ArrowRight size={14} /></button>}
        <div className="boardgame-action-row"><button className="button button-primary" onClick={startMatchmaking} disabled={busy || (Number(entryBirr) > Number(snapshot?.balance ?? profile?.balance ?? 0))}><Swords size={15} /> {busy ? 'Finding…' : 'Quick match'}</button><button className="button button-soft" onClick={createRoom} disabled={busy || (Number(entryBirr) > Number(snapshot?.balance ?? profile?.balance ?? 0))}><Plus size={15} /> Private room</button></div>
        <small className="boardgame-rules-note"><ShieldCheck size={13} /> The stakes lock only when both players are seated. Disconnects can be recovered by reopening this game.</small>
      </section>
      <section className="boardgame-lobby-card boardgame-open-card"><div className="boardgame-card-title"><span className="boardgame-icon open"><Users size={19} /></span><div><span className="eyebrow">OPEN TABLES</span><h3>Join a room</h3></div><button className="boardgame-refresh" onClick={() => refreshRooms().catch((e) => setError(e.message))} aria-label="Refresh rooms"><RefreshCw size={15} /></button></div>{snapshot?.openRooms?.length ? <div className="boardgame-room-list">{snapshot.openRooms.map((room) => <div className="boardgame-room-row" key={room.id}><div><strong>{money(room.entry_birr)} entry</strong><span>1 player · {room.id}</span></div><button className="button button-soft button-small" onClick={() => joinRoom(room.id)} disabled={busy || room.joined}>Join <ArrowRight size={13} /></button></div>)}</div> : <div className="boardgame-empty"><div className="boardgame-empty-icon">♟</div><strong>No public rooms waiting</strong><span>Start a quick match or invite a friend to a private room.</span></div>}
        <div className="boardgame-history"><div className="boardgame-history-title"><span className="eyebrow">YOUR RECENT MATCHES</span><button onClick={() => refreshRooms().catch((e) => setError(e.message))}>Refresh</button></div>{snapshot?.history?.length ? snapshot.history.slice(0, 5).map((item) => <div className="boardgame-history-row" key={item.id}><span className={`boardgame-history-dot ${item.outcome}`} /><strong>{item.outcome === 'win' ? 'Win' : item.outcome === 'draw' ? 'Draw' : 'Loss'}</strong><span>{money(item.entryBirr)} entry</span><b className={item.netBirr >= 0 ? 'positive' : ''}>{item.netBirr > 0 ? '+' : ''}{money(item.netBirr)}</b></div>) : <div className="boardgame-history-empty">Completed match results will appear here.</div>}</div>
      </section>
    </div>}
    <div className="boardgame-turn-rule"><Clock3 size={15} /> Each turn has a server countdown ({(snapshot?.turnSeconds || config?.boardGamesTurnSeconds || 45) >= 60 ? `${Math.floor((snapshot?.turnSeconds || config?.boardGamesTurnSeconds || 45) / 60)} minutes` : `${snapshot?.turnSeconds || config?.boardGamesTurnSeconds || 45} seconds`}). Three missed turns forfeit the match.</div>
    <div className="boardgame-page-bottom"><button className="button button-soft" onClick={onBack}><ArrowLeft size={15} /> Arcade</button><span>Online {title} · Two players · Birr wallet stakes</span></div>
  </div>;
}
