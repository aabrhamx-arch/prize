(() => {
  const $ = id => document.getElementById(id);
  const glyph = {k:'♚',q:'♛',r:'♜',b:'♝',n:'♞',p:'♟'};
  const piece = p => (glyph[p.toLowerCase()] || '') + '\uFE0E';
  const square = i => 'abcdefgh'[i & 7] + (8 - (i >> 3));
  const playerId = window.__TG_PLAYER_ID;
  let state = null, flip = false, selected = -1, theme = 0, sound = true, audioCtx;
  let offset = 0, pending = false, promotion = null, initialized = false;
  const roomCode = new URLSearchParams(location.search).get('room') || '';
  const winKey = 'chess-win-dismissed:' + roomCode + ':' + playerId;
  let winDismissed = false;
  try { winDismissed = sessionStorage.getItem(winKey) === '1'; } catch {}
  function showWin() {
    if (state?.status !== 'done' || state.winner_id !== playerId || winDismissed) return;
    const dialog = $('winDialog');
    if (dialog.open) return;
    const payment = state.settlement;
    const paid = payment?.winner_id === playerId && Number.isFinite(Number(payment.payout));
    const free = state.stake === 'FREE' || Number(state.stake) === 0;
    $('winReason').textContent = state.result || 'Match completed';
    $('winAmount').textContent = paid
      ? 'Br ' + Number(payment.payout).toLocaleString(undefined, {minimumFractionDigits:2, maximumFractionDigits:2})
      : free ? 'Free match' : 'Prize pending';
    $('winDetail').textContent = paid
      ? 'Prize credited to your home wallet · Service fee Br ' + Number(payment.fee || 0).toFixed(2)
      : free ? 'No wallet stake was used.' : 'The wallet payout has not been confirmed.';
    const sparks = $('winSpark');
    sparks.replaceChildren();
    const colors = ['#ffcb54','#65eab3','#66aaff','#ff79bd'];
    for (let i=0;i<30;i++) {
      const bit = document.createElement('i');
      bit.style.left = (i * 37 % 100) + '%';
      bit.style.background = colors[i % colors.length];
      bit.style.animationDelay = (i % 8 * .055) + 's';
      sparks.append(bit);
    }
    dialog.showModal();
  }
  function dismissWin() {
    winDismissed = true;
    try { sessionStorage.setItem(winKey, '1'); } catch {}
    $('winDialog').close();
  }
  $('winClose').onclick = dismissWin;
  $('winDialog').addEventListener('cancel', e => { e.preventDefault(); dismissWin(); });
  $('winDialog').addEventListener('click', e => { if (e.target === $('winDialog')) dismissWin(); });
  $('winAgain').onclick = () => {
    dismissWin();
    location.href = '/lobby/chess?again=1&stake=' + encodeURIComponent(state?.stake || 'FREE');
  };
  $('winLobby').onclick = () => { dismissWin(); location.href = '/lobby/chess'; };
  const squares = Array.from({length:64}, (_, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    const pc = document.createElement('span'); pc.className = 'pc';
    const dot = document.createElement('span'); dot.className = 'dot';
    button.append(pc, dot);
    button.addEventListener('click', () => choose(indexAt(i)));
    return button;
  });
  function indexAt(display) { return flip ? 63 - display : display; }
  function displayAt(index) { return flip ? 63 - index : index; }
  $('board').append(...squares);
  function beep(capture) {
    if (!sound) return;
    try {
      audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const oscillator = audioCtx.createOscillator(), gain = audioCtx.createGain();
      oscillator.type = 'triangle'; oscillator.frequency.value = capture ? 220 : 440;
      gain.gain.setValueAtTime(.15, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(.001, audioCtx.currentTime + .12);
      oscillator.connect(gain); gain.connect(audioCtx.destination);
      oscillator.start(); oscillator.stop(audioCtx.currentTime + .13);
    } catch {}
  }
  const mySide = () => state?.players.findIndex(p => p.id === playerId) ?? -1;
  const canMove = () => state?.status === 'playing' && state.turn === mySide() &&
    Date.now()/1000 + offset < state.turn_deadline && !pending && !promotion;
  const movesFrom = i => (state?.legal_moves || []).filter(m => m.slice(0,2) === square(i));
  const send = (name, detail) => window.dispatchEvent(new CustomEvent(name, {detail}));
  function submit(uci) {
    pending = true; selected = -1; promotion = null; $('promo').hidden = true;
    render(); send('tg-chess-move-intent', {uci});
    setTimeout(() => { if (pending) { pending = false; render(); } }, 5000);
  }
  function choose(i) {
    if (!canMove()) return;
    const candidates = selected < 0 ? [] : movesFrom(selected).filter(m => m.slice(2,4) === square(i));
    if (candidates.length) {
      if (candidates.length > 1) {
        promotion = candidates;
        const box = $('promo'); box.replaceChildren(); box.hidden = false;
        for (const uci of candidates) {
          const b = document.createElement('button');
          b.textContent = piece(uci[4]); b.setAttribute('aria-label', {q:'Queen',r:'Rook',b:'Bishop',n:'Knight'}[uci[4]]);
          b.onclick = () => submit(uci); box.append(b);
        }
      } else submit(candidates[0]);
      return;
    }
    selected = movesFrom(i).length ? i : -1;
    render();
  }
  let dragged = null, down = null;
  $('board').addEventListener('pointerdown', e => {
    const b = e.target.closest('button');
    if (!b || !canMove()) return;
    const i = indexAt(squares.indexOf(b));
    down = {i, x:e.clientX, y:e.clientY};
  });
  $('board').addEventListener('pointerup', e => {
    if (!down) return;
    const start = down; down = null;
    if (Math.hypot(e.clientX-start.x,e.clientY-start.y) < 8 || !canMove()) return;
    const target = document.elementFromPoint(e.clientX,e.clientY)?.closest('#board button');
    if (!target || !movesFrom(start.i).length) return;
    dragged = true; selected = start.i; choose(indexAt(squares.indexOf(target)));
    setTimeout(() => { dragged = false; }, 0);
  });
  squares.forEach((b, i) => b.addEventListener('click', e => {
    if (dragged) { e.stopImmediatePropagation(); e.preventDefault(); }
  }, true));
  document.addEventListener('pointerup', () => { down = null; });
  document.addEventListener('pointercancel', () => { down = null; });
  function playerBar(id, side) {
    const el = $(id), p = state.players[side], active = state.status === 'playing' && state.turn === side;
    el.className = 'pl' + (active ? ' on' : '');
    const avatar = document.createElement('span'); avatar.className = 'av';
    avatar.textContent = piece('k'); avatar.style.color = side ? '#101722' : '#dceaff';
    const name = document.createElement('span');
    name.textContent = p.name + (p.id === playerId ? ' · You' : '') + ' · ' + (side ? 'Black' : 'White');
    const right = document.createElement('span'); right.className = 'rt';
    const missed = document.createElement('span'); missed.className = 'ms';
    missed.textContent = 'Missed ' + state.timeouts[side] + '/3'; right.append(missed);
    if (active) {
      const seconds = Math.max(0, Math.ceil(state.turn_deadline - (Date.now()/1000 + offset)));
      const timer = document.createElement('span'); timer.className = 'tm' + (seconds <= 10 ? ' lo' : '');
      timer.textContent = '0:' + String(seconds).padStart(2,'0'); right.append(timer);
    }
    el.replaceChildren(avatar, name, right);
  }
  function render() {
    if (!state) return;
    const targets = new Set(selected < 0 ? [] : movesFrom(selected).map(m => m.slice(2,4)));
    squares.forEach((b,k) => {
      const i = indexAt(k), p = state.board[i], target = targets.has(square(i));
      b.className = 'sq ' + (((i>>3)+(i&7))%2 ? 'd' : 'l') +
        (i === selected ? ' sel' : '') + (state.last_move.includes(i) ? ' last' : '') +
        (i === state.check ? ' chk' : '') + (target ? (p ? ' cap' : ' mv') : '');
      b.firstChild.className = 'pc ' + (p && p === p.toUpperCase() ? 'w' : 'b');
      b.firstChild.textContent = p ? piece(p) : '';
      b.setAttribute('aria-label', square(i) + (p ? ' ' + p : ''));
      if (k % 8 === 0) b.dataset.r = 8 - (i>>3); else delete b.dataset.r;
      if (k >= 56) b.dataset.f = 'abcdefgh'[i&7]; else delete b.dataset.f;
    });
    playerBar('pt', flip ? 0 : 1); playerBar('pb', flip ? 1 : 0);
    const winner = state.players.find(p => p.id === state.winner_id);
    $('st').textContent = state.status === 'done'
      ? (winner ? (winner.id === playerId ? 'You win' : winner.name + ' wins') : 'Draw') + ' · ' + state.result
      : (state.turn === mySide() ? 'Your move' : state.players[state.turn].name + ' to move') + (state.check >= 0 ? ' · Check' : '');
    $('nb').hidden = $('lb').hidden = state.status !== 'done';
    $('leave').hidden = state.status === 'done';
    $('ub').hidden = state.status === 'done';
    $('ub').disabled = !state.moves.length || !!state.undo_requested_by || state.turn === mySide();
    $('undoReply').hidden = !state.undo_requested_by || state.undo_requested_by === playerId;
    const lines = [];
    for (let i=0;i<state.san.length;i+=2) lines.push((i/2+1) + '. ' + state.san[i] + ' ' + (state.san[i+1] || ''));
    $('mv').textContent = lines.join('   ·   ') || 'Moves will appear here.';
    $('mv').scrollTop = $('mv').scrollHeight;
  }
  function slide(from,to) {
    const a = squares[displayAt(from)], b = squares[displayAt(to)], pc = b.firstChild;
    const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
    pc.style.transition = 'none'; pc.style.transform = 'translate('+(ra.left-rb.left)+'px,'+(ra.top-rb.top)+'px)';
    b.style.zIndex = 9; pc.getBoundingClientRect();
    pc.style.transition = 'transform .3s cubic-bezier(.3,.7,.3,1)'; pc.style.transform = '';
    setTimeout(() => { b.style.zIndex = ''; pc.style.transition = ''; }, 340);
  }
  window.addEventListener('tg-game-state', e => {
    const next = e.detail;
    if (next?.kind !== 'chess') return;
    const changed = state && next.sequence > state.sequence && next.moves.length > state.moves.length;
    state = next; pending = false; selected = -1; promotion = null; $('promo').hidden = true;
    if (Number.isFinite(next.server_now)) offset = next.server_now - Date.now()/1000;
    if (!initialized) { flip = mySide() === 1; initialized = true; }
    render();
    showWin();
    if (changed && next.last_move.length === 2) {
      slide(...next.last_move); beep(/[x+#]/.test(next.san.at(-1) || ''));
    }
  });
  window.addEventListener('tg-chess-error', e => {
    pending = false; render(); $('st').textContent = e.detail || 'Move could not be sent.';
  });
  window.addEventListener('tg-chess-connection', e => { $('connection').textContent = e.detail; });
  $('fb').onclick = () => { flip = !flip; render(); };
  $('style').onclick = () => { theme = (theme + 1) % 3; document.body.className = 't' + theme; };
  $('sound').onclick = () => { sound = !sound; $('sound').textContent = sound ? '♪ Sound on' : 'Sound off'; if(sound) beep(false); };
  $('help').onclick = () => {
    $('mt').textContent = 'How to play';
    $('mc').textContent = 'Select or drag a piece to a highlighted legal square. Castling, en passant and promotion are supported. Each turn lasts 45 seconds. Three missed turns lose the match. Undo requires your opponent’s approval. Flip, change style or toggle sound at any time.';
    $('md').hidden = false;
  };
  $('mx').onclick = () => { $('md').hidden = true; };
  $('ub').onclick = () => send('tg-chess-undo-intent', {decision:'request'});
  $('accept').onclick = () => send('tg-chess-undo-intent', {decision:'accept'});
  $('decline').onclick = () => send('tg-chess-undo-intent', {decision:'decline'});
  $('nb').onclick = () => { location.href = '/lobby/chess?again=1&stake=' + encodeURIComponent(state?.stake || 'FREE'); };
  $('lb').onclick = () => { location.href = '/lobby/chess'; };
  $('leave').onclick = async () => {
    if (!confirm('Leave this match? Your opponent will win.')) return;
    const code = new URLSearchParams(location.search).get('room');
    const tg = window.Telegram?.WebApp, headers = {};
    if (tg?.initData) headers['X-Telegram-InitData'] = tg.initData;
    else { headers['X-Player-ID'] = localStorage.getItem('tg-game-player') || ''; headers['X-Player-Name'] = 'Player'; }
    try {
      const r = await fetch('/api/rooms/'+encodeURIComponent(code)+'/leave', {method:'POST',headers});
      if (!r.ok) throw Error('Could not leave the match.');
      location.href = '/lobby/chess';
    } catch (e) { $('st').textContent = e.message; }
  };
  setInterval(() => { if (state) { playerBar('pt', flip ? 0 : 1); playerBar('pb', flip ? 1 : 0); } }, 250);
})();
