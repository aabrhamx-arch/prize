// The server owns the board, turns, goals and result. The canvas plays its frames.
let S=null, bd=[], animationId=0, pointer=null, pending=false, lastSequence=-1;
const query=new URLSearchParams(location.search), pid=query.get('pid');
let resultShown=false, connected=false, noticeUntil=0, noticeText='';
function showResult(s,me){
 if(resultShown)return;
 resultShown=true;
 $('#et').textContent=s.winner_id===pid?'You win!':'Match lost';
 const score=s.score[me]+' – '+s.score[1-me],settlement=s.settlement;
 $('#ed').textContent='Final score '+score+(settlement?' · Prize Br '+Number(settlement.payout).toFixed(2)+' · Fee Br '+Number(settlement.fee).toFixed(2):' · Free match');
 try{
   const key='zone-history-'+pid,history=JSON.parse(localStorage.getItem(key)||'[]'),room=query.get('room');
   if(!history.some(h=>h.room===room)){
     history.unshift({room,win:s.winner_id===pid,score,date:Date.now(),opponent:s.players[1-me].name});
     localStorage.setItem(key,JSON.stringify(history.slice(0,20)));
   }
 }catch{}
 $('#end').classList.remove('hide');
}
function pt(e){
 const r=cv.getBoundingClientRect(),style=getComputedStyle(cv);
 const l=parseFloat(style.borderLeftWidth)||0,t=parseFloat(style.borderTopWidth)||0;
 const w=r.width-l-(parseFloat(style.borderRightWidth)||0),h=r.height-t-(parseFloat(style.borderBottomWidth)||0);
 return{x:(e.clientX-r.left-l)*W/Math.max(1,w),y:(e.clientY-r.top-t)*H/Math.max(1,h)};
}
function updateHud(){
 if(!S)return;
 const put=(id,value)=>{const el=$(id);if(el.textContent!==String(value))el.textContent=value};
 put('#s0',S.sc[0]);put('#s1',S.sc[1]);
 $('#a0').classList.toggle('turn',S.turn===0&&!S.over);$('#a1').classList.toggle('turn',S.turn===1&&!S.over);
 const seconds=Math.max(0,Math.ceil(S.deadline-Date.now()/1000));
 const clock=Math.max(0,Math.ceil(S.turnDeadline-Date.now()/1000));
 put('#tm',seconds?Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'):'Overtime');
 $('#bi').style.transform='scaleX('+Math.min(1,clock/60)+')';
 put('#st',Date.now()<noticeUntil?noticeText:S.over?'Match finished':S.phase==='roll'?'Discs moving…':
   (S.turn===S.me?'Your turn · Drag a glowing striker and release':'Opponent’s turn')+' · '+clock+'s · Zones '+S.own.filter(x=>x===0).length+' / '+S.own.filter(x=>x===1).length);
}
function applyZoneState(s){
 if(!s||s.kind!=='zone')return;
 const me=s.players.findIndex(p=>p.id===pid);if(me<0)return;
 if(s.sequence<lastSequence)return;
 connected=true;$('#connection').hidden=true;
 if(S&&s.sequence===lastSequence&&(s.status!=='done'||S.over)){
   S.own=s.owners;S.act=s.active_zones;S.deadline=s.match_deadline;S.turnDeadline=s.turn_deadline||0;
   return;
 }
 const changed=lastSequence>=0&&s.sequence>lastSequence;
 const old=bd.map(b=>({...b}));
 if(changed||lastSequence<0){animationId++;pending=false;pointer=null;}
 lastSequence=s.sequence;
 if(!S){
   $('#game').classList.remove('hide');
 }
 S={me,turn:s.turn,sc:s.score,own:s.owners,act:s.active_zones,over:s.status==='done',
    phase:'aim',deadline:s.match_deadline,turnDeadline:s.turn_deadline||0,readyAt:s.ready_at||0,drag:null};
 $('#n0').textContent=s.players[0].name+(me===0?' · You':'');
 $('#n1').textContent=s.players[1].name+(me===1?' · You':'');
   $('#a0').textContent='●';$('#a1').textContent='●';$('#md').textContent='Online · First to '+s.target;
 const final=s.balls.map(b=>({...b}));
 const anim=s.animation;
 if(changed&&old.length===final.length&&anim?.frames?.length){
   const id=animationId;bd=old;S.phase='roll';let index=0, start=performance.now()-Math.max(0,Date.now()-anim.started_at*1000), soundIndex=0;
   const animate=now=>{
     if(id!==animationId)return;
     const progress=Math.max(0,(now-start)/50);
     index=Math.min(anim.frames.length-1,Math.floor(progress));
     const positions=anim.frames[index],next=anim.frames[Math.min(index+1,anim.frames.length-1)],fraction=Math.min(1,progress-index);
     positions.forEach((p,i)=>{bd[i].x=p[0]+(next[i][0]-p[0])*fraction;bd[i].y=p[1]+(next[i][1]-p[1])*fraction;
       bd[i].vx=(next[i][0]-p[0])*20;bd[i].vy=(next[i][1]-p[1])*20});
     const tick=(index+1)*3;
     while(soundIndex<anim.sounds.length&&anim.sounds[soundIndex][0]<tick){
       const v=anim.sounds[soundIndex++][1];sfx('hit',v);
       if(v>500)burst(bd[bd.length-1].x,bd[bd.length-1].y,'#ffd23d',4,160);
     }
     if(index<anim.frames.length-1)requestAnimationFrame(animate);
     else {bd=final;S.phase='aim';if(anim.goal>=0){sfx('goal');burst(W/2,anim.goal===0?0:H,COL[anim.goal],40,420)}
       if(S.over)showResult(s,me)}
   };
   requestAnimationFrame(animate);
 } else bd=final;
 if(S.over&&S.phase!=='roll')showResult(s,me);
 $('#connection').hidden=true;
 updateHud();
}
window.addEventListener('tg-game-state',e=>applyZoneState(e.detail));
cv.addEventListener('pointerdown',e=>{
 if(!e.isPrimary||(e.pointerType==='mouse'&&e.button!==0))return;
 if(!connected||!S||S.over||S.phase!=='aim'||S.turn!==S.me||pending||pointer!==null||Date.now()/1000<S.readyAt||Date.now()/1000>=S.turnDeadline)return;
 const p=pt(e);let index=-1,dist=Infinity;
 const r=cv.getBoundingClientRect(),touchPadding=e.pointerType==='touch'?Math.max(16,12*W/Math.max(1,r.width)):16;
 bd.forEach((b,i)=>{if(b.puck||b.t!==S.me)return;const d=Math.hypot(b.x-p.x,b.y-p.y);if(d<b.r+touchPadding&&d<dist){index=i;dist=d}});
 if(index<0)return;
 if(AC?.state==='suspended')AC.resume().catch(()=>{});
 else if(!AC){try{AC=new(window.AudioContext||window.webkitAudioContext)();AC.resume().catch(()=>{})}catch{}}
 e.preventDefault();pointer=e.pointerId;S.drag={index,x:p.x,y:p.y,s:bd[index]};
 try{cv.setPointerCapture(pointer)}catch{}
});
window.addEventListener('pointermove',e=>{if(e.pointerId!==pointer||!S?.drag)return;const p=pt(e);S.drag.x=p.x;S.drag.y=p.y;e.preventDefault()},{passive:false});
window.addEventListener('pointerup',e=>{
 if(e.pointerId!==pointer||!S?.drag)return;
 const d=S.drag,p=pt(e),vx=d.s.x-p.x,vy=d.s.y-p.y,power=Math.min(1,Math.hypot(vx,vy)*40/MAXV);
 S.drag=null;pointer=null;
 try{if(cv.hasPointerCapture(e.pointerId))cv.releasePointerCapture(e.pointerId)}catch{}
 if(power<.1||S.turn!==S.me||S.over)return;
 pending=true;
 window.dispatchEvent(new CustomEvent('tg-zone-shot-intent',{detail:{index:d.index,angle:Math.atan2(vy,vx),power}}));
 setTimeout(()=>{pending=false},3000);
});
function cancelDrag(e){if(e&&e.pointerId!==undefined&&e.pointerId!==pointer)return;pointer=null;if(S)S.drag=null}
window.addEventListener('pointercancel',cancelDrag);
cv.addEventListener('lostpointercapture',cancelDrag);
window.addEventListener('blur',()=>cancelDrag());
$('#bh').onclick=()=>$('#help').classList.remove('hide');
$('#hc').onclick=()=>$('#help').classList.add('hide');
$('#bs').onclick=()=>{muted=!muted;$('#bs').textContent=muted?'✕ Sound off':'♪ Sound on'};
$('#styleBtn').onclick=()=>$('#sty').classList.remove('hide');
document.querySelectorAll('[data-x]').forEach(b=>b.onclick=()=>$('#'+b.dataset.x).classList.add('hide'));
$('#bf').onclick=async()=>{
 if(!S||S.over||!confirm('Leave this match? Your opponent will win the stake.'))return;
 const tg=window.Telegram?.WebApp,headers=tg?.initData?{'X-Telegram-InitData':tg.initData}:
   {'X-Player-ID':localStorage.getItem('tg-game-player')||'','X-Player-Name':'Player'};
 try{const r=await fetch('/api/rooms/'+encodeURIComponent(query.get('room'))+'/leave',{method:'POST',headers});
   if(!r.ok)throw Error();location.href='/lobby/zone';
 }catch{alert('Could not leave the match. Please try again.')}
};
$('#again').onclick=()=>location.href='/lobby/zone';
document.querySelectorAll('#tbl button').forEach(b=>b.onclick=()=>{thm=b.dataset.t;document.querySelectorAll('#tbl button').forEach(x=>x.classList.toggle('on',x===b));saveStyle()});
document.querySelectorAll('#skn button').forEach(b=>b.onclick=()=>{skin=b.dataset.k;document.querySelectorAll('#skn button').forEach(x=>x.classList.toggle('on',x===b));saveStyle()});
function saveStyle(){try{localStorage.setItem('zone-style',JSON.stringify({thm,skin,muted}))}catch{}}
try{
 const prefs=JSON.parse(localStorage.getItem('zone-style')||'{}');
 [...document.querySelectorAll('#tbl button')].find(b=>b.dataset.t===prefs.thm)?.click();
 [...document.querySelectorAll('#skn button')].find(b=>b.dataset.k===prefs.skin)?.click();
 if(prefs.muted)$('#bs').click();
}catch{}
$('#bs').addEventListener('click',saveStyle);
window.addEventListener('tg-zone-connection',e=>{
 if(e.detail==='Reconnecting…'||e.detail==='Connection error'){
   connected=false;
   $('#connection').hidden=false;$('#connectionText').textContent='Connection lost. Reconnecting…';
 }else if(e.detail==='Connected'&&S){$('#connection').hidden=true}
});
window.addEventListener('tg-zone-error',e=>{
 pending=false;noticeText=e.detail||'Shot could not be sent. Please try again.';noticeUntil=Date.now()+3500;
});
function loop(){if(S){draw();updateHud()}requestAnimationFrame(loop)}
requestAnimationFrame(loop);
