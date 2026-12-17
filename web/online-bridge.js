(() => {
  const query = new URLSearchParams(location.search);
  const roomCode = query.get('room');
  const token = query.get('token');
  const playerId = query.get('pid');
  const gameId = location.pathname.split('/').pop();
  if (!roomCode || !token || !playerId) return;

  window.__TG_ONLINE_ROOM = true;
  const me = {id: playerId, name: 'Player', seat: ''};
  let socket, room = {status:'connecting', players:[]}, dragTarget = null;
  const badge = document.createElement('div');
  badge.id = 'tg-online-badge';
  badge.innerHTML = '<b>● ONLINE</b><span>Connecting…</span>';
  badge.style.cssText = 'position:fixed;z-index:2147483647;right:7px;top:7px;max-width:170px;padding:5px 8px;border:1px solid #ffffff30;border-radius:9px;background:#08111ddd;color:#fff;font:700 9px/1.35 system-ui,sans-serif;box-shadow:0 2px 10px #0006;pointer-events:none;backdrop-filter:blur(6px)';
  document.body.appendChild(badge);
  const setStatus = (text) => { badge.querySelector('span').textContent = text; };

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
    return target?.closest?.('#tg-online-badge, #mygames-back');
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
  forceHumanMode();

  window.addEventListener('click', event => {
    if (!event.isTrusted || isUi(event.target) || event.target.closest?.('canvas')) return;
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
    if (!event.isTrusted || isUi(event.target) || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
    if (!room || room.status !== 'started') { consume(event); return; }
    if (!relayEvent(event, 'keydown')) setStatus('Room connection unavailable');
    consume(event);
  }, true);
  document.addEventListener('input', event => {
    if (event.isTrusted && room?.status === 'started' && !isUi(event.target)) relayEvent(event, 'input');
  }, true);
  document.addEventListener('change', event => {
    if (event.isTrusted && room?.status === 'started' && !isUi(event.target)) relayEvent(event, 'change');
  }, true);

  fetch('/api/rooms/' + encodeURIComponent(roomCode)).then(r => r.ok ? r.json() : Promise.reject()).then(publishRoom).catch(() => setStatus('Room unavailable'));
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  socket = new WebSocket(proto + '//' + location.host + '/ws/rooms/' + encodeURIComponent(roomCode) + '?token=' + encodeURIComponent(token));
  socket.onopen = () => setStatus('Connected');
  socket.onclose = () => setStatus('Reconnecting…');
  socket.onerror = () => setStatus('Connection error');
  socket.onmessage = event => {
    let message; try { message = JSON.parse(event.data); } catch { return; }
    if (message.type === 'room') publishRoom(message.room);
    else if (message.type === 'game_input') applyRemote(message.input);
    else if (message.type === 'game_state') window.dispatchEvent(new CustomEvent('tg-game-state', {detail:message.state}));
    else if (message.type === 'room_closed') { setStatus('Room closed'); location.href = '/lobby/' + encodeURIComponent(location.pathname.split('/').pop()); }
  };
})();
