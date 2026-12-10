import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BadgeCheck, Clock3, Coins, Copy, Gamepad2, History, Link2, LockKeyhole, Plus, RefreshCw, ShieldCheck, Swords, Trophy, Users, Wifi, WifiOff, X } from 'lucide-react';
import './ludo.css';

const TRACK = [
  [6,1],[6,2],[6,3],[6,4],[6,5],[5,6],[4,6],[3,6],[2,6],[1,6],[0,6],[0,7],[0,8],
  [1,8],[2,8],[3,8],[4,8],[5,8],[6,9],[6,10],[6,11],[6,12],[6,13],[6,14],[7,14],
  [8,14],[8,13],[8,12],[8,11],[8,10],[8,9],[9,8],[10,8],[11,8],[12,8],[13,8],[14,8],
  [14,7],[14,6],[13,6],[12,6],[11,6],[10,6],[9,6],[8,5],[8,4],[8,3],[8,2],[8,1],[8,0],[7,0],[6,0],
];
const OFFSETS = { red: 0, green: 13, yellow: 26, blue: 39 };
const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const START_ARROWS = { 0: ['→', 'red'], 13: ['↓', 'green'], 26: ['←', 'yellow'], 39: ['↑', 'blue'] };
const HOME = {
  red: [[7,1],[7,2],[7,3],[7,4],[7,5],[7,6]],
  green: [[1,7],[2,7],[3,7],[4,7],[5,7],[6,7]],
  yellow: [[7,13],[7,12],[7,11],[7,10],[7,9],[7,8]],
  blue: [[13,7],[12,7],[11,7],[10,7],[9,7],[8,7]],
};
const YARD = {
  red: [[1,1],[1,4],[4,1],[4,4]],
  green: [[1,10],[1,13],[4,10],[4,13]],
  yellow: [[10,10],[10,13],[13,10],[13,13]],
  blue: [[10,1],[10,4],[13,1],[13,4]],
};
const DIE_DOTS = { 1: [4], 2: [0,8], 3: [0,4,8], 4: [0,2,6,8], 5: [0,2,4,6,8], 6: [0,2,3,5,6,8] };
const coordKey = (coord) => `${coord[0]}-${coord[1]}`;
const BOARD_PREVIEW = { players: ['red', 'green', 'yellow', 'blue'].map((color, index) => ({ color, name: `Player ${index + 1}`, userId: -index - 1, tokens: [-1, -1, -1, -1] })), currentPlayerIndex: 0, validMoves: [] };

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

function tokenCoord(player, progress, tokenIndex) {
  if (progress < 0) return YARD[player.color][tokenIndex];
  if (progress < 52) return TRACK[(OFFSETS[player.color] + progress) % 52];
  return HOME[player.color][Math.min(progress - 52, 5)];
}

function Board({ match, userId, onMove, turnSecondsLeft }) {
  const [animatedProgress, setAnimatedProgress] = useState({});
  const previousMatch = useRef(null);
  const moveTimers = useRef(new Map());

  useLayoutEffect(() => {
    const previous = previousMatch.current;
    previousMatch.current = match;
    const clearTokenTimers = () => {
      for (const clear of moveTimers.current.values()) clear();
      moveTimers.current.clear();
    };
    if (!previous || previous.matchId !== match.matchId) {
      clearTokenTimers();
      setAnimatedProgress({});
      return;
    }

    const moves = [];
    for (const player of match.players || []) {
      const priorPlayer = previous.players?.find((entry) => entry.userId === player.userId);
      if (!priorPlayer) continue;
      for (let token = 0; token < player.tokens.length; token += 1) {
        const from = Number(priorPlayer.tokens?.[token] ?? -1);
        const to = Number(player.tokens[token]);
        if (from !== to) moves.push({ key: `${player.userId}-${token}`, from, to });
      }
    }

    for (const { key, from, to } of moves) {
      moveTimers.current.get(key)?.();
      moveTimers.current.get(`${key}:settle`)?.();
      moveTimers.current.delete(`${key}:settle`);
      setAnimatedProgress((current) => ({ ...current, [key]: from }));
      if (from >= 0 && to > from && to <= 58) {
        let step = from;
        const timer = window.setInterval(() => {
          step += 1;
          setAnimatedProgress((current) => ({ ...current, [key]: step }));
          if (step >= to) {
            window.clearInterval(timer);
            moveTimers.current.delete(key);
            const settle = window.setTimeout(() => {
              setAnimatedProgress((current) => { const next = { ...current }; delete next[key]; return next; });
              moveTimers.current.delete(`${key}:settle`);
            }, 105);
            moveTimers.current.set(`${key}:settle`, () => window.clearTimeout(settle));
          }
        }, 110);
        moveTimers.current.set(key, () => window.clearInterval(timer));
      } else if (from < 0 && to >= 0) {
        const frame = window.requestAnimationFrame(() => {
          setAnimatedProgress((current) => ({ ...current, [key]: to }));
          const settle = window.setTimeout(() => {
            setAnimatedProgress((current) => { const next = { ...current }; delete next[key]; return next; });
            moveTimers.current.delete(key);
            moveTimers.current.delete(`${key}:settle`);
          }, 260);
          moveTimers.current.set(`${key}:settle`, () => window.clearTimeout(settle));
        });
        moveTimers.current.set(key, () => window.cancelAnimationFrame(frame));
      } else {
        const timer = window.setTimeout(() => {
          setAnimatedProgress((current) => { const next = { ...current }; delete next[key]; return next; });
          moveTimers.current.delete(key);
        }, from < 0 && to >= 0 ? 360 : 230);
        moveTimers.current.set(key, () => window.clearTimeout(timer));
      }
    }
  }, [match]);

  useEffect(() => () => {
    for (const clear of moveTimers.current.values()) clear();
    moveTimers.current.clear();
  }, []);

  const progressFor = (player, token) => animatedProgress[`${player.userId}-${token}`] ?? player.tokens[token];
  const piecesByCell = useMemo(() => {
    const pieces = new Map();
    for (const player of match.players || []) {
      for (let token = 0; token < player.tokens.length; token += 1) {
        const progress = animatedProgress[`${player.userId}-${token}`] ?? player.tokens[token];
        if (progress === 58) continue;
        const coord = tokenCoord(player, progress, token);
        const key = coordKey(coord);
        const list = pieces.get(key) || [];
        list.push({ player, token, progress });
        pieces.set(key, list);
      }
    }
    return pieces;
  }, [match.players, animatedProgress]);
  const current = match.players?.[match.currentPlayerIndex];
  const canMove = current?.userId === userId && (turnSecondsLeft === undefined || turnSecondsLeft > 0);
  const safeCells = useMemo(() => new Set([...SAFE].map((index) => coordKey(TRACK[index]))), []);
  const trackCells = useMemo(() => new Map(TRACK.map((coord, index) => [coordKey(coord), index])), []);
  const homeCells = useMemo(() => {
    const map = new Map();
    for (const [color, coords] of Object.entries(HOME)) coords.forEach((coord) => map.set(coordKey(coord), color));
    return map;
  }, []);

  return <div className="ludo-board-wrap"><div className="ludo-board" aria-label="Four color Ludo board">
    {['green', 'yellow', 'red', 'blue'].map((color) => {
      const player = match.players?.find((item) => item.color === color);
      const place = { red: [1,7,1,7], green: [1,7,10,16], yellow: [10,16,10,16], blue: [10,16,1,7] }[color];
      return <div key={color} className={`ludo-base ${color}`} style={{ gridRow: `${place[0]} / ${place[1]}`, gridColumn: `${place[2]} / ${place[3]}` }}>
        <div className="ludo-base-name">{player && <><span>{player.userId === userId ? 'You' : player.name}</span><small>{color}</small></>}</div>
        <div className="ludo-base-yard" aria-label={`${color} home yard`}>{Array.from({ length: 4 }, (_, token) => <i key={token} className={`ludo-home-dot ${color}`} />)}</div>
      </div>;
    })}
    {Array.from({ length: 225 }, (_, index) => {
      const row = Math.floor(index / 15); const col = index % 15; const key = `${row}-${col}`;
      const trackIndex = trackCells.get(key); const homeColor = homeCells.get(key);
      const yardColor = row < 6 && col < 6 ? 'red' : row < 6 && col > 8 ? 'green' : row > 8 && col < 6 ? 'blue' : row > 8 && col > 8 ? 'yellow' : '';
      const isCenter = row >= 6 && row <= 8 && col >= 6 && col <= 8;
      let className = 'ludo-cell';
      if (yardColor) className += ` yard-${yardColor}`;
      if (trackIndex !== undefined) className += ' track-cell';
      if (homeColor) className += ` home-lane home-${homeColor}`;
      if (safeCells.has(key)) className += ' safe-cell';
      if (isCenter) className += ' center-cell';
      const startArrow = START_ARROWS[trackIndex];
      return <div key={key} className={className} style={{ gridRow: row + 1, gridColumn: col + 1 }}>
        {startArrow && <span className={`start-arrow ${startArrow[1]}`}>{startArrow[0]}</span>}
        {trackIndex !== undefined && SAFE.has(trackIndex) && !startArrow && <span className="safe-star">☆</span>}
      </div>;
    })}
    <div className="ludo-center-slot" style={{ gridRow: '7 / 10', gridColumn: '7 / 10' }}><div className="ludo-center"><i className="ludo-center-mark">AB</i></div></div>
    <div className="ludo-token-layer" aria-label="Ludo tokens">{(match.players || []).flatMap((player) => player.tokens.map((_, token) => {
      const progress = progressFor(player, token);
      const [row, col] = tokenCoord(player, progress, token);
      const stacked = piecesByCell.get(coordKey([row, col])) || [];
      const pieceIndex = Math.max(0, stacked.findIndex((piece) => piece.player.userId === player.userId && piece.token === token));
      const pieceCount = Math.max(1, stacked.length);
      const selectable = canMove && player.userId === userId && match.validMoves?.includes(token);
      const title = `${player.name} · ${player.color} token ${token + 1}${selectable ? ' · tap to move' : ''}`;
      const style = { left: `${((col + 0.5) / 15) * 100}%`, top: `${((row + 0.5) / 15) * 100}%`, '--piece-index': pieceIndex, '--piece-count': pieceCount };
      const className = `ludo-piece ${player.color} ${player.userId === userId ? 'own-piece' : ''} ${selectable ? 'selectable' : ''}`;
      return selectable
        ? <button type="button" className={className} key={`${player.userId}-${token}`} style={style} onClick={() => onMove(token)} title={title} aria-label={title} />
        : <span className={className} key={`${player.userId}-${token}`} style={style} title={title} aria-label={title} />;
    }))}</div>
  </div></div>;
}

function Dice({ value, rolling, autoPlayed = false }) {
  return <div className={`ludo-die ${rolling ? 'rolling' : ''} ${autoPlayed ? 'auto-rolling' : ''}`} aria-label={value ? `Die showing ${value}` : 'Die ready'}>
    {(DIE_DOTS[value] || []).map((dot) => <i key={dot} className={`dot-${dot}`} />)}
    {!value && <span>?</span>}
  </div>;
}

export default function LudoPage({ api, profile, config, initData, devUser, startParam, onBalanceChange, onOpenTopUp }) {
  const [snapshot, setSnapshot] = useState(null);
  const [match, setMatch] = useState(null);
  const [matchMode, setMatchMode] = useState('quick');
  const matchRef = useRef(null);
  const [seatCount, setSeatCount] = useState(2);
  const [entryBirr, setEntryBirr] = useState(100);
  const [busy, setBusy] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [message, setMessage] = useState('');
  const [bootstrapError, setBootstrapError] = useState('');
  const [transactionsOpen, setTransactionsOpen] = useState(false);
  const [transactionsTab, setTransactionsTab] = useState('wins');
  const [leavePrompt, setLeavePrompt] = useState(false);
  const [clockNow, setClockNow] = useState(() => performance.now());
  const [serverClock, setServerClock] = useState(() => ({ epochSeconds: Date.now() / 1000, monotonicMs: performance.now() }));
  const [socketState, setSocketState] = useState('connecting');
  const socketRef = useRef(null);
  const rollTimerRef = useRef(null);
  const authenticatedRef = useRef(false);
  const userId = Number(profile?.id);
  const syncServerClock = useCallback((serverNow) => {
    const epochSeconds = Number(serverNow);
    if (Number.isFinite(epochSeconds) && epochSeconds > 0) {
      const monotonicMs = performance.now();
      setClockNow(monotonicMs);
      setServerClock({ epochSeconds, monotonicMs });
    }
  }, []);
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
  const validMoves = isMyTurn ? match?.validMoves || [] : [];

  useEffect(() => { matchRef.current = match; }, [match]);

  useEffect(() => () => window.clearTimeout(rollTimerRef.current), []);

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
        method: 'POST', body: JSON.stringify({ players: seatCount, entryBirr: paid ? Number(entryBirr || 0) : 0 }),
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
    const matchId = match.matchId;
    setRolling(true);
    window.clearTimeout(rollTimerRef.current);
    rollTimerRef.current = window.setTimeout(() => {
      setRolling(false);
      const liveMatch = matchRef.current;
      const livePlayer = liveMatch?.players?.[liveMatch.currentPlayerIndex];
      if (liveMatch?.matchId !== matchId || liveMatch?.dice != null || livePlayer?.userId !== userId) return;
      sendAction({ type: 'roll' });
    }, 520);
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
  const turnSecondsLeft = active && turnDeadline ? Math.max(0, Math.ceil(turnDeadline - estimatedServerNow)) : Number(snapshot?.turnSeconds || 45);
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
  useEffect(() => {
    if (!waiting && !active) return undefined;
    const updateClock = () => setClockNow(performance.now());
    updateClock();
    const timer = window.setInterval(updateClock, 1000);
    document.addEventListener('visibilitychange', updateClock);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', updateClock);
    };
  }, [waiting, active, match?.matchId]);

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
    <div className="ludo-page-head"><div><span className="eyebrow"><i className="ludo-live-dot" /> AB PRIZE · LUDO ARENA</span><h2>Roll. Race. Win.</h2><p>Play the classic four-color race with friends or meet new opponents.</p></div><div className={`ludo-connection ${socketState}`}><i />{socketState === 'live' ? <><Wifi size={14} /> Connected</> : <><WifiOff size={14} /> Reconnecting</>}</div></div>

    <div className="ludo-wallet-strip"><span className="ludo-wallet-icon"><ShieldCheck size={19} /></span><div><small>AVAILABLE BALANCE</small><strong>Br {Number(walletBalance).toLocaleString('en-US')}</strong></div>{snapshot.lockedStake > 0 && <span className="ludo-locked"><LockKeyhole size={13} /> Br {Number(snapshot.lockedStake).toLocaleString('en-US')} locked</span>}<div className="ludo-wallet-actions"><button type="button" className="ludo-fund-button" onClick={onOpenTopUp}><Plus size={15} /><span>Add funds</span></button><button type="button" onClick={() => setTransactionsOpen(true)} aria-label="Open Ludo transactions"><Coins size={15} /><span>Transactions</span></button><button type="button" onClick={() => refresh().catch((error) => setMessage(error.message))} aria-label="Refresh Ludo balance"><RefreshCw size={15} /></button></div></div>

    {message && <div className="ludo-message" role="status">{message}</div>}

    {!match && <div className="ludo-lobby-grid">
      <section className="ludo-panel ludo-create-panel"><div className="ludo-panel-title"><span className="ludo-panel-icon"><Swords size={18} /></span><div><span className="eyebrow">FIND YOUR TABLE</span><h3>Start a match</h3></div></div>
        <p>Quick match seats you with players looking for the same game. Create a private room to invite people with a link.</p>
        <div className="ludo-mode-picker"><span>PLAYERS</span><div>{[2,4].map((count) => <button key={count} type="button" className={seatCount === count ? 'selected' : ''} onClick={() => setSeatCount(count)}><Users size={14} />{count} players</button>)}</div></div>
        {paid && <div className="ludo-stake-picker"><label className="ludo-entry-field">Entry per player <span><i>Br</i><input type="number" min="0" max="1000000" step="1" value={entryBirr} onChange={(event) => setEntryBirr(event.target.value)} /></span></label><div className="ludo-stake-presets">{[0, 10, 20, 50, 100, 200, 500].map((amount) => <button type="button" key={amount} className={selectedEntry === amount ? 'selected' : ''} onClick={() => setEntryBirr(amount)}>{amount === 0 ? 'Free' : `${amount} Br`}</button>)}</div><div className="ludo-payout-breakdown"><div><span>Entry each</span><b>Br {selectedEntry.toLocaleString('en-US')}</b></div><div><span>Total pot</span><b>Br {selectedPot.toLocaleString('en-US')}</b></div><div><span>Service fee ({feePercent}%)</span><b>− Br {selectedFee.toLocaleString('en-US')}</b></div><div className="winner-payout"><span>Winner receives</span><b>Br {selectedPrize.toLocaleString('en-US')}</b></div><small>Entry is charged only when the table fills. Leave before the match starts to return to the lobby without a charge.</small></div></div>}
        {!paid && <div className="ludo-free-note"><BadgeCheck size={15} /> Free matches are on. Paid entries are disabled in this deployment.</div>}
        <div className="ludo-lobby-actions"><button className="button button-lime" disabled={busy} onClick={() => startMatch(false)}><Gamepad2 size={16} />{busy ? 'Finding players…' : 'Find a quick match'}</button><button className="button button-soft" disabled={busy} onClick={() => startMatch(true)}><Link2 size={15} /> Create invite room</button></div>
        <div className="ludo-rules-note"><LockKeyhole size={14} /><span>The server rolls the die, checks every move, and records the result.</span></div>
      </section>
      <section className="ludo-panel ludo-open-rooms"><div className="ludo-panel-title"><span className="ludo-panel-icon blue"><Users size={18} /></span><div><span className="eyebrow">OPEN TABLES</span><h3>Join a room</h3></div><button className="quiet-icon" title="Refresh rooms" onClick={() => refresh().catch((error) => setMessage(error.message))}><RefreshCw size={15} /></button></div>
        {snapshot.openRooms?.length ? <div className="ludo-room-list">{snapshot.openRooms.map((room) => { const pot = Number(room.entry_birr) * Number(room.seat_count); const prize = pot - Math.floor(pot * feePercent / 100); return <article className="ludo-room-row" key={room.id}><div className="ludo-room-avatars">{Array.from({ length: room.players }, (_, index) => <i key={index} className={`room-avatar room-color-${index}`} />)}<i className="room-empty" /></div><div className="ludo-room-copy"><strong>{room.seat_count}-player table</strong><span>{room.players}/{room.seat_count} seats · {room.entry_birr ? `Br ${room.entry_birr} each · Br ${prize} prize` : 'Free match'}</span></div><button className="button button-soft button-small" disabled={busy || room.joined} onClick={() => openRoom(room)}>{room.joined ? 'Joined' : 'Join'} <ArrowRight size={13} /></button></article>; })}</div> : <div className="ludo-empty-rooms"><span className="empty-dice">⚄</span><strong>No public tables are waiting</strong><small>Start a quick match or share a private room link.</small></div>}
        {snapshot.history?.length > 0 && <div className="ludo-recent-history"><span className="eyebrow">RECENT MATCHES</span>{snapshot.history.slice(0, 4).map((item) => <div key={item.id}><span className={`history-color ${item.color}`} /><strong>{item.rank === 1 ? '1st place' : item.rank ? `${item.rank}${item.rank === 2 ? 'nd' : item.rank === 3 ? 'rd' : 'th'} place` : 'Finished'}</strong><small>{item.seatCount}-player · {item.entryBirr ? `Br ${item.entryBirr}` : 'Free'}</small></div>)}</div>}
      </section>
    </div>}

    {waiting && <section className={`ludo-search-screen ${isPrivateMatch ? 'private-search' : 'quick-search'}`}>
      <div className="ludo-search-backdrop"><Board match={BOARD_PREVIEW} userId={-99} onMove={() => {}} /></div>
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

    {active && <div className="ludo-match-layout">
      <section className="ludo-panel ludo-board-panel"><div className="ludo-table-heading"><div><span className="eyebrow">{match.seatCount}-PLAYER MATCH · {match.entryBirr ? `BR ${match.entryBirr} ENTRY EACH` : 'FREE PLAY'}</span><h3>{turnExpired ? 'Auto-playing your turn…' : isMyTurn ? 'Your move.' : `${current?.name || 'Opponent'} is up.`}</h3>{match.entryBirr > 0 && <small className="ludo-board-payout">Pot Br {(match.entryBirr * match.seatCount).toLocaleString('en-US')} · {match.feePercent}% fee · Winner Br {Math.floor(match.entryBirr * match.seatCount * (100 - match.feePercent) / 100).toLocaleString('en-US')}</small>}</div><span className="ludo-turn-pill"><i /> TURN {match.turn || 1}</span></div>
        <Board match={match} userId={userId} turnSecondsLeft={turnSecondsLeft} onMove={(token) => sendAction({ type: 'move', token })} />
        <div className="ludo-event-line"><span className="ludo-event-dot" />{match.lastEvent?.message || 'Roll the die to begin.'}</div>
      </section>
      <aside className="ludo-panel ludo-controls-panel"><div className="ludo-opponents-title"><span className="eyebrow">AT THE TABLE</span><span>{match.players?.length} players</span></div>
        <div className="ludo-player-list">{match.players?.map((player, index) => <div key={player.userId} className={`ludo-player-row ${index === match.currentPlayerIndex ? 'active-turn' : ''} ${player.userId === userId ? 'self' : ''}`}><span className={`player-token ${player.color}`}><i /></span><div><strong>{player.name}{player.userId === userId ? ' · You' : ''}</strong><small>{player.rank ? `${player.rank}${player.rank === 1 ? 'st' : player.rank === 2 ? 'nd' : player.rank === 3 ? 'rd' : 'th'} place` : index === match.currentPlayerIndex ? 'Taking a turn' : player.color}</small></div><span className="mini-tokens">{player.tokens?.filter((progress) => progress === 58).length}/4 <i>HOME</i></span></div>)}</div>
        <div className="ludo-roll-card"><span className="eyebrow">{turnExpired ? 'AUTO-PLAYING TURN' : isMyTurn ? (match.dice ? 'CHOOSE A TOKEN' : 'YOUR ROLL') : 'WAITING FOR PLAYER'}</span><button type="button" className={`ludo-die-trigger ${rollEnabled ? 'ready' : ''}`} onClick={rollDice} disabled={!rollEnabled} aria-label={rollEnabled ? 'Roll the die' : turnExpired ? 'The server is auto-playing this turn' : isMyTurn && match.dice ? 'Choose a highlighted token' : 'Waiting for your turn'}><Dice key={`${match.turn}-${match.lastEvent?.type}-${match.lastEvent?.autoPlayed ? 1 : 0}`} value={displayDie} rolling={rolling} autoPlayed={Boolean(match.lastEvent?.autoPlayed)} /></button>
          <button className="button button-lime ludo-roll-button" disabled={!rollEnabled} onClick={rollDice} aria-label={rollEnabled ? 'Roll the die' : rollButtonLabel}>
            {rollButtonLabel}{rollEnabled && <ArrowRight size={15} />}
          </button>
          {isMyTurn && match.dice && <span className="ludo-select-hint">{turnExpired ? 'The server is completing this turn.' : validMoves.length ? 'Choose a highlighted token on the board.' : 'No legal token moves.'}</span>}
          {!isMyTurn && <span className="ludo-select-hint">Your turn will start automatically.</span>}
        </div>
        <div className="ludo-control-foot"><span className={`ludo-turn-timer ${turnSecondsLeft <= 10 ? 'urgent' : ''}`} aria-live="polite"><Clock3 size={13} /> Turn ends in {String(Math.floor(turnSecondsLeft / 60)).padStart(2, '0')}:{String(turnSecondsLeft % 60).padStart(2, '0')}</span><button onClick={copyInvite}><Copy size={13} /> Invite</button><button className="ludo-exit-button" onClick={() => alreadyFinished ? leaveRoom() : setLeavePrompt(true)}><ArrowLeft size={13} /> {alreadyFinished ? 'Exit table' : 'Leave match'}</button></div>
      </aside>
    </div>}

    {completed && <section className="ludo-panel ludo-result-card"><div className="ludo-result-crown">✦</div><span className="eyebrow">MATCH COMPLETE</span><h3>{match.players?.find((player) => player.userId === match.winnerId)?.userId === userId ? 'You won the table!' : `${match.players?.find((player) => player.userId === match.winnerId)?.name || 'A player'} won the table.`}</h3><p>{match.entryBirr ? `The winner’s Br ${Math.floor(match.entryBirr * match.seatCount * (100 - match.feePercent) / 100).toLocaleString('en-US')} prize has been added to their AB Prize wallet.` : 'The match was recorded in your Ludo history.'}</p><div className="ludo-rankings">{match.rankings?.map((player) => <div key={player.userId}><b>{player.rank}</b><span className={`seat-color ${player.color}`} /><strong>{player.name}{player.userId === userId ? ' · You' : ''}</strong><small>{player.rank === 1 ? 'WINNER' : 'FINISHED'}</small></div>)}</div><button className="button button-lime" onClick={() => { setMatch(null); refresh().catch((error) => setMessage(error.message)); }}><Gamepad2 size={15} /> Find another match</button></section>}

    {!match && <div className="ludo-rules-footer"><div><ShieldCheck size={16} /><span><strong>Fair play</strong><small>Rolls, captures and turns are handled by the AB Prize game server.</small></span></div><div><Clock3 size={16} /><span><strong>Automatic turns</strong><small>After {snapshot.turnSeconds} seconds, one auto-played turn passes to the next player. Three missed turns forfeit the match.</small></span></div></div>}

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
