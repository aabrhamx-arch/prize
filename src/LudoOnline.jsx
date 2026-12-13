import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Clock3, Copy, Crown, Dice5, Gamepad2, Link2, LoaderCircle, Plus, RefreshCw, ShieldCheck, Trophy, Users, Wallet, X } from 'lucide-react';
import './ludo-online.css';
import PlayerAvatar from './PlayerAvatar.jsx';

const money = (value) => `Br ${new Intl.NumberFormat('en-US').format(Number(value || 0))}`;
const PLAYER_PRESETS = [2, 4];
const FINISH_TARGETS = [1, 2, 4];
const ENTRY_PRESETS = [0, 50, 100, 200, 500, 1000];
const COLORS = { red: '#ef3f58', green: '#21ba79', yellow: '#f3c830', blue: '#2995e8' };

export default function LudoOnlinePage({ api, profile, config, initData, devUser, startParam, onBalanceChange, onOpenTopUp, onBack }) {
  const [lobby, setLobby] = useState(null);
  const [match, setMatch] = useState(null);
  const [entryBirr, setEntryBirr] = useState(100);
  const [seatCount, setSeatCount] = useState(2);
  const [finishTarget, setFinishTarget] = useState(2);
  const [busy, setBusy] = useState(false);
  const [connection, setConnection] = useState('connecting');
  const [toast, setToast] = useState('');
  const [now, setNow] = useState(Date.now());
  const [serverOffset, setServerOffset] = useState(0);
  const [copied, setCopied] = useState(false);
  const socketRef = useRef(null);
  const frameRef = useRef(null);
  const priorStatus = useRef('');
  const myId = Number(profile?.id);
  const mySeat = match?.players?.findIndex((player) => Number(player.userId) === myId) ?? -1;
  const activePlayer = match?.players?.[match?.currentPlayerIndex || 0];
  const secondsLeft = match?.turnDeadline ? Math.max(0, Math.ceil((Number(match.turnDeadline) * 1000 - (now + serverOffset)) / 1000)) : Math.max(0, Math.ceil((Number(match?.searchDeadline || 0) * 1000 - (now + serverOffset)) / 1000));
  const totalPot = Number(match?.entryBirr || entryBirr) * Number(match?.seatCount || seatCount);
  const winnerPrize = Math.floor(totalPot * (100 - Number(match?.feePercent ?? lobby?.feePercent ?? 10)) / 100);

  const refreshLobby = useCallback(async () => {
    const response = await api('/api/ludo-online/bootstrap');
    setLobby(response);
    if (response.currentMatch) setMatch(response.currentMatch);
    if (response.serverNow) setServerOffset(Number(response.serverNow) * 1000 - Date.now());
    onBalanceChange?.(response.balance);
    return response;
  }, [api, onBalanceChange]);

  useEffect(() => {
    let live = true;
    const init = async () => {
      try {
        const response = await api('/api/ludo-online/bootstrap');
        if (!live) return;
        setLobby(response);
        setServerOffset(Number(response.serverNow) * 1000 - Date.now());
        onBalanceChange?.(response.balance);
        if (response.currentMatch) setMatch(response.currentMatch);
        else {
          const roomId = new URLSearchParams(location.search).get('room') || String(startParam || '').match(/^ludoonline_(.+)$/)?.[1];
          if (roomId) {
            try { const joined = await api(`/api/ludo-online/rooms/${encodeURIComponent(roomId)}/join`, { method: 'POST', body: '{}' }); if (live) setMatch(joined.match); }
            catch (error) { if (live) setToast(error.message); }
          }
        }
      } catch (error) { if (live) setToast(error.message); }
    };
    init();
    const poll = window.setInterval(() => { if (!document.hidden) api('/api/ludo-online/bootstrap').then((response) => { if (!live) return; setLobby(response); if (!match && response.currentMatch) setMatch(response.currentMatch); if (response.serverNow) setServerOffset(Number(response.serverNow) * 1000 - Date.now()); }).catch(() => {}); }, 8000);
    const tick = window.setInterval(() => setNow(Date.now()), 250);
    return () => { live = false; clearInterval(poll); clearInterval(tick); };
  // match intentionally omitted: bootstrap polling updates only the room list until the first match is selected.
  }, [api, onBalanceChange, startParam]);

  useEffect(() => {
    if (!match?.matchId) return undefined;
    const url = new URL(location.href);
    url.searchParams.set('game', 'ludo-online'); url.searchParams.set('room', match.matchId);
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, [match?.matchId]);

  useEffect(() => {
    if (!match?.matchId || match.status === 'completed' || match.status === 'cancelled') { setConnection(match?.status === 'completed' ? 'complete' : 'offline'); return undefined; }
    let disposed = false, retryTimer;
    let socket;
    const connect = () => {
      if (disposed) return;
      const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(`${scheme}//${location.host}/api/ludo-online/ws`);
      socketRef.current = socket;
      socket.onopen = () => {
        setConnection('authenticating');
        socket.send(JSON.stringify({ type: 'auth', initData, ...(config?.devMode ? { demoUserId: devUser } : {}) }));
      };
      socket.onmessage = (event) => {
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        if (message.type === 'authenticated') { socket.send(JSON.stringify({ type: 'subscribe', matchId: match.matchId })); setConnection('live'); }
        if (message.type === 'state' && message.match) {
          if (message.match.status === 'cancelled') {
            setMatch(null); priorStatus.current = ''; setToast(message.match.message || 'The Ludo room closed.');
          } else setMatch(message.match);
          if (message.match.status === 'completed' || message.match.status === 'cancelled') {
            const url = new URL(location.href); url.searchParams.delete('room'); history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
          }
          if (message.match.serverNow) setServerOffset(Number(message.match.serverNow) * 1000 - Date.now());
        }
        if (message.type === 'error') setToast(message.error || 'The Ludo connection needs attention.');
      };
      socket.onclose = () => { if (!disposed) { setConnection('reconnecting'); retryTimer = window.setTimeout(connect, 1400); } };
      socket.onerror = () => { try { socket.close(); } catch { /* The reconnect loop will retry. */ } };
    };
    connect();
    return () => { disposed = true; clearTimeout(retryTimer); if (socketRef.current === socket) socketRef.current = null; if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'unsubscribe' })); socket?.close(); };
  }, [match?.matchId, match?.status, initData, devUser, config?.devMode]);

  useEffect(() => {
    if (match?.status === 'active' && priorStatus.current !== 'active') refreshLobby().catch(() => {});
    if (match?.status === 'completed' && priorStatus.current !== 'completed') refreshLobby().catch(() => {});
    priorStatus.current = match?.status || '';
  }, [match?.status, refreshLobby]);

  useEffect(() => {
    if (!match || !frameRef.current?.contentWindow) return;
    frameRef.current.contentWindow.postMessage({ type: 'ludo-online-state', match, seat: mySeat, secondsLeft }, location.origin);
  }, [match, mySeat, secondsLeft]);

  useEffect(() => {
    if (!match?.matchId) return undefined;
    const onMessage = (event) => {
      if (event.origin !== location.origin || event.source !== frameRef.current?.contentWindow) return;
      const data = event.data || {};
      if (data.type === 'ludo-roll-request') socketRef.current?.send(JSON.stringify({ type: 'roll' }));
      else if (data.type === 'ludo-move-request') socketRef.current?.send(JSON.stringify({ type: 'move', token: data.token }));
      else if (data.type === 'ludo-leave-request') leaveMatch();
      else if (data.type === 'ludo-rematch-request') playAgain();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  // leaveMatch/playAgain are stable for this selected match.
  }, [match?.matchId]);

  const perform = async (task) => {
    setBusy(true); setToast('');
    try { await task(); }
    catch (error) { setToast(error.message || 'Could not complete that Ludo action.'); }
    finally { setBusy(false); }
  };
  const startQuickMatch = () => perform(async () => {
    const result = await api('/api/ludo-online/matchmaking', { method: 'POST', body: JSON.stringify({ entryBirr: Number(entryBirr), seatCount, finishTarget }) });
    setMatch(result.match); setConnection('connecting'); await refreshLobby();
  });
  const createRoom = () => perform(async () => {
    const result = await api('/api/ludo-online/rooms', { method: 'POST', body: JSON.stringify({ entryBirr: Number(entryBirr), seatCount, finishTarget }) });
    setMatch(result.match); setConnection('connecting'); await refreshLobby();
  });
  const joinRoom = (roomId) => perform(async () => {
    const result = await api(`/api/ludo-online/rooms/${encodeURIComponent(roomId)}/join`, { method: 'POST', body: '{}' });
    setMatch(result.match); setConnection('connecting'); await refreshLobby();
  });
  async function leaveMatch() {
    if (!match?.matchId) return;
    perform(async () => {
      await api(`/api/ludo-online/matches/${encodeURIComponent(match.matchId)}/leave`, { method: 'POST', body: '{}' });
      socketRef.current?.send(JSON.stringify({ type: 'unsubscribe' })); setMatch(null); priorStatus.current = ''; setConnection('offline');
      const url = new URL(location.href); url.searchParams.delete('room'); history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`); await refreshLobby();
    });
  }
  async function playAgain() {
    if (!match) return;
    const options = { entryBirr: match.entryBirr, seatCount: match.seatCount, finishTarget: match.finishTarget };
    await perform(async () => {
      const result = await api('/api/ludo-online/matchmaking', { method: 'POST', body: JSON.stringify(options) });
      setEntryBirr(options.entryBirr); setSeatCount(options.seatCount); setFinishTarget(options.finishTarget);
      priorStatus.current = ''; setMatch(result.match); setConnection('connecting'); await refreshLobby();
    });
  }
  const inviteUrl = useMemo(() => {
    if (!match?.matchId) return '';
    if (config?.botUsername) return `https://t.me/${String(config.botUsername).replace(/^@/, '')}?start=ludoonline_${match.matchId}`;
    const url = new URL(location.href); url.searchParams.set('game', 'ludo-online'); url.searchParams.set('room', match.matchId); return url.toString();
  }, [match?.matchId, config?.botUsername]);
  const shareRoom = async () => {
    try {
      if (navigator.share) await navigator.share({ title: 'Join my Ludo match', text: `Join my AB Prize Ludo table · ${money(match?.entryBirr)} entry`, url: inviteUrl });
      else { await navigator.clipboard.writeText(inviteUrl); setCopied(true); window.setTimeout(() => setCopied(false), 1800); }
    } catch (error) { if (error.name !== 'AbortError') setToast('Could not share the room link.'); }
  };
  const retrySync = () => perform(async () => { const response = await refreshLobby(); if (response.currentMatch) setMatch(response.currentMatch); });

  if (!lobby) return <div className="ludo-online-loading"><LoaderCircle className="spin" /><span>Connecting to Ludo…</span></div>;

  return <div className="ludo-online-page">
    <div className="ludo-online-heading"><div><button className="ludo-back" onClick={() => { if (match?.status === 'waiting') leaveMatch(); else onBack?.(); }}><ArrowLeft size={15} /> Arcade</button><span className="ludo-kicker"><i /> AB PRIZE · LIVE LUDO</span><h2>{match?.status === 'active' ? 'Ludo table' : match?.status === 'waiting' ? 'Ludo room' : 'Play Ludo online'}</h2><p>Play the supplied classic Ludo board with server-checked rolls, turns and wallet stakes.</p></div><div className="ludo-connect-pill"><i className={connection === 'live' ? 'online' : ''} />{connection === 'live' ? 'Connected' : connection === 'reconnecting' ? 'Reconnecting' : connection === 'complete' ? 'Match complete' : 'Connecting'}</div></div>

    {!match && <>
      <section className="ludo-wallet-card"><div className="ludo-wallet-icon"><Wallet size={19} /></div><div><small>AVAILABLE BALANCE</small><strong>{money(profile?.balance ?? lobby.balance)}</strong></div><button className="ludo-fund-button" onClick={onOpenTopUp}><Plus size={16} /> Add funds</button><button className="ludo-refresh-button" title="Refresh rooms and balance" onClick={retrySync}><RefreshCw size={16} /></button></section>
      <div className="ludo-lobby-grid">
        <section className="ludo-panel ludo-create-panel"><div className="ludo-panel-heading"><span className="ludo-panel-icon"><Dice5 size={19} /></span><div><small>FIND A TABLE</small><h3>Start a match</h3></div></div><p>Match with players using the same table size, entry and finish target. Create a private room to invite friends.</p>
          <fieldset><legend>PLAYERS</legend><div className="ludo-choice-row">{PLAYER_PRESETS.map((count) => <button key={count} className={seatCount===count?'selected':''} onClick={()=>setSeatCount(count)}><Users size={16}/>{count} players</button>)}</div></fieldset>
          <fieldset><legend>GAME ENDS WHEN</legend><div className="ludo-choice-row ludo-target-row">{FINISH_TARGETS.map((count) => <button key={count} className={finishTarget===count?'selected':''} onClick={()=>setFinishTarget(count)}><Trophy size={15}/>{count===4?'All 4 pins':`${count} pin${count===1?'':'s'} finish`}</button>)}</div></fieldset>
          <label className="ludo-entry-label">Entry per player<span><i>Br</i><input type="number" min="0" max="1000000" step="10" value={entryBirr} onChange={(event)=>setEntryBirr(Math.max(0,Number(event.target.value)||0))}/></span></label>
          <div className="ludo-entry-presets">{ENTRY_PRESETS.map((value)=><button key={value} className={Number(entryBirr)===value?'selected':''} onClick={()=>setEntryBirr(value)}>{value===0?'Free':value}</button>)}</div>
          <div className="ludo-prize-line"><span>Pot <b>{money(Number(entryBirr)*seatCount)}</b></span><span>Fee <b>{lobby.feePercent}%</b></span><span className="winner-estimate">Winner gets <b>{money(Math.floor(Number(entryBirr)*seatCount*(100-lobby.feePercent)/100))}</b></span></div>
          {Number(entryBirr)>Number(profile?.balance??lobby.balance)&&<div className="ludo-low-balance"><Wallet size={14}/> Add funds before starting this entry amount.</div>}
          <div className="ludo-action-row"><button className="ludo-primary-button" disabled={busy} onClick={startQuickMatch}><Users size={16}/>{busy?'Finding…':'Find a match'}<ArrowRight size={15}/></button><button className="ludo-secondary-button" disabled={busy} onClick={createRoom}><Plus size={16}/> Private room</button></div>
          <small className="ludo-fee-note"><ShieldCheck size={13}/> Each player’s entry is held when the table fills. A win pays the pool less the service fee.</small>
        </section>
        <section className="ludo-panel ludo-rooms-panel"><div className="ludo-panel-heading"><span className="ludo-panel-icon alt"><Users size={18}/></span><div><small>OPEN TABLES</small><h3>Join a room</h3></div><button className="ludo-icon-button" title="Refresh" onClick={retrySync}><RefreshCw size={15}/></button></div>
          {lobby.openRooms?.length ? <div className="ludo-room-list">{lobby.openRooms.map((room)=><div className="ludo-room-row" key={room.id}><div className="ludo-room-main"><strong>{room.seat_count}-player table</strong><span>{room.players}/{room.seat_count} joined · first {room.finish_target} pin{room.finish_target===1?'':'s'} home</span></div><div className="ludo-room-entry"><small>ENTRY</small><b>{money(room.entry_birr)}</b></div><button className="ludo-join-button" disabled={busy||room.joined||Number(room.entry_birr)>Number(profile?.balance??lobby.balance)} onClick={()=>joinRoom(room.id)}>{room.joined?'Open':'Join'} <ArrowRight size={14}/></button></div>)}</div> : <div className="ludo-empty-rooms"><Dice5 size={26}/><strong>No open rooms yet</strong><span>Start a quick match or share a private room link.</span></div>}
          <div className="ludo-history"><div className="ludo-history-heading"><div><small>YOUR RESULTS</small><h4>Recent matches</h4></div><span>{lobby.history?.length||0}</span></div>{lobby.history?.length ? lobby.history.slice(0,5).map((item)=><div className="ludo-history-row" key={item.id}><span className={`ludo-outcome ${item.outcome}`}>{item.outcome==='win'?<Crown size={14}/>:item.outcome==='loss'?<X size={14}/>:<Check size={14}/>}</span><strong>{item.outcome==='win'?'Won':item.outcome==='loss'?'Lost':'Draw'}</strong><span>{item.seatCount}-player · {money(item.entryBirr)} entry</span><b className={item.netBirr>=0?'positive':'negative'}>{item.netBirr>0?'+':''}{money(item.netBirr)}</b></div>) : <div className="ludo-no-history">Your finished Ludo matches will appear here.</div>}</div>
        </section>
      </div>
    </>}

    {match?.status === 'waiting' && <section className="ludo-waiting-panel"><div className="ludo-waiting-main"><div className="ludo-waiting-orb"><span/></div><span className="ludo-kicker">{match.isPublic?'QUICK MATCH':'PRIVATE ROOM'}</span><h3>{match.isPublic?'Looking for players…':'Waiting for players'}</h3><p>Invite friends or keep this page open while the table fills.</p><div className="ludo-waiting-facts"><span>{match.seatCount} players</span><span>{money(match.entryBirr)} each</span><span>{money(winnerPrize)} to winner</span></div><div className="ludo-waiting-count"><Clock3 size={16}/>{secondsLeft>0?`${Math.floor(secondsLeft/60)}:${String(secondsLeft%60).padStart(2,'0')} remaining`:'Starting…'}</div><button className="ludo-share-button" onClick={shareRoom}>{copied?<Check size={16}/>:<Link2 size={16}/>} {copied?'Invite link copied':'Invite players'}</button><button className="ludo-secondary-button" disabled={busy} onClick={leaveMatch}><ArrowLeft size={15}/> Cancel and return</button></div><div className="ludo-seats"><div className="ludo-seats-heading"><span>AT THE TABLE</span><b>{match.players?.length||0}/{match.seatCount}</b></div>{Array.from({length:match.seatCount},(_,seat)=>{const player=match.players?.find((p)=>p.seat===seat);const color=player?.color||({2:['red','yellow'],4:['red','green','yellow','blue']}[match.seatCount]?.[seat]||'red');return <div className={`ludo-seat-row ${player?'occupied':''}`} key={seat}>{player?<PlayerAvatar name={player.name} photoUrl={player.photoUrl} className="ludo-seat-avatar" style={{'--seat-color':COLORS[color]}} />:<i style={{'--seat-color':COLORS[color]}}>{seat+1}</i>}<div><strong>{player?.name||'Waiting for player'}</strong><span>{player?player.userId===myId?'You · ready':'Joined · ready':'Open seat'}</span></div>{player&&<Check size={16}/>}</div>;})}</div></section>}

    {match?.status === 'active' && <section className="ludo-match-panel"><div className="ludo-match-head"><div><span className="ludo-kicker">{match.seatCount}-PLAYER MATCH · {money(match.entryBirr)} ENTRY</span><h3>{activePlayer?.userId===myId?'Your move':`${activePlayer?.name||'Player'} is playing`}</h3><p>Pot {money(totalPot)} · {match.feePercent}% fee · winner {money(winnerPrize)}</p></div><div className={`ludo-turn-clock ${secondsLeft<=10?'low':''}`}><Clock3 size={15}/><b>{String(Math.floor(secondsLeft/60)).padStart(2,'0')}:{String(secondsLeft%60).padStart(2,'0')}</b><small>turn timer</small></div></div><div className="ludo-player-strip">{match.players?.map((player,index)=><div key={player.userId} className={`${index===match.currentPlayerIndex?'turn':''} ${player.out?'out':''}`}><PlayerAvatar name={player.name} photoUrl={player.photoUrl} className="ludo-player-avatar" style={{'--seat-color':COLORS[player.color]}} /><span><strong>{Number(player.userId)===myId?'You':player.name}</strong><small>{player.out?'Out':index===match.currentPlayerIndex?'Taking a turn':'Player'}</small></span><b>{player.out?'OUT':`${match.pawns?.[player.color]?.filter((pin)=>pin===56).length||0}/${match.finishTarget} HOME`}</b></div>)}</div><div className="ludo-frame-wrap"><iframe ref={frameRef} title="Online Ludo game board" src="/ludo-online.html?mode=online" onLoad={()=>frameRef.current?.contentWindow?.postMessage({type:'ludo-online-state',match,seat:mySeat,secondsLeft},location.origin)} allow="autoplay" /></div><div className="ludo-match-bottom"><span><i className={connection==='live'?'online':''}/>{connection==='live'?'Live game state is synchronized':'Reconnecting to the match…'}</span><button className="ludo-leave-button" disabled={busy} onClick={leaveMatch}>Leave match <ArrowLeft size={15}/></button></div></section>}

    {match?.status === 'completed' && <section className="ludo-complete-panel"><span className="ludo-complete-icon">{match.winnerUserId===myId?<Trophy size={26}/>:<Gamepad2 size={25}/>}</span><span className="ludo-kicker">MATCH COMPLETE</span><h3>{match.winnerUserId===myId?'You won!':match.players?.[match.winnerIndex]?.name?`${match.players[match.winnerIndex].name} won`:match.message||'Game over'}</h3><p>{match.winnerUserId===myId?`${money(match.prizeBirr)} has been added to your wallet.`:`Entry ${money(match.entryBirr)} · ${match.message||'The match has ended.'}`}</p><div className="ludo-complete-actions"><button className="ludo-primary-button" disabled={busy} onClick={playAgain}><RefreshCw size={16}/> Play again</button><button className="ludo-secondary-button" onClick={()=>{setMatch(null);priorStatus.current='';refreshLobby().catch(()=>{});}}>Back to Ludo lobby <ArrowRight size={15}/></button></div></section>}

    {toast&&<div className="ludo-toast" role="alert"><span>{toast}</span><button onClick={()=>setToast('')}><X size={14}/></button></div>}
  </div>;
}
