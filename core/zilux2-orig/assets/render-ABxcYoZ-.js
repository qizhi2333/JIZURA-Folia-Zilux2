import{d1 as de}from"./index-SAJfXi3o.js";const ee=`/*
Created by Tonny Espeset, 2026
https://www.shadertoy.com/view/7Xy3WW
Diamond Dust Mk II
Feel free to use this code, but please keep this credit and link.
https://www.shadertoy.com/user/Espeset

Zilux2 adaptation of Common, Buffers A–D and Image. Dynamic lyric cues,
word distance fields and vortices replace the original English text loop.
*/
const float FLOW_HOLD=10.,FLOW_MORPH=10.;
uniform float FLOW_SPEED,COLOR_FADE,RELEASE,swirlAmount;
uniform int flowMode;
const float SLOW=.018;
const float PI=3.14159265;
const float TAU=PI*2.;
#define NO_UNROLL min(iFrame,0)
float viewScale(sampler2D a){
    float count=texelFetch(a,ivec2(0),0).a*1e5;
    return count<30.||count>100.?1.:count<60.?.75:count<90.?.5:.35;
}
vec2 viewEdge(float s,vec2 res){return ceil(s*res*.5)*2.;}
vec4 viewOf(sampler2D a,vec2 res){
    float s=viewScale(a);
    return vec4(s,s<1.?(viewEdge(s,res)-1.)/res:vec2(1e9),log2(s));
}
vec4 viewLod(sampler2D b,vec2 uv,float lod,vec4 view){return textureLod(b,min(uv*view.x,view.yz),lod+view.w);}
uniform vec3 EYE;
uniform mat3 basis;
#define CAM_RIGHT basis[0]
#define CAM_UP basis[1]
#define CAM_FORWARD basis[2]
const float CAM_ZOOM=2.41421342;
const float SHEET_Y=.04;
const vec2 FLOW_RIGHT=vec2(.83682,.54745);
const vec2 FLOW_AWAY=vec2(-.54686,.83723);
const vec2 FLOW_CENTER=vec2(.24,-.55);
const float CAP_HEIGHT=.59375;
// 3D lyric layer (follow camera): layout coordinates are laid onto the pigment
// sheet through a fixed reference camera, then viewed by the live camera.
uniform int glyph3D;
uniform mat3 glyphBasis;
uniform vec3 glyphEye;
// World sheet point -> layout coordinate, inverse of laying layout onto the sheet.
vec2 layoutPoint(vec2 q){
    vec3 v=vec3(q.x,SHEET_Y,q.y)-glyphEye;
    return vec2(dot(v,glyphBasis[0]),dot(v,glyphBasis[1]))*CAM_ZOOM/max(.0001,dot(v,glyphBasis[2]));
}
uniform vec3 WORD_COLORS[5];
float quintic(float x){
    x=clamp(x,0.,1.);
    return x*x*x*(x*(x*6.-15.)+10.);
}
uint hashU(uint v){
    v^=0xa3c59ac3u;v*=0x9e3779b9u;
    v^=v>>16u;v*=0x9e3779b9u;
    v^=v>>16u;v*=0x9e3779b9u;
    return v;
}
float hash1(uint v){return float(hashU(v))*(1./4294967296.);}
uint hashCell(ivec2 c,uint salt){return hashU(uint(c.x)*0x8da6b343u^uint(c.y)*0xd8163841u^salt);}
vec2 screenPos(vec2 fragCoord,vec2 res){return (2.*fragCoord-res)/res.y;}
vec2 screenUv(vec2 s,vec2 res){return (s*res.y+res)*.5/res;}
vec3 viewRay(vec2 s){return normalize(CAM_RIGHT*s.x+CAM_UP*s.y+CAM_FORWARD*CAM_ZOOM);}
vec2 sheetPoint(vec2 s){
    vec3 d=viewRay(s);
    return (EYE+d*((SHEET_Y-EYE.y)/d.y)).xz;
}
vec2 sheetScreen(vec2 q){
    vec3 v=vec3(q.x,SHEET_Y,q.y)-EYE;
    return vec2(dot(v,CAM_RIGHT),dot(v,CAM_UP))*CAM_ZOOM/dot(v,CAM_FORWARD);
}
float blurRadius(float lens){return clamp(abs(lens),.0001,.12)*.3;}
float dofWeight(float centerBlur,float centerLens,float blur,float lens){
    float weight=lens<centerLens?blur*41.:1.;
    if(!(centerBlur>blur+.00627451))weight=1.;
    return clamp(weight,0.,1.);
}

// Per-word origin, cell size and extent. Times carry onset, release, palette and sung fraction.
uniform int wordCount;
uniform vec4 words[24],wordTimes[24];
uniform float lyricDelta;
vec3 wordColor(int w){return WORD_COLORS[int(wordTimes[w].z)];}
float wordInk(sampler2D font,int w,vec2 local){
    vec2 pixel=vec2(64.+local.x*96.,192.-local.y*96.);
    if(any(lessThan(pixel,vec2(.5)))||pixel.x>=words[w].w*96.+128.||pixel.y>=255.5)return 1.;
    return textureLod(font,(pixel+vec2(0.,256.*float(w)))/vec2(textureSize(font,0)),0.).r;
}
float released(vec2 local,float progress){
    vec2 uv=local*vec2(.133,.71);
    float field=clamp(.5+.22*sin(uv.x*17.+uv.y*3.)+.18*sin(uv.x*47.-uv.y*11.)+.1*sin(uv.y*29.+uv.x*7.),0.,1.);
    float threshold=.22+.56*field;
    return smoothstep(threshold-.22,threshold+.22,progress);
}
vec2 wave(vec2 p,vec2 k,float a,float phase){return a*cos(dot(k,p)+phase)*vec2(k.y,-k.x);}
const vec2 PRESET_DRIFT[4]=vec2[4](vec2(0.,.13),vec2(.12,0.),vec2(0.,-.12),vec2(.03,.02));
const vec4 PRESET_WAVE[12]=vec4[12](vec4(2.1,.3,.045,.21),vec4(-.9,1.5,.05,-.17),vec4(.4,2.4,.05,.19),vec4(1.3,-.8,.04,-.23),vec4(1.9,-.4,.05,-.2),vec4(.8,1.6,.045,.16),vec4(1.2,.7,.09,.13),vec4(-.6,1.3,.085,-.11),vec4(1.5,-1.1,.06,.17),vec4(4.3,1.9,.009,.31),vec4(-2.2,4.1,.009,-.27),vec4(3.1,-3.6,.007,.23));
const float PRESET_PHASE[12]=float[12](0.,1.,2.,0.,3.,0.,0.,2.,4.,0.,1.3,2.7);
vec2 flowCoordinates(vec2 q){return vec2(dot(q-FLOW_CENTER,FLOW_RIGHT),dot(q-FLOW_CENTER,FLOW_AWAY));}
vec2 worldFlow(vec2 v){return FLOW_SPEED*(v.x*FLOW_RIGHT+v.y*FLOW_AWAY);}
vec2 baseFlow(vec2 p,float t){
    float span=FLOW_HOLD+FLOW_MORPH,c=mod(t,4.*span),i=floor(c/span),m=quintic((c-i*span-FLOW_HOLD)/FLOW_MORPH);
    int now=int(i),next=(now+1)%4,a=now==3?3:2,waves=3+a+(m>0.?(next==3?3:2):0);
    if(flowMode>0){now=flowMode-1;m=0.;a=now==3?3:2;waves=3+a;}
    vec2 v=(1.-m)*PRESET_DRIFT[now]+m*PRESET_DRIFT[next];
    for(int k=0;k<waves;k++){
        int j=k<3?9+k:(k<3+a?2*now+k-3:2*next+k-3-a);
        vec4 w=PRESET_WAVE[j];
        v+=(k<3?1.:(k<3+a?1.-m:m))*wave(p,w.xy,w.z,PRESET_PHASE[j]+w.w*t);
    }
    return v;
}
vec2 swirlFlow(vec2 p,float t,vec4 swirl){
    float u=(t-swirl.w)/1.8,r=abs(swirl.z);
    if(u<=0.||u>=1.)return vec2(0.);
    vec2 d=p-swirl.xy;
    float rise=sin(PI*u);
    return .16*swirlAmount*sign(swirl.z)*rise*rise*exp(-dot(d,d)/(r*r))*vec2(-d.y,d.x)/r;
}
// Backtracing runs from now to the oldest flake's birth. Walk the sorted
// history backwards once, evaluating only vortices alive at each substep.
uniform vec4 vortices[96];
uniform int vortexCount;
vec2 sheetFlow(vec2 q,float t,inout ivec2 rangeAtTime){
    vec2 p=flowCoordinates(q),v=baseFlow(p,t);
    while(rangeAtTime.x>0 && vortices[rangeAtTime.x-1].w>t-1.8)rangeAtTime.x--;
    while(rangeAtTime.y>rangeAtTime.x && vortices[rangeAtTime.y-1].w>=t)rangeAtTime.y--;
    for(int i=rangeAtTime.x;i<rangeAtTime.y;i++)v+=swirlFlow(p,t,vortices[i]);
    return worldFlow(v);
}
`,ve=`// how strongly the ink wells keep feeding color into the flow
uniform float WELL_INK;
// Wall time per rendered frame normalized to the selected frame budget.
// Intentional frame pacing and audio rate changes are not GPU overload.
uniform float frameCost;
uniform mat3 prevBasis;
uniform vec3 prevEye;
// brightness fresh word pigment settles to after its first glow
const float WORD_GLOW=.3;

const vec3 DEEP=vec3(.025,.035,.06);
// greens, teal, gold and a pale sheen
const vec3 PAINTS[6]=vec3[6](vec3(.12,.3,.1),vec3(.05,.24,.2),vec3(.26,.3,.1),vec3(.32,.2,.06),vec3(.1,.28,.14),vec3(.26,.32,.24));
float lattice(ivec2 p){return float(hashCell(p+32768,0u))*(1./4294967296.);}
// value noise with its slope
vec3 noiseSlope(vec2 p){
    ivec2 i=ivec2(floor(p));
    vec2 f=fract(p),u=f*f*(3.-2.*f),du=6.*f*(1.-f);
    float a=lattice(i),b=lattice(i+ivec2(1,0)),c=lattice(i+ivec2(0,1)),d=lattice(i+ivec2(1));
    return vec3(a+(b-a)*u.x+(c-a)*u.y+(a-b-c+d)*u.x*u.y,du*(vec2(b-a,c-a)+(a-b-c+d)*u.yx));
}
// the multicolor whirlpool the pigment opens with: streams of paint wound along the level lines of a slow noise, softly marbled, with copper streaks, blue edges and a per-texel speckle
vec3 opening(vec2 q){
    vec2 p=q*.7;
    for(int i=NO_UNROLL;i<8;i++){
        vec3 n=noiseSlope(p+vec2(3.1,8.3));
        p+=.2*vec2(n.z,-n.y)/max(.35,length(n.yz));
    }
    // six soft noises: paint hue, the two scales of the stream mask, the stripes, brightness and the copper streaks
    const float NOISE_SCALE[6]=float[6](.9,.55,1.6,1.3,2.4,.8),NOISE_SHIFT[6]=float[6](23.1,11.7,2.9,4.7,7.7,31.7);
    float n[6];
    for(int i=NO_UNROLL;i<6;i++)n[i]=noiseSlope(p*NOISE_SCALE[i]+NOISE_SHIFT[i]).x;
    float hue=n[0]*6.,stream=smoothstep(.56,.78,n[1]*.8+n[2]*.2);
    float layer=p.y*7.+n[3]*4.,stripe=smoothstep(.15,.5,fract(layer))*smoothstep(1.,.65,fract(layer));
    int k=int(floor(hue));
    vec3 color=mix(PAINTS[k%6],PAINTS[(k+1)%6],smoothstep(.3,.7,fract(hue)))*(.6+.9*n[4]);
    color=mix(color,vec3(.34,.11,.04),stripe*smoothstep(.6,.76,n[5]))*stream*(.65+.35*stripe);
    color+=vec3(.02,.04,.18)*smoothstep(0.,.04,stream)*smoothstep(.1,.04,stream);
    uint cell=hashCell(ivec2(floor(q*80.))+4096,0u);
    return DEEP+color*(.75+.5*vec3(hash1(cell),hash1(cell^1u),hash1(cell^2u)));
}
// Catmull-Rom from nine bilinear taps, clamped to the nearest texels so it cannot ring; plain bilinear would smear the letters within a second
vec4 sharpSample(vec2 uv,vec2 res){
    vec2 p=uv*res-.5,f=fract(p),base=floor(p)+.5;
    vec2 w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f),w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f),w12=w1+w2;
    vec2 t0=(base-1.)/res,t3=(base+2.)/res,t12=(base+w2/w12)/res;
    vec4 value=(texture(iChannel0,vec2(t0.x,t0.y))*w0.x+texture(iChannel0,vec2(t12.x,t0.y))*w12.x+texture(iChannel0,vec2(t3.x,t0.y))*w3.x)*w0.y;
    value+=(texture(iChannel0,vec2(t0.x,t12.y))*w0.x+texture(iChannel0,vec2(t12.x,t12.y))*w12.x+texture(iChannel0,vec2(t3.x,t12.y))*w3.x)*w12.y;
    value+=(texture(iChannel0,vec2(t0.x,t3.y))*w0.x+texture(iChannel0,vec2(t12.x,t3.y))*w12.x+texture(iChannel0,vec2(t3.x,t3.y))*w3.x)*w3.y;
    ivec2 c=ivec2(floor(p));
    vec4 a=texelFetch(iChannel0,c,0),b=texelFetch(iChannel0,c+ivec2(1,0),0),d=texelFetch(iChannel0,c+ivec2(0,1),0),e=texelFetch(iChannel0,c+ivec2(1),0);
    return clamp(value,min(min(a,b),min(d,e)),max(max(a,b),max(d,e)));
}
// the corner texel's alpha: the net count of slow frames plus the frame time smoothed over about four frames
float nextCount(float state){
    float x=state*1e5,count=floor(x),frame=max(fract(x)-.25,0.)*.2;
    if(x>100.){count=0.;frame=0.;}
    // a stall counts as one slow frame
    frame=mix(frame,min(frameCost,.05),.25);
    // a slow frame adds its length in 60ths of a second, a fast one takes one off; every 30 make the view smaller for good
    count=iTime<.5?0.:min(max(count+(frame>SLOW?floor(60.*min(frameCost,.05)+.5):-1.),30.*floor(count/30.)),90.);
    return (count+.25+5.*frame)*1e-5;
}
void fluid(out vec4 fragColor,in vec2 fragCoord){
    vec2 res=iResolution.xy,s=screenPos(fragCoord,res),q=sheetPoint(s);
    float t=iTime,dt=clamp(iTimeDelta,0.,.05);
    
    ivec2 swirls=ivec2(vortexCount);
    // one midpoint step back along the flow to where this texel's colour was a frame ago
    vec2 from=q;
    for(int k=NO_UNROLL;k<2;k++)from=q-(k==0?.5:1.)*dt*sheetFlow(from,t,swirls);
    // Reproject the previous fluid surface when the camera moves.
    vec3 v=vec3(from.x,SHEET_Y,from.y)-prevEye;
    vec3 localRay=v*prevBasis;
    vec2 uv=screenUv(localRay.xy*CAM_ZOOM/max(.001,localRay.z),res);
    // Shadertoy clears the buffers on a resize, so an empty texel starts over from the opening, like the first frame
    bool start=iFrame==0||texelFetch(iChannel0,ivec2(fragCoord),0)==vec4(0.);
    vec4 last;
    if(!start&&localRay.z>0.&&all(greaterThan(uv,vec2(0.)))&&all(lessThan(uv,vec2(1.))))last=sharpSample(uv,res);
    // colour from outside the view is more of the opening, drifting in
    else last=vec4(opening(start?q:from-vec2(.031,.019)*t),0.);
    if(start){
        fragColor=last;
        return;
    }
    vec3 excess=last.rgb-DEEP;
    float peak=max(excess.r,max(excess.g,excess.b));
    if(peak>WORD_GLOW)excess*=max(exp(-dt/1.5),WORD_GLOW/peak);
    vec3 color=DEEP+excess*exp(-3.*dt/COLOR_FADE);
    float fresh=last.a*exp(-dt/1.2);
    // ink wells on a 1.2 grid, three in five of them live, each pulsing and changing paint every 47 s
    // The centre is at least .2 * 1.2 = .24 from each cell boundary.
    // Even the largest well (.22) is entirely contained in its own cell.
    ivec2 c=ivec2(floor(q/1.2));
    uint h=hashCell(c+4096,0u);
    if(WELL_INK>0. && hash1(h)<=.6){
        vec2 well=(vec2(c)+.2+.6*vec2(hash1(h^1u),hash1(h^2u)))*1.2;
        float radius=mix(.1,.22,hash1(h^3u)),d=distance(q,well);
        if(d<=radius){
            vec3 ink=.8*PAINTS[int(hashU(h^uint(floor(t/47.+hash1(h^4u))))%6u)];
            float pulse=.6+.4*sin(.3*t+6.3*hash1(h^5u));
            color=mix(color,ink,(1.-exp(-2.5*WELL_INK*pulse*dt))*smoothstep(radius,.3*radius,d));
        }
    }
    // word pigment lands where the lettering dissolves this frame; alpha marks it as fresh
    for(int i=NO_UNROLL;i<wordCount;i++){
        int w=i;
        float release=wordTimes[i].y;
        float now=clamp((t-release)/RELEASE,0.,1.),before=clamp((t-lyricDelta-release)/RELEASE,0.,1.);
        if(now<=before)continue;
        // In 3D mode the pigment lands where the glyph is painted on the sheet.
        vec2 local=((glyph3D!=0?layoutPoint(q):s)-words[i].xy)/words[i].z;
        if(local.x<-.2||local.x>words[i].w+.2||local.y<-.32||local.y>.9)continue;
        float ink=smoothstep(.535,.495,wordInk(iChannel1,w,local));
        float amount=1.-exp(-2.4*max(0.,released(local,now)-released(local,before))*ink);
        color=mix(color,.9*wordColor(w),amount);
        fresh=1.-(1.-fresh)*(1.-amount);
    }
    fragColor=vec4(color,fresh);
}
void mainImage(out vec4 fragColor,in vec2 fragCoord){
    fluid(fragColor,fragCoord);
    // the corner keeps the frame-time count in place of fresh pigment
    if(max(fragCoord.x,fragCoord.y)<1.)fragColor.a=nextCount(texelFetch(iChannel0,ivec2(0),0).a);
}
`,he=`// glitter sparkle: positive is sharper, brighter glints that twinkle faster and catch the colors too;
// negative calms the flakes: slower/frozen spin, matte faces, dimmer pigment tones and no hot glints
uniform float SPARKLE;
// glow and extra shine where word pigment has just been dropped in
uniform float FRESH_SHINE;
// distance in focus, in world units from the eye
uniform float FOCUS;
// lens opening, larger blurs the near and far glitter more
uniform float APERTURE;

// the glitter is scattered over a 10x10 floor in a 512x512 grid of cells, four flakes to a cell
uniform float flakeSize;
const float CELL=10./512.;
// a new generation of glitter is scattered every 3 s and rides the flow for 9 s; each flake shows for 6 of them, growing in and out over FADE seconds

const float FADE=.6;
// GGX single-bounce energy by the cosine to the eye, at the lowest and highest roughness
const vec2 BRDF_ENERGY[32]=vec2[32](vec2(.963485579,.935543537),vec2(.927107471,.856176674),vec2(.900337964,.797831237),vec2(.883154088,.749926031),vec2(.874827313,.709445238),vec2(.872618822,.674226046),vec2(.874337569,.643178701),vec2(.878454942,.61544776),vec2(.884102723,.59042716),vec2(.890457196,.567594469),vec2(.897530086,.546785951),vec2(.904364995,.527685225),vec2(.911172523,.509999931),vec2(.917560591,.49359557),vec2(.92333964,.478318483),vec2(.928835802,.464052081),vec2(.933787648,.45069164),vec2(.93809043,.438145876),vec2(.942026013,.426344514),vec2(.945628572,.415208369),vec2(.94875777,.40469411),vec2(.951823748,.394740194),vec2(.954590956,.385292202),vec2(.956919742,.37631771),vec2(.959003824,.367791981),vec2(.960959041,.359659016),vec2(.962808697,.351913631),vec2(.964451634,.344512403),vec2(.965854815,.337443024),vec2(.967271737,.330670536),vec2(.968507921,.324181944),vec2(.969594822,.317962229));
// the centre ray's nearest flake so far; a ray that meets none keeps its floor distance
struct Hit{
    float t;
    vec2 centre;
    uint seed;
    int layer;
};
// the same for the four corner rays of a pixel, a quarter pixel off its centre, side by side in vec4 lanes
struct Corners{
    vec4 t,cx,cz,layer;
    uvec4 seed;
};
// what shading needs of a flake apart from the ray: normal, paint, roughness squared, blend between the energy columns, shine
struct Look{
    vec3 n,albedo;
    float a2,blend,shine;
};
// two numbers in [0,1) from a flake's seed; the seed is already well mixed, so one multiply and shift per lane is enough
vec2 rnd2(uint seed,uint lane){
    uint h=(seed^lane*0x9e3779b9u)*0x85ebca6bu;
    h^=h>>16;
    return vec2(h&0xffffu,h>>16)/65536.;
}
mat3 rotation(float angle,vec3 axis){
    float c=cos(angle),s=sin(angle),t=1.-c;
    vec3 n=normalize(axis);
    return mat3(t*n.x*n.x+c,t*n.x*n.y+s*n.z,t*n.x*n.z-s*n.y,t*n.x*n.y-s*n.z,t*n.y*n.y+c,t*n.y*n.z+s*n.x,t*n.x*n.z+s*n.y,t*n.y*n.z-s*n.x,t*n.z*n.z+c);
}
// layer 0 spins fast and glints, layer 1 carries the pigment color
mat3 flakeRotation(uint seed,int layer){
    vec2 rate=layer==0?vec2(.0392,.0196):vec2(.0118,.0039),a=rnd2(seed,3u);
    // At the quiet end (-1.5) both layers hold still; at 0 they return to their normal drift.
    float twinkle=SPARKLE>=0.?(layer==0?1.+.5*SPARKLE:1.):1.+SPARKLE/1.5;
    float spin=(a.y*rate.y+rate.x)*15.*(rnd2(seed,2u).y<.5?-1.:1.)*max(0.,twinkle);
    return rotation(mod((a.x*2.-1.)*2.*TAU+spin*iTime,TAU),vec3(rnd2(seed,4u),rnd2(seed,5u).x));
}
vec3 flakeOffset(uint seed,int layer,vec2 centre){return vec3(centre.x,(rnd2(seed,2u).x-.5)*.05+(layer==0?.0394:.0359),centre.y)-EYE;}
// GGX from one light, with the energy single scattering loses added back
vec3 light(vec3 l,float power,vec3 v,vec3 n,vec3 albedo,float a2,float energy){
    vec3 h=normalize(l+v);
    float NoL=clamp(dot(n,l),0.,1.),NoV=clamp(dot(n,v),0.,1.),NoH=dot(n,h);
    vec3 f=albedo+(1.-albedo)*pow(max(1.-dot(h,v),0.),5.);
    float d=NoH*NoH*(a2-1.)+1.;
    float smith=.5/max(NoL*sqrt(NoV*NoV*(1.-a2)+a2)+NoV*sqrt(NoL*NoL*(1.-a2)+a2),.0001);
    return f*(1.+albedo*(1.-energy)/energy)*a2/(PI*d*d)*smith*NoL*power;
}

#ifdef READ_GRID
// Interpolate only the smooth inverse flow. The high-frequency flakes,
// five coverage samples, lighting and depth are still evaluated per pixel.
vec4 cubic(vec4 a,vec4 b,vec4 c,vec4 d,float t){
    return b+.5*t*(c-a+t*(2.*a-5.*b+4.*c-d+t*(3.*(b-c)+d-a)));
}
vec4 sampleRow(sampler2D grid,ivec2 p,float t) {
    return cubic(texelFetch(grid,p,0),texelFetch(grid,p+ivec2(1,0),0),
                 texelFetch(grid,p+ivec2(2,0),0),texelFetch(grid,p+ivec2(3,0),0),t);
}
vec4 originAt(sampler2D grid,vec2 uv){
    vec2 coord=uv*vec2(textureSize(grid,0)-3);
    ivec2 p=min(ivec2(floor(coord)),textureSize(grid,0)-4);
    vec2 f=coord-vec2(p);
    return cubic(sampleRow(grid,p,f.x),sampleRow(grid,p+ivec2(0,1),f.x),
                 sampleRow(grid,p+ivec2(0,2),f.x),sampleRow(grid,p+ivec2(0,3),f.x),f.y);
}
#endif
// a flake is about a pixel wide, so its square projects to the screen as a parallelogram; the five sample points of the pixel at s keep it if they fall inside and it is the nearest yet
void touch(vec3 oc,float dist,mat3 r,vec2 centre,float halfSize,uint seed,int layer,vec2 s,float quarter,inout Hit h0,inout Corners c){
    float z=dot(oc,CAM_FORWARD);
    vec2 sc=vec2(dot(oc,CAM_RIGHT),dot(oc,CAM_UP))*CAM_ZOOM/z;
    vec3 jx=(CAM_RIGHT*CAM_ZOOM-sc.x*CAM_FORWARD)/z,jy=(CAM_UP*CAM_ZOOM-sc.y*CAM_FORWARD)/z;
    vec2 a=vec2(dot(jx,r[0]),dot(jy,r[0]))*halfSize,b=vec2(dot(jx,r[1]),dot(jy,r[1]))*halfSize;
    float det=a.x*b.y-a.y*b.x;
    if(abs(det)<1e-20)return;
    // the pixel centre in the square's own coordinates, then how they move towards the corners
    vec2 d=(s-sc)/det,du=vec2(b.y,-b.x)*quarter/det,dv=vec2(-a.y,a.x)*quarter/det;
    float u=b.y*d.x-b.x*d.y,v=a.x*d.y-a.y*d.x;
    if(max(abs(u),abs(v))<=1.&&dist<h0.t)h0=Hit(dist,centre,seed,layer);
    const vec4 SX=vec4(-1.,1.,-1.,1.),SY=vec4(-1.,-1.,1.,1.);
    vec4 cu=u+SX*du.x+SY*du.y,cv=v+SX*dv.x+SY*dv.y;
    bvec4 hit=bvec4(vec4(lessThanEqual(max(abs(cu),abs(cv)),vec4(1.)))*vec4(lessThan(vec4(dist),c.t)));
    c.t=mix(c.t,vec4(dist),hit);
    c.cx=mix(c.cx,vec4(centre.x),hit);
    c.cz=mix(c.cz,vec4(centre.y),hit);
    c.layer=mix(c.layer,vec4(layer),hit);
    c.seed+=uvec4(hit)*(uvec4(seed)-c.seed);
}
// one flake, carried by the flow from its place at birth, tested against all five rays
void flake(ivec2 cell,uint seed,int layer,float age,vec2 origin,mat2 toWorld,vec2 sheet,vec3 d0,vec2 s,float quarter,float spread,inout Hit h0,inout Corners corners){
    vec2 r=rnd2(seed,0u);
    float shown=r.x*GENERATION,grow=smoothstep(shown,shown+FADE,age)*(1.-smoothstep(shown+2.*GENERATION-FADE,shown+2.*GENERATION,age));
    if(grow<=0.)return;
    vec2 xz=sheet+toWorld*((vec2(cell)+rnd2(seed,1u))*CELL-5.-origin);
    vec3 oc=flakeOffset(seed,layer,xz);
    float halfSize=(r.y*.0157+.0314)*.1*grow*flakeSize;
    // cheap reject before the rotation: the flake must pass within reach of the centre ray, spread covering the corners
    vec3 miss=cross(oc,d0);
    float dist=length(oc),reach=1.5*halfSize+spread*dist;
    if(dot(miss,miss)>reach*reach)return;
    touch(oc,dist,flakeRotation(seed,layer),xz,halfSize,seed,layer,s,quarter,h0,corners);
}
// walks the cells this generation's flakes were born in, along the centre ray's path through the glitter layer mapped back to birth
void traceFlakes(vec3 d0,vec2 s,float quarter,float spread,int generation,float age,vec2 origin,mat2 toBirth,vec2 sheet,inout Hit h0,inout Corners corners){
    float enter=(.07-EYE.y)/d0.y,leave=(.005-EYE.y)/d0.y;
    mat2 toWorld=inverse(toBirth);
    vec2 along=toBirth*d0.xz,p0=(origin+toBirth*(EYE.xz+d0.xz*enter-sheet)+5.)/CELL,direction=sign(along);
    ivec2 cell=ivec2(floor(p0));
    vec2 safeRay=vec2(abs(along.x)<1e-9?(along.x<0.?-1e-9:1e-9):along.x,abs(along.y)<1e-9?(along.y<0.?-1e-9:1e-9):along.y);
    vec2 delta=abs(vec2(CELL)/safeRay),next=(vec2(cell)+max(direction,vec2(0.))-p0)*CELL/safeRay;
    next=mix(next,vec2(1e30),equal(direction,vec2(0.)));
    uint generationHash=hashU(uint(generation)*0x2c1b3c6du^0xcb1ab31fu);
    for(int step=NO_UNROLL;step<48;step++){
        // one full hash per cell; a multiply gives each of its four flakes its own seed
        uint cellHash=hashCell(cell,generationHash);
        for(int k=NO_UNROLL;k<4;k++)flake(cell,(cellHash^uint(k+1)*0x632be59bu)*0x7feb352du,k>>1,age,origin,toWorld,sheet,d0,s,quarter,spread,h0,corners);
        float boundary=enter+min(next.x,next.y);
        // done past the glitter layer, or once every ray has met a flake nearer than any cell still ahead
        if(boundary>=leave||max(h0.t,max(max(corners.t.x,corners.t.y),max(corners.t.z,corners.t.w)))<=boundary)break;
        if(next.x<next.y){next.x+=delta.x;cell.x+=int(direction.x);}
        else{next.y+=delta.y;cell.y+=int(direction.y);}
    }
}
Look flakeLook(Hit hit){
    vec3 n=flakeRotation(hit.seed,hit.layer)[2];
    n=dot(flakeOffset(hit.seed,hit.layer,hit.centre),n)>0.?-n:n;
    vec4 pigment=textureLod(iChannel0,screenUv(sheetScreen(hit.centre),iResolution.xy),0.);
    // each flake keeps its own slight tint of the pigment under it
    vec3 albedo=2.49*pigment.rgb*(.75+.5*vec3(rnd2(hit.seed,6u),rnd2(hit.seed,7u).x));
    float quiet=clamp(-SPARKLE/1.5,0.,1.);
    float roughness=1.-.2*max(SPARKLE,0.);
    if(hit.layer==0){
        vec2 glint=rnd2(hit.seed,8u);
        if(glint.y<.5)albedo=mix(albedo,.8*vec3(1.,.47,.27)*glint.x*glint.x*glint.x,1.-quiet);
        albedo*=SPARKLE>=0.?1.+.8*SPARKLE:1.-.5*quiet;
        roughness=.3-.08*max(SPARKLE,0.)+.27*quiet;
    }
    roughness*=roughness;
    return Look(n,albedo,roughness*roughness,clamp((roughness-.1537870049980777)/.8462129950019223,0.,1.),1.+FRESH_SHINE*pigment.a);
}
vec3 shade(Look f,vec3 rd){
    // the energy table depends on the eye, not the light, so both lights share one lookup
    float x=clamp(clamp(dot(f.n,-rd),0.,1.)*32.-.5,0.,31.);
    vec2 table=mix(BRDF_ENERGY[int(x)],BRDF_ENERGY[min(int(x)+1,31)],fract(x));
    float energy=mix(table.x,table.y,f.blend);
    vec3 lit=light(vec3(.50373936,.69598544,-.51169336),10.,-rd,f.n,f.albedo,f.a2,energy)+light(vec3(.04815805,-.39421037,-.91776264),4.5,-rd,f.n,f.albedo,f.a2,energy);
    return lit*f.shine;
}
void mainImage(out vec4 fragColor,in vec2 fragCoord){
    float scale=viewScale(iChannel0);
    if(any(greaterThanEqual(fragCoord,viewEdge(scale,iResolution.xy))))discard;
    vec2 res=iResolution.xy*scale;
    vec2 s=screenPos(fragCoord,res),sheet=sheetPoint(s);
    vec2 newest,middle,oldest;
#ifdef READ_GRID
    vec2 uv=fragCoord/res;
    vec4 recent=originAt(iChannel1,uv);
    newest=recent.xy;
    middle=recent.zw;
    oldest=originAt(iChannel2,uv).xy;
#else
    generationOrigins(sheet,iTime,newest,middle,oldest);
#endif
    // the flow is smooth across a pixel, so neighbouring pixels give the local map from the sheet to each generation's birth places
    mat2 fromSheet=inverse(mat2(dFdx(sheet),dFdy(sheet)));
    mat2 birth0=mat2(dFdx(newest),dFdy(newest))*fromSheet,birth1=mat2(dFdx(middle),dFdy(middle))*fromSheet,birth2=mat2(dFdx(oldest),dFdy(oldest))*fromSheet;
    vec3 d0=viewRay(s);
    const vec4 SX=vec4(-1.,1.,-1.,1.),SY=vec4(-1.,-1.,1.,1.);
    float quarter=.5/res.y;
    vec4 sx=s.x+SX*quarter,sy=s.y+SY*quarter;
    vec4 dx=CAM_RIGHT.x*sx+CAM_UP.x*sy+CAM_FORWARD.x*CAM_ZOOM,dy=CAM_RIGHT.y*sx+CAM_UP.y*sy+CAM_FORWARD.y*CAM_ZOOM,dz=CAM_RIGHT.z*sx+CAM_UP.z*sy+CAM_FORWARD.z*CAM_ZOOM;
    Hit h0=Hit(-EYE.y/d0.y,vec2(0.),0u,-1);
    Corners corners=Corners(-EYE.y/(dy*inversesqrt(dx*dx+dy*dy+dz*dz)),vec4(0.),vec4(0.),vec4(-1.),uvec4(0u));
    float born=floor(iTime/GENERATION),spread=1./(res.y*CAM_ZOOM);
    for(int g=NO_UNROLL;g<3;g++)traceFlakes(d0,s,quarter,spread,int(born)-g,iTime-(born-float(g))*GENERATION,g==0?newest:(g==1?middle:oldest),g==0?birth0:(g==1?birth1:birth2),sheet,h0,corners);
    // each ray shows the opaque flake it hits or the sheet beneath; the centre ray also sets the depth
    vec4 pigment=textureLod(iChannel0,screenUv(sheetScreen(EYE.xz-EYE.y/d0.y*d0.xz),res),0.);
    vec3 ground=pigment.rgb*(vec3(1.,.498,1.)+FRESH_SHINE*pigment.a),colour=vec3(0.);
    Look look=Look(vec3(0.),vec3(0.),0.,0.,0.);
    Hit last=Hit(0.,vec2(0.),0u,-1);
    for(int k=NO_UNROLL;k<5;k++){
        Hit hit=h0;
        vec3 rd=d0;
        if(k>0){
            // lane k-1 of the corners, picked with a one-hot mask
            vec4 e=vec4(equal(ivec4(1,2,3,4),ivec4(k)));
            uvec4 u=uvec4(e);
            rd=viewRay(s+quarter*vec2(dot(SX,e),dot(SY,e)));
            hit=Hit(dot(corners.t,e),vec2(dot(corners.cx,e),dot(corners.cz,e)),corners.seed.x*u.x+corners.seed.y*u.y+corners.seed.z*u.z+corners.seed.w*u.w,int(dot(corners.layer,e)));
        }
        if(hit.layer<0){
            colour+=.2*ground;
            continue;
        }
        // neighbouring rays often meet the same flake, which only needs looking up once
        if(hit.seed!=last.seed||hit.layer!=last.layer){
            look=flakeLook(hit);
            last=hit;
        }
        colour+=.2*shade(look,rd);
    }
    // the lens blur of the centre ray's depth, measured from one unit behind the eye
    float away=1.+dot(d0*h0.t,CAM_FORWARD);
    fragColor=vec4(colour,.2*(away-FOCUS)/away*(APERTURE/(FOCUS-APERTURE))/.024);
}
`,J=`const float GENERATION=3.;
// where sheet point q sat when each of the three living generations was scattered, traced back six midpoint steps per generation
void generationOrigins(vec2 q,float t,out vec2 newest,out vec2 middle,out vec2 oldest){
    ivec2 swirls=ivec2(vortexCount);
    float born=floor(t/GENERATION)*GENERATION,tau=t,h=(t-born)/6.;
    vec2 mid=q;
    newest=middle=q;
    // the half step and the whole step take turns, so the flow is written out once
    for(int i=NO_UNROLL;i<36;i++){
        bool midway=(i&1)==0;
        vec2 v=sheetFlow(midway?q:mid,midway?tau:tau-.5*h,swirls);
        if(midway)mid=q-.5*h*v;
        else{
            q-=h*v;
            tau-=h;
            if(i==11){newest=q;tau=born;h=GENERATION/6.;}
            else if(i==23){middle=q;tau=born-GENERATION;}
        }
    }
    oldest=q;
}

// A one-node halo on either side keeps cubic reconstruction valid up
// to the screen edge. The extra node at the end is the last cell's endpoint.
#ifdef WRITE_GRID
uniform vec2 sheetSize;
layout(location=1) out vec2 distant;
void mainImage(out vec4 recent,in vec2 coord) {
    vec2 uv=(coord-1.5)/(iResolution.xy-3.);
    vec2 q=sheetPoint(screenPos(uv*sheetSize,sheetSize));
    vec2 newest,middle;
    generationOrigins(q,iTime,newest,middle,distant);
    recent=vec4(newest,middle);
}
#endif
`,ue=`// Shirley's concentric map from the unit square to the lens disk
vec2 disk(vec2 coordinate){
    float x=2.*coordinate.x-1.,y=2.*coordinate.y-1.,radius=y,angle;
    if(x*x>y*y){radius=x;angle=PI*.25*y/x;}
    else angle=PI*.25*x/y+PI*.5;
    return vec2(cos(angle)/(iResolution.x/iResolution.y),sin(angle))*radius;
}
void mainImage(out vec4 fragColor,in vec2 fragCoord){
    vec2 res=iResolution.xy;
    vec4 view=viewOf(iChannel1,res);
    if(any(greaterThanEqual(fragCoord,viewEdge(view.x,res))))discard;
    vec2 uv=fragCoord/(res*view.x);
    float centerLens=viewLod(iChannel0,uv,0.,view).a,centerBlur=blurRadius(centerLens),totalWeight=0.;
    vec4 total=vec4(0.);
    // 8x8 lens samples; alpha carries the blur radius on to the refine pass
    for(int row=0;row<8;row++)for(int column=0;column<8;column++){
        vec2 coordinate=uv+disk((vec2(column,row)+.5)/8.)*centerBlur;
        if(any(lessThan(coordinate,vec2(0.)))||any(greaterThan(coordinate,vec2(1.))))continue;
        float lens=viewLod(iChannel0,coordinate,0.,view).a,blur=blurRadius(lens),weight=dofWeight(centerBlur,centerLens,blur,lens);
        total+=vec4(viewLod(iChannel0,coordinate,.9,view).rgb,blur)*weight;
        totalWeight+=weight;
    }
    fragColor=total/max(totalWeight,1e-8);
}
`,me=`// the bokeh refine: a 3x3 gather sized by the blur radius, weighted against depth so edges stay clean
void mainImage(out vec4 fragColor,in vec2 fragCoord){
    vec2 res=iResolution.xy;
    vec4 view=viewOf(iChannel2,res);
    vec2 edge=viewEdge(view.x,res),uv=fragCoord/(res*view.x);
    // past the drawn area the edge colour carries on, so the Image's wide bloom reads no stale texels
    if(any(greaterThanEqual(fragCoord,edge))){
        vec3 colour=viewLod(iChannel0,min(fragCoord,edge-.5)/(res*view.x),0.,view).rgb;
        fragColor=vec4(colour,dot(colour*vec3(greaterThan(colour,vec3(.239))),vec3(.2126,.7152,.0722)));
        return;
    }
    vec4 center=viewLod(iChannel0,uv,0.,view),total=vec4(0.);
    float centerLens=viewLod(iChannel1,uv,0.,view).a,totalWeight=0.;
    for(int k=NO_UNROLL;k<9;k++){
        vec2 coordinate=uv+vec2(float(k%3-1)/(iResolution.x/iResolution.y),float(k/3-1))*.085*center.a;
        vec4 neighbour=viewLod(iChannel0,coordinate,0.,view);
        float weight=dofWeight(center.a,centerLens,neighbour.a,viewLod(iChannel1,coordinate,0.,view).a);
        total+=neighbour*weight;
        totalWeight+=weight;
    }
    vec3 colour=total.rgb/max(totalWeight,1e-8);
    fragColor=vec4(colour,dot(colour*vec3(greaterThan(colour,vec3(.239))),vec3(.2126,.7152,.0722)));
}
`,pe=`uniform int flyingMask;
uniform float bloomAmount,filmGrain,brightness,sceneTint;


// chromatic aberration: red and blue smeared radially in opposite directions, 18 taps each
vec4 chromatic(vec2 uv,vec4 view){
    vec2 towardCenter=vec2(.5)-uv;
    vec4 result=viewLod(iChannel0,uv,0.,view);
    float red=0.,blue=0.;
    // the taps are a fraction of a pixel apart, so each bilinear fetch between two of them stands for both
    for(int index=NO_UNROLL;index<9;index++){
        float displacement=(float(index)*2.+.5)*.000235294122;
        red+=viewLod(iChannel0,uv-towardCenter*displacement,0.,view).r;
        blue+=viewLod(iChannel0,uv+towardCenter*displacement,0.,view).b;
    }
    result.r=red/9.;
    result.b=blue/9.;
    return result;
}
// blooms only the light above the threshold, tinted by the colour around it: a 7x7 binomial blur of a small mip, the two outer taps on each side merged into one bilinear fetch
vec3 bloom(vec2 uv,vec4 view){
    vec2 stepUv=.02352941185*vec2(1.,iResolution.x/iResolution.y);
    const float AT[5]=float[5](-15./7.,-1.,0.,1.,15./7.),WEIGHT[5]=float[5](7.,15.,20.,15.,7.);
    vec4 total=vec4(0.);
    for(int k=NO_UNROLL;k<25;k++)total+=viewLod(iChannel0,uv+vec2(AT[k%5],AT[k/5])*stepUv,5.,view)*WEIGHT[k%5]*WEIGHT[k/5];
    return total.rgb/max(dot(total.rgb,vec3(.2126,.7152,.0722)),1e-6)*total.a/4096.;
}
vec3 aces(vec3 color){
    color=max(color,vec3(0.));
    vec3 a=vec3(dot(vec3(.59719,.35458,.04823),color),dot(vec3(.076,.90834,.01566),color),dot(vec3(.0284,.13383,.83777),color));
    vec3 mapped=(a*(a+.0245786)-.000090537)/(a*(.983729*a+.432951)+.238081);
    return clamp(vec3(dot(vec3(1.60475,-.53108,-.07367),mapped),dot(vec3(-.10208,1.10813,-.00605),mapped),dot(vec3(-.00327,-.07276,1.07602),mapped)),0.,1.);
}
// the grade, a fitted curve per channel
vec3 gradeCurve(vec3 color){
    vec3 value=vec3(28.2009178,-4.47737138,20.4365427);
    value=value*color+vec3(-101.437163,13.6101229,-63.9569408);
    value=value*color+vec3(136.645712,-16.442739,79.084147);
    value=value*color+vec3(-88.0052381,9.97617983,-48.5028081);
    value=value*color+vec3(29.3367147,-3.05535481,15.0955054);
    value=value*color+vec3(-4.0966274,1.35431496,-1.50459414);
    value=value*color+vec3(.351631336,.0282354678,.293262509);
    return clamp(value*color+vec3(-.00198259751,.00569606752,.0057168624),0.,1.);
}
vec3 toSrgb(vec3 color){return mix(1.055*pow(color,vec3(1./2.4))-.055,color*12.92,lessThanEqual(color,vec3(.0031308)));}
uniform highp sampler2D grainMap;
vec3 grain(vec3 color){
    if(filmGrain<=0.)return color;
    vec3 noise=(texelFetch(grainMap,ivec2(gl_FragCoord.xy),0).rgb-.5)*5.;
    float luminance=dot(color,vec3(.3,.587,.114))*.556862771511078,reverse=clamp((luminance-.2)/-.2,0.,1.);
    reverse=reverse*reverse*(3.-2.*reverse);
    return color+noise*(1.-pow(reverse+luminance,4.))*.0372549027204514*filmGrain;
}
// the readable word layer: plain letters from our side of the surface that cast a soft shadow on the glitter, then dissolve into the fluid with a few glints as they go
vec4 lettering(vec2 s,float t){
    vec4 layer=vec4(0.);
    if(wordCount<=0 || flyingMask==((1<<wordCount)-1))return layer;
    // The sheet point this fragment sees, converted back to layout coordinates
    // through the reference camera (so the letters live on the sheet in 3D mode).
    vec2 plane=glyph3D!=0?layoutPoint(sheetPoint(s)):s;
    for(int i=NO_UNROLL;i<wordCount;i++){
        if((flyingMask & (1<<i))!=0)continue;
        int w=i;
        float age=t-wordTimes[i].x,release=clamp((t-wordTimes[i].y)/RELEASE,0.,1.);
        if(age<0.||release>=1.)continue;
        vec2 local=(plane-words[i].xy)/words[i].z;
        // Glyph units per screen pixel, so anti-aliasing stays right under perspective.
        float pixel=max(length(dFdx(local)),length(dFdy(local)));
        if(local.x<-.58||local.x>words[i].w+.58||local.y<-.78||local.y>1.5)continue;
        vec4 ink=paintInk(w,local,release,pixel,-100.,100.,vec3(1.,0.,0.));
        layer=layer*(1.-ink.a)+ink;
    }
    return layer;
}
void mainImage(out vec4 fragColor,in vec2 fragCoord){
    vec2 uv=fragCoord/iResolution.xy;
    vec4 view=viewOf(iChannel2,iResolution.xy);
    vec3 hdr=chromatic(uv,view).rgb;
    if(bloomAmount>0.)hdr+=bloomAmount*bloom(uv,view);
    if(sceneTint>0.){
        float v=clamp(dot(hdr,vec3(.21,.72,.07)),0.,1.);
        vec3 tint=mix(WORD_COLORS[0],WORD_COLORS[1],smoothstep(.0,.3,v));
        tint=mix(tint,WORD_COLORS[2],smoothstep(.3,.95,v));
        hdr=mix(hdr,(.16+tint)*max(hdr.r,max(hdr.g,hdr.b)),sceneTint);
    }
    vec3 color=toSrgb(gradeCurve(grain(aces(hdr*brightness))));
    vec4 words=lettering(screenPos(fragCoord,iResolution.xy),iTime);
    fragColor=vec4(color*(1.-words.a)+words.rgb,1.);
}
`,ge=`// The film pattern depends only on output pixel coordinates. Bake once at
// canvas resolution and apply the luminance curve in the final colour pass.
vec4 random4(vec2 coordinate){
    float value=sin(dot(coordinate,vec2(12.9898,78.233)))*43758.5453;
    return fract(value*vec4(1.,1.2154,1.3453,1.3647))*2.-1.;
}
float noise3(vec3 coordinate){
    vec3 grid=floor(coordinate)/256.+.5/256.,local=fract(coordinate),u=vec3(quintic(local.x),quintic(local.y),quintic(local.z));
    float total=0.;
    for(int k=NO_UNROLL;k<8;k++){
        vec3 corner=vec3(k>>2,(k>>1)&1,k&1),weight=mix(1.-u,u,corner);
        vec3 gradient=random4(vec2(random4(grid.xy+corner.xy/256.).w,grid.z+corner.z/256.)).xyz*4.-1.;
        total+=dot(gradient,local-corner)*weight.x*weight.y*weight.z;
    }
    return total;
}
vec2 rotateUv(vec2 coordinate,float angle){
    float aspect=iResolution.x/iResolution.y,c=cos(angle),s=sin(angle);
    coordinate.x*=aspect;
    coordinate=vec2(c*coordinate.x-s*coordinate.y,s*coordinate.x+c*coordinate.y);
    coordinate.x/=aspect;
    return coordinate;
}
// film grain: still gradient noise under two pixels across, one rotated layer per channel, strongest in the mid tones
void mainImage(out vec4 fragColor,in vec2 fragCoord){
    vec2 uv=fragCoord/iResolution.xy;
    vec2 frequency=iResolution.xy/1.79019609,nativeUv=vec2(uv.x,1.-uv.y);
    vec3 noise;
    for(int c=NO_UNROLL;c<3;c++)noise[c]=noise3(vec3(rotateUv(nativeUv,c==0?1.425:(c==1?3.892:5.835))*frequency,float(c)));
    noise=mix(vec3(noise.r),noise,.501960813999176);
    fragColor=vec4(.5+noise*.2,1.);
}
`,Q=`// letter weight, higher is bolder
// The same material covers settled words and entering glyphs.
uniform float WORD_SHADOW,bevel,letterTint;
uniform vec4 sandStyle; // finish, luster, foil, motion

// Sample the word's SDF inside one glyph's cell. Decoration offsets may reach
// past the cell; continue the distance field there so shadow tails taper
// naturally instead of ending on a slice boundary.
float cellField(int w,vec2 p,vec2 bounds){
    float outside=max(max(bounds.x-p.x,p.x-bounds.y),0.);
    vec2 q=vec2(clamp(p.x,bounds.x,bounds.y),p.y);
    float edge=wordInk(iChannel1,w,q)-.501-.0038*step(.5,sandStyle.x);
    if(outside<=0.)return edge;
    // Outside the slice, distance is measured from the inked part of its edge.
    // Adding a flat horizontal offset to a negative edge value would make the
    // whole padded strip glow (a visible rectangle) wherever a cut crosses ink.
    float gap=max(0.,edge);
    return sqrt(outside*outside+gap*gap);
}

// Shared by the resting word atlas and the entering glyph quads.
// clipLeft/clipRight delimit the glyph cell inside a flushed (padded) flight quad.
vec4 paintInk(int w,vec2 local,float release,float pixel,float clipLeft,float clipRight,vec3 gathering){
    // some cells of the strokes hold a glint that flashes as the dissolve passes it
    ivec2 cell=ivec2(floor(local/.06));
    uint glintHash=hashCell(cell,uint(1000.*max(0.,wordTimes[w].y)));
    vec2 glint=(vec2(cell)+.5+(vec2(hash1(glintHash),hash1(glintHash^1u))-.5)*.35)*.06;
    vec2 shadowLocal=local-vec2(.002,-.017);
    vec2 bounds=vec2(clipLeft,clipRight);
    // letter, its two bevel slopes, shadow and, while dissolving, the glint's stroke, all through one font lookup so it compiles once
    vec4 field=vec4(1.);
    float glintField=1.;
    int lookups=release>0.?5:4;
    for(int k=0;k<lookups;k++){
        vec2 probe=k==3?shadowLocal:(k==4?glint:local+.02*vec2(k==1,k==2));
        float f=cellField(w,probe,bounds);
        if(k<4)field[k]=f;
        else glintField=f;
    }
    vec3 pigment=wordColor(w);
    pigment/=max(.001,max(pigment.r,max(pigment.g,pigment.b)));
    float aa=max(.003,.64*pixel);
    float dissolve=released(local,release);
    // Solid ink stays inside its own cell: tails use the continued field, while
    // a neighbouring glyph is never redrawn as the slices pull apart.
    float inkField=local.x<clipLeft||local.x>clipRight?1.:field.x;
    float alpha=(1.-smoothstep(-aa,aa,inkField))*(1.-dissolve);
    if(min(field.x,field.w)>.15 && glintField>0.)return vec4(0.);
    float fill=1.,front=0.;
    float seed=wordTimes[w].x*19.;
    ivec2 fleck=ivec2(floor(local*74.));
    float grain=hash1(hashCell(fleck,uint(1000.*wordTimes[w].x)));
    // Powder lands as a fine skeleton, followed by a continuous meniscus.
    if(gathering.y>.5 && gathering.x<1.) {
        vec2 pos=local-vec2(.5*(clipLeft+clipRight),.28);
        float hit=sandRank(pos,gathering.y,gathering.z);
        float t=gathering.x-hit;
        float crust=smoothstep(-.03,.026,inkField);
        float arrival=t+.104*(grain-.5)+.083*crust;
        fill=smoothstep(-.107,.075,arrival);
        front=smoothstep(-.145,-.02,t)*(1.-smoothstep(.0,.16,t));
        alpha*=fill;
    }
    // A pale, continuous face across the phrase. The stronger pigment
    // reaches the edge of the ink just before that stroke turns to dust.
    float height=smoothstep(-.1,CAP_HEIGHT,local.y);
    float tint=letterTint*(.32+.68*letterTint);
    float wash=mix(tint*(1.-.57*height),.88,released(local,1.32*release));
    vec3 face=mix(vec3(.956,.946,.938),vec3(1.,.998,.985),height);
    vec3 color=mix(face,pigment,wash);
    // Light catches the upper rim; a soft contact shadow keeps fine strokes
    // readable over bright flakes without a solid outline.
    vec2 slope=(field.yz-field.x)*bevel*smoothstep(-.035,.002,field.x);
    float rim=dot(slope,vec2(-.28,.67));
    color=color*(1.+min(0.,rim)*.46)+vec3(max(0.,rim));
    float reflection=local.y-.31+(local.x-.5*words[w].w)*.062;
    color+=vec3(.04,.045,.05)*exp(-72.*reflection*reflection)*min(1.,bevel*.14);
    float gold=step(1.5,sandStyle.x);
    vec3 metal=pearl(pigment,gold);
    float flow=0.;
    if(sandStyle.x>.5) {
        float sung=wordTimes[w].w*words[w].w;
        float q=local.x-sung+.15*(local.y-.26);
        float life=smoothstep(-.18,.04,iTime-wordTimes[w].x)*(1.-smoothstep(.0,.32,release));
        flow=exp(-19.*q*q)*life;
        float y=local.y+.033*sin(6.1*local.x+.7*iTime)+.022*sin(seed+local.x*2.7+iTime);
        // Thin changing bands refract the same colour as the spent pigment.
        float ribbon=exp(-135.*(y-.39)*(y-.39));
        float low=exp(-64.*(y-.14)*(y-.14));
        vec3 tintColor=mix(mix(vec3(1.,.89,.77),pigment,.72),vec3(.98,.54,.12),gold);
        float dye=letterTint*(.30+.74*(1.-height)+.59*low);
        vec3 porcelain=mix(vec3(.99,.99,1.),tintColor,clamp(dye,0.,.9));
        vec3 gilt=mix(vec3(.98,.56,.19),vec3(1.,.956,.75),.18+.52*height+.30*ribbon);
        gilt=mix(gilt,pigment,letterTint*.22);
        vec3 body=mix(porcelain,gilt,gold);
        body=mix(body,pigment,.83*released(local,1.32*release));
        float enamel=1.-smoothstep(.0,.034,abs(field.x));
        float ridge=clamp((field.z-field.x)*41.-(field.y-field.x)*17.,-1.,1.);
        float depth=min(1.3,bevel*.098);
        float facets=pow(grain,8.)*(.47+.53*cos(grain*92.+iTime*3.+local.y*7.));
        vec3 reflectionTint=mix(metal,vec3(1.),.47);
        color=body*(1.-.14*enamel*depth-.058*low);
        color+=depth*enamel*ridge*.41*reflectionTint;
        color+=sandStyle.z*(facets*.53-.047)*mix(metal,vec3(1.),.57);
        color+=sandStyle.y*(ribbon*.159+.46*flow+.19*flow*enamel)*reflectionTint;
        color=mix(color,metal,front*.56);
        // Pinpoint reflections stay on the same speck of foil as the camera moves.
        if(sandStyle.z>0. && field.x<.09) {
            ivec2 tile=ivec2(floor(local/.162));
            uint id=hashCell(tile,uint(1000.*wordTimes[w].x));
            float phase=hash1(id)*TAU;
            vec2 jewel=(vec2(tile)+.5+.22*vec2(sin(phase),cos(phase)))*.162;
            float twinkle=pow(.5+.5*cos(iTime*4.3+phase*7.),18.);
            vec2 p=abs((local-jewel)*14.);
            float star=exp(-40.*min(p.x,p.y)-3.8*max(p.x,p.y))+.53*exp(-12.*dot(p,p));
            float shine=step(cellField(w,jewel,bounds),0.)*star*twinkle*sandStyle.z;
            flow+=shine*3.4;
            color+=shine*vec3(1.,.98,.86);
        }
    }
    color=clamp(color,0.,1.)*alpha;
    // Optional soft contact shadow, using the continued field near cell edges.
    float contact=1.-smoothstep(-.008,.042,field.x);
    float penumbra=1.-smoothstep(-.035,.128,field.w);
    float shade=WORD_SHADOW*(.46*contact+.69*penumbra)*(1.-released(shadowLocal,release))*(1.-alpha)*fill;
    if(sandStyle.x>.5)shade*=1.+.42*contact;
    shade=min(shade,1.-alpha);
    color+=shade*vec3(.034,.028,.07);
    alpha+=shade;
    float light=(.56*front+.34*flow*fill*sandStyle.y)*(1.-dissolve);
    float halo=light*exp(-max(0.,field.x)*24.)*(1.-alpha);
    color+=metal*halo;
    alpha+=.42*halo;
    float r=released(glint,release),pulse=pow(max(0.,4.*r*(1.-r)),10.);
    vec2 offset=(local-glint)/pixel;
    float diamond=exp(-1.45*(abs(offset.x)+abs(offset.y))),rays=exp(-abs(offset.x)*4.-abs(offset.y)*.7)+exp(-abs(offset.y)*4.-abs(offset.x)*.7);
    float glintAlpha=step(.84,hash1(glintHash^2u))*step(glintField,0.)*pulse*min(.95,diamond*.65+rays*.32)*step(clipLeft,local.x)*(1.-step(clipRight,local.x));
    color=color*(1.-glintAlpha)+mix(pigment,vec3(1.),.45)*glintAlpha;
    alpha+=glintAlpha*(1.-alpha);
    return vec4(color,alpha);
}
`,ye=`in vec2 sheetCoord;
flat in vec4 glyphPose;
flat in vec2 glyphScale;
flat in int row;
flat in vec2 sliceBounds;
flat in vec3 gathering;
in float opacity;
void mainImage(out vec4 fragColor,in vec2 fragCoord){
    // Recover the glyph's own em coordinates from the plane position so the ink
    // atlas is sampled per fragment and stays crisp under any camera angle.
    vec2 plane=glyph3D!=0?layoutPoint(sheetCoord):sheetCoord;
    float mid=.5*(sliceBounds.x+sliceBounds.y);
    vec2 local=(plane-glyphPose.xy)/glyphPose.z;
    float c=cos(glyphPose.w),s=sin(glyphPose.w);
    vec2 raw=vec2(c*local.x+s*local.y,-s*local.x+c*local.y)/max(vec2(.0001),glyphScale);
    vec2 inkCoord=vec2(mid,.28)+raw;
    float pixel=max(length(dFdx(inkCoord)),length(dFdy(inkCoord)));
    float release=clamp((iTime-wordTimes[row].y)/RELEASE,0.,1.);
    vec4 ink=paintInk(row,inkCoord,release,pixel,sliceBounds.x,sliceBounds.y,gathering);
    fragColor=ink*opacity;
}
`,xe=`#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec4 sliceInfo; // atlas row, glyph slice left/right edges, opacity
layout(location=1) in vec4 poseA;     // letterPose x, y, rotation, scaleX
layout(location=2) in vec4 poseB;     // scaleY, progress, route, seed
uniform vec3 iResolution;
uniform vec4 words[24];
uniform int glyph3D;
uniform mat3 glyphBasis;
uniform vec3 glyphEye;
uniform mat3 basis;
uniform vec3 EYE;
const float CAM_ZOOM=2.41421342;
const float SHEET_Y=.04;
// 3D mode: position on the pigment sheet (affine on the plane, so it interpolates
// perspective-correctly). 2D mode: the original layout coordinate.
out vec2 sheetCoord;
// Layout-space glyph centre, height and rotation, flat per slice, so the fragment
// can recover the glyph's own em coordinates exactly under any camera angle.
flat out vec4 glyphPose;
flat out vec2 glyphScale;
flat out int row;
flat out vec2 sliceBounds;
flat out vec3 gathering;
out float opacity;
void main(){
    row=int(sliceInfo.x);
    vec4 word=words[row];
    float mid=.5*(sliceInfo.y+sliceInfo.z);
    vec2 corner=vec2(gl_VertexID&1,gl_VertexID>>1);
    // Pad each slice so its light spill and soft shadow have room to finish;
    // the fragment shader keeps the solid ink inside sliceInfo.yz.
    float pad=min(.5,.46+.04*max(.08,sliceInfo.z-sliceInfo.y));
    vec2 inkCoord=vec2(mix(sliceInfo.y-pad,sliceInfo.z+pad,corner.x),mix(-.78,1.50,corner.y));
    sliceBounds=sliceInfo.yz;
    gathering=poseB.yzw;
    opacity=sliceInfo.w;
    vec2 local=(inkCoord-vec2(mid,.28))*vec2(poseA.w,poseB.x);
    float c=cos(poseA.z),s=sin(poseA.z);
    vec2 center=word.xy+word.z*(vec2(mid,.28)+poseA.xy);
    vec2 layoutPos=center+word.z*mat2(c,s,-s,c)*local;
    glyphPose=vec4(center,word.z,poseA.z);
    glyphScale=vec2(poseA.w,poseB.x);
    if(glyph3D!=0){
        // Layout coordinate -> pigment sheet through the fixed reference camera.
        vec3 ray=glyphBasis[2]*CAM_ZOOM+glyphBasis[0]*layoutPos.x+glyphBasis[1]*layoutPos.y;
        float along=(SHEET_Y-glyphEye.y)/ray.y;
        vec2 q=glyphEye.xz+along*ray.xz;
        sheetCoord=q;
        // Sheet point -> clip space through the live camera with real perspective.
        vec3 v=vec3(q.x,SHEET_Y,q.y)-EYE;
        gl_Position=vec4(dot(v,basis[0])*(iResolution.y/iResolution.x),dot(v,basis[1]),0.,dot(v,basis[2])/CAM_ZOOM);
    }else{
        sheetCoord=layoutPos;
        gl_Position=vec4(layoutPos*vec2(iResolution.y/iResolution.x,1.),0.,1.);
    }
}
`,q=`// The grain and its destination on the distance field use the same local
// clock. This stays attached to the letter during camera and phrase motion.
float sandRank(vec2 pos, float route, float seed) {
    float wave=.07*sin(12.*pos.x+5.*pos.y+seed*TAU)+.038*sin(26.*pos.y+9.*pos.x);
    float order=pos.y+.5;
    if(route>2.5) order=.9-abs(pos.x)*1.63+.16*sin(pos.y*7.+seed*TAU);
    else if(route>1.5) order=length(pos)*1.75+.07*sin(atan(pos.y,pos.x)*3.+seed*TAU);
    return .38+.43*clamp(order+wave,0.,1.);
}
vec3 pearl(vec3 pigment, float gold) {
    return mix(mix(vec3(1.,.858,.67),pigment,.51),vec3(1.,.624,.195),gold);
}
`,we=`layout(location=0) in vec4 sliceInfo;
layout(location=1) in vec4 poseA;
layout(location=2) in vec4 poseB;
uniform vec4 sandStyle; // finish, luster, foil, motion
out vec4 radiance;
out vec4 trail;

void main() {
    gl_Position=vec4(2.,2.,2.,1.);
    gl_PointSize=1.;
    radiance=vec4(0.);
    trail=vec4(1.,0.,0.,0.);
    float phase=poseB.y,route=poseB.z,seed=poseB.w;
    if(route<.5 || phase>=1.)return;
    int row=int(sliceInfo.x);
    vec4 word=words[row];
    float mid=.5*(sliceInfo.y+sliceInfo.z);
    uint id=hashU(uint(gl_VertexID)+uint(seed*59000.)*997u);
    vec2 rnd=vec2(hash1(id),hash1(id^921u));
    float a=hash1(id^32u),b=hash1(id^19u),k=hash1(id^547u);
    vec2 target=vec2(mix(sliceInfo.y,sliceInfo.z,rnd.x),rnd.y*1.11-.26);
    float sdf=wordInk(iChannel1,row,target)-.5;
    if(sdf>.006)return;
    vec2 offset=target-vec2(mid,.28);
    float hit=sandRank(offset,route,seed)+.105*(a-.5);
    float travel=phase-hit;
    if(travel>.16)return;
    float u=1.-smoothstep(-.57,.04,travel);
    float turn=seed*TAU;
    float spin=turn+TAU*b;
    float direction=b>.5?1.:-1.;
    vec2 drift,tangent;
    if(route<1.5) {
        // Rising eddies with a thin lateral crest.
        float crest=turn+4.7*u+target.x*4.;
        drift=vec2(.47*sin(crest)+.31*(b-.5),-1.56+.72*k+.2*sin(turn+offset.x*7.));
        tangent=drift+vec2(u*2.21*cos(crest),0.);
    } else if(route<2.5) {
        float angle=turn+atan(offset.y,offset.x)+u*3.6+.64*(a-.5);
        drift=vec2(cos(angle),sin(angle))*(.65+.62*k);
        tangent=drift+3.6*u*vec2(-drift.y,drift.x);
    } else {
        float lane=seed*4.+u*5.7;
        drift=vec2(direction*(1.09+.72*k),.62*sin(lane)*direction+.19*(k-.5));
        tangent=drift+vec2(0.,u*3.53*cos(lane)*direction);
    }
    vec2 curl=vec2(cos(spin+4.*u),sin(spin+4.*u));
    vec2 path=(drift+.135*curl)*u*sandStyle.w;
    vec2 local=(offset+path)*vec2(poseA.w,poseB.x);
    float c=cos(poseA.z),s=sin(poseA.z);
    vec2 layoutPos=word.xy+word.z*(vec2(mid,.28)+poseA.xy+mat2(c,s,-s,c)*local);
    if(glyph3D!=0) {
        vec3 ray=glyphBasis[2]*CAM_ZOOM+glyphBasis[0]*layoutPos.x+glyphBasis[1]*layoutPos.y;
        float along=(SHEET_Y-glyphEye.y)/ray.y;
        vec3 p=glyphEye+along*ray;
        p.y+=.21*word.z*(.38+k)*sin(PI*u)*sandStyle.w;
        vec3 v=p-EYE;
        gl_Position=vec4(dot(v,basis[0])*iResolution.y/iResolution.x,dot(v,basis[1]),0.,dot(v,basis[2])/CAM_ZOOM);
    } else gl_Position=vec4(layoutPos*vec2(iResolution.y/iResolution.x,1.),0.,1.);
    float glow=smoothstep(.0,.18,phase)*(1.-smoothstep(-.035,.135,travel));
    glow*=.55+.45*smoothstep(-.59,-.25,travel);
    float flare=pow(.5+.5*cos(phase*14.+turn+TAU*k),9.);
    float star=step(.957,a)*flare;
    vec3 pigment=wordColor(row);
    vec3 hue=pearl(pigment/max(.001,max(pigment.r,max(pigment.g,pigment.b))),step(1.5,sandStyle.x));
    vec3 fire=mix(hue,vec3(1.,.98,.89),.17+.71*flare);
    float speed=smoothstep(.01,.48,u)*sandStyle.w;
    radiance=vec4(fire,glow*(.33+.46*b+.48*flare)*sliceInfo.w);
    trail=vec4(normalize(tangent+.001),star,speed);
    float size=(.021+.042*k*k+.026*flare+.23*star+.061*speed)*word.z*.5*iResolution.y;
    gl_PointSize=clamp(size,2.,44.);
}
`,Ee=`in vec4 radiance;
in vec4 trail;
void mainImage(out vec4 fragColor,in vec2 fragCoord) {
    vec2 v=gl_PointCoord*2.-1.;
    vec2 p=vec2(dot(v,vec2(trail.x,-trail.y)),dot(v,trail.yx));
    float r=length(p);
    float core=exp(-dot(p*p,vec2(6.,14.+55.*trail.w))*(1.+trail.z*6.));
    float rays=exp(-42.*min(abs(v.x),abs(v.y))-3.4*r);
    float light=core+.15*exp(-6.*r*r)+rays*trail.z;
    fragColor=vec4(radiance.rgb*radiance.a*light,0.);
}
`,ne=`#version 300 es
void main(){gl_Position=vec4(float((gl_VertexID&1)<<2)-1.,float((gl_VertexID&2)<<1)-1.,0.,1.);}`,te=`#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D iChannel0,iChannel1,iChannel2;
uniform vec3 iResolution;
uniform float iTime,iTimeDelta;
uniform int iFrame;
`,be=`
void main(){mainImage(resultColor,gl_FragCoord.xy);}`;function Re(t,r,n=ne){const d=t.createProgram();for(const[c,u]of[[t.VERTEX_SHADER,n],[t.FRAGMENT_SHADER,te+`layout(location=0) out vec4 resultColor;
`+ee+`
`+r+be]]){const f=t.createShader(c);t.shaderSource(f,u),t.compileShader(f),t.attachShader(d,f),t.deleteShader(f)}return t.linkProgram(d),d}function Te(t,r){if(!t.getProgramParameter(r,t.LINK_STATUS)){const c=t.getAttachedShaders(r)?.map(u=>t.getShaderInfoLog(u)).join(`
`)||t.getProgramInfoLog(r);throw t.deleteProgram(r),Error("Diamond Dust: "+c)}const d=Object.fromEntries(["iChannel0","iChannel1","iChannel2","iResolution","sheetSize","iTime","iTimeDelta","frameCost","iFrame","lyricDelta","wordCount","words","wordTimes","vortices","vortexCount","basis","EYE","prevBasis","prevEye","FLOW_SPEED","COLOR_FADE","RELEASE","swirlAmount","flowMode","WORD_COLORS","WELL_INK","SPARKLE","FRESH_SHINE","FOCUS","APERTURE","flakeSize","WORD_SHADOW","bevel","letterTint","sandStyle","flyingMask","bloomAmount","filmGrain","grainMap","brightness","sceneTint","glyph3D","glyphBasis","glyphEye"].map(c=>[c,t.getUniformLocation(r,c)]));t.useProgram(r);for(let c=0;c<3;c++)t.uniform1i(d["iChannel"+c],c);return d.grainMap&&t.uniform1i(d.grainMap,3),{p:r,u:d}}const Ce=7,H=8;async function Ae(t,r){const n=(r?`#define READ_GRID
`:"")+J+`
`+he,d=[ve,n,ue,me,q+Q+pe,q+Q+ye,Ee,ge];r&&d.push(`#define WRITE_GRID
`+J);const c=d.map((f,p)=>Re(t,f,p===6?te+ee+q+we:p===5?xe:ne)),u=t.getExtension("KHR_parallel_shader_compile");if(u)for(;c.some(f=>!t.getProgramParameter(f,u.COMPLETION_STATUS_KHR));){if(t.isContextLost())throw Error("流麻闪粉 WebGL 上下文已丢失");await new Promise(f=>setTimeout(f,4))}return c.map(f=>Te(t,f))}function $(t,r=!1){const n=t.createTexture();return t.bindTexture(t.TEXTURE_2D,n),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_WRAP_S,t.CLAMP_TO_EDGE),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_WRAP_T,t.CLAMP_TO_EDGE),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_MIN_FILTER,r?t.LINEAR_MIPMAP_LINEAR:t.LINEAR),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_MAG_FILTER,t.LINEAR),n}async function ke(t){const r=t.getContext("webgl2",{alpha:!1,antialias:!1,depth:!1,stencil:!1,powerPreference:"high-performance"});if(!r||!(r.getExtension("EXT_color_buffer_float")||r.getExtension("EXT_color_buffer_half_float")))throw Error("流麻闪粉需要 WebGL2 浮点渲染");const n=r,d=!!n.getExtension("EXT_color_buffer_float"),c=await Ae(n,d);if(n.isContextLost())throw Error("流麻闪粉 WebGL 上下文已丢失");const u=n.createVertexArray(),f=n.createBuffer();n.bindVertexArray(u),n.bindBuffer(n.ARRAY_BUFFER,f);for(let i=0;i<3;i++)n.enableVertexAttribArray(i),n.vertexAttribPointer(i,4,n.FLOAT,!1,48,i*16),n.vertexAttribDivisor(i,1);n.bindVertexArray(null);const p=$(n);n.texStorage2D(n.TEXTURE_2D,1,n.R8,1280,256*24);let R=0,B=-1,_=0,k=0;function x(i=0,E=_,l=k,b="layer"){const S=n.createFramebuffer();n.bindFramebuffer(n.FRAMEBUFFER,S);function v(D){const a=$(n,i>0);return i&&n.texParameteri(n.TEXTURE_2D,n.TEXTURE_MAX_LEVEL,i),b==="flow"?(n.texParameteri(n.TEXTURE_2D,n.TEXTURE_MIN_FILTER,n.NEAREST),n.texParameteri(n.TEXTURE_2D,n.TEXTURE_MAG_FILTER,n.NEAREST),n.texStorage2D(n.TEXTURE_2D,1,D?n.RG32F:n.RGBA32F,E,l)):b==="grain"?n.texStorage2D(n.TEXTURE_2D,1,n.RGB10_A2,E,l):n.texImage2D(n.TEXTURE_2D,0,n.RGBA16F,E,l,0,n.RGBA,n.HALF_FLOAT,null),n.framebufferTexture2D(n.FRAMEBUFFER,n.COLOR_ATTACHMENT0+D,n.TEXTURE_2D,a,0),a}const F=v(0),O=b==="flow"?v(1):null;if(O&&n.drawBuffers([n.COLOR_ATTACHMENT0,n.COLOR_ATTACHMENT1]),n.checkFramebufferStatus(n.FRAMEBUFFER)!==n.FRAMEBUFFER_COMPLETE)throw Error("浮点帧缓冲不可用");return{tex:F,fbo:S,maxLod:i,width:E,height:l,distant:O}}let y=[],m,w,N=!1;function T(i){i&&(n.deleteTexture(i.tex),n.deleteTexture(i.distant),n.deleteFramebuffer(i.fbo))}let z;function oe(i,E,l,b,S,v,F,O,D=E){const a=S,G=Math.min(1,Math.sqrt([52e4,104e4,207e4][a.quality]/(t.width*t.height))),Y=Math.max(2,2*Math.round(t.width*G/2)),X=Math.max(2,2*Math.round(t.height*G/2));(Y!==_||X!==k)&&(y.forEach(T),_=Y,k=X,y=[x(),x(),x(1),x(),x(5)],b=!0),b&&(R=0);const P=!z||b?v:z;z=v;const ae=[...v.right,...v.up,...v.forward],ie=O||a.cameraMode===1?1:0,I=O??(a.cameraMode===1?de(a):v),re=[...I.right,...I.up,...I.forward],le=R===0?0:Math.max(0,i-B);if(B=i,l.uploads.length){n.bindTexture(n.TEXTURE_2D,p);for(const{row:s,width:h,data:A}of l.uploads)n.texSubImage2D(n.TEXTURE_2D,0,0,s*256,h,256,n.RED,n.UNSIGNED_BYTE,A)}const C=y[R%2],se=y[1-R%2],U=y[2],V=y[3],L=y[4];function g(s,h,A){const e=n,{p:ce,u:o}=c[s];e.bindFramebuffer(e.FRAMEBUFFER,h?.fbo??null);const j=h?h.width:t.width,K=h?h.height:t.height;if(e.viewport(0,0,j,K),e.useProgram(ce),e.uniform3f(o.iResolution,j,K,1),e.uniform1f(o.iTime,i),e.uniform1f(o.iTimeDelta,E),e.uniform1i(o.iFrame,R),e.uniformMatrix3fv(o.basis,!1,ae),e.uniform3fv(o.EYE,v.eye),o.glyph3D&&e.uniform1i(o.glyph3D,ie),o.glyphBasis&&e.uniformMatrix3fv(o.glyphBasis,!1,re),o.glyphEye&&e.uniform3fv(o.glyphEye,I.eye),s===H&&e.uniform2f(o.sheetSize,_,k),(s===0||s===1||s===H)&&(e.uniform1f(o.FLOW_SPEED,a.speed*.01),e.uniform1f(o.swirlAmount,a.swirl*.01),e.uniform1i(o.flowMode,a.flow)),s===0&&(e.uniform1f(o.frameCost,D),e.uniformMatrix3fv(o.prevBasis,!1,[...P.right,...P.up,...P.forward]),e.uniform3fv(o.prevEye,P.eye),e.uniform1f(o.WELL_INK,a.ink*.01),e.uniform1f(o.COLOR_FADE,a.persistence)),s===1&&(e.uniform1f(o.flakeSize,a.flakes*.01),e.uniform1f(o.SPARKLE,a.sparkle*.01),e.uniform1f(o.FRESH_SHINE,a.fresh*.01),e.uniform1f(o.FOCUS,1+v.distance*(1.2+a.focus*.006)),e.uniform1f(o.APERTURE,59e-5*a.aperture*v.distance/2.129)),s>=4&&s<=6&&(e.uniform4f(o.sandStyle,a.finish,a.luster*.01,a.foil*.01,a.motion*.01),e.uniform1f(o.WORD_SHADOW,a.shadow*.01),e.uniform1f(o.bevel,a.bevel*.25),e.uniform1f(o.letterTint,a.tint*.01),e.uniform1i(o.flyingMask,l.flights.mask),e.uniform1f(o.bloomAmount,a.bloom*.01),e.uniform1f(o.filmGrain,a.grain*.01),e.uniform1f(o.brightness,a.light*.01),e.uniform1f(o.sceneTint,F.tint)),o.lyricDelta&&e.uniform1f(o.lyricDelta,le),o.vortices&&(e.uniform1i(o.vortexCount,l.vortexCount),l.vortexCount&&e.uniform4fv(o.vortices,l.vortices,0,l.vortexCount*4)),(o.wordCount||s===5||s===6)&&(e.uniform1i(o.wordCount,l.count),e.uniform1f(o.RELEASE,a.dissolve*.001),e.uniform3fv(o.WORD_COLORS,F.rgb),e.uniform4fv(o.words,l.words),e.uniform4fv(o.wordTimes,l.times)),A.forEach((W,M)=>{e.activeTexture(e.TEXTURE0+M),e.bindTexture(e.TEXTURE_2D,W)}),s===5||s===6){const{values:W,count:M}=l.flights;if(e.bindVertexArray(u),e.bindBuffer(e.ARRAY_BUFFER,f),e.enable(e.BLEND),s===6){const{grains:fe,gathering:Z}=l.flights;e.bufferData(e.ARRAY_BUFFER,fe,e.STREAM_DRAW,0,Z*12),e.blendFunc(e.ONE,e.ONE),e.drawArraysInstanced(e.POINTS,0,Math.round([11,23,32][a.quality]*a.grains),Z)}else e.bufferData(e.ARRAY_BUFFER,W,e.STREAM_DRAW,0,M*12),e.blendFunc(e.ONE,e.ONE_MINUS_SRC_ALPHA),e.drawArraysInstanced(e.TRIANGLE_STRIP,0,4,M);e.disable(e.BLEND),e.bindVertexArray(null)}else e.drawArrays(e.TRIANGLES,0,3);h?.maxLod&&(e.bindTexture(e.TEXTURE_2D,h.tex),e.generateMipmap(e.TEXTURE_2D))}if(a.grain&&(w?.width!==t.width||w.height!==t.height)&&(T(w),w=x(0,t.width,t.height,"grain"),g(Ce,w,[])),d){N=!!a.swirl||-v.forward[1]<(N?.76:.68);const s=N?2:5,h=Math.ceil(_/s)+3,A=Math.ceil(k/s)+3;(m?.width!==h||m.height!==A)&&(T(m),m=x(0,h,A,"flow"))}g(0,C,[se.tex,p]),m&&g(H,m,[]),g(1,U,m?[C.tex,m.tex,m.distant]:[C.tex]),g(2,V,[U.tex,C.tex]),g(3,L,[V.tex,U.tex,C.tex]),g(4,null,[L.tex,p,C.tex,w?.tex??L.tex]),l.flights.count&&g(5,null,[L.tex,p]),l.flights.gathering&&a.grains>0&&g(6,null,[L.tex,p]),R++}return{draw:oe,dispose(){y.forEach(T),T(m),T(w),n.deleteBuffer(f),n.deleteVertexArray(u),n.deleteTexture(p);for(const{p:i}of c)n.deleteProgram(i)}}}export{ke as createRenderer};
