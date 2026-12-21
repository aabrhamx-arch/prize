// Included by the hosted Flick Pitch page after the game renderer.
// The server supplies every board position, turn and result.
function applyFlickState(s) {
  if (!s || s.kind !== "flick") return;
  const pid = new URLSearchParams(location.search).get("pid");
  const side = s.players.findIndex(p => p.id === pid);
  if (side < 0) return;
  if (!G) {
    const clubs = [CLUBS[0], CLUBS[1]];
    G = {me:side, b:s.balls.map(b=>({...b})), score:s.score, clubs, state:"aim",
         turn:s.turn, moves:{}, trail:[], bits:[], clock:0, msg:"", banner:"", drag:null};
    $("lobby").hidden = true;
    $("live").hidden = false;
    $("lend").hidden = true;
    document.body.style.overflow = "hidden";
    lsize(); enterFull(); sfx.amb(1);
  }
  const g = G;
  const changed = g.sequence !== undefined && s.sequence > g.sequence;
  const previous = g.b.map(b=>({...b}));
  g.sequence = s.sequence;
  g.deadline = s.turn_deadline;
  g.turn = s.turn; g.drag = null;
  g.score = s.score;
  g.clock = s.sequence * 20;
  g.b = s.balls.map(b=>({...b}));
  g.state = s.status === "done" ? "over" : "aim";
  const missed = s.timeouts || [0, 0];
  g.msg = (s.turn === side ? "Your turn" : "Opponent's turn") +
    " · Missed " + missed[side] + "/3 · Opponent " + missed[1-side] + "/3";
  if (changed && s.animation?.goal >= 0) {
    g.banner = s.animation.goal === side ? "GOOOAL!" : "Opponent scores";
    sfx.goal(s.animation.goal === side ? 0 : 1);
    setTimeout(()=>{if(G===g)g.banner=""},1800);
  }
  if (changed && s.animation?.index >= 0 && s.animation.frames > 0) {
    // Animate the accepted shot. The final board always comes from the server.
    const animation = s.animation;
    g.b = previous;
    shoot(g.b[animation.index], animation.angle, animation.power);
    let frames = 0, last = performance.now();
    g.state = "roll";
    const animate = now => {
      if (G !== g || g.sequence !== s.sequence) return;
      const count = Math.min(5, Math.floor((now-last)/(1000/60)));
      for (let i=0;i<count && frames<animation.frames;i++) { step(g.b); frames++; }
      if (count) last = now;
      if (frames < animation.frames) requestAnimationFrame(animate);
      else { g.b=s.balls.map(b=>({...b})); g.state=s.status==="done"?"over":"aim"; }
    };
    requestAnimationFrame(animate);
  }
  if (s.status === "done") {
    const win = s.winner_id === pid;
    sfx.end(win, false);
    const result = $("lend");
    result.hidden = false;
    result.innerHTML = '<b>'+(win?"You won!":"Match lost")+'</b><p>Final score '+s.score[side]+' – '+s.score[1-side]+
      '</p><button id="lback">Back to lobby</button>';
    $("lback").onclick = leaveLive;
  }
}
window.addEventListener("tg-game-state", e => applyFlickState(e.detail));
async function leaveFlickMatch() {
  if (G && G.state !== "over") {
    if (!confirm("Leave this match? Your opponent will win the stake.")) return;
    const room = new URLSearchParams(location.search).get("room");
    const tg = window.Telegram?.WebApp;
    const headers = tg?.initData ? {"X-Telegram-InitData":tg.initData} :
      {"X-Player-ID":localStorage.getItem("tg-game-player") || "", "X-Player-Name":"Player"};
    try {
      const response = await fetch("/api/rooms/"+encodeURIComponent(room)+"/leave", {method:"POST", headers});
      if (!response.ok) throw new Error();
    } catch { alert("Could not leave the match. Please try again."); return; }
  }
  if (G) G.state = "over";
  leaveLive();
}
