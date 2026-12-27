import{V as G,d as N,M as Y,Q as be,E as Se,G as J,P as te,S as O,A as he,C as ke,e as H,D as ve,B as ae,F as ze,W as Ce,f as se,g as ie,h as Pe,i as Fe,R as Le,j as Te,L as Ae,k as Ue,l as De,m as _e,n as Ie,o as Re,p as We,q as ee,a as Z,r as re}from"./three.module-BzcV9EPL.js";import{c2 as je,c3 as Ee,c4 as le,G as ge}from"./index-SAJfXi3o.js";function Ge(d,m){const i={yaw:0,pitch:Math.atan2(1.04,2.54),distance:Math.hypot(1.04,2.54),target:new G},e={...i,target:i.target.clone()},r={...i,target:i.target.clone()},C=Y.clamp,s=new Map,v=new G,o=new G;let f=0,a=!1;const p=t=>.068+.117*Math.max(0,Math.abs(Math.sin(t))-.38),w=new AbortController,l={signal:w.signal};function y(){const t=new be().setFromEuler(new Se(-e.pitch,e.yaw,f,"YXZ"));v.set(1,0,0).applyQuaternion(t),o.set(0,1,0).applyQuaternion(t)}function P(t,g,k){y();const z=2*Math.tan(m.fov*Math.PI/360)*k/Math.max(1,d.clientHeight);e.target.addScaledVector(v,t*z).addScaledVector(o,-g*z).clampLength(0,3.5)}function A(t,g,k){const z=d.getBoundingClientRect(),F=C(e.distance*k,.73,10);P(t-z.left-z.width*.5,g-z.top-z.height*(.5-p(e.pitch)),e.distance-F),e.distance=F}d.addEventListener("pointerdown",t=>{t.button>2||(t.preventDefault(),d.setPointerCapture(t.pointerId),s.size||(a=t.button!==0),s.set(t.pointerId,new N(t.clientX,t.clientY)))},l),d.addEventListener("pointermove",t=>{const g=s.get(t.pointerId);if(!g)return;const k=t.clientX,z=t.clientY,F=k-g.x,R=z-g.y;if(s.size===2){const n=Array.from(s.values()).find(I=>I!==g),W=g.distanceTo(n)/Math.max(1,Math.hypot(k-n.x,z-n.y));P(-F*.5,-R*.5,e.distance),A((k+n.x)*.5,(z+n.y)*.5,W)}else a?P(-F,-R,e.distance):(e.yaw-=F*.0059,e.pitch=C(e.pitch+R*.004,-1.503,1.503));g.set(k,z)},l);const _=t=>s.delete(t.pointerId);for(const t of["pointerup","pointercancel","lostpointercapture"])d.addEventListener(t,_,l);return d.addEventListener("contextmenu",t=>t.preventDefault(),l),d.addEventListener("wheel",t=>{if(t.ctrlKey)return;t.preventDefault();const g=t.deltaMode===1?16:t.deltaMode===2?d.clientHeight:1;A(t.clientX,t.clientY,Math.exp(t.deltaY*g*.00142))},{...l,passive:!1}),d.addEventListener("dblclick",()=>{e.yaw=Math.round(r.yaw/(2*Math.PI))*2*Math.PI,e.pitch=i.pitch,e.target.copy(i.target),e.distance=i.distance},l),{update(t,g){f=-g*Math.PI/235;const k=t>0?1-Math.exp(-10*t):1;r.target.lerp(e.target,k);for(const F of["yaw","pitch","distance"])r[F]=Y.lerp(r[F],e[F],k);m.rotation.set(-r.pitch,r.yaw,0,"YXZ"),m.position.set(0,0,r.distance).applyQuaternion(m.quaternion).add(r.target);const z=m.view;return z.offsetY=z.height*p(r.pitch),m.updateProjectionMatrix(),f},dispose(){w.abort(),s.clear()}}}const ce=typeof Intl.Segmenter=="function"?new Intl.Segmenter("zh",{granularity:"word"}):null,Be=/^(?:一个|一些|这样|那样|什么|怎么|那么|这个|那个|沿着|跟着|随着|为了|关于|以外|之中|一直|其实|但是|只是|还是|可以|自己|我们|你们|他们|我的|你的|就是|如果|已经|没有|因为|所以|很|的|了|着|吗|啊|吧|呢|我|你|他|她|它|在|是|不|这|和|去|还|要|又|也|都|让|把|有|就|i|me|you|your|we|they|the|of|and|for|are|was|is|to|it|that|with|a|an|my|on|in|as|by|if|when|or|but|from|this|just|have|will|can|then|at|be|am|do|not|so)$/i;function qe(d){const m=new Set(je(d.lines,null).map(e=>e.text.toLowerCase())),i=d.title.toLowerCase();return(e,r)=>{if(!ce||r.length<3||/^(?:作词|作曲|编曲|混音|演唱|制作人|词|曲|lyrics|producer)\s*[:：]/i.test(e))return null;let C=0,s=null,v=0,o=0;const f=r.reduce((a,p)=>a+(p.ch.trim()?p.duration:0),0)/Math.max(1,r.filter(a=>a.ch.trim()).length);for(const a of ce.segment(e)){const p=v;let w=0;for(;v<r.length&&o<a.index+a.segment.length;){const t=r[v++];o+=t.ch.length,w=Math.max(w,t.duration)}const l=a.segment.toLowerCase(),y=v-p;if(!a.isWordLike||Be.test(l)||y<1||y>12||y===r.length)continue;const P=/^[a-z]+$/i.test(l)?i.split(/[^a-z]+/).includes(l):i.includes(l)&&(y>1||/[\p{Script=Han}]/u.test(l)),A=Math.min(2,w/Math.max(1,f)),_=(P?5:0)+(m.has(l)?3:0)+Math.min(y,2)*.94+A;_>C&&_>=2.45&&(s={from:p,to:v},C=_)}return s}}const pe='Georgia, "Noto Serif SC", "Source Han Serif SC", "Songti SC", SimSun, "Zilux2 Sans SC", serif',j=d=>{const m=Math.sin(d*37.177+98.1)*47635.172;return m-Math.floor(m)},fe=`
attribute vec4 slot;
attribute vec3 mote;
attribute vec2 styleSeed;
uniform float flight,leave,angle,radius,em,time,clock,pixel,tilt;
uniform bool still;
uniform float reveal;
uniform vec3 gas,heart,rim;
varying vec3 stroke;
varying vec2 vUv;
varying vec3 tint;
varying float intensity;
varying float kind;
// 轨迹两端的速度和加速度均为零。靠近银心时多走角度，远端沿切线减速。
float ease(float x){
  x=clamp(x,0.,1.);
  return x*x*x*(10.+x*(6.*x-15.));
}
void main(){
  kind=mote.z;
  bool caption=slot.w<0.;
  float age=clock-slot.z;
  if(age < -flight || (still && age<0.)){
    gl_Position=vec4(2.,2.,2.,1.);
    gl_PointSize=1.;
    return;
  }
  float tail=kind==2. ? mote.x : 0.;
  float lag=.172*tail;
  float focus=styleSeed.x;
  float variant=styleSeed.y;
  float duration=min(reveal*(1.+focus*.12),max(235.,slot.w*1.26+135.));
  float early=min(.19*flight,.29*duration);
  float arrival=(flight+age-lag*flight)/(flight-early);
  float depart=leave+.255-.198*slot.y-lag;
  float fly=still||caption ? 1. : ease(arrival);
  float fall=still||caption ? 0. : ease(depart/.705);
  float target=slot.x*em/radius;
  // 进场沿内侧旋臂掠过已唱出的字，退场从另一头卷入银心。
  float approach=fly*(.9+.1*fly);
  float arc=mix(mix(-2.84,target,approach),2.84,fall*(1.09-.09*fall));
  float orbit=fly*(.94+.06*fly)*(1.-fall*(1.18-.18*fall));
  float a=angle+arc;
  vec3 radial=vec3(sin(a),0.,cos(a));
  vec3 tangent=vec3(cos(a),0.,-sin(a));
  vec3 up=vec3(0.,cos(tilt),0.)-radial*sin(tilt);
  vec3 normal=radial*cos(tilt)+vec3(0.,sin(tilt),0.);
  float beat=caption||still ? 0. : exp(-pow(abs(age/max(120.,slot.w)-.38)*1.95,2.));
  float spark=mote.x*6.283+time*(.46+mote.y);
  float pulse=sin(spark)*.5+.5;
  float lift=sin(orbit*3.14159);
  float altitude=.055*orbit+.069*lift+.004*orbit*sin(4.*arc+time*.72);
  altitude+=em*orbit*(.11*focus+.043*sin(5.*slot.y+.2)+.035*beat);
  vec3 origin=radial*radius*(.047+.953*orbit)+vec3(0.,altitude,0.);
  // 先按音节抵达，再由两股星尘沿笔画归位。快句缩短收束，保留下一拍的可读性。
  float phase=still ? step(0.,age) : .425+(age-lag*flight)/duration;
  float seed=kind==0. ? mote.x-.5 : 0.;
  float sweep=mix(-position.y,position.x,variant);
  float delay=seed*.19+.21*sweep;
  float opening=smoothstep(.015,.73,phase-delay);
  float closing=ease((depart-delay*.16)/.186);
  if(caption){
    opening=ease((age+52.)/320.);
    closing=ease((leave+.17)/.16);
  }
  if(still){
    opening=step(0.,age);
    closing=0.;
  }
  float bloom=opening*(1.-closing);
  vec3 p=position;
  // 字面在原地由流光逐笔显出，避免整块字面缩放。粒子独立绕字心旋入。
  stroke=vec3(phase,sweep,focus);
  #ifdef STARDUST
    float curl=sin(bloom*3.14159);
    float turn=(1.-bloom)*(1.2+variant*2.4)*sign(variant-.5);
    vec2 lane=vec2(cos(turn),sin(turn));
    vec2 spiral=mat2(lane.x,lane.y,-lane.y,lane.x)*position.xy;
    p.xy=mix(spiral,position.xy,bloom)*sqrt(bloom);
    p.xy+=curl*(vec2(seed*.47,.12*sin(spark+turn))+.13*lane);
    p.x+=.37*closing;
    p.z=p.z*bloom+curl*.31*cos(spark+turn);
  #endif
  vec3 world=origin+em*(tangent*p.x+up*p.y+normal*p.z);
  vUv=uv;
  intensity=1.;
  #ifdef STARDUST
    float converge=1.-bloom;
    float forming=sin(3.14159*clamp(phase,0.,1.));
    float settle=smoothstep(.57,1.,phase);
    float pointSize=.86+1.37*mote.y;
    float shine=.55+.44*pulse;
    if(kind==1.){
      world=origin;
      pointSize=19.+12.*lift+forming*(12.+focus*11.);
      intensity=(1.-smoothstep(.08,.61,phase)*(1.-closing))*1.12;
    }else if(kind==2.){
      float drift=(mote.y-.5)*tail;
      world=origin+(.013+.011*lift)*drift*(up+normal*sin(7.*arc+13.*mote.y));
      pointSize=1.65+2.15*mote.y;
      intensity=(1.-tail)*(1.-tail)*converge*(.32+1.43*lift);
    }else if(kind==4.){
      // 重点词下方的微型星轨，流星逐字点亮后只留几颗星。
      float pass=exp(-pow(abs(phase*1.9-.42-mote.x)*6.,2.));
      float dotStar=step(.985,mote.y);
      pointSize=1.75+2.8*pass+dotStar*(9.+5.*pulse);
      intensity=bloom*(.23+.65*pass+dotStar*.8)*smoothstep(.22,.67,phase);
    }else if(kind==3.){
      world+=normal*(.022+.08*beat)*sin(spark);
      pointSize=1.3+8.*pow(mote.y,8.);
      intensity=(.12+.38*beat+.42*focus*beat+.28*forming)*bloom*pulse;
    }else{
      intensity=shine*(.38+.34*beat+.69*forming)*bloom;
      pointSize+=.43*beat+forming*.46;
      intensity*=1.-settle*.32;
      intensity*=min(1.,em*12.);
    }
    tint=mix(mix(gas,heart,mote.y),vec3(1.),.29+.27*beat);
    tint=mix(tint,mix(heart,vec3(1.),.14),focus*.77);
    if(kind==4.) tint=heart;
    if(kind==2.) tint=mix(heart,gas,smoothstep(.04,.53,tail));
    intensity*=smoothstep(.003,.15,orbit);
    if(still) intensity=kind==0. ? .48*bloom : 0.;
    gl_PointSize=max(1.,pixel*pointSize*1.78/max(.49,-(viewMatrix*vec4(world,1.)).z));
  #else
    intensity=caption ? bloom : 1.-smoothstep(.05,.95,closing);
    vec3 pearl=mix(vec3(.98,.985,1.),mix(gas,rim,slot.y),.23);
    vec3 accent=mix(heart,mix(gas,rim,slot.y),.12);
    tint=mix(pearl,accent,focus)+beat*mix(.18,.09,focus);
    if(caption||still) stroke=vec3(1.,0.,0.);
  #endif
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`,Ve=`
varying vec3 tint;
varying float intensity,kind;
void main(){
  vec2 p=abs(2.*gl_PointCoord-1.);
  float d=dot(p,p);
  float lum=exp(-3.5*d);
  if(kind==1. || kind==3. || kind==4.) {
    lum=exp(-32.*d)+.21*exp(-3.5*d)+.81*exp(-min(p.x,p.y)*43.-3.*sqrt(d));
  }
  gl_FragColor=vec4(tint*intensity*lum,1.);
}`,Oe=`
uniform sampler2D mask;
uniform float sub;
varying vec3 stroke;
varying vec2 vUv;
varying vec3 tint;
varying float intensity;
void main(){
  float a=texture2D(mask,vUv).a*intensity;
  if(a<.012) discard;
  float sparks=fract(sin(dot(floor(vUv*vec2(2800.,340.)),vec2(12.9898,78.233)))*43758.5453);
  float edge=stroke.x-.26*stroke.y-(sparks-.5)*.105;
  float ink=smoothstep(.19,.76,edge);
  if(ink<.012) discard;
  float gleam=exp(-pow(abs(edge-.59)*7.5,2.));
  vec3 color=tint*(.945+.105*sparks)+gleam*(.26+.18*stroke.z);
  gl_FragColor=vec4(color,a*ink*sub);
}`;function K(){const d=[],m=[],i=[],e=[],r=[];function C(v,o,f,a,p,w,l,y=0,P=0){d.push(v,o,f),m.push(a[0],a[1],a[2],a[3]),i.push(a[4]??0,a[5]??0),e.push(p,w,l),r.push(y,P)}function s(){const v=new ae;for(const[o,f,a]of[["position",d,3],["slot",m,4],["styleSeed",i,2],["mote",e,3],["uv",r,2]])v.setAttribute(o,new ze(f,a));return v}return{add:C,finish:s}}function Ye(d,m,i,e,r,C,s){const v=Ee(i),o=e?.(i.text,v),f=c=>o&&c>=o.from&&c<o.to?1:0,a=document.createElement("canvas"),p=a.getContext("2d",{willReadFrequently:!0}),w=le(pe,i.text,"zhaixing");p.font="500 100px "+w;const l=/[\u3000-\u9fff]/.test(i.text)?.135:.055,y=v.map(({ch:c},x)=>f(x)?1.22:/^\p{P}$/u.test(c)?.78:1),P=v.map(({ch:c},x)=>y[x]*p.measureText(c).width/100),A=Math.max(.5,P.reduce((c,x)=>c+x+l,0)-l),_=Math.min(.128*s/100,Math.min(1.66,C*.98)/A),t=Math.max(1,Math.min(144,Math.floor(4e3/(A+1))));a.width=Math.ceil((A+1)*t),a.height=t*2,p.font="500 "+t+"px "+w,p.textAlign="center",p.textBaseline="middle",p.fillStyle="#fff";const g=K(),k=K();let z=.5;const F=v.map(({ch:c,start:x,duration:b},h)=>{const u=P[h],L=z+u/2;z+=u+l,p.font="500 "+y[h]*t+"px "+w,p.fillText(c,L*t,t);const T=v.length===1?1:h/(v.length-1);return{x:L,w:u,ch:c,info:[L-.5-A/2,T,x,Math.max(1,b),f(h),j(71*h+i.timeMs*.017)]}}).filter(c=>c.ch.trim()),R=p.getImageData(0,0,a.width,a.height).data;for(const{x:c,w:x,info:b}of F){const h=(x+l)/2;for(const[M,S]of[[-1,-1],[1,-1],[1,1],[-1,-1],[1,1],[-1,1]])g.add(M*h,S,0,b,.5,.5,0,(c+M*h)*t/a.width,.5+.5*S);const u=Math.max(0,Math.floor((c-h)*t)),L=Math.min(a.width,Math.ceil((c+h)*t)),T=Math.max(1,Math.round(t/50));for(let M=0;M<a.height;M+=T)for(let S=u;S<L;S+=T){const D=M*a.width+S,V=S+Math.floor(j(D)*T),q=M+Math.floor(j(D+1)*T);V>=L||q>=a.height||R[4*(q*a.width+V)+3]<65||k.add((V+.5)/t-c,1-(q+.5)/t,(j(D+2)-.5)*.18,b,j(D+3),j(D+4),0)}if(b[4]){const M=Math.ceil(72*x);for(let S=0;S<M;S++){const D=S/M,V=S===Math.floor(M*.73);k.add((D-.5)*(x+l),-.71+.085*(D-.5)+.04*Math.sin(D*Math.PI),.08,b,D,V?1:j(S)*.7,4)}}k.add(0,0,0,b,.5,.5,1);for(let M=0;M<190;M++){const S=M+b[0]*513;k.add(0,0,0,b,M/190,j(S),2),M<45&&k.add((j(S+1)-.5)*1.35,(j(S+2)-.5)*1.55,j(S+3)-.5,b,j(S+4),j(S+5),3)}}const n={...m,flight:{value:1},still:{value:!1},reveal:{value:760},leave:{value:0},angle:{value:0},radius:{value:1.03},em:{value:_},tilt:{value:0},clock:{value:0}},W=[];function I(c,x,b){const h=new ke(x);W.push(h);const u=new H(c,new O({uniforms:{...n,mask:{value:h},sub:{value:b}},vertexShader:fe,fragmentShader:Oe,transparent:!0,depthWrite:!0,side:ve,forceSinglePass:!0}));return u.frustumCulled=!1,u.renderOrder=3,d.add(u),u}const B=I(g.finish(),a,.89),U=new te(k.finish(),new O({uniforms:n,defines:{STARDUST:1},vertexShader:fe,fragmentShader:Ve,transparent:!0,depthWrite:!1,blending:he}));U.frustumCulled=!1,U.renderOrder=4,d.add(U);const E=[B,U];if(r){const c=r,x=document.createElement("canvas");x.width=2048,x.height=128;const b=x.getContext("2d");b.font="400 72px "+le(pe,c,"zhaixing"),b.fillStyle="#fff",b.textAlign="center",b.textBaseline="middle",b.fillText(c,1024,64,2024);const h=K(),u=Math.min(.44,.054/_,Math.min(1.75,C)/_/(b.measureText(c).width/72)),L=u*2048/72;for(let T=0;T<60;T++){const M=(T+.5)/60;for(const[S,D]of[[-1,-1],[1,-1],[1,1],[-1,-1],[1,1],[-1,1]])h.add(S*L/120,-.98+D*u*64/72,.04,[(M-.5)*L,.5,F[0]?.info[2]??0,-1],.5,.5,0,M+S/120,.5+D*.5)}E.push(I(h.finish(),x,.46))}return{uniforms:n,startAngle:0,glyphs:F,dispose(){for(const c of E)d.remove(c),c.geometry.dispose(),c.material.dispose();for(const c of W)c.dispose()}}}function He(d,m){const i=new J;d.add(i);const e=new Map;let r=null,C=null;const s=()=>{for(const o of e.values())o.dispose();e.clear()};function v(o,f,a,p,w,l){if(o!==r&&(s(),r=o,C=o?qe(o):null),m.pulse.value=0,m.wave.value.set(0,0),m.beacon.value.set(0,10,0),!o)return;const y=o.lines;let P=0,A=y.length;for(;P<A;){const n=P+A>>>1;y[n].timeMs<=f?P=n+1:A=n}const _=P-1,t=n=>Math.max(1,Math.min(p.gather,n>0?(y[n].timeMs-y[n-1].timeMs)*.85:1/0)),g=n=>Math.max(1,Math.min(p.gather*.82,y[n+1]?(y[n+1].timeMs-y[n].timeMs)*.8:1/0)),k=new G;w.getWorldDirection(k);const z=Math.atan2(-k.x,-k.z),F=Math.asin(Y.clamp(-k.y,-1,1)),R=new Set;for(let n=Math.max(-1,_-(l?0:1));n<=_+(l?0:1)&&n<y.length;n++){const W=n<0?{text:o.title,timeMs:-1e6,durationMs:1,words:[]}:y[n],I=y[n+1],B=n<0?p.gather:t(n),U=f-W.timeMs,E=I?(f-I.timeMs)/g(n+1):-1;if(!W.text.trim()||U<-B||E>=1||n<0&&I&&I.timeMs<300)continue;R.add(n);let c=e.get(n);c||(c=Ye(i,m,W,n>=0&&p.emphasis?C:null,p.next&&I?I.text:"",w.aspect,p.scale),c.startAngle=a,e.set(n,c));const x=c.uniforms;x.flight.value=B,x.reveal.value=p.reveal,x.still.value=l,x.leave.value=E,x.clock.value=U;const b=c.glyphs;let h=0;for(;h+1<b.length&&b[h+1].info[2]<=U;)h++;const u=b[h]?.info,L=.21*Math.tanh((a-c.startAngle)/.21);if(x.angle.value=z-Math.min(.27,w.aspect*.16)*Math.sin(z)+L-.075,x.radius.value=1.07,x.tilt.value=F*.76,!l&&n>=0){const T=(U+B*.84)/(B*.84+g(n)*.55);if(T>0&&T<1){const M=Math.sin(Math.PI*T)**2;m.pulse.value=M*.54,m.wave.value.set(T,M)}if(n===_&&u&&U>=u[2]-160&&U<u[2]+u[3]+180){const M=b[h+1]?.info,S=M?Y.smootherstep(U,M[2]-Math.min(210,u[3]),M[2]):0,D=Y.lerp(u[0],M?.[0]??u[0],S),V=x.angle.value+D*x.em.value/x.radius.value,q=1-Y.smoothstep(U,u[2]-160,u[2])+Y.smoothstep(U,u[2]+u[3],u[2]+u[3]+180);m.beacon.value.set(Math.sin(V)*x.radius.value,.04+q,Math.cos(V)*x.radius.value)}}}for(const[n,W]of e)R.has(n)||(W.dispose(),e.delete(n))}return{update:v,clear:s}}function Xe(d,m){const i=[d.dominant,...d.palette].filter(o=>/^#[\da-f]{6}$/i.test(o)).map(o=>new ee(o).getHSL({h:0,s:0,l:0},re)).filter(o=>o.s>.1);if(!i.length)return ge[m];const e=i[0],r=o=>Math.min(Math.abs(e.h-o),1-Math.abs(e.h-o)),C=i.find(o=>r(o.h)>.06),s=i.find(o=>r(o.h)>.17&&o!==C),v=(o,f,a)=>"#"+new ee().setHSL(o,f,a,re).getHexString();return{gas:v(e.h,.43+.47*e.s,.52+.14*e.l),rim:v(C?.h??e.h+.095,.48+.41*(C?.s??e.s),.665),heart:v(s?.h??e.h-.085,.72,.807)}}const de=`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0., 1.);
}`,Qe=`
uniform sampler2D noiseTex;
float noise2(vec2 p) { return texture2D(noiseTex, p / 256.).r - .5; }
float cloud(vec2 p) {
  float n = 0., a = 1.;
  for (int i=0; i<7; i++) {
    n += a * noise2(p);
    p = mat2(1.63,1.24,-1.24,1.63) * p + 19.1;
    a *= .68;
  }
  return n;
}`,Ze=Qe+`
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2. - 1.;
  float r = length(p);
  float a = atan(p.y,p.x) - 4.1 * log(1. + 6.*r);
  vec2 q = r * vec2(cos(a), sin(a));
  float wisps = cloud(p * 8. + 1.8 * q);
  float clumps = cloud(q * vec2(12.,35.) + .38 * wisps);
  float grit = cloud(p * 110.);
  float phase = 2. * a + .82 * wisps + .3 * clumps;
  float primary = exp(3.3 * (cos(phase)-1.));
  float spur = exp(5. * (cos(phase*2. + 1.3 * r + .5*clumps)-1.));
  float arms = .11 + .73*primary + .26*spur;
  float fog = exp(-2.3*r) * (.52 + .32*wisps);
  float gas = arms * (.94 + .82*clumps + .58*grit) * (1.32-r);
  float lanes = exp(7.*(cos(phase-.57 + .35*grit)-1.));
  float dust = smoothstep(-.1,.87, .75*wisps + .68*clumps + .45*grit + lanes*.65);
  float clear = 1. - .91*dust * smoothstep(.045,.27,r);
  float knots = smoothstep(.32,1.06,clumps + .52*grit) * arms;
  float fade = 1.-smoothstep(.59,1.,r + .11*wisps);
  gl_FragColor = vec4(vec3(max(0.,gas+fog)*clear*.78,
                     (exp(-6.5*r)*1.3 + .18*primary*exp(-3.*r))*clear,
                     knots) * fade, .5+.52*wisps);
}`,me=`
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
}`,oe=`
uniform vec3 gas, rim, heart;
uniform float light;
varying vec2 vUv;
`,xe=`
uniform vec2 wave;
float illuminate(vec2 p){
  if(wave.y<=0.) return 0.;
  float r=length(p);
  float phi=atan(p.y,p.x)-4.1*log(1.+6.*r);
  float crest=cos(2.*phi);
  float dist=r-(.025+.415*wave.x)+.041*sin(phi)+.018*sin(3.*phi);
  float band=exp(-dist*dist/(.002+.009*wave.x));
  float lane=exp(2.1*(crest-1.));
  return wave.y*band*(.075+.925*lane);
}
`,$e=oe+xe+`
uniform sampler2D disk;
uniform float pulse;
void main() {
  vec3 f = texture2D(disk, vUv).rgb;
  float r = length(2.*vUv - 1.);
  vec3 tint = mix(gas, rim, .04 + .83*smoothstep(.43,.79,r));
  vec3 c = tint * f.r * vec3(.67,.97,1.) * smoothstep(.0,.30,r) + heart * f.g * .65
         + mix(rim,vec3(1.,.16,.31),.71) * f.b * 1.1;
  vec2 p = vUv*2.-1.;
  float a = atan(p.y,p.x);
  float trail = sin(3.*a-28.*log(.07+r));
  float ignition = illuminate(p);
  float details = texture2D(disk, vUv * 5.37).a;
  float grit = texture2D(disk, vUv * 15.31).a;
  c *= (.64+.54*details+.32*grit)*(.5+.49*smoothstep(.19,.39,r));
  c += (.33*rim+.22*gas)*smoothstep(.48,.96,details)*smoothstep(.56,.87,grit)*f.r;
  c += (.021+.065*pulse)*heart*exp(-r*12.)*trail;
  c += mix(heart,gas,smoothstep(.05,.36,r))*ignition*(.073+.45*f.r)*(.54+details);
  gl_FragColor = vec4(c * light * .92,1.);
}`,Ke=oe+`
uniform float aspect;
uniform vec2 center;
uniform sampler2D haze;
void main() {
  vec2 p = (vUv-center)*vec2(aspect,1.);
  float r = length(p);
  float f = texture2D(haze, vUv * .65 + .2).a;
  float veil = .47 + .69*f;
  vec3 bg = vec3(.009,.013,.039) + gas * vec3(.09,.12,.18)*exp(-2.4*r)*veil
          + rim * vec3(.073,.044,.12)*f*f*exp(-1.6*r);
  vec3 glow = heart * (.28*exp(-20.*r)+.74*exp(-62.*r));
  glow += vec3(1.,.95,.85)*exp(-180.*r);
  glow += heart * .06 * exp(-abs(p.y)*350. - abs(p.x)*11.);
  gl_FragColor = vec4(bg + glow * light * .77 + gas * .06 * f, 1.);
}`,Ne=xe+`
attribute vec3 seed;
uniform float time, pixel, light, field;
uniform vec3 beacon;
uniform vec3 gas, rim, heart;
varying vec3 tint;
varying float flare;
void main() {
  vec4 mv = modelViewMatrix * vec4(position,1.);
  float excited = field>0. ? illuminate(position.xy) : 0.;
  float nearWord = field*exp(-12.*length((modelMatrix*vec4(position,1.)).xyz-beacon));
  mv.z += field * .007 * sin(time*.55+seed.z*73.);
  mv.y += excited*.014*sin(seed.z*15.);
  gl_Position = projectionMatrix * mv;
  float flicker = .83 + .17*sin(seed.z*142. + time*(.66 + 2.*seed.z));
  vec3 col = seed.y < .24 ? heart : mix(gas,rim,seed.z*.75);
  tint = mix(col, vec3(1.),.16 + seed.x*.42) * flicker * light;
  flare = step(.97,seed.x);
  tint += (.26*excited + 1.25*nearWord)*heart;
  float size = (.82 + seed.x * seed.x * 4.3 + (14.+25.*seed.z)*flare) * pixel * mix(6.,2.18,field) / max(.36,-mv.z);
  size *= (1.+excited*.45+nearWord);
  tint *= smoothstep(.08,.58,-mv.z);
  gl_PointSize = max(1.,size);
  tint *= min(1.,size) * (.48 + .68*seed.x);
}`,ye=`
varying vec3 tint;
varying float flare;
void main() {
  vec2 p = abs(gl_PointCoord-.5)*2.;
  float d = dot(p,p);
  float star = exp(-3.9*d) * (1.-smoothstep(.6,1.,d));
  if(flare > .0) {
    float rays = exp(-min(p.x,p.y)*97.) * exp(-3.9*sqrt(d));
    float halo = 1.65*exp(-210.*d) + .32*exp(-18.*d) + .12*exp(-4.*d);
    star = mix(star,halo+rays,flare);
  }
  gl_FragColor = vec4(tint*star,1.);
}`,ne={blending:he,transparent:!0,depthTest:!1,depthWrite:!1};function ue(d,m,i){const e=new Float32Array(d*3),r=new Float32Array(d*3);let C=m?128:817;const s=()=>(C=Math.imul(1664525,C)+1013904223>>>0)/4294967296,v=()=>s()+s()+s()-1.5;for(let f=0;f<e.length;f+=3){const a=.025+Math.pow(s(),.91)*.88;if(m){const w=3.2+s()*6,l=Math.PI*2*s(),y=2*s()-1;e[f]=Math.sqrt(1-y*y)*Math.cos(l)*w,e[f+1]=Math.sqrt(1-y*y)*Math.sin(l)*w,e[f+2]=y*w}else{const w=Math.floor(s()*4),l=4.1*Math.log(1+6*a)+w*Math.PI/2+v()*(w%2?.79:.41);e[f]=Math.cos(l)*a+v()*.013,e[f+1]=Math.sin(l)*a+v()*.013,e[f+2]=v()*(.032+.063*Math.exp(-a*6))*(s()<.1?3:1)}const p=s();r[f]=m?p>.997?1:.77*p**4:p>.99975?1:.89*p**2.8*(1-.41*a),r[f+1]=s()*(m?1:.32+a),r[f+2]=s()}const o=new ae;return o.setAttribute("position",new Z(e,3)),o.setAttribute("seed",new Z(r,3)),new te(o,new O({uniforms:{...i,field:{value:m?0:1}},vertexShader:Ne,fragmentShader:ye,...ne,depthTest:!0}))}function at(d,m){const i=new Ce({canvas:d,alpha:!1,antialias:!1,depth:!0}),e=new se,r=new ie(48,1,.025,60),C=Ge(d,r),s=new ie,v=new Pe,o=new se,f=new J,a=new J;a.rotation.x=-Math.PI/2,a.scale.setScalar(5.65),a.add(f),e.add(a);const p=new Uint8Array(256*256);let w=3042;for(let h=0;h<p.length;h++)w=Math.imul(w,1664525)+1013904223>>>0,p[h]=w>>>24;const l=new Fe(p,256,256,Le);l.wrapS=l.wrapT=Te,l.magFilter=l.minFilter=Ae,l.needsUpdate=!0;const y=m?1024:2048,P=new Ue(y,y,{depthBuffer:!1,generateMipmaps:!0,minFilter:De});P.texture.wrapS=P.texture.wrapT=_e;const A=new Ie(2,2),_=new H(A,new O({vertexShader:de,fragmentShader:Ze,uniforms:{noiseTex:{value:l}}}));function t(){i.setRenderTarget(P),i.render(_,r),i.setRenderTarget(null)}t(),d.addEventListener("webglcontextrestored",t);const g={gas:{value:new G},rim:{value:new G},heart:{value:new G},aspect:{value:1},pixel:{value:1},light:{value:1},time:{value:0},disk:{value:P.texture},haze:{value:P.texture},center:{value:new N},pulse:{value:0},wave:{value:new N},beacon:{value:new G}},k=new H(A,new O({vertexShader:de,fragmentShader:Ke,uniforms:g,depthWrite:!1})),z=new H(A,new O({vertexShader:me,fragmentShader:$e,uniforms:g,...ne})),F=ue(m?39e3:124e3,!1,g),R=ue(m?12e3:28e3,!0,g);k.frustumCulled=!1,o.add(k),z.material.side=ve,z.material.depthTest=!0,z.renderOrder=1,F.renderOrder=5,R.renderOrder=-1,e.add(R),f.add(z,F);const n=new H(A,new O({uniforms:g,transparent:!0,depthTest:!0,depthWrite:!1,vertexShader:me,fragmentShader:oe+`
      uniform float pulse,time;
      void main() {
        vec2 p=2.*vUv-1.;
        float r=length(p);
        float a=atan(p.y,p.x);
        float d=r-.225-.003*pulse;
        float phi=sin(58.*r-3.*a+time*.7);
        float arc=.213*exp(-13.*p.x*p.x);
        float lens=abs(p.y-arc);
        float band=(.68*exp(-lens*65.)+.32*exp(-lens*11.))*(.86+.067*phi);
        band+=.38*exp(-abs(p.y+arc*.89)*48.);
        band*=.62+.4*smoothstep(.17,.34,abs(p.x));
        float photon=exp(-abs(d)*76.) + .45*exp(-abs(d)*22.);
        vec3 lightRay=mix(heart,vec3(1.,.99,.93),photon*.59)*(photon+band+.5*exp(-60.*abs(p.y))*smoothstep(.18,.26,r));
        float mask=1.-smoothstep(-.026,-.005,d);
        // 让透明度跟随光线本身衰减，避免在光线外留下半透明底色。
        float glow=min(1.,photon+band)*(1.-smoothstep(.65,.97,r));
        gl_FragColor=vec4(mix(lightRay*(1.75+pulse),vec3(.007,.012,.035),mask),max(mask,glow));
      }`})),W=new H(new Re(.199,96),new We({colorWrite:!1}));n.add(W),n.scale.setScalar(.42),n.renderOrder=2,e.add(n);const I=He(e,g),B=Je(m?11800:36e3,g);e.add(B);const U=new G;let E=0,c=null;const x=["gas","rim","heart"],b={gas:new G,rim:new G,heart:new G};return i.autoClear=!1,{invalidate:I.clear,resize(h,u,L){const T=Math.min(L,Math.sqrt(34e5/(h*u)));i.setSize(Math.round(h*T),Math.round(u*T),!1),r.aspect=g.aspect.value=h/u,r.setViewOffset(h,u,0,.068*u,h,u),r.updateProjectionMatrix(),g.pixel.value=T*Math.min(1.6,Math.max(.65,u/860)),I.clear()},render(h,u,L,T,M,S,D=null,V=!1){const q=L.followCover&&D?D:ge[L.spectrum];if(c!==q){const X="dominant"in q?Xe(q,L.spectrum):q;for(const Q of x){const $=new ee(X[Q]).convertLinearToSRGB();b[Q].set($.r,$.g,$.b),c||g[Q].value.copy(b[Q])}c=q}const we=S?1:1-Math.exp(-u*3.25);for(const X of x)g[X].value.lerp(b[X],we);const Me=C.update(u,L.inclination);s.copy(r),s.rotateZ(Me),s.updateMatrixWorld(),V||(E+=u*.047*L.orbit/100),f.rotation.z=E,B.rotation.y=E,U.set(0,0,0).project(s),g.center.value.set(.5+.5*U.x,.5+.5*U.y),g.light.value=L.luminance/100,g.time.value=h,n.quaternion.copy(r.quaternion),R.rotation.set(0,E*.23,-E*.32,"YXZ"),R.position.copy(s.position).multiplyScalar(.88),I.update(T,M,E,L,s,S),i.clear(),i.render(o,v),i.render(e,s)},dispose(){d.removeEventListener("webglcontextrestored",t),C.dispose(),I.clear();for(const h of[k,z,F,R,_,n])h.material.dispose();W.geometry.dispose(),W.material.dispose(),B.geometry.dispose(),B.material.dispose(),F.geometry.dispose(),R.geometry.dispose(),A.dispose(),l.dispose(),P.dispose(),i.dispose(),i.forceContextLoss()}}}function Je(d,m){const i=new ae,e=new Float32Array(d*3),r=new Float32Array(d*3);let C=384;const s=()=>(C=Math.imul(1664525,C)+1013904223>>>0)/4294967296;for(let f=0;f<d;f++){const a=s()*Math.PI*2,p=f%3,w=s()**3+.045,l=1.074+.13*Math.sin(2*a+p*.7)+.064*Math.sin(5*a+.37*p)+(s()-.5)*w*.42;e.set([l*Math.sin(a),.021+.058*Math.cos(3*a+.6*p)+(s()-.5)*w*.36,l*Math.cos(a)],3*f),r.set([s(),s(),s()],3*f)}i.setAttribute("position",new Z(e,3)),i.setAttribute("seed",new Z(r,3));const v=new O({uniforms:m,...ne,depthTest:!0,vertexShader:`
      uniform float time,pixel,light;
      uniform vec2 wave;
      uniform vec3 heart,gas,beacon;
      attribute vec3 seed;
      varying vec3 tint;
      varying float flare;
      void main(){
        vec3 pos=(modelMatrix*vec4(position,1.)).xyz;
        float proximity=exp(-8.*length(pos-beacon));
        float phaseAngle=atan(position.x,position.z);
        float sweep=cos(phaseAngle+2.65-3.85*wave.x);
        float surge=wave.y*exp(5.*(sweep-1.));
        float phase=seed.x*37.+time*(.48+seed.y);
        pos.y+=(.008+.014*surge+.028*proximity)*sin(phase);
        pos.xz+=.012*vec2(cos(phase),sin(phase));
        vec4 mv=viewMatrix*vec4(pos,1.);
        gl_Position=projectionMatrix*mv;
        flare=step(.9993,seed.y);
        float size=(1.1+1.7*pow(seed.y,3.)+flare*26.)*pixel/max(.4,-mv.z)*2.;
        gl_PointSize=max(1.,size);
        tint=mix(gas,heart,.03+.78*seed.z)*(.46+.19*sin(phase)+.67*proximity+.48*surge)*light;
        tint*=min(1.,size)*smoothstep(.13,.6,-mv.z);
        if(seed.x>.92){
          gl_PointSize*=9.;
          tint*=.026;
        }
      }`,fragmentShader:ye}),o=new te(i,v);return o.renderOrder=6,o}export{at as createGalaxy};
