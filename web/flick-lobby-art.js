const CLUBS=[["Arsenal","ARS","#e30613","#fff",0],["Chelsea","CHE","#1647b5","#fff",0],["Liverpool","LIV","#b80c2c","#f6eb61",1500],["Man United","MUN","#d81920","#111",2000],["Man City","MCI","#6cabdd","#fff",2500],["Barcelona","BAR","#a50044","#004d98",3000],["Real Madrid","RMA","#f4f4f4","#c9a227",3500],["Bayern Munich","BAY","#dc052d","#0066b2",3000],["PSG","PSG","#0a2250","#da291c",2500],["Juventus","JUV","#111","#fff",2000],["Inter Milan","INT","#0a58a6","#111",2000],["Gor Mahia","GOR","#0b8a3e","#fff",500],["AFC Leopards","AFC","#1d5fd1","#fff",500],
["Kenya","KEN","#c4161c","#111",0,"ke"],["Brazil","BRA","#159447","#ffd91a",2500,"br"],["Argentina","ARG","#74c4ee","#fff",2500,"ar"],["Portugal","POR","#c8102e","#046a38",2000,"pt"],["Belgium","BEL","#111","#fdda24",1500,"be"],
["St George","SGE","#f2c200","#c8102e",500,"band"],["Ethiopian Coffee","ECO","#7a1522","#f2c200",500,"sash"],["Sidama Bunna","SID","#5a2a22","#fff",500,"hoops"],["Ethio Electric","ELE","#d71920","#fff",500,"stripes"],
["Ethiopia","ETH","#078930","#fcdd09",500,"et"]];
["stripes","plain","plain","plain","sash","stripes","plain","hoops","band","stripes","stripes","plain","hoops"].forEach((p,i)=>CLUBS[i][5]=p);

const $=id=>document.getElementById(id);
let save={club:0,tab:0};
const NAT=t=>t[5].length==2;
/* face of a disc or shirt: fills the square -r..r of the current clip */
function flag(g,p,w,h){
  const rect=(c,x0,y0,wd,ht)=>{g.fillStyle=c;g.fillRect(x0*w,y0*h,wd*w,ht*h)};
  const oval=(c,px,py,rx,ry=rx)=>{g.fillStyle=c;g.beginPath();g.ellipse(px*h,py*h,rx*h,ry*h,0,0,7);g.fill()};
  const line=(c,lw,pts)=>{g.strokeStyle=c;g.lineWidth=lw*h;g.beginPath();pts.forEach(([a,b],i)=>g[i?"lineTo":"moveTo"](a*h,b*h));g.stroke()};
  g.save();
  if(p=="ke"){
    rect("#111",-1,-1,2,.67);rect("#fff",-1,-.33,2,.08);rect("#b80f1b",-1,-.25,2,.5);rect("#fff",-1,.25,2,.08);rect("#006a38",-1,.33,2,.67);
    for(const d of[-1,1]){line("#fff",.06,[[-.5*d,.82],[.5*d,-.82]]);oval("#fff",.5*d,-.78,.07,.14)}
    oval("#b80f1b",0,0,.33,.7);
    for(const d of[-1,1]){g.save();g.beginPath();g.ellipse(0,0,.33*h,.7*h,0,0,7);g.clip();oval("#111",.34*d,0,.19,.55);g.restore()}
    oval("#fff",0,0,.06,.16);oval("#fff",0,-.45,.05,.1);oval("#fff",0,.45,.05,.1);
  }
  if(p=="br"){
    rect("#009b3a",-1,-1,2,2);
    g.fillStyle="#fedf00";g.beginPath();g.moveTo(-.86*w,0);g.lineTo(0,-.78*h);g.lineTo(.86*w,0);g.lineTo(0,.78*h);g.fill();
    oval("#002776",0,0,.42);
    g.save();g.beginPath();g.arc(0,0,.42*h,0,7);g.clip();g.strokeStyle="#fff";g.lineWidth=.09*h;g.beginPath();g.arc(-.12*h,.75*h,.78*h,-2.05,-.85);g.stroke();g.restore();
    for(const[a,b]of[[-.2,.14],[-.08,.26],[.05,.2],[.18,.14],[.02,.32],[.22,.27],[-.24,.01],[.14,-.22],[-.04,.1]])oval("#fff",a,b,.022);
  }
  if(p=="ar"){
    rect("#74acdf",-1,-1,2,2);rect("#fff",-1,-.33,2,.66);
    for(let i=0;i<16;i++){const a=i*Math.PI/8;line("#f6b40e",i%2?.035:.06,[[0,0],[Math.cos(a)*.3,Math.sin(a)*.3]])}
    oval("#f6b40e",0,0,.16);oval("#85340a",-.05,-.03,.018);oval("#85340a",.05,-.03,.018);line("#85340a",.02,[[-.05,.06],[.05,.06]]);
  }
  if(p=="pt"){
    rect("#006600",-1,-1,.8,2);rect("#d7141a",-.2,-1,1.2,2);
    g.translate(-.2*w,0);g.strokeStyle="#ffe000";g.lineWidth=.07*h;
    for(const[rx,ry,a]of[[.46,.46,0],[.46,.16,0],[.16,.46,0],[.46,.15,-.6]]){g.beginPath();g.ellipse(0,0,rx*h,ry*h,a,0,7);g.stroke()}
    const shield=(c,k)=>{g.fillStyle=c;g.beginPath();g.moveTo(-k*h,-k*1.15*h);g.lineTo(k*h,-k*1.15*h);g.lineTo(k*h,k*.35*h);g.quadraticCurveTo(k*h,k*1.3*h,0,k*1.35*h);g.quadraticCurveTo(-k*h,k*1.3*h,-k*h,k*.35*h);g.fill()};
    shield("#d7141a",.27);shield("#fff",.18);
    for(const[a,b]of[[0,-.11],[0,0],[0,.11],[-.09,0],[.09,0]])oval("#039",a,b,.036,.044);
    for(const[a,b]of[[-.21,-.24],[0,-.25],[.21,-.24],[-.22,-.05],[.22,-.05],[-.16,.18],[.16,.18]])oval("#ffe000",a,b,.033);
  }
  if(p=="et"){
    rect("#078930",-1,-1,2,.67);rect("#fcdd09",-1,-.33,2,.66);rect("#da121a",-1,.33,2,.67);
    oval("#0f47af",0,0,.5);
    line("#fcdd09",.045,[0,2,4,1,3,0].map(i=>{const a=-Math.PI/2+i*Math.PI*.4;return[Math.cos(a)*.34,Math.sin(a)*.34]}));
    for(let i=0;i<5;i++){const a=Math.PI/2+i*Math.PI*.4;line("#fcdd09",.035,[[Math.cos(a)*.18,Math.sin(a)*.18],[Math.cos(a)*.44,Math.sin(a)*.44]])}
  }
  if(p=="be"){rect("#111",-1,-1,.67,2);rect("#fdda24",-.33,-1,.66,2);rect("#ef3340",.33,-1,.67,2)}
  g.restore();
}
function emblem(g,t,r){
  const[,abbr,c1,c2]=t,n=parseInt(c1.slice(1).replace(/^(.)(.)(.)$/,"$1$1$2$2$3$3"),16),light=((n>>16)*.3+(n>>8&255)*.59+(n&255)*.11)>150,ink=light?"#111":"#fff";
  const shield=k=>{g.beginPath();g.moveTo(-.74*k,-.74*k);g.lineTo(.74*k,-.74*k);g.lineTo(.74*k,.1*k);g.quadraticCurveTo(.7*k,.62*k,0,.92*k);g.quadraticCurveTo(-.7*k,.62*k,-.74*k,.1*k);g.closePath()};
  shield(r*1.06);g.fillStyle="#fff";g.fill();
  shield(r*.95);g.fillStyle=c2;g.fill();
  shield(r*.8);g.fillStyle=c1;g.fill();
  g.fillStyle=ink;g.beginPath();
  for(let k=0;k<10;k++){const a=-Math.PI/2+k*Math.PI/5,d=(k%2?.07:.17)*r;g.lineTo(Math.cos(a)*d,-.38*r+Math.sin(a)*d)}
  g.fill();
  g.font=`900 ${r*.5}px system-ui`;g.textAlign="center";g.textBaseline="middle";g.fillText(abbr,0,.1*r,r*1.2);
}
function paint(g,t,r){
  if(NAT(t))return flag(g,t[5],r,r);
  g.fillStyle="#14223a";g.fillRect(-r,-r,r*2,r*2);emblem(g,t,r*.95);
}
const icons={};
function icon(i,shirt,big){
  const m=big?2.2:1,key=i+(shirt?"s":"d")+m;if(icons[key])return icons[key];
  const t=CLUBS[i],v=document.createElement("canvas");v.width=148*m;v.height=140*m;const g=v.getContext("2d");g.translate(74*m,70*m);g.scale(m,m);
  if(shirt){jersey(g,t,1.3,big?10:0)}else{
    g.fillStyle="#b97f0d";g.beginPath();g.arc(0,8,60,0,7);g.fill();
    g.fillStyle="#ffcf3f";g.beginPath();g.arc(0,0,60,0,7);g.fill();
    g.beginPath();g.arc(0,0,49,0,7);g.clip();paint(g,t,49);
  }
  return icons[key]=v.toDataURL();
}

/* kit shirt for the picker */
function jersey(g,t,s,num){
  const p=t[5],c1=t[2],c2=t[3],nat=NAT(t);
  const path=()=>{g.beginPath();g.moveTo(-14,-46);g.lineTo(-30,-38);g.lineTo(-54,-10);g.lineTo(-44,5);g.lineTo(-30,-7);g.lineTo(-30,46);g.lineTo(30,46);g.lineTo(30,-7);g.lineTo(44,5);g.lineTo(54,-10);g.lineTo(30,-38);g.lineTo(14,-46);g.quadraticCurveTo(0,-30,-14,-46);g.closePath()};
  g.save();g.scale(s,s);
  g.shadowColor="#0009";g.shadowBlur=8;g.shadowOffsetY=4;path();g.fillStyle=c1;g.fill();g.shadowColor="transparent";
  g.save();path();g.clip();g.fillStyle=c2;
  if(p=="stripes")for(let k=-7;k<7;k++)k&1&&g.fillRect(k*9,-50,9,100);
  else if(p=="hoops")for(let k=-6;k<6;k++)k&1&&g.fillRect(-60,k*9,120,9);
  else if(p=="band")g.fillRect(-60,-8,120,17);
  else if(p=="sash"){g.rotate(-.75);g.fillRect(-9,-90,18,180);g.rotate(.75)}
  else{g.fillRect(-60,-50,30,70);g.fillRect(30,-50,30,70)}
  const sh=g.createLinearGradient(-54,0,54,0);sh.addColorStop(0,"#0000004d");sh.addColorStop(.3,"#ffffff1a");sh.addColorStop(.55,"#0000");sh.addColorStop(1,"#00000066");g.fillStyle=sh;g.fillRect(-60,-50,120,100);
  g.restore();
  path();g.strokeStyle="#0006";g.lineWidth=1.5;g.stroke();
  g.strokeStyle=c2;g.lineWidth=4;g.beginPath();g.moveTo(-14,-46);g.quadraticCurveTo(0,-30,14,-46);g.stroke();
  g.lineWidth=3;g.beginPath();g.moveTo(-54,-10);g.lineTo(-44,5);g.moveTo(54,-10);g.lineTo(44,5);g.stroke();
  g.save();g.translate(-15,-22);
  if(nat){g.beginPath();g.rect(-8,-5.5,16,11);g.clip();flag(g,p,8,5.5)}else emblem(g,t,9);
  g.restore();
  if(num){g.font="900 32px system-ui";g.textAlign="center";g.textBaseline="middle";g.lineJoin="round";g.lineWidth=4;g.strokeStyle="#000a";g.strokeText(num,0,22);g.fillStyle="#fff";g.fillText(num,0,22)}
  g.restore();
}
function hero(now=0){
  const g=$("hero").getContext("2d");
  if(!hero.bg){hero.bg=document.createElement("canvas");hero.bg.width=1000;hero.bg.height=460;const g=hero.bg.getContext("2d");
  const sky=g.createLinearGradient(0,0,0,240);sky.addColorStop(0,"#081a45");sky.addColorStop(1,"#2f6fc0");g.fillStyle=sky;g.fillRect(0,0,1000,460);
  g.fillStyle="#0d1830";g.beginPath();g.moveTo(0,110);g.quadraticCurveTo(500,50,1000,110);g.lineTo(1000,270);g.lineTo(0,270);g.fill();
  const cols=["#ff5b4d","#ffd23f","#fff","#3fb4ff","#46d68c"];
  for(let j=0;j<11;j++)for(let i=0;i<84;i++){const px=i*12+(j%2)*6,py=122+j*13-Math.sin(px/1000*Math.PI)*28;g.fillStyle=cols[(i*7+j*3+i*j)%5];g.globalAlpha=.75;g.beginPath();g.arc(px,py,3.6,0,7);g.fill()}
  g.globalAlpha=1;
  for(const px of[80,920]){const l=g.createRadialGradient(px,40,4,px,40,150);l.addColorStop(0,"#fff");l.addColorStop(.12,"#cfe8ffaa");l.addColorStop(1,"#cfe8ff00");g.fillStyle=l;g.fillRect(px-150,0,300,200)}
  g.fillStyle="#1e8a43";g.fillRect(0,262,1000,198);
  g.fillStyle="#2ba552";for(let i=-6;i<8;i+=2){g.beginPath();g.moveTo(500+i*60,262);g.lineTo(560+i*60,262);g.lineTo(500+(i+1)*170,460);g.lineTo(500+i*170,460);g.fill()}
  g.strokeStyle="#ffffffaa";g.lineWidth=4;g.beginPath();g.ellipse(500,372,210,60,0,0,7);g.moveTo(0,276);g.lineTo(1000,276);g.stroke();
  }
  g.drawImage(hero.bg,0,0);
  const t=CLUBS[save.club];
  for(const[px,py0,r]of[[225,335,78],[775,335,78],[500,335,125]]){
    const bob=Math.sin(now/500+px/150)*7,py=py0+bob;g.fillStyle="#0007";g.beginPath();g.ellipse(px,py0+r*.55,r*1.1*(1-bob/90),r*.45*(1-bob/90),0,0,7);g.fill();
    g.save();g.translate(px,py);g.scale(1,.62);
    for(let d=r*.4;d>=0;d-=2){g.fillStyle=d?"#a86f08":"#ffcf3f";g.beginPath();g.arc(0,d,r,0,7);g.fill()}
    g.beginPath();g.arc(0,0,r*.82,0,7);g.clip();paint(g,t,r*.82);
    const sh=g.createLinearGradient(-r,-r,r,r);sh.addColorStop(0,"#fff8");sh.addColorStop(.5,"#fff0");sh.addColorStop(1,"#0007");g.fillStyle=sh;g.fillRect(-r,-r,r*2,r*2);g.restore();
  }
  const sx=((now/2600)%1.6-.3)*1000,sw=g.createLinearGradient(sx-120,0,sx+120,0);sw.addColorStop(0,"#fff0");sw.addColorStop(.5,"#ffffff1f");sw.addColorStop(1,"#fff0");g.fillStyle=sw;g.fillRect(0,0,1000,460);
  g.font="italic 900 44px system-ui";g.textAlign="center";g.lineWidth=10;g.strokeStyle="#000c";g.fillStyle="#fff";g.lineJoin="round";
  g.strokeText(t[0].toUpperCase(),500,62);g.fillText(t[0].toUpperCase(),500,62);
}
