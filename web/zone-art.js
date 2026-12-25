const $=s=>document.querySelector(s);
const cv=$('#c'),ctx=cv.getContext('2d'),W=540,H=960,dpr=Math.min(devicePixelRatio||1,2);
cv.width=W*dpr;cv.height=H*dpr;ctx.scale(dpr,dpr);
const COL=['#27e6ff','#ff3dac'],GW=140,MAXV=2000;
let paused=false,muted=false,thm='ice',skin='classic',AC=null;const P=[],T=[];
const TH={ice:{f1:'#2a1b6e',f2:'#0a0626',ln:'#27e6ff',rim:'#05031a'},night:{f1:'#4a1858',f2:'#12061f',ln:'#ff3dac',rim:'#07020d'},felt:{f1:'#0f6f78',f2:'#052b33',ln:'#7ff5e0',rim:'#021a20'}};
function mix(h,t,a){const n=parseInt(h.slice(1,7),16),r=n>>16,g=n>>8&255,b=n&255,f=v=>Math.round(v+(t-v)*a);return 'rgb('+f(r)+','+f(g)+','+f(b)+')'}
function sfx(k,v){if(muted)return;try{AC=AC||new(window.AudioContext||window.webkitAudioContext)();const o=AC.createOscillator(),g=AC.createGain(),t=AC.currentTime,gl=k==='goal';o.type=gl?'triangle':'sine';o.frequency.setValueAtTime(gl?520:260+Math.min(v||0,900)*.3,t);if(gl)o.frequency.exponentialRampToValueAtTime(880,t+.25);g.gain.setValueAtTime(.12,t);g.gain.exponentialRampToValueAtTime(.001,t+(gl?.35:.09));o.connect(g);g.connect(AC.destination);o.start(t);o.stop(t+.4)}catch(e){}}
function burst(x,y,col,n,sp){for(let i=0;i<n;i++){const a=Math.random()*6.283,s=sp*(.3+Math.random());P.push({x,y,vx:Math.cos(a)*s,vy:Math.sin(a)*s,l:1,c:col})}}
function hit(a,b,v){if(v<120)return;burst((a.x*b.r+b.x*a.r)/(a.r+b.r),(a.y*b.r+b.y*a.r)/(a.r+b.r),(a.puck||b.puck)?'#f2b705':'#ffffff',Math.min(12,(4+v/120)|0),200);sfx('hit',v)}
const K={x:W/2,y:H/2,r:24,f:0};const Z=[{x:W/2,y:H/2,r:72},{x:W*.2,y:H*.32,r:62},{x:W*.8,y:H*.68,r:62}];
let bgk=null;const bgc=document.createElement('canvas');bgc.width=W;bgc.height=H;
function mkBG(th){const c=bgc.getContext('2d');let g=c.createRadialGradient(W/2,H/2,80,W/2,H/2,640);g.addColorStop(0,th.f1);g.addColorStop(1,th.f2);c.fillStyle=g;c.fillRect(0,0,W,H);
 c.strokeStyle=th.ln;c.globalAlpha=.1;c.lineWidth=1;for(let x=0;x<=W;x+=45){c.beginPath();c.moveTo(x,0);c.lineTo(x,H);c.stroke()}for(let y=0;y<=H;y+=45){c.beginPath();c.moveTo(0,y);c.lineTo(W,y);c.stroke()}
 c.globalAlpha=1;
 c.save();c.shadowColor=th.ln;c.shadowBlur=14;c.strokeStyle=th.ln;c.lineWidth=3;c.beginPath();c.roundRect(26,26,W-52,H-52,28);c.stroke();c.restore();
 c.strokeStyle=th.rim;c.lineWidth=18;c.strokeRect(0,0,W,H);
 c.strokeStyle='rgba(255,255,255,.18)';c.lineWidth=2;c.strokeRect(10,10,W-20,H-20)}
function draw(){
 const c=ctx,th=TH[thm],now=performance.now()/1000;
 let g;if(bgk!==thm){mkBG(th);bgk=thm}c.drawImage(bgc,0,0);
 c.strokeStyle=th.ln;c.lineWidth=3;c.beginPath();c.moveTo(0,(H/2));c.lineTo(W,(H/2));c.stroke();
 c.beginPath();c.arc((W/2),(H/2),70,0,7);c.stroke();
 for(const y of[0,H]){const col=COL[y?0:1],d=y?-1:1;
  g=c.createLinearGradient(0,y,0,y+d*70);g.addColorStop(0,col+'88');g.addColorStop(1,col+'00');
  c.fillStyle=g;c.fillRect((W/2)-GW/2-14,d>0?0:H-70,GW+28,70);
  c.beginPath();c.arc((W/2),y,GW/2+24,d>0?0:Math.PI,d>0?Math.PI:Math.PI*2);c.strokeStyle=th.ln;c.lineWidth=2;c.stroke();
  c.fillStyle='#060304';c.beginPath();c.roundRect((W/2)-GW/2-8,d>0?-12:H-12,GW+16,24,10);c.fill();c.save();c.shadowColor=col;c.shadowBlur=16;c.fillStyle=col;c.fillRect((W/2)-GW/2,d>0?0:H-8,GW,8);c.restore()}
 Z.forEach((z,i)=>{const on=S&&S.act.includes(i),o=S&&S.own[i],pu=.5+.5*Math.sin(now*4+i);
  c.beginPath();c.arc(z.x,z.y,z.r,0,7);
  if(on){const base=(o===0||o===1)?COL[o]:'#12a594';g=c.createRadialGradient(z.x,z.y,4,z.x,z.y,z.r);g.addColorStop(0,base+'22');g.addColorStop(1,base+'77');c.fillStyle=g;c.fill();c.save();c.shadowColor=base;c.shadowBlur=10+12*pu;c.strokeStyle=base;c.lineWidth=4;c.stroke();c.restore();c.beginPath();c.arc(z.x,z.y,z.r*.55,0,7);c.strokeStyle=base+'88';c.lineWidth=2;c.stroke()}
  else{c.strokeStyle=th.ln;c.lineWidth=2;c.setLineDash([6,8]);c.stroke();c.setLineDash([])}});
 K.f=Math.max(0,K.f-.05);{const pu=.5+.5*Math.sin(now*5),r=K.r;c.save();c.shadowColor='#ffd23d';c.shadowBlur=14+18*K.f+6*pu;g=c.createRadialGradient(K.x,K.y-4,2,K.x,K.y,r+6);g.addColorStop(0,'#fff6c8');g.addColorStop(.6,'#ffd23d');g.addColorStop(1,'#e07a00');c.fillStyle=g;c.beginPath();c.arc(K.x,K.y,r+K.f*5,0,7);c.fill();c.restore();c.strokeStyle='#fff';c.globalAlpha=.8;c.lineWidth=3;for(let i=0;i<8;i++){const a=i*Math.PI/4+now;c.beginPath();c.moveTo(K.x+Math.cos(a)*(r+6),K.y+Math.sin(a)*(r+6));c.lineTo(K.x+Math.cos(a)*(r+14),K.y+Math.sin(a)*(r+14));c.stroke()}c.globalAlpha=1}
 if(!S)return;
 const p0=bd[bd.length-1];
 if(Math.hypot(p0.vx,p0.vy)>60)T.push({x:p0.x,y:p0.y,l:1});
 for(const t of T){t.l-=.06;c.beginPath();c.arc(t.x,t.y,20*Math.max(t.l,0),0,7);c.fillStyle='rgba(242,183,5,'+Math.max(t.l*.35,0)+')';c.fill()}
 while(T.length&&T[0].l<=0)T.shift();
 for(const b of bd){
  c.save();c.shadowColor='rgba(0,0,0,.35)';c.shadowBlur=10;c.shadowOffsetY=4;
  if(b.puck){g=c.createRadialGradient(b.x-6,b.y-6,2,b.x,b.y,b.r);g.addColorStop(0,'#fff3b0');g.addColorStop(1,'#e0a400');c.fillStyle=g;c.beginPath();c.arc(b.x,b.y,b.r,0,7);c.fill();c.restore();c.beginPath();c.arc(b.x,b.y,b.r*.55,0,7);c.strokeStyle='#8a6200';c.lineWidth=2;c.stroke();continue}
  const col=skin==='neon'?['#ff7a4d','#5aa0ff'][b.t]:COL[b.t],act=S.phase==='aim'&&b.t===S.turn&&!S.over;
  if(act){c.shadowColor=col;c.shadowBlur=22;c.shadowOffsetY=0}
  c.beginPath();c.arc(b.x,b.y,b.r,0,7);
  if(skin==='neon'){c.fillStyle='#0c1620';c.fill();c.restore();c.save();c.shadowColor=col;c.shadowBlur=16;c.strokeStyle=col;c.lineWidth=4;c.beginPath();c.arc(b.x,b.y,b.r-2,0,7);c.stroke();c.beginPath();c.arc(b.x,b.y,7,0,7);c.fillStyle=col;c.fill();c.restore()}
  else{g=c.createRadialGradient(b.x-8,b.y-9,3,b.x,b.y,b.r);
   if(skin==='metal'){g.addColorStop(0,'#fff');g.addColorStop(.5,mix(col,255,.55));g.addColorStop(1,mix(col,0,.35))}else{g.addColorStop(0,mix(col,255,.45));g.addColorStop(1,col)}
   c.fillStyle=g;c.fill();c.restore();c.beginPath();c.arc(b.x,b.y,b.r-1.5,0,7);c.strokeStyle=mix(col,0,.5);c.lineWidth=3;c.stroke();c.beginPath();c.arc(b.x,b.y,b.r*.7,0,7);c.strokeStyle='rgba(0,0,0,.25)';c.lineWidth=2;c.stroke();const kn=c.createRadialGradient(b.x-4,b.y-5,1,b.x,b.y,b.r*.42);kn.addColorStop(0,'#fff');kn.addColorStop(.35,mix(col,255,.35));kn.addColorStop(1,mix(col,0,.45));c.beginPath();c.arc(b.x,b.y,b.r*.42,0,7);c.fillStyle=kn;c.fill();c.strokeStyle='rgba(0,0,0,.35)';c.lineWidth=1.5;c.stroke();
   if(skin==='metal'){c.beginPath();c.arc(b.x,b.y,b.r*.3,0,7);c.strokeStyle=mix(col,0,.4);c.lineWidth=2;c.stroke()}}
 }
 for(const q of P){q.x+=q.vx/60;q.y+=q.vy/60;q.l-=.035;c.globalAlpha=Math.max(0,q.l);c.fillStyle=q.c;c.beginPath();c.arc(q.x,q.y,3*Math.max(q.l,0)+1,0,7);c.fill()}
 c.globalAlpha=1;for(let i=P.length;i--;)if(P[i].l<=0)P.splice(i,1);
 const aimer=S.phase==='aim'&&!S.over&&S.turn===S.me;
 if(S.drag&&aimer){
  const s=S.drag.s,vx=s.x-S.drag.x,vy=s.y-S.drag.y,l=Math.hypot(vx,vy)||1,len=Math.min(l,50);
  c.strokeStyle='#fff';c.globalAlpha=.85;c.lineWidth=3;c.setLineDash([2,8]);c.lineCap='round';
  c.beginPath();c.moveTo(s.x,s.y);c.lineTo(s.x+vx/l*len*1.6,s.y+vy/l*len*1.6);c.stroke();c.setLineDash([]);
  c.beginPath();c.moveTo(s.x,s.y);c.lineTo(S.drag.x,S.drag.y);c.strokeStyle=COL[s.t];c.globalAlpha=1;c.stroke()}
}
