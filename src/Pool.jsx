import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Clock3, Coins, Copy, Frown, Gamepad2, History, Link2, LockKeyhole, PartyPopper, Plus, RefreshCw, ShieldCheck, Swords, Trophy, Users, Wifi, WifiOff, X } from 'lucide-react';
import './pool.css';
import PlayerAvatar from './PlayerAvatar.jsx';

const formatBirr = (value) => `Br ${Number(value || 0).toLocaleString('en-US')}`;

export default function PoolPage({ api, profile, config, initData, devUser, startParam, onBalanceChange, onOpenTopUp, onBack }) {
  const [snapshot, setSnapshot] = useState(null);
  const [match, setMatch] = useState(null);
  const matchRef = useRef(null);
  const socketRef = useRef(null);
  const frameRef = useRef(null);
  const authenticatedRef = useRef(false);
  const [socketState, setSocketState] = useState('connecting');
  const [entryBirr, setEntryBirr] = useState(100);
  const [busy, setBusy] = useState(false);
  const [rematchBusy, setRematchBusy] = useState(false);
  const [dismissedResultFor, setDismissedResultFor] = useState('');
  const [error, setError] = useState('');
  const [clockNow, setClockNow] = useState(() => performance.now());
  const serverClockRef = useRef({ epochSeconds: Date.now() / 1000, monotonicMs: performance.now() });
  const userId = Number(profile?.id);

  const enterPoolDisplay = useCallback(() => {
    const telegram = window.Telegram?.WebApp;
    try { telegram?.requestFullscreen?.(); } catch { /* CSS landscape fallback still works. */ }
    try { telegram?.unlockOrientation?.(); } catch { /* Some Telegram clients do not support orientation controls. */ }
    try {
      const landscapeLock = window.screen?.orientation?.lock?.('landscape');
      landscapeLock?.catch?.(() => {});
    } catch { /* Unsupported orientation lock falls back to the rotated game frame. */ }
  }, []);

  const restorePoolDisplay = useCallback(() => {
    try { window.screen?.orientation?.unlock?.(); } catch { /* Ignore unsupported unlock. */ }
    try { window.Telegram?.WebApp?.unlockOrientation?.(); } catch { /* Ignore unsupported Telegram orientation controls. */ }
    try { window.Telegram?.WebApp?.exitFullscreen?.(); } catch { /* Ignore unsupported fullscreen exit. */ }
  }, []);

  useEffect(() => { matchRef.current = match; }, [match]);

  useEffect(() => {
    if (['completed', 'disputed'].includes(match?.status)) restorePoolDisplay();
  }, [match?.status, restorePoolDisplay]);

  const refresh = useCallback(async () => {
    const result = await api('/api/pool/bootstrap');
    setSnapshot(result);
    onBalanceChange?.(result.balance);
    serverClockRef.current = { epochSeconds: Number(result.serverNow || Date.now() / 1000), monotonicMs: performance.now() };
    return result;
  }, [api, onBalanceChange]);

  useEffect(() => {
    let alive = true;
    api('/api/pool/bootstrap').then((result) => {
      if (!alive) return;
      setSnapshot(result);
      setMatch(result.currentMatch || null);
      onBalanceChange?.(result.balance);
      serverClockRef.current = { epochSeconds: Number(result.serverNow || Date.now() / 1000), monotonicMs: performance.now() };
      const room = new URLSearchParams(location.search).get('room') || (startParam?.startsWith('pool_') ? startParam.slice(5) : '');
      if (room) {
        api(`/api/pool/matches/${encodeURIComponent(room)}/join`, { method: 'POST', body: '{}' })
          .then((response) => { if (alive) setMatch(response.match); })
          .catch((joinError) => { if (alive) setError(joinError.message); });
      }
    }).catch((bootstrapError) => { if (alive) setError(bootstrapError.message || 'Could not open Pool right now.'); });
    return () => { alive = false; };
  }, [api, onBalanceChange, startParam]);

  const postFrame = useCallback((message) => {
    frameRef.current?.contentWindow?.postMessage(message, '*');
  }, []);

  const clearRoomLink = useCallback(() => {
    const url = new URL(location.href);
    if (!url.searchParams.has('room')) return;
    url.searchParams.delete('room');
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  const configureFrame = useCallback((nextMatch) => {
    if (!nextMatch || nextMatch.status === 'waiting') return;
    const seat = (nextMatch.players || []).findIndex((player) => Number(player.userId) === userId);
    if (seat < 0) return;
    postFrame({ type: 'pool-config', match: nextMatch, seat });
    if (nextMatch.pendingShot) {
      postFrame({ type: 'pool-shot', sequence: Number(nextMatch.pendingShot.sequence), action: nextMatch.pendingShot.action });
    }
  }, [postFrame, userId]);

  useEffect(() => {
    if (match?.status === 'active' || match?.status === 'completed' || match?.status === 'disputed') configureFrame(match);
  }, [match, configureFrame]);

  useEffect(() => {
    let stopped = false;
    let retryTimer;
    let socket;
    const connect = () => {
      if (stopped) return;
      const url = new URL('/api/pool/ws', location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(url);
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
          const current = matchRef.current;
          if (current?.matchId) socket.send(JSON.stringify({ type: 'subscribe', matchId: current.matchId }));
          return;
        }
        if (payload.type === 'rematch-started') {
          const next = payload.match;
          if (!next) return;
          serverClockRef.current = { epochSeconds: Number(next.serverNow || Date.now() / 1000), monotonicMs: performance.now() };
          socket.send(JSON.stringify({ type: 'subscribe', matchId: next.matchId }));
          setMatch(next);
          setRematchBusy(false);
          refresh().catch(() => {});
          return;
        }
        if (payload.type === 'state' || payload.type === 'shot') {
          const next = payload.match;
          if (!next) return;
          const previousStatus = matchRef.current?.status;
          serverClockRef.current = { epochSeconds: Number(next.serverNow || Date.now() / 1000), monotonicMs: performance.now() };
          if (next.status === 'cancelled') {
            setMatch(null);
            restorePoolDisplay();
            setError(next.message || 'The quick match search expired. No entry was charged.');
            clearRoomLink();
            refresh().catch(() => {});
            return;
          }
          setMatch(next);
          if (payload.type === 'shot' && next.pendingShot) {
            configureFrame(next);
            postFrame({ type: 'pool-shot', sequence: Number(next.pendingShot.sequence), action: next.pendingShot.action });
          }
          if ((previousStatus === 'waiting' && next.status === 'active') || ['completed', 'disputed'].includes(next.status)) refresh().catch(() => {});
          return;
        }
        if (payload.type === 'error') {
          setError(payload.error || 'The Pool server returned an error.');
          postFrame({ type: 'pool-action-error', error: payload.error || 'The server could not accept that shot.', match: matchRef.current });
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
  }, [initData, config?.devMode, devUser, configureFrame, postFrame, refresh, clearRoomLink, restorePoolDisplay]);

  useEffect(() => {
    if (!match?.matchId || !authenticatedRef.current || socketRef.current?.readyState !== WebSocket.OPEN) return;
    socketRef.current.send(JSON.stringify({ type: 'subscribe', matchId: match.matchId }));
  }, [match?.matchId, socketState]);

  useEffect(() => {
    if (!match || !['waiting', 'active'].includes(match.status)) return undefined;
    const timer = window.setInterval(() => setClockNow(performance.now()), 250);
    return () => window.clearInterval(timer);
  }, [match?.status, match?.matchId]);

  useEffect(() => {
    if (match?.status !== 'active' || match.pendingShot || socketState !== 'live') return undefined;
    const deadline = Number(match.turnDeadline || 0);
    const requestTimeout = () => {
      const clock = serverClockRef.current;
      const estimated = clock.epochSeconds + (performance.now() - clock.monotonicMs) / 1000;
      if (deadline && estimated >= deadline && socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: 'timeout' }));
    };
    const timer = window.setInterval(requestTimeout, 1000);
    requestTimeout();
    return () => window.clearInterval(timer);
  }, [match?.status, match?.turnDeadline, match?.pendingShot, match?.matchId, socketState]);

  useEffect(() => {
    const onFrameMessage = (event) => {
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return;
      const message = event.data || {};
      if (message.type === 'pool-ready') configureFrame(matchRef.current);
      if (message.type === 'pool-shot-request') {
        const socket = socketRef.current;
        if (socket?.readyState !== WebSocket.OPEN || !authenticatedRef.current) {
          postFrame({ type: 'pool-action-error', error: 'Reconnecting to the Pool server. Try your shot again.' });
        } else socket.send(JSON.stringify({ type: 'shot', action: message.action }));
      }
      if (message.type === 'pool-settled') {
        const socket = socketRef.current;
        if (socket?.readyState === WebSocket.OPEN && authenticatedRef.current) socket.send(JSON.stringify({ type: 'confirm', sequence: message.sequence, table: message.table }));
      }
    };
    window.addEventListener('message', onFrameMessage);
    return () => window.removeEventListener('message', onFrameMessage);
  }, [configureFrame, postFrame]);

  const startMatch = async (privateRoom = false) => {
    enterPoolDisplay();
    setBusy(true); setError('');
    try {
      const response = await api(privateRoom ? '/api/pool/rooms' : '/api/pool/matchmaking', { method: 'POST', body: JSON.stringify({ entryBirr: paid ? Number(entryBirr || 0) : 0 }) });
      setMatch(response.match);
      await refresh();
    } catch (startError) { setError(startError.message || 'Could not create the Pool match.'); }
    finally { setBusy(false); }
  };

  const joinRoom = async (roomId) => {
    enterPoolDisplay();
    setBusy(true); setError('');
    try {
      const response = await api(`/api/pool/matches/${encodeURIComponent(roomId)}/join`, { method: 'POST', body: '{}' });
      setMatch(response.match);
      await refresh();
    } catch (joinError) { setError(joinError.message || 'Could not join that Pool room.'); }
    finally { setBusy(false); }
  };

  const playAgain = async () => {
    if (!match?.matchId || match.status !== 'completed') return;
    enterPoolDisplay();
    setRematchBusy(true); setError('');
    try {
      const response = await api(`/api/pool/matches/${encodeURIComponent(match.matchId)}/rematch`, { method: 'POST', body: '{}' });
      setMatch(response.match);
      if (response.match.status === 'active') {
        socketRef.current?.send(JSON.stringify({ type: 'subscribe', matchId: response.match.matchId }));
        setDismissedResultFor(match.matchId);
        await refresh();
      }
    } catch (rematchError) {
      setError(rematchError.message || 'Could not request a rematch.');
    } finally { setRematchBusy(false); }
  };

  const leaveRoom = async () => {
    if (!match?.matchId) return;
    setBusy(true);
    try {
      await api(`/api/pool/matches/${encodeURIComponent(match.matchId)}/leave`, { method: 'POST', body: '{}' });
      socketRef.current?.send(JSON.stringify({ type: 'unsubscribe' }));
      setMatch(null);
      restorePoolDisplay();
      clearRoomLink();
      await refresh();
    } catch (leaveError) { setError(leaveError.message); }
    finally { setBusy(false); }
  };

  const copyInvite = async () => {
    const link = config?.botUsername
      ? `https://t.me/${String(config.botUsername).replace(/^@/, '')}?start=pool_${match.matchId}`
      : (() => { const url = new URL(location.href); url.searchParams.set('game', 'pool'); url.searchParams.set('room', match.matchId); return url.toString(); })();
    try { await navigator.clipboard.writeText(link); setError('Pool invite link copied.'); }
    catch { setError(link); }
  };

  const feePercent = Number(snapshot?.feePercent ?? config?.poolFeePercent ?? 10);
  const paid = Boolean(snapshot?.paidMatches ?? config?.poolPaidMatches ?? true);
  const entry = Number(match?.entryBirr || 0);
  const pot = entry * 2;
  const prize = pot - Math.floor(pot * feePercent / 100);
  const ownSeat = match?.players?.findIndex((player) => Number(player.userId) === userId) ?? -1;
  const deadline = Number(match?.turnDeadline || 0);
  const now = serverClockRef.current.epochSeconds + (clockNow - serverClockRef.current.monotonicMs) / 1000;
  const turnLeft = match?.status === 'active' && deadline ? Math.max(0, Math.ceil(deadline - now)) : Number(snapshot?.turnSeconds || 180);
  const searchLeft = Math.max(0, Math.ceil(Number(match?.searchDeadline || (Number(match?.serverNow || 0) + 120)) - now));
  const myTurn = match?.currentPlayerIndex === ownSeat;
  const rematchReadyIds = (match?.rematch?.readyUserIds || []).map(Number);
  const hasRequestedRematch = rematchReadyIds.includes(userId);
  const isWinner = Number(match?.winnerId) === userId;
  const winningPlayer = match?.players?.find((player) => Number(player.userId) === Number(match?.winnerId));
  const showResultPopup = match?.status === 'completed' && dismissedResultFor !== match.matchId;

  if (!snapshot) return <div className="loading-panel pool-loading">{error || 'Opening online Pool…'} <button className="button button-soft" onClick={() => refresh().catch((refreshError) => setError(refreshError.message))}><RefreshCw size={14} /> Try again</button></div>;

  return <div className="pool-page">
    <div className="pool-heading"><div><span className="eyebrow"><i className="pool-live-dot" /> AB PRIZE · ONLINE 8-BALL</span><h2>8-ball Pool</h2><p>Invite a friend or find a table, then play the supplied classic Pool game together.</p></div><div className={`pool-connection ${socketState}`}><i />{socketState === 'live' ? <><Wifi size={14} /> Connected</> : <><WifiOff size={14} /> Reconnecting</>}</div></div>
    {error && <div className="pool-alert" role="status">{error}</div>}
    {match?.status === 'waiting' && <section className="pool-waiting-card"><div className="pool-wait-orb"><Users size={24} /></div><span className="eyebrow">{match.isPublic ? 'QUICK MATCH' : 'PRIVATE TABLE'}</span><h3>Waiting for your opponent…</h3><p>Send your game link to a friend, or leave the room open for another player to join.</p><div className="pool-wager-line">{formatBirr(match.entryBirr)} each <b>·</b> {formatBirr(Number(match.entryBirr) * 2)} pot <b>·</b> <strong>{formatBirr(Number(match.entryBirr) * 2 - Math.floor(Number(match.entryBirr) * 2 * feePercent / 100))} to winner</strong></div>{match.isPublic ? <div className="pool-search-time"><Clock3 size={16} /> {Math.floor(searchLeft / 60)}:{String(searchLeft % 60).padStart(2, '0')} remaining</div> : <div className="pool-search-time"><Clock3 size={16} /> Private room stays open until you leave</div>}<div className="pool-room-id"><small>POOL ROOM ID</small><strong>{match.matchId}</strong><button onClick={copyInvite}><Copy size={15} /> Share invite</button></div><button className="button button-soft" disabled={busy} onClick={leaveRoom}><ArrowLeft size={15} /> Back to Pool lobby</button></section>}
    {['active', 'completed', 'disputed'].includes(match?.status) && <section className="pool-match-card">
      <div className="pool-match-toolbar"><div><span className="eyebrow">2-PLAYER ONLINE MATCH · {formatBirr(entry)} ENTRY EACH</span><h3>{match.status === 'active' ? (myTurn ? 'Your shot.' : `${match.players?.[match.currentPlayerIndex]?.name || 'Opponent'} is shooting.`) : match.message || (match.status === 'disputed' ? 'Table replay did not match.' : 'Match complete.')}</h3><p>Pot {formatBirr(pot)} · {feePercent}% fee · Winner {formatBirr(prize)}</p></div><div className="pool-toolbar-actions"><span className="pool-pot-pill"><Coins size={14} /> {formatBirr(snapshot.balance)}</span>{match.status === 'active' && <><button className="button button-soft" onClick={copyInvite}><Link2 size={15} /> Invite</button><button className="pool-leave-button" disabled={busy} onClick={leaveRoom}><ArrowLeft size={15} /> Leave table</button></>}</div></div>
      {match.status === 'active' && <div className={`pool-turn-banner ${myTurn ? 'your-turn' : ''}`}><span><i /> {match.pendingShot ? 'Confirming shot replay…' : myTurn ? 'Your turn to shoot' : 'Opponent’s turn'}</span>{match.pendingShot ? <strong>SHOT IN MOTION</strong> : <strong><Clock3 size={14} /> {String(Math.floor(turnLeft / 60)).padStart(2, '0')}:{String(turnLeft % 60).padStart(2, '0')}</strong>}<small>TURN {Number(match.turn || 1)}</small></div>}
      <div className="pool-players-row">{(match.players || []).map((player, index) => <div className={`pool-player-chip ${index === match.currentPlayerIndex && match.status === 'active' ? 'active' : ''}`} key={player.userId}><PlayerAvatar name={player.name} photoUrl={player.photoUrl} className="pool-player-avatar" /><div><strong>{player.name}{Number(player.userId) === userId ? ' · You' : ''}</strong><small>{index === match.currentPlayerIndex && match.status === 'active' ? 'At the table' : Number(player.userId) === Number(match.winnerId) ? 'Winner' : 'Player'}</small></div></div>)}</div>
      <iframe ref={frameRef} key={`${match.matchId}-${ownSeat}`} className={`pool-game-frame${match.status === 'active' ? ' pool-game-frame-landscape' : ''}`} src={`/pool-8ball.html?online=1&turn=${Number(snapshot.turnSeconds || config?.poolTurnSeconds || 180)}`} title="Online 8-ball Pool game" sandbox="allow-scripts allow-modals" allow="autoplay" onLoad={() => configureFrame(match)} />
      {['completed', 'disputed'].includes(match.status) && <div className="pool-result-bar"><Trophy size={18} /><strong>{match.message}</strong><span>{match.status === 'disputed' ? 'Entry returned to both players.' : `Winner prize ${formatBirr(prize)}.`}</span>{match.status === 'completed' && <button className="button button-primary" disabled={rematchBusy || hasRequestedRematch} onClick={playAgain}>{hasRequestedRematch ? 'Waiting for opponent…' : 'Play again'}</button>}<button className="button button-soft" onClick={() => { restorePoolDisplay(); setMatch(null); clearRoomLink(); refresh().catch(() => {}); }}>Pool lobby <ArrowRight size={15} /></button></div>}
    </section>}
    {!match && <>
      <section className="pool-wallet-strip"><div className="pool-wallet-icon"><ShieldCheck size={18} /></div><div><small>AVAILABLE BALANCE</small><strong>{formatBirr(snapshot.balance)}</strong>{snapshot.lockedStake > 0 && <span><LockKeyhole size={12} /> {formatBirr(snapshot.lockedStake)} held in live matches</span>}</div><div className="pool-wallet-actions"><button className="button button-lime" onClick={onOpenTopUp}><Plus size={15} /> Add funds</button><button className="button button-soft" onClick={() => refresh().catch((refreshError) => setError(refreshError.message))}><RefreshCw size={15} /> Refresh</button></div></section>
      <div className="pool-lobby-grid"><section className="pool-setup-card"><div className="pool-section-kicker"><Swords size={16} /> FIND YOUR TABLE</div><h3>Start a match</h3><p>Play the supplied 8-ball game online. Both players confirm each settled shot before the match advances.</p><label className="pool-entry-label">Entry per player <span className="pool-entry-control"><i>Br</i><input type="number" min="0" max="1000000" step="10" value={entryBirr} onChange={(event) => setEntryBirr(Math.max(0, Number(event.target.value) || 0))} disabled={!paid} /></span></label><div className="pool-entry-presets">{[0, 25, 50, 100, 250, 500].map((amount) => <button key={amount} disabled={!paid && amount > 0} className={Number(entryBirr) === amount ? 'selected' : ''} onClick={() => setEntryBirr(amount)}>{amount === 0 ? 'Free' : formatBirr(amount)}</button>)}</div><div className="pool-prize-preview"><span><Users size={14} /> 2 players</span><span>{formatBirr(entryBirr * 2)} pot</span><strong>{formatBirr(entryBirr * 2 - Math.floor(entryBirr * 2 * feePercent / 100))} winner prize</strong></div><div className="pool-match-buttons"><button className="button button-primary" disabled={busy || socketState !== 'live'} onClick={() => startMatch(false)}><Gamepad2 size={16} /> {busy ? 'Finding a table…' : 'Quick match'}</button><button className="button button-soft" disabled={busy || socketState !== 'live'} onClick={() => startMatch(true)}><Link2 size={15} /> Create private room</button></div><small className="pool-fee-note"><ShieldCheck size={13} /> {feePercent}% service fee · {Number(snapshot.turnSeconds || 180)} seconds per shot · winner gets the rest.</small></section>
      <section className="pool-open-card"><div className="pool-open-head"><div><span className="eyebrow">OPEN TABLES</span><h3>Join a room</h3></div><button aria-label="Refresh tables" onClick={() => refresh().catch((refreshError) => setError(refreshError.message))}><RefreshCw size={15} /></button></div>{snapshot.openRooms?.length ? <div className="pool-room-list">{snapshot.openRooms.map((room) => <div className="pool-room-row" key={room.id}><span className="pool-room-avatar">8</span><div><strong>Pool table · {formatBirr(room.entry_birr)} entry</strong><small>{room.players}/2 players · {Number(room.entry_birr) ? 'Paid match' : 'Free match'}</small></div><button className="button button-soft" disabled={busy || Boolean(room.joined)} onClick={() => joinRoom(room.id)}>{room.joined ? 'Joined' : 'Join'} {!room.joined && <ArrowRight size={14} />}</button></div>)}</div> : <div className="pool-no-rooms"><div>🎱</div><strong>No open tables are waiting</strong><span>Start a quick match or send a private room link.</span></div>}
      <div className="pool-recent"><div className="pool-recent-title"><span><History size={14} /> YOUR RECENT MATCHES</span><span>RESULT</span></div>{snapshot.history?.length ? snapshot.history.slice(0, 5).map((item) => <div className="pool-history-row" key={item.id}><strong>{item.outcome === 'win' ? '1st place' : item.outcome === 'loss' ? '2nd place' : 'Entry returned'}</strong><span>{formatBirr(item.entryBirr)} entry</span><b className={item.netBirr > 0 ? 'win' : ''}>{item.netBirr > 0 ? '+' : ''}{formatBirr(item.netBirr)}</b></div>) : <div className="pool-history-empty">Your Pool match history will appear here.</div>}</div></section></div>
      <section className="pool-winners"><div><span className="eyebrow">RECENT WINNERS</span><h3>Last tables</h3></div>{snapshot.recentWins?.length ? snapshot.recentWins.slice(0, 4).map((winner) => <span key={winner.id}><Trophy size={14} /> {winner.isSelf ? 'You' : winner.name} <strong>+{formatBirr(winner.prizeBirr)}</strong></span>) : <small>Completed public Pool matches will show here.</small>}</section>
    </>}
    <div className="pool-footer-note"><Clock3 size={13} /> Each turn has one server countdown. A timeout forfeits the match.</div>
    {showResultPopup && <div className={`pool-result-overlay ${isWinner ? 'pool-result-win' : 'pool-result-loss'}`} role="dialog" aria-modal="true" aria-labelledby="pool-result-title">
      <div className="pool-result-confetti" aria-hidden="true">{['✦', '✧', '●', '✦', '◆', '✧', '●', '◆'].map((shape, index) => <i key={index} style={{ '--i': index }}>{shape}</i>)}</div>
      <section className="pool-result-modal">
        <button className="pool-result-close" aria-label="Close result" onClick={() => setDismissedResultFor(match.matchId)}><X size={20} /></button>
        <div className="pool-result-icon">{isWinner ? <PartyPopper size={34} /> : <Frown size={34} />}</div>
        <span className="eyebrow">{isWinner ? 'TABLE MASTER' : 'MATCH COMPLETE'}</span>
        <h2 id="pool-result-title">{isWinner ? 'You win!' : 'Good game!'}</h2>
        <p>{isWinner ? `Great shot! You won ${formatBirr(prize)} after the service fee.` : `${winningPlayer?.name || 'Your opponent'} won this table. Ready for another round?`}</p>
        <div className="pool-result-score"><span>ENTRY <b>{formatBirr(entry)}</b></span><i /><span>{isWinner ? 'YOUR PRIZE' : 'WINNER PRIZE'} <b>{formatBirr(prize)}</b></span></div>
        {rematchReadyIds.length > 0 && <div className="pool-rematch-status"><Users size={16} /><span>{rematchReadyIds.length === 2 ? 'Both players are ready. Starting your next table…' : hasRequestedRematch ? 'You are ready. Waiting for the other player…' : 'Your opponent is ready for another round.'}</span></div>}
        <button className="pool-result-play" disabled={rematchBusy || hasRequestedRematch} onClick={playAgain}><span>{rematchBusy ? 'Starting rematch…' : hasRequestedRematch ? 'Waiting for opponent…' : 'Play again'}</span><ArrowRight size={18} /></button>
        <button className="pool-result-close-text" onClick={() => setDismissedResultFor(match.matchId)}>Close</button>
      </section>
    </div>}
  </div>;
}
