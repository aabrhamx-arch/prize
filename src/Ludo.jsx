import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BadgeCheck, Clock3, Copy, Gamepad2, Link2, LockKeyhole, Plus, RefreshCw, ShieldCheck, Swords, Users, Wifi, WifiOff } from 'lucide-react';
import './ludo.css';

const TRACK = [
  [6,1],[6,2],[6,3],[6,4],[6,5],[5,6],[4,6],[3,6],[2,6],[1,6],[0,6],[0,7],[0,8],
  [1,8],[2,8],[3,8],[4,8],[5,8],[6,9],[6,10],[6,11],[6,12],[6,13],[6,14],[7,14],
  [8,14],[8,13],[8,12],[8,11],[8,10],[8,9],[9,8],[10,8],[11,8],[12,8],[13,8],[14,8],
  [14,7],[14,6],[13,6],[12,6],[11,6],[10,6],[9,6],[8,5],[8,4],[8,3],[8,2],[8,1],[8,0],[7,0],[6,0],
];
const OFFSETS = { red: 0, green: 13, yellow: 26, blue: 39 };
const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const HOME = {
  red: [[7,1],[7,2],[7,3],[7,4],[7,5],[7,6]],
  green: [[1,7],[2,7],[3,7],[4,7],[5,7],[6,7]],
  yellow: [[7,13],[7,12],[7,11],[7,10],[7,9],[7,8]],
  blue: [[13,7],[12,7],[11,7],[10,7],[9,7],[8,7]],
};
const YARD = {
  red: [[10,2],[10,4],[12,2],[12,4]],
  green: [[1,2],[1,4],[3,2],[3,4]],
  yellow: [[1,10],[1,12],[3,10],[3,12]],
  blue: [[10,10],[10,12],[12,10],[12,12]],
};
const DIE_DOTS = { 1: [4], 2: [0,8], 3: [0,4,8], 4: [0,2,6,8], 5: [0,2,4,6,8], 6: [0,2,3,5,6,8] };
const coordKey = (coord) => `${coord[0]}-${coord[1]}`;

function tokenCoord(player, progress, tokenIndex) {
  if (progress < 0) return YARD[player.color][tokenIndex];
  if (progress < 52) return TRACK[(OFFSETS[player.color] + progress) % 52];
  if (progress < 58) return HOME[player.color][progress - 52];
  return [7, 7];
}

function Board({ match, userId, onMove }) {
  const piecesByCell = useMemo(() => {
    const pieces = new Map();
    for (const player of match.players || []) {
      for (let token = 0; token < player.tokens.length; token += 1) {
        if (player.tokens[token] < 0 || player.tokens[token] === 58) continue;
        const coord = tokenCoord(player, player.tokens[token], token);
        const key = coordKey(coord);
        const list = pieces.get(key) || [];
        list.push({ player, token, progress: player.tokens[token] });
        pieces.set(key, list);
      }
    }
    return pieces;
  }, [match.players]);
  const current = match.players?.[match.currentPlayerIndex];
  const canMove = current?.userId === userId;
  const finishedPieces = (match.players || []).flatMap((player) => player.tokens.map((progress, token) => ({ player, token, progress })).filter((piece) => piece.progress === 58));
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
      if (!player) return null;
      const place = { green: [1,7,1,7], yellow: [1,7,10,16], red: [10,16,1,7], blue: [10,16,10,16] }[color];
      return <div key={color} className={`ludo-base ${color}`} style={{ gridRow: `${place[0]} / ${place[1]}`, gridColumn: `${place[2]} / ${place[3]}` }}>
        <div className="ludo-base-name">{color}<small>{player?.name || 'OPEN SEAT'}</small></div>
        <div className="ludo-base-yard">{Array.from({ length: 4 }, (_, token) => {
          const selectable = player?.userId === userId && canMove && match.validMoves?.includes(token);
          const title = player ? `${player.name} · ${color} token ${token + 1}${selectable ? ' · tap to move' : ''}` : 'Open seat';
          const piece = <i className={`ludo-piece ${color} ${selectable ? 'selectable' : ''} ${player?.userId === userId ? 'own-piece' : ''}`} key={`${color}-${token}`} title={title}>{token + 1}</i>;
          return selectable ? <button type="button" className="ludo-yard-piece" key={token} onClick={() => onMove(token)} aria-label={title}>{piece}</button> : <span className="ludo-yard-piece" key={token}>{piece}</span>;
        })}</div>
      </div>;
    })}
    {Array.from({ length: 225 }, (_, index) => {
      const row = Math.floor(index / 15); const col = index % 15; const key = `${row}-${col}`;
      const trackIndex = trackCells.get(key); const homeColor = homeCells.get(key);
      const yardColor = row < 6 && col < 6 ? 'green' : row < 6 && col > 8 ? 'yellow' : row > 8 && col < 6 ? 'red' : row > 8 && col > 8 ? 'blue' : '';
      const isCenter = row >= 6 && row <= 8 && col >= 6 && col <= 8;
      const pieces = piecesByCell.get(key) || [];
      let className = 'ludo-cell';
      if (yardColor) className += ` yard-${yardColor}`;
      if (trackIndex !== undefined) className += ' track-cell';
      if (homeColor) className += ` home-lane home-${homeColor}`;
      if (safeCells.has(key)) className += ' safe-cell';
      if (isCenter) className += ' center-cell';
      return <div key={key} className={className} style={{ gridRow: row + 1, gridColumn: col + 1 }}>
        {trackIndex !== undefined && SAFE.has(trackIndex) && <span className="safe-star">★</span>}
        {pieces.map(({ player, token }, pieceIndex) => {
          const selectable = canMove && player.userId === userId && match.validMoves?.includes(token);
          const style = { '--piece-index': pieceIndex, '--piece-count': pieces.length };
          const title = `${player.name} · ${player.color} token ${token + 1}${selectable ? ' · tap to move' : ''}`;
          return selectable
            ? <button type="button" className={`ludo-piece ${player.color} selectable`} key={`${player.color}-${token}`} style={style} onClick={() => onMove(token)} title={title} aria-label={title}>{token + 1}</button>
            : <span className={`ludo-piece ${player.color} ${player.userId === userId ? 'own-piece' : ''}`} key={`${player.color}-${token}`} style={style} title={title}>{token + 1}</span>;
        })}
      </div>;
    })}
    <div className="ludo-center-slot" style={{ gridRow: '7 / 10', gridColumn: '7 / 10' }}><div className="ludo-center"><div className="ludo-finish-pieces">{finishedPieces.map(({ player, token }, index) => <i className={`ludo-piece ${player.color}`} key={`${player.color}-${token}`} style={{ '--piece-index': index, '--piece-count': finishedPieces.length }}>{token + 1}</i>)}</div><i className="ludo-center-mark">AB</i></div></div>
  </div></div>;
}

function Dice({ value, rolling }) {
  return <div className={`ludo-die ${rolling ? 'rolling' : ''}`} aria-label={value ? `Die showing ${value}` : 'Die ready'}>
    {(DIE_DOTS[value] || []).map((dot) => <i key={dot} className={`dot-${dot}`} />)}
    {!value && <span>?</span>}
  </div>;
}

export default function LudoPage({ api, profile, config, initData, devUser, startParam, onBalanceChange }) {
  const [snapshot, setSnapshot] = useState(null);
  const [match, setMatch] = useState(null);
  const matchRef = useRef(null);
  const [seatCount, setSeatCount] = useState(4);
  const [entryBirr, setEntryBirr] = useState(0);
  const [busy, setBusy] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [message, setMessage] = useState('');
  const [socketState, setSocketState] = useState('connecting');
  const socketRef = useRef(null);
  const authenticatedRef = useRef(false);
  const userId = Number(profile?.id);
  const paid = Boolean(snapshot?.paidMatches ?? config?.ludoPaidMatches);
  const current = match?.players?.[match.currentPlayerIndex];
  const isMyTurn = current?.userId === userId;
  const displayDie = match?.dice || (['rolled', 'no_move', 'three_sixes'].includes(match?.lastEvent?.type) ? match.lastEvent.value : null);
  const validMoves = isMyTurn ? match?.validMoves || [] : [];

  useEffect(() => { matchRef.current = match; }, [match]);

  const refresh = useCallback(async () => {
    const result = await api('/api/ludo/bootstrap');
    setSnapshot(result);
    setMatch((currentMatch) => currentMatch || result.currentMatch || null);
    onBalanceChange?.(result.balance);
    return result;
  }, [api, onBalanceChange]);

  useEffect(() => {
    let alive = true;
    api('/api/ludo/bootstrap').then((result) => {
      if (!alive) return;
      setSnapshot(result);
      setMatch(result.currentMatch || null);
      onBalanceChange?.(result.balance);
      const room = new URLSearchParams(location.search).get('room') || (startParam?.startsWith('ludo_') ? startParam.slice(5) : '');
      if (room) {
        api(`/api/ludo/matches/${encodeURIComponent(room)}/join`, { method: 'POST', body: '{}' })
          .then((response) => { if (alive) setMatch(response.match); })
          .catch((error) => { if (alive) setMessage(error.message); });
      }
    }).catch((error) => setMessage(error.message));
    return () => { alive = false; };
  }, [api, onBalanceChange, startParam]);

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
          if (payload.match.status === 'waiting' && !payload.match.players?.some((player) => player.userId === userId)) {
            setMatch(null);
            refresh().catch(() => {});
            return;
          }
          const previousStatus = matchRef.current?.status;
          setMatch(payload.match);
          if ((previousStatus === 'waiting' && payload.match.status === 'active') || (previousStatus === 'active' && payload.match.status === 'completed')) refresh().catch(() => {});
        } else if (payload.type === 'error') setMessage(payload.error || 'The game connection returned an error.');
      };
      socket.onerror = () => setSocketState('offline');
      socket.onclose = () => {
        authenticatedRef.current = false;
        if (!stopped) { setSocketState('offline'); retryTimer = window.setTimeout(connect, 1500); }
      };
    };
    connect();
    return () => { stopped = true; clearTimeout(retryTimer); socket?.close(); socketRef.current = null; };
  }, [initData, devUser, config?.devMode, refresh, userId]);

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
    try {
      const response = await api(privateRoom ? '/api/ludo/rooms' : '/api/ludo/matchmaking', {
        method: 'POST', body: JSON.stringify({ players: seatCount, entryBirr: paid ? Number(entryBirr || 0) : 0 }),
      });
      setMatch(response.match);
      await refresh();
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };

  const joinRoom = async (roomId) => {
    setBusy(true); setMessage('');
    try {
      const response = await api(`/api/ludo/matches/${encodeURIComponent(roomId)}/join`, { method: 'POST', body: '{}' });
      setMatch(response.match); await refresh();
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
    if (!isMyTurn || match?.dice !== null || rolling) return;
    setRolling(true);
    window.setTimeout(() => { setRolling(false); sendAction({ type: 'roll' }); }, 350);
  };

  const copyInvite = async () => {
    const url = config?.botUsername
      ? `https://t.me/${config.botUsername.replace(/^@/, '')}?start=ludo_${match.matchId}`
      : (() => { const direct = new URL(location.href); direct.searchParams.set('game', 'ludo'); direct.searchParams.set('room', match.matchId); return direct.toString(); })();
    try { await navigator.clipboard.writeText(url); setMessage('Invite link copied. Send it to your Telegram friend.'); }
    catch { setMessage(url); }
  };

  const leaveRoom = async () => {
    setBusy(true);
    try {
      await api(`/api/ludo/matches/${encodeURIComponent(match.matchId)}/leave`, { method: 'POST', body: '{}' });
      socketRef.current?.send(JSON.stringify({ type: 'unsubscribe' }));
      setMatch(null);
      await refresh();
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };

  const openRoom = async (room) => joinRoom(room.id);
  const walletBalance = snapshot?.balance ?? profile?.balance ?? 0;
  const waiting = match?.status === 'waiting';
  const active = match?.status === 'active';
  const completed = match?.status === 'completed';

  if (!snapshot) return <div className="loading-panel"><div className="loader-orbit"><Gamepad2 size={22} /></div><span>Setting up your Ludo table…</span></div>;

  return <div className="ludo-page">
    <div className="ludo-page-head"><div><span className="eyebrow"><i className="ludo-live-dot" /> LIVE MULTIPLAYER</span><h2>Take your seat.</h2><p>Classic Ludo, with every roll verified on the AB Prize server.</p></div><div className={`ludo-connection ${socketState}`}><i />{socketState === 'live' ? <><Wifi size={14} /> Live connection</> : <><WifiOff size={14} /> Reconnecting</>}</div></div>

    <div className="ludo-wallet-strip"><span className="ludo-wallet-icon"><ShieldCheck size={19} /></span><div><small>YOUR AVAILABLE WALLET</small><strong>Br {Number(walletBalance).toLocaleString('en-US')}</strong></div>{snapshot.lockedStake > 0 && <span className="ludo-locked"><LockKeyhole size={13} /> Br {Number(snapshot.lockedStake).toLocaleString('en-US')} in match</span>}<button type="button" onClick={() => refresh().catch((error) => setMessage(error.message))} aria-label="Refresh Ludo balance"><RefreshCw size={15} /></button></div>

    {message && <div className="ludo-message" role="status">{message}</div>}

    {!match && <div className="ludo-lobby-grid">
      <section className="ludo-panel ludo-create-panel"><div className="ludo-panel-title"><span className="ludo-panel-icon"><Swords size={18} /></span><div><span className="eyebrow">FIND YOUR TABLE</span><h3>Start a match</h3></div></div>
        <p>Quick match seats you with players looking for the same game. Create a private room to invite people with a link.</p>
        <div className="ludo-mode-picker"><span>PLAYERS</span><div>{[2,4].map((count) => <button key={count} type="button" className={seatCount === count ? 'selected' : ''} onClick={() => setSeatCount(count)}><Users size={14} />{count} players</button>)}</div></div>
        {paid && <label className="ludo-entry-field">Entry per player <span><i>Br</i><input type="number" min="0" max="1000000" step="1" value={entryBirr} onChange={(event) => setEntryBirr(event.target.value)} /></span><small>Entry is locked when the room fills. Winner receives the pool after the {snapshot.feePercent}% fee.</small></label>}
        {!paid && <div className="ludo-free-note"><BadgeCheck size={15} /> Free matches are on. Paid entries are disabled in this deployment.</div>}
        <div className="ludo-lobby-actions"><button className="button button-lime" disabled={busy} onClick={() => startMatch(false)}><Gamepad2 size={16} />{busy ? 'Finding players…' : 'Find a quick match'}</button><button className="button button-soft" disabled={busy} onClick={() => startMatch(true)}><Link2 size={15} /> Create invite room</button></div>
        <div className="ludo-rules-note"><LockKeyhole size={14} /><span>The server rolls the die, checks every move, and records the result.</span></div>
      </section>
      <section className="ludo-panel ludo-open-rooms"><div className="ludo-panel-title"><span className="ludo-panel-icon blue"><Users size={18} /></span><div><span className="eyebrow">OPEN TABLES</span><h3>Join a room</h3></div><button className="quiet-icon" title="Refresh rooms" onClick={() => refresh().catch((error) => setMessage(error.message))}><RefreshCw size={15} /></button></div>
        {snapshot.openRooms?.length ? <div className="ludo-room-list">{snapshot.openRooms.map((room) => <article className="ludo-room-row" key={room.id}><div className="ludo-room-avatars">{Array.from({ length: room.players }, (_, index) => <i key={index} className={`room-avatar room-color-${index}`} />)}<i className="room-empty" /></div><div className="ludo-room-copy"><strong>{room.seat_count}-player table</strong><span>{room.players}/{room.seat_count} seats · {room.entry_birr ? `Br ${room.entry_birr} entry` : 'Free match'}</span></div><button className="button button-soft button-small" disabled={busy || room.joined} onClick={() => openRoom(room)}>{room.joined ? 'Joined' : 'Join'} <ArrowRight size={13} /></button></article>)}</div> : <div className="ludo-empty-rooms"><span className="empty-dice">⚄</span><strong>No public tables are waiting</strong><small>Start a quick match or share a private room link.</small></div>}
        {snapshot.history?.length > 0 && <div className="ludo-recent-history"><span className="eyebrow">RECENT MATCHES</span>{snapshot.history.slice(0, 4).map((item) => <div key={item.id}><span className={`history-color ${item.color}`} /><strong>{item.rank === 1 ? '1st place' : item.rank ? `${item.rank}${item.rank === 2 ? 'nd' : item.rank === 3 ? 'rd' : 'th'} place` : 'Finished'}</strong><small>{item.seatCount}-player · {item.entryBirr ? `Br ${item.entryBirr}` : 'Free'}</small></div>)}</div>}
      </section>
    </div>}

    {waiting && <section className="ludo-panel ludo-waiting-card"><div className="ludo-waiting-orb"><Gamepad2 size={28} /></div><span className="eyebrow">ROOM {match.matchId}</span><h3>Waiting for the table to fill</h3><p>{match.players?.length || 1} of {match.seatCount} players are ready. Share your invite link to bring your people in.</p><div className="ludo-seat-row">{Array.from({ length: match.seatCount }, (_, index) => { const player = match.players?.[index]; return <div className={`ludo-seat ${player ? 'occupied' : ''}`} key={index}>{player ? <><i className={`seat-color ${player.color}`} /><strong>{player.name}{player.userId === userId ? ' · You' : ''}</strong><small>{player.color.toUpperCase()}</small></> : <><span className="seat-plus">+</span><small>OPEN SEAT</small></>}</div>; })}</div><div className="ludo-waiting-actions"><button className="button button-lime" onClick={copyInvite}><Copy size={15} /> Copy room invite</button><span><Clock3 size={14} /> Match begins when all seats join</span><button className="ludo-leave-room" disabled={busy} onClick={leaveRoom}><ArrowLeft size={14} /> Leave room</button></div></section>}

    {active && <div className="ludo-match-layout">
      <section className="ludo-panel ludo-board-panel"><div className="ludo-table-heading"><div><span className="eyebrow">{match.seatCount}-PLAYER MATCH · {match.entryBirr ? `BR ${match.entryBirr} ENTRY` : 'FREE PLAY'}</span><h3>{isMyTurn ? 'Your move.' : `${current?.name || 'Opponent'} is up.`}</h3></div><span className="ludo-turn-pill"><i /> TURN {match.turn || 1}</span></div>
        <Board match={match} userId={userId} onMove={(token) => sendAction({ type: 'move', token })} />
        <div className="ludo-event-line"><span className="ludo-event-dot" />{match.lastEvent?.message || 'Roll the die to begin.'}</div>
      </section>
      <aside className="ludo-panel ludo-controls-panel"><div className="ludo-opponents-title"><span className="eyebrow">AT THE TABLE</span><span>{match.players?.length} players</span></div>
        <div className="ludo-player-list">{match.players?.map((player, index) => <div key={player.userId} className={`ludo-player-row ${index === match.currentPlayerIndex ? 'active-turn' : ''} ${player.userId === userId ? 'self' : ''}`}><span className={`player-token ${player.color}`}><i /></span><div><strong>{player.name}{player.userId === userId ? ' · You' : ''}</strong><small>{player.rank ? `${player.rank}${player.rank === 1 ? 'st' : player.rank === 2 ? 'nd' : player.rank === 3 ? 'rd' : 'th'} place` : index === match.currentPlayerIndex ? 'Taking a turn' : player.color}</small></div><span className="mini-tokens">{player.tokens?.filter((progress) => progress === 58).length}/4 <i>HOME</i></span></div>)}</div>
        <div className="ludo-roll-card"><span className="eyebrow">{isMyTurn ? (match.dice ? 'CHOOSE A TOKEN' : 'YOUR ROLL') : 'WAITING FOR PLAYER'}</span><Dice value={displayDie} rolling={rolling} />
          {isMyTurn && !match.dice && <button className="button button-lime ludo-roll-button" disabled={rolling || socketState !== 'live'} onClick={rollDice}>Roll the die <ArrowRight size={15} /></button>}
          {isMyTurn && match.dice && <span className="ludo-select-hint">{validMoves.length ? `Choose a highlighted token on the board.` : 'No legal token moves.'}</span>}
          {!isMyTurn && <span className="ludo-select-hint">Your turn will start automatically.</span>}
        </div>
        <div className="ludo-control-foot"><span><Clock3 size={13} /> {snapshot.turnSeconds}s per turn</span><button onClick={copyInvite}><Copy size={13} /> Invite</button></div>
      </aside>
    </div>}

    {completed && <section className="ludo-panel ludo-result-card"><div className="ludo-result-crown">✦</div><span className="eyebrow">MATCH COMPLETE</span><h3>{match.players?.find((player) => player.userId === match.winnerId)?.userId === userId ? 'You won the table!' : `${match.players?.find((player) => player.userId === match.winnerId)?.name || 'A player'} won the table.`}</h3><p>{match.entryBirr ? `The winner’s Br ${Math.floor(match.entryBirr * match.seatCount * (100 - match.feePercent) / 100).toLocaleString('en-US')} prize has been added to their AB Prize wallet.` : 'The match was recorded in your Ludo history.'}</p><div className="ludo-rankings">{match.rankings?.map((player) => <div key={player.userId}><b>{player.rank}</b><span className={`seat-color ${player.color}`} /><strong>{player.name}{player.userId === userId ? ' · You' : ''}</strong><small>{player.rank === 1 ? 'WINNER' : 'FINISHED'}</small></div>)}</div><button className="button button-lime" onClick={() => { setMatch(null); refresh().catch((error) => setMessage(error.message)); }}><Gamepad2 size={15} /> Find another match</button></section>}

    {!match && <div className="ludo-rules-footer"><div><ShieldCheck size={16} /><span><strong>Server-authoritative play</strong><small>Rolls, captures, turns, and wallet settlement are validated and recorded by AB Prize.</small></span></div><div><Clock3 size={16} /><span><strong>Automatic turn timer</strong><small>Players have {snapshot.turnSeconds} seconds. Missed turns are skipped automatically.</small></span></div></div>}
  </div>;
}
