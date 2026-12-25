// The server owns the board, turns, goals and result. The canvas plays its frames.
let S=null, bd=[], animationId=0, pointer=null, pending=false, lastSequence=-1;
const query=new URLSearchParams(location.search), pid=query.get('pid');
let resultShown=false, connected=false, noticeUntil=0, noticeText='';
let clockAnchor=null, selected=-1, selectedSide=-1, finishTimer=0, pendingTimer=0, toolsOpen=false;
let playback=null;
function syncClock(s){
 if(Number.isFinite(s.server_now))clockAnchor={server:s.server_now,local:performance.now()};
}
function serverTime(){return clockAnchor?clockAnchor.server+(performance.now()-clockAnchor.local)/1000:Date.now()/1000}
function canShoot(){return !!(connected&&S&&!S.over&&S.phase==='aim'&&S.turn===S.me&&!pending&&serverTime()>=S.readyAt&&serverTime()<S.turnDeadline)}
function chooseStriker(index){
 if(!S||!bd[index]||bd[index].puck||bd[index].t!==S.me)return;
 selected=index;selectedSide=S.me;updateTools();
}
function updateTools(){
 const tools=$('#shotTools'),buttons=[...$('#strikerChoices').querySelectorAll('button')];
 const indices=bd.map((b,i)=>!b.puck&&b.t===S?.me?i:-1).filter(i=>i>=0);
 const enabled=canShoot();
 buttons.forEach((b,i)=>{b.dataset.ball=indices[i]??-1;b.disabled=!enabled;b.classList.toggle('on',Number(b.dataset.ball)===selected);b.setAttribute('aria-pressed',Number(b.dataset.ball)===selected)});
 $('#aimAngle').disabled=$('#shotPower').disabled=$('#shootButton').disabled=!enabled||selected<0;
 $('#angleValue').textContent=$('#aimAngle').value+'°';$('#powerValue').textContent=$('#shotPower').value+'%';
 tools.hidden=!toolsOpen||!S||S.over;
 $('#aimBtn').disabled=!enabled;
}
function sendShot(index,angle,power){
 if(!canShoot()||!bd[index]||bd[index].t!==S.me)return;
 pending=true;toolsOpen=false;updateTools();
 window.dispatchEvent(new CustomEvent('tg-zone-shot-intent',{detail:{index,angle,power}}));
 clearTimeout(pendingTimer);
 pendingTimer=setTimeout(()=>{pending=false;noticeText='Shot not acknowledged. Check connection and try again.';noticeUntil=Date.now()+4000;updateTools()},5000);
}
function showResult(s,me){
 if(resultShown)return;
 resultShown=true;
 $('#et').textContent=s.winner_id===pid?'You win!':'Match lost';
 const score=s.score[me]+' – '+s.score[1-me],settlement=s.settlement;
 $('#ed').textContent='Final score '+score+(settlement?' · Prize Br '+Number(settlement.payout).toFixed(2)+' · Fee Br '+Number(settlement.fee).toFixed(2):' · Free match');
 if(s.finish_reason==='timeouts')$('#ed').textContent+=' · '+s.players[s.turn].name+' won after 3 missed turns';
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
 const score=playback&&!playback.goalShown&&playback.previousScore?playback.previousScore:S.sc;
 put('#s0',score[0]);put('#s1',score[1]);
 $('#a0').classList.toggle('turn',S.turn===0&&!S.over);$('#a1').classList.toggle('turn',S.turn===1&&!S.over);
 const seconds=Math.max(0,Math.ceil(S.deadline-serverTime()));
 const clock=Math.min(60,Math.max(0,Math.ceil(S.turnDeadline-serverTime())));
 put('#tm',seconds?Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'):'Overtime');
 $('#bi').style.transform='scaleX('+Math.min(1,clock/60)+')';
 const missed=S.timeouts||[0,0];
 put('#turnInfo','Turn '+Math.floor(clock/60)+':'+String(clock%60).padStart(2,'0')+' · Missed You '+missed[S.me]+'/3 · Opponent '+missed[1-S.me]+'/3');
 put('#st',Date.now()<noticeUntil?noticeText:S.over?'Match finished':S.phase==='roll'?'Discs moving…':
   (S.turn===S.me?'Your turn · Drag a striker or tap Aim / Shoot':'Opponent’s turn')+' · '+clock+'s · Zones '+S.own.filter(x=>x===0).length+' / '+S.own.filter(x=>x===1).length);
}
function applyZoneState(s){
 if(!s||s.kind!=='zone')return;
 const me=s.players.findIndex(p=>p.id===pid);if(me<0)return;
 if(s.sequence<lastSequence)return;
 syncClock(s);
 connected=true;$('#connection').hidden=true;
 if(S&&s.sequence===lastSequence&&(s.status!=='done'||S.over)){
   S.own=s.owners;S.act=s.active_zones;S.deadline=s.match_deadline;S.turnDeadline=s.turn_deadline||0;
   return;
 }
 const changed=lastSequence>=0&&s.sequence>lastSequence;
 const old=bd.map(b=>({...b}));
 const previousScore=S?.sc;
 if(changed||lastSequence<0){animationId++;pending=false;pointer=null;playback=null;$('#goalBanner').hidden=true;clearTimeout(pendingTimer);clearTimeout(finishTimer);}
 lastSequence=s.sequence;
 if(!S){
   $('#game').classList.remove('hide');
 }
 S={me,turn:s.turn,sc:s.score,own:s.owners,act:s.active_zones,over:s.status==='done',
    phase:'aim',deadline:s.match_deadline,turnDeadline:s.turn_deadline||0,readyAt:s.ready_at||0,timeouts:s.timeouts||[0,0],drag:null};
 $('#n0').textContent=s.players[0].name+(me===0?' · You':'');
 $('#n1').textContent=s.players[1].name+(me===1?' · You':'');
   $('#a0').textContent='●';$('#a1').textContent='●';$('#md').textContent='Online · First to '+s.target;
 const final=s.balls.map(b=>({...b}));
 if(selectedSide!==me||!final[selected]||final[selected].t!==me){
   selected=final.findIndex(b=>!b.puck&&b.t===me);selectedSide=me;
   $('#aimAngle').value=me===0?'270':'90';
 }
 const anim=s.animation;
 if(anim?.frames?.length&&((changed&&old.length===final.length)||(!old.length&&serverTime()<S.readyAt))){
   bd=old.length===final.length?old:final.map(b=>({...b}));S.phase='roll';
   const ticks=anim.frame_ticks||anim.frames.map((_,i)=>Math.min(anim.ticks,(i+1)*3));
   playback={anim,ticks,final,s,me,previousScore:anim.goal>=0?previousScore:null,index:0,soundIndex:0,goalShown:false};
   advanceZonePlayback();
   finishTimer=setTimeout(advanceZonePlayback,Math.max(0,(S.readyAt-serverTime())*1000)+30);
 } else bd=final;
 if(S.turn!==S.me||S.over)toolsOpen=false;
 if(S.over&&S.phase!=='roll')showResult(s,me);
 $('#connection').hidden=true;
 updateTools();
 updateHud();
}
function advanceZonePlayback(){
 const p=playback;if(!p||!S)return;
 const a=p.anim,tick=Math.max(0,(serverTime()-a.started_at)*60);
 while(p.index+1<p.ticks.length&&p.ticks[p.index+1]<=tick)p.index++;
 const i=p.index,j=Math.min(i+1,a.frames.length-1),from=a.frames[i],to=a.frames[j];
 const span=Math.max(1,p.ticks[j]-p.ticks[i]),f=Math.max(0,Math.min(1,(tick-p.ticks[i])/span));
 from.forEach((v,k)=>{
   if(!bd[k]||!to[k])return;
   bd[k].x=v[0]+(to[k][0]-v[0])*f;bd[k].y=v[1]+(to[k][1]-v[1])*f;
   bd[k].vx=(to[k][0]-v[0])*60/span;bd[k].vy=(to[k][1]-v[1])*60/span;
 });
 while(p.soundIndex<(a.sounds||[]).length&&a.sounds[p.soundIndex][0]<=tick){
   const v=a.sounds[p.soundIndex++][1];if(tick<a.ticks+10)sfx('hit',v);
 }
 if(a.goal>=0&&tick>=a.ticks&&!p.goalShown){
   p.goalShown=true;
   if(serverTime()<S.readyAt){
     sfx('goal');burst(W/2,a.goal===0?0:H,COL[a.goal],40,420);
     $('#goalBanner').textContent=a.goal===S.me?'Your goal!':'Opponent scores!';
     $('#goalBanner').hidden=false;
   }
 }
 if(serverTime()>=S.readyAt){
   bd=p.final;S.phase='aim';playback=null;$('#goalBanner').hidden=true;clearTimeout(finishTimer);
   if(S.over)showResult(p.s,p.me);updateTools();
 }
}
window.addEventListener('tg-game-state',e=>applyZoneState(e.detail));
cv.addEventListener('pointerdown',e=>{
 if(e.pointerType==='mouse'&&e.button!==0)return;
 if(!canShoot()||pointer!==null)return;
 const p=pt(e);let index=-1,dist=Infinity;
 const r=cv.getBoundingClientRect(),touchPadding=e.pointerType==='touch'?Math.max(16,12*W/Math.max(1,r.width)):16;
 bd.forEach((b,i)=>{if(b.puck||b.t!==S.me)return;const d=Math.hypot(b.x-p.x,b.y-p.y);if(d<b.r+touchPadding&&d<dist){index=i;dist=d}});
 if(index<0)return;
 if(AC?.state==='suspended')AC.resume().catch(()=>{});
 else if(!AC){try{AC=new(window.AudioContext||window.webkitAudioContext)();AC.resume().catch(()=>{})}catch{}}
 e.preventDefault();chooseStriker(index);pointer=e.pointerId;S.drag={index,x:p.x,y:p.y,startX:p.x,startY:p.y,s:bd[index]};
 try{cv.setPointerCapture(pointer)}catch{}
});
window.addEventListener('pointermove',e=>{if(e.pointerId!==pointer||!S?.drag)return;const p=pt(e);S.drag.x=p.x;S.drag.y=p.y;e.preventDefault()},{passive:false});
window.addEventListener('pointerup',e=>{
 if(e.pointerId!==pointer||!S?.drag)return;
 const d=S.drag,p=pt(e),vx=d.startX-p.x,vy=d.startY-p.y,power=Math.min(1,Math.hypot(vx,vy)*40/MAXV);
 S.drag=null;pointer=null;
 try{if(cv.hasPointerCapture(e.pointerId))cv.releasePointerCapture(e.pointerId)}catch{}
 if(power<.1||S.turn!==S.me||S.over)return;
 sendShot(d.index,Math.atan2(vy,vx),power);
});
$('#strikerChoices').querySelectorAll('button').forEach(b=>b.onclick=()=>chooseStriker(Number(b.dataset.ball)));
$('#aimBtn').onclick=()=>{toolsOpen=true;updateTools()};
$('#closeShot').onclick=()=>{toolsOpen=false;updateTools()};
$('#aimAngle').oninput=$('#shotPower').oninput=()=>updateTools();
$('#shootButton').onclick=()=>sendShot(selected,Number($('#aimAngle').value)*Math.PI/180,Number($('#shotPower').value)/100);
function cancelDrag(e){if(e&&e.pointerId!==undefined&&e.pointerId!==pointer)return;pointer=null;if(S)S.drag=null}
window.addEventListener('pointercancel',cancelDrag);
cv.addEventListener('lostpointercapture',cancelDrag);
window.addEventListener('blur',()=>cancelDrag());
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&S){advanceZonePlayback();updateHud();updateTools()}});
$('#bh').onclick=()=>$('#help').classList.remove('hide');
$('#hc').onclick=()=>$('#help').classList.add('hide');
$('#bs').onclick=()=>{muted=!muted;$('#bs').textContent=muted?'✕ Sound off':'♪ Sound on'};
$('#styleBtn').onclick=()=>$('#sty').classList.remove('hide');
document.querySelectorAll('[data-x]').forEach(b=>b.onclick=()=>$('#'+b.dataset.x).classList.add('hide'));
$('#bf').onclick=()=>{if(S&&!S.over){toolsOpen=false;updateTools();$('#leaveError').textContent='';$('#leaveDialog').hidden=false}};
$('#stayMatch').onclick=()=>{$('#leaveDialog').hidden=true};
$('#leaveMatch').onclick=async()=>{
 if(!S||S.over)return;
 const button=$('#leaveMatch');button.disabled=true;
 const tg=window.Telegram?.WebApp,headers=tg?.initData?{'X-Telegram-InitData':tg.initData}:
   {'X-Player-ID':localStorage.getItem('tg-game-player')||'','X-Player-Name':'Player'};
 try{const r=await fetch('/api/rooms/'+encodeURIComponent(query.get('room'))+'/leave',{method:'POST',headers});
   if(!r.ok)throw Error();location.href='/lobby/zone';
 }catch{$('#leaveError').textContent='Could not leave the match. Please try again.'}finally{button.disabled=false}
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
 if(e.detail==='Room connection unavailable'){pending=false;noticeText='Connection unavailable. Reconnecting…';noticeUntil=Date.now()+4000}
 updateTools();
});
window.addEventListener('tg-zone-error',e=>{
 pending=false;clearTimeout(pendingTimer);noticeText=e.detail||'Shot could not be sent. Please try again.';noticeUntil=Date.now()+3500;updateTools();
});
let lastHudSecond=-1;
function loop(){if(S){advanceZonePlayback();draw();const sec=Math.floor(serverTime()*4);if(sec!==lastHudSecond){lastHudSecond=sec;updateHud();updateTools()}}requestAnimationFrame(loop)}
requestAnimationFrame(loop);
