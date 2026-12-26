(() => {
  const query = new URLSearchParams(location.search);
  const roomCode = query.get('room');
  const token = query.get('token');
  const playerId = query.get('pid');
  const gameId = location.pathname.split('/').pop();
  if (!roomCode || !token || !playerId) return;

  window.__TG_ONLINE_ROOM = true;
  window.__TG_PLAYER_ID = playerId;
  if (gameId === 'pool') {
    window.__TG_POOL_SERVER = true;
    const subtitle = document.querySelector('header .sub');
    if (subtitle) subtitle.textContent = 'Online 8-ball · 180 seconds per shot · 3 timeouts loses';
    const newGame = document.getElementById('new');
    if (newGame) newGame.hidden = true;
  }
  const me = {id: playerId, name: 'Player', seat: ''};
  let socket, room = {status:'connecting', players:[]}, dragTarget = null, gameState = null;
  const badge = document.createElement('div');
  badge.id = 'tg-online-badge';
  badge.innerHTML = '<b>● ONLINE</b><span>Connecting…</span><small id="tg-online-wallet">Wallet: loading…</small>';
  badge.style.cssText = 'position:fixed;z-index:2147483647;right:7px;top:7px;max-width:190px;padding:6px 9px;border:1px solid #ffffff30;border-radius:9px;background:#08111ddd;color:#fff;font:700 9px/1.35 system-ui,sans-serif;box-shadow:0 2px 10px #0006;pointer-events:none;backdrop-filter:blur(6px)';
  if ((gameId === 'flick' || gameId === 'zone' || gameId === 'chess')) badge.style.display = 'none';
  document.body.appendChild(badge);
  const setStatus = (text) => {
    badge.querySelector('span').textContent = text;
    if (gameId === 'zone') window.dispatchEvent(new CustomEvent('tg-zone-connection', {detail:text}));
    if (gameId === 'chess') window.dispatchEvent(new CustomEvent('tg-chess-connection', {detail:text}));
  };
  const tg = window.Telegram?.WebApp;
  const walletHeaders = () => {
    const headers = {};
    if (tg?.initData) headers['X-Telegram-InitData'] = tg.initData;
    else if (localStorage.getItem('tg-game-player')) headers['X-Player-ID'] = localStorage.getItem('tg-game-player');
    headers['X-Player-Name'] = tg?.initDataUnsafe?.user?.username || tg?.initDataUnsafe?.user?.first_name || 'Player';
    return headers;
  };
  async function refreshWallet() {
    try {
      const response = await fetch('/api/me', {headers:walletHeaders(), cache:'no-store'});
      if (!response.ok) throw new Error();
      const profile = await response.json();
      window.dispatchEvent(new CustomEvent('tg-wallet-update', {detail:profile}));
      const wallet = badge.querySelector('#tg-online-wallet');
      if (wallet) wallet.textContent = profile.role === 'owner' ? 'Owner account' :
        'Available: Br ' + Number(profile.balance || 0).toLocaleString(undefined, {minimumFractionDigits:2, maximumFractionDigits:2});
    } catch {
      const wallet = badge.querySelector('#tg-online-wallet');
      if (wallet) wallet.textContent = 'Wallet unavailable';
    }
  }

  function pathFor(node) {
    const path = [];
    while (node && node !== document.body && path.length < 20) {
      const parent = node.parentElement;
      if (!parent) return null;
      path.unshift(Array.prototype.indexOf.call(parent.children, node));
      node = parent;
    }
    return node === document.body ? path : null;
  }
  function locate(path) {
    let node = document.body;
    for (const index of path || []) node = node?.children?.[index];
    return node || null;
  }
  function isUi(target) {
    return target?.closest?.('#tg-online-badge, #mygames-back, [data-xo-nav]');
  }
  function send(input) {
    if (!socket || socket.readyState !== WebSocket.OPEN || !room || room.status !== 'started') return false;
    socket.send(JSON.stringify({type:'game_input', input}));
    return true;
  }
  function sendAction(action) {
    if (!socket || socket.readyState !== WebSocket.OPEN || !room || room.status !== 'started') return false;
    socket.send(JSON.stringify({type:'game_action', action}));
    return true;
  }
  function poolTurn() {
    return room?.status === 'started' && gameState?.status === 'playing' &&
      gameState?.phase === 'aim' && gameState?.turn_player_id === playerId;
  }
  function consume(event) { event.preventDefault(); event.stopImmediatePropagation(); }
  function relayEvent(event, kind, pathOverride) {
    const target = event.target;
    const path = pathOverride || pathFor(target);
    if (!path) return false;
    const item = {kind, path};
    if (target instanceof HTMLCanvasElement || target?.closest?.('canvas')) {
      const canvas = target instanceof HTMLCanvasElement ? target : target.closest('canvas');
      const r = canvas.getBoundingClientRect();
      item.canvas = true;
      item.x = Math.max(0, Math.min(1, (event.clientX - r.left) / Math.max(1, r.width)));
      item.y = Math.max(0, Math.min(1, (event.clientY - r.top) / Math.max(1, r.height)));
      item.buttons = event.buttons || 0;
      item.button = event.button || 0;
      item.pointerId = 1;
    } else if (kind === 'keydown') {
      item.key = event.key; item.code = event.code; item.shiftKey = event.shiftKey; item.ctrlKey = event.ctrlKey; item.altKey = event.altKey;
    } else if (kind === 'input' || kind === 'change') {
      item.value = target.value;
      if ('checked' in target) item.checked = target.checked;
    }
    if (!send(item)) return false;
    return true;
  }
  function applyRemote(item) {
    const target = locate(item.path);
    if (!target) return;
    if (item.kind === 'input' || item.kind === 'change') {
      if ('value' in target && typeof item.value === 'string') target.value = item.value.slice(0, 300);
      if ('checked' in target && typeof item.checked === 'boolean') target.checked = item.checked;
      target.dispatchEvent(new Event(item.kind, {bubbles:true}));
      return;
    }
    if (item.kind === 'keydown') {
      target.dispatchEvent(new KeyboardEvent('keydown', {key:item.key || '', code:item.code || '', shiftKey:!!item.shiftKey, ctrlKey:!!item.ctrlKey, altKey:!!item.altKey, bubbles:true, cancelable:true}));
      return;
    }
    let element = target;
    let x = 0, y = 0;
    if (item.canvas && target instanceof HTMLCanvasElement) {
      const r = target.getBoundingClientRect();
      x = r.left + (Number(item.x) || 0) * r.width;
      y = r.top + (Number(item.y) || 0) * r.height;
    }
    if (item.kind.startsWith('pointer')) {
      element.dispatchEvent(new PointerEvent(item.kind, {bubbles:true,cancelable:true,clientX:x,clientY:y,button:item.button||0,buttons:item.buttons||0,pointerId:1,pointerType:'mouse',isPrimary:true}));
      return;
    }
    if (item.kind === 'click') element.dispatchEvent(new MouseEvent('click', {bubbles:true,cancelable:true,view:window}));
  }
  function publishRoom(info) {
    room = info;
    const players = info.players || [];
    const p = players.find(x => x.id === playerId);
    if (p) { me.name = p.name; me.seat = p.seat; }
    setStatus(`${players.length}/${info.max_players} · ${me.name}${me.seat ? ' · ' + me.seat : ''}`);
    window.dispatchEvent(new CustomEvent('tg-room-info', {detail:info}));
  }

  // Friend mode is selected on the supplied chess page; hide visible bot fallbacks in other pages.
  const forceHumanMode = () => {
    const mode = document.querySelector('#mode');
    if (mode) {
      const option = [...mode.options].find(o => /friend|human|online|2 player|two player/i.test(o.textContent + ' ' + o.value));
      if (option) { mode.value = option.value; mode.dispatchEvent(new Event('change', {bubbles:true})); }
      [...mode.options].forEach(o => { if (/computer|\bbot\b|\bcpu\b/i.test(o.textContent)) o.hidden = true; });
      mode.disabled = true;
    }
    const hideBots = () => document.querySelectorAll('button,a,label,[role="button"]').forEach(el => {
      if (el.closest('#tg-online-badge')) return;
      if (/play against (a )?(bot|computer)|vs\.?\s*(a )?(bot|computer)|\b(bot|cpu) opponent\b/i.test(el.textContent || '')) el.hidden = true;
    });
    const hideLocalRoomActions = () => {
      if (gameId === 'xo') document.querySelectorAll('[data-a="cancel"],[data-a="again"],[data-a="lobby"],[data-a="home"]').forEach(el => { el.hidden = true; });
    };
    hideBots();
    const observer = new MutationObserver(() => {
      hideBots();
      hideLocalRoomActions();
    });
    observer.observe(document.body, {childList:true,subtree:true});
    hideLocalRoomActions();
  };
  // These games already have human-only controls. Avoid observing every
  // canvas HUD update with the legacy game-control observer.
  if (gameId !== 'flick' && gameId !== 'zone' && gameId !== 'chess') forceHumanMode();

  window.addEventListener('click', event => {
    if (!event.isTrusted || isUi(event.target) || event.target.closest?.('canvas')) return;
    if ((gameId === 'flick' || gameId === 'zone' || gameId === 'chess')) return;
    if (gameId === 'pool') {
      if (event.target.closest?.('#snd')) return;
      consume(event);
      return;
    }
    if (!room || room.status !== 'started') { consume(event); setStatus('Waiting for room sync'); return; }
    if (gameId === 'xo') {
      const cell = event.target.closest?.('[data-a="mv"]');
      if (cell) {
        if (!sendAction({kind:'xo_move', index:Number(cell.dataset.c)})) setStatus('Room connection unavailable');
        consume(event);
        return;
      }
      if (event.target.closest?.('[data-a="again"], [data-a="lobby"], [data-a="home"], [data-a="cancel"]')) { consume(event); return; }
    }
    if (!relayEvent(event, 'click')) setStatus('Room connection unavailable');
    consume(event);
  }, true);
  window.addEventListener('pointerdown', event => {
    if ((gameId === 'flick' || gameId === 'zone' || gameId === 'chess')) return;
    if (gameId === 'pool') {
      if (!event.isTrusted || isUi(event.target)) return;
      if (!poolTurn()) consume(event);
      return;
    }
    if (!event.isTrusted || isUi(event.target) || !event.target.closest?.('canvas')) return;
    if (!room || room.status !== 'started') { consume(event); setStatus('Waiting for room sync'); return; }
    dragTarget = event.target.closest('canvas');
    if (!relayEvent(event, 'pointerdown', pathFor(dragTarget))) setStatus('Room connection unavailable');
    consume(event);
  }, true);
  window.addEventListener('pointermove', event => {
    if (!event.isTrusted || !dragTarget) return;
    if (!room || room.status !== 'started') { consume(event); return; }
    if (!relayEvent(event, 'pointermove', pathFor(dragTarget))) setStatus('Room connection unavailable');
    consume(event);
  }, true);
  window.addEventListener('pointerup', event => {
    if (!event.isTrusted || !dragTarget) return;
    if (room?.status === 'started') {
      if (!relayEvent(event, 'pointerup', pathFor(dragTarget))) setStatus('Room connection unavailable');
    }
    consume(event);
    dragTarget = null;
  }, true);
  window.addEventListener('keydown', event => {
    if ((gameId === 'flick' || gameId === 'zone' || gameId === 'chess')) return;
    if (!event.isTrusted || isUi(event.target) || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
    if (!room || room.status !== 'started') { consume(event); return; }
    if (!relayEvent(event, 'keydown')) setStatus('Room connection unavailable');
    consume(event);
  }, true);
  document.addEventListener('input', event => {
    if ((gameId === 'flick' || gameId === 'zone' || gameId === 'chess')) return;
    if (event.isTrusted && room?.status === 'started' && !isUi(event.target)) relayEvent(event, 'input');
  }, true);
  document.addEventListener('change', event => {
    if ((gameId === 'flick' || gameId === 'zone' || gameId === 'chess')) return;
    if (event.isTrusted && room?.status === 'started' && !isUi(event.target)) relayEvent(event, 'change');
  }, true);
  window.addEventListener('tg-pool-shot-intent', event => {
    if (!poolTurn()) return;
    if (!sendAction({kind:'pool_shot', ...(event.detail || {})})) setStatus('Room connection unavailable');
  });
  window.addEventListener('tg-chess-move-intent', event => {
    if (!sendAction({kind:'chess_move', ...(event.detail || {})})) window.dispatchEvent(new CustomEvent('tg-chess-error', {detail:'Connection unavailable.'}));
  });
  window.addEventListener('tg-chess-undo-intent', event => {
    if (!sendAction({kind:'chess_undo', ...(event.detail || {})})) window.dispatchEvent(new CustomEvent('tg-chess-error', {detail:'Connection unavailable.'}));
  });
  window.addEventListener('tg-zone-shot-intent', event => {
    if (!sendAction({kind:'zone_shot', ...(event.detail || {})})) setStatus('Room connection unavailable');
  });
  window.addEventListener('tg-flick-shot-intent', event => {
    if (!sendAction({kind:'flick_shot', ...(event.detail || {})})) setStatus('Room connection unavailable');
  });
  window.addEventListener('tg-pool-place-intent', event => {
    if (!poolTurn()) return;
    if (!sendAction({kind:'pool_place', ...(event.detail || {})})) setStatus('Room connection unavailable');
  });

  fetch('/api/rooms/' + encodeURIComponent(roomCode)).then(r => r.ok ? r.json() : Promise.reject()).then(publishRoom).catch(() => setStatus('Room unavailable'));
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let leaving = false, retry = 0;
  window.addEventListener('pagehide', () => { leaving = true; });
  window.addEventListener('pageshow', () => { if (leaving) { leaving = false; if ((gameId === 'flick' || gameId === 'zone' || gameId === 'chess')) connect(); } });
  function connect() {
  socket = new WebSocket(proto + '//' + location.host + '/ws/rooms/' + encodeURIComponent(roomCode) + '?token=' + encodeURIComponent(token));
  socket.onopen = () => { retry = 0; setStatus('Connected'); };
  socket.onclose = () => {
    if (leaving) return;
    setStatus('Reconnecting…');
    if ((gameId === 'flick' || gameId === 'zone' || gameId === 'chess')) setTimeout(() => { if (!leaving && socket.readyState === WebSocket.CLOSED) connect(); }, Math.min(5000, 1000 * ++retry));
  };
  socket.onerror = () => setStatus('Connection error');
  socket.onmessage = event => {
    let message; try { message = JSON.parse(event.data); } catch { return; }
    if (message.type === 'room') publishRoom(message.room);
    else if (message.type === 'game_input') applyRemote(message.input);
    else if (message.type === 'game_state') {
      if (gameId === 'pool') gameState = message.state;
      window.dispatchEvent(new CustomEvent('tg-game-state', {detail:message.state}));
      if (message.state?.settlement) {
        const result = message.state.settlement;
        setStatus(result.winner_id ? (result.winner_id === playerId ? 'You won Br ' + result.payout : 'Match finished') : 'Draw · stake refunded');
        refreshWallet();
      }
    }
    else if (message.type === 'error') {
      setStatus(message.message || 'Game server error');
      if (gameId === 'chess') window.dispatchEvent(new CustomEvent('tg-chess-error', {detail:message.message}));
      if (gameId === 'zone') window.dispatchEvent(new CustomEvent('tg-zone-error', {detail:message.message}));
    }
    else if (message.type === 'room_closed') { setStatus(message.message || 'Room closed'); location.href = '/lobby/' + encodeURIComponent(gameId); }
  };
  }
  connect();
  refreshWallet();
  setInterval(refreshWallet, 12000);
})();
