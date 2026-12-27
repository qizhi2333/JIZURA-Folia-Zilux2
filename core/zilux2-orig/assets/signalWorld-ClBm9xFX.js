import{t as Ho,m as aa}from"./BufferGeometryUtils-Bz93nrn2.js";import{e as xt,z as ei,B as pn,F as mn,S as ct,U as vn,H as ra,J as Gs,K as ti,N as ut,d as we,q as Q,X as yt,r as Ke,Y as xn,Z as ln,_ as si,$ as Vs,V as H,I as ni,Q as Jn,a0 as oi,O as eo,a1 as ii,a2 as la,a as cn,a3 as ca,l as ai,a4 as fa,a5 as ua,a6 as ha,L as yn,a7 as ri,j as bn,m as da,a8 as pa,a9 as li,aa as Hn,ab as ma,ac as to,D as ci,p as ft,ad as va,ae as xa,af as ya,ag as ba,ah as Ta,P as fi,G as fn,g as ui,M as hi,ai as Sa,aj as wa,ak as Ma,al as ga,am as di,an as _a,ao as jo,ap as Wo,aq as Xo,ar as Ko,as as Yn,at as Ra,au as Pa,av as Ca,aw as Aa,c as Ea,b as La,k as un,ax as hn,ay as ka,az as Da,A as qn,aA as Ia,aB as Na,aC as Ua,aD as Fa,aE as Oa,aF as pi,aG as Ba,aH as za,aI as Ga,y as Ts,W as Va,aJ as Ha,f as ja,aK as Wa,aL as Xa,aM as Ka,aN as Ya,aO as qa,aP as Qa,n as $a,aQ as Za,t as Ja,C as an,aR as er,u as tr,aS as sr,aT as nr}from"./three.module-BzcV9EPL.js";class Ms{constructor(){this.isPass=!0,this.enabled=!0,this.needsSwap=!0,this.clear=!1,this.renderToScreen=!1}setSize(){}render(){console.error("THREE.Pass: .render() must be implemented in derived pass.")}dispose(){}}const or=new ei(-1,1,1,-1,0,1);class ir extends pn{constructor(){super(),this.setAttribute("position",new mn([-1,3,0,-1,-1,0,3,-1,0],3)),this.setAttribute("uv",new mn([0,2,0,0,2,0],2))}}const ar=new ir;class so{constructor(t){this._mesh=new xt(ar,t)}dispose(){this._mesh.geometry.dispose()}render(t){t.render(this._mesh,or)}get material(){return this._mesh.material}set material(t){this._mesh.material=t}}class Qn extends Ms{constructor(t,s="tDiffuse"){super(),this.textureID=s,this.uniforms=null,this.material=null,t instanceof ct?(this.uniforms=t.uniforms,this.material=t):t&&(this.uniforms=vn.clone(t.uniforms),this.material=new ct({name:t.name!==void 0?t.name:"unspecified",defines:Object.assign({},t.defines),uniforms:this.uniforms,vertexShader:t.vertexShader,fragmentShader:t.fragmentShader})),this._fsQuad=new so(this.material)}render(t,s,i){this.uniforms[this.textureID]&&(this.uniforms[this.textureID].value=i.texture),this._fsQuad.material=this.material,this.renderToScreen?(t.setRenderTarget(null),this._fsQuad.render(t)):(t.setRenderTarget(s),this.clear&&t.clear(t.autoClearColor,t.autoClearDepth,t.autoClearStencil),this._fsQuad.render(t))}dispose(){this.material.dispose(),this._fsQuad.dispose()}}class rr extends ra{constructor(t){super(t),this.dracoLoader=null,this.ktx2Loader=null,this.meshoptDecoder=null,this.pluginCallbacks=[],this.register(function(s){return new hr(s)}),this.register(function(s){return new dr(s)}),this.register(function(s){return new wr(s)}),this.register(function(s){return new Mr(s)}),this.register(function(s){return new gr(s)}),this.register(function(s){return new mr(s)}),this.register(function(s){return new vr(s)}),this.register(function(s){return new xr(s)}),this.register(function(s){return new yr(s)}),this.register(function(s){return new ur(s)}),this.register(function(s){return new br(s)}),this.register(function(s){return new pr(s)}),this.register(function(s){return new Sr(s)}),this.register(function(s){return new Tr(s)}),this.register(function(s){return new cr(s)}),this.register(function(s){return new _r(s)}),this.register(function(s){return new Rr(s)})}load(t,s,i,n){const o=this;let a;if(this.resourcePath!=="")a=this.resourcePath;else if(this.path!==""){const u=Gs.extractUrlBase(t);a=Gs.resolveURL(u,this.path)}else a=Gs.extractUrlBase(t);this.manager.itemStart(t);const c=function(u){n?n(u):console.error(u),o.manager.itemError(t),o.manager.itemEnd(t)},r=new ti(this.manager);r.setPath(this.path),r.setResponseType("arraybuffer"),r.setRequestHeader(this.requestHeader),r.setWithCredentials(this.withCredentials),r.load(t,function(u){try{o.parse(u,a,function(h){s(h),o.manager.itemEnd(t)},c)}catch(h){c(h)}},i,c)}setDRACOLoader(t){return this.dracoLoader=t,this}setKTX2Loader(t){return this.ktx2Loader=t,this}setMeshoptDecoder(t){return this.meshoptDecoder=t,this}register(t){return this.pluginCallbacks.indexOf(t)===-1&&this.pluginCallbacks.push(t),this}unregister(t){return this.pluginCallbacks.indexOf(t)!==-1&&this.pluginCallbacks.splice(this.pluginCallbacks.indexOf(t),1),this}parse(t,s,i,n){let o;const a={},c={},r=new TextDecoder;if(typeof t=="string")o=JSON.parse(t);else if(t instanceof ArrayBuffer)if(r.decode(new Uint8Array(t,0,4))===mi){try{a[$.KHR_BINARY_GLTF]=new Pr(t)}catch(v){n&&n(v);return}o=JSON.parse(a[$.KHR_BINARY_GLTF].content)}else o=JSON.parse(r.decode(t));else o=t;if(o.asset===void 0||o.asset.version[0]<2){n&&n(new Error("THREE.GLTFLoader: Unsupported asset. glTF versions >=2.0 are supported."));return}const u=new zr(o,{path:s||this.resourcePath||"",crossOrigin:this.crossOrigin,requestHeader:this.requestHeader,manager:this.manager,ktx2Loader:this.ktx2Loader,meshoptDecoder:this.meshoptDecoder});u.fileLoader.setRequestHeader(this.requestHeader);for(let h=0;h<this.pluginCallbacks.length;h++){const v=this.pluginCallbacks[h](u);v.name||console.error("THREE.GLTFLoader: Invalid plugin found: missing name"),c[v.name]=v,a[v.name]=!0}if(o.extensionsUsed)for(let h=0;h<o.extensionsUsed.length;++h){const v=o.extensionsUsed[h],b=o.extensionsRequired||[];switch(v){case $.KHR_MATERIALS_UNLIT:a[v]=new fr;break;case $.KHR_DRACO_MESH_COMPRESSION:a[v]=new Cr(o,this.dracoLoader);break;case $.KHR_TEXTURE_TRANSFORM:a[v]=new Ar;break;case $.KHR_MESH_QUANTIZATION:a[v]=new Er;break;default:b.indexOf(v)>=0&&c[v]===void 0&&console.warn('THREE.GLTFLoader: Unknown extension "'+v+'".')}}u.setExtensions(a),u.setPlugins(c),u.parse(i,n)}parseAsync(t,s){const i=this;return new Promise(function(n,o){i.parse(t,s,n,o)})}}function lr(){let x={};return{get:function(t){return x[t]},add:function(t,s){x[t]=s},remove:function(t){delete x[t]},removeAll:function(){x={}}}}const $={KHR_BINARY_GLTF:"KHR_binary_glTF",KHR_DRACO_MESH_COMPRESSION:"KHR_draco_mesh_compression",KHR_LIGHTS_PUNCTUAL:"KHR_lights_punctual",KHR_MATERIALS_CLEARCOAT:"KHR_materials_clearcoat",KHR_MATERIALS_DISPERSION:"KHR_materials_dispersion",KHR_MATERIALS_IOR:"KHR_materials_ior",KHR_MATERIALS_SHEEN:"KHR_materials_sheen",KHR_MATERIALS_SPECULAR:"KHR_materials_specular",KHR_MATERIALS_TRANSMISSION:"KHR_materials_transmission",KHR_MATERIALS_IRIDESCENCE:"KHR_materials_iridescence",KHR_MATERIALS_ANISOTROPY:"KHR_materials_anisotropy",KHR_MATERIALS_UNLIT:"KHR_materials_unlit",KHR_MATERIALS_VOLUME:"KHR_materials_volume",KHR_TEXTURE_BASISU:"KHR_texture_basisu",KHR_TEXTURE_TRANSFORM:"KHR_texture_transform",KHR_MESH_QUANTIZATION:"KHR_mesh_quantization",KHR_MATERIALS_EMISSIVE_STRENGTH:"KHR_materials_emissive_strength",EXT_MATERIALS_BUMP:"EXT_materials_bump",EXT_TEXTURE_WEBP:"EXT_texture_webp",EXT_TEXTURE_AVIF:"EXT_texture_avif",EXT_MESHOPT_COMPRESSION:"EXT_meshopt_compression",EXT_MESH_GPU_INSTANCING:"EXT_mesh_gpu_instancing"};class cr{constructor(t){this.parser=t,this.name=$.KHR_LIGHTS_PUNCTUAL,this.cache={refs:{},uses:{}}}_markDefs(){const t=this.parser,s=this.parser.json.nodes||[];for(let i=0,n=s.length;i<n;i++){const o=s[i];o.extensions&&o.extensions[this.name]&&o.extensions[this.name].light!==void 0&&t._addNodeRef(this.cache,o.extensions[this.name].light)}}_loadLight(t){const s=this.parser,i="light:"+t;let n=s.cache.get(i);if(n)return n;const o=s.json,r=((o.extensions&&o.extensions[this.name]||{}).lights||[])[t];let u;const h=new Q(16777215);r.color!==void 0&&h.setRGB(r.color[0],r.color[1],r.color[2],yt);const v=r.range!==void 0?r.range:0;switch(r.type){case"directional":u=new si(h),u.target.position.set(0,0,-1),u.add(u.target);break;case"point":u=new ln(h),u.distance=v;break;case"spot":u=new xn(h),u.distance=v,r.spot=r.spot||{},r.spot.innerConeAngle=r.spot.innerConeAngle!==void 0?r.spot.innerConeAngle:0,r.spot.outerConeAngle=r.spot.outerConeAngle!==void 0?r.spot.outerConeAngle:Math.PI/4,u.angle=r.spot.outerConeAngle,u.penumbra=1-r.spot.innerConeAngle/r.spot.outerConeAngle,u.target.position.set(0,0,-1),u.add(u.target);break;default:throw new Error("THREE.GLTFLoader: Unexpected light type: "+r.type)}return u.position.set(0,0,0),lt(u,r),r.intensity!==void 0&&(u.intensity=r.intensity),u.name=s.createUniqueName(r.name||"light_"+t),n=Promise.resolve(u),s.cache.add(i,n),n}getDependency(t,s){if(t==="light")return this._loadLight(s)}createNodeAttachment(t){const s=this,i=this.parser,o=i.json.nodes[t],c=(o.extensions&&o.extensions[this.name]||{}).light;return c===void 0?null:this._loadLight(c).then(function(r){return i._getNodeRef(s.cache,c,r)})}}class fr{constructor(){this.name=$.KHR_MATERIALS_UNLIT}getMaterialType(){return ft}extendParams(t,s,i){const n=[];t.color=new Q(1,1,1),t.opacity=1;const o=s.pbrMetallicRoughness;if(o){if(Array.isArray(o.baseColorFactor)){const a=o.baseColorFactor;t.color.setRGB(a[0],a[1],a[2],yt),t.opacity=a[3]}o.baseColorTexture!==void 0&&n.push(i.assignTexture(t,"map",o.baseColorTexture,Ke))}return Promise.all(n)}}class ur{constructor(t){this.parser=t,this.name=$.KHR_MATERIALS_EMISSIVE_STRENGTH}extendMaterialParams(t,s){const n=this.parser.json.materials[t];if(!n.extensions||!n.extensions[this.name])return Promise.resolve();const o=n.extensions[this.name].emissiveStrength;return o!==void 0&&(s.emissiveIntensity=o),Promise.resolve()}}class hr{constructor(t){this.parser=t,this.name=$.KHR_MATERIALS_CLEARCOAT}getMaterialType(t){const i=this.parser.json.materials[t];return!i.extensions||!i.extensions[this.name]?null:ut}extendMaterialParams(t,s){const i=this.parser,n=i.json.materials[t];if(!n.extensions||!n.extensions[this.name])return Promise.resolve();const o=[],a=n.extensions[this.name];if(a.clearcoatFactor!==void 0&&(s.clearcoat=a.clearcoatFactor),a.clearcoatTexture!==void 0&&o.push(i.assignTexture(s,"clearcoatMap",a.clearcoatTexture)),a.clearcoatRoughnessFactor!==void 0&&(s.clearcoatRoughness=a.clearcoatRoughnessFactor),a.clearcoatRoughnessTexture!==void 0&&o.push(i.assignTexture(s,"clearcoatRoughnessMap",a.clearcoatRoughnessTexture)),a.clearcoatNormalTexture!==void 0&&(o.push(i.assignTexture(s,"clearcoatNormalMap",a.clearcoatNormalTexture)),a.clearcoatNormalTexture.scale!==void 0)){const c=a.clearcoatNormalTexture.scale;s.clearcoatNormalScale=new we(c,c)}return Promise.all(o)}}class dr{constructor(t){this.parser=t,this.name=$.KHR_MATERIALS_DISPERSION}getMaterialType(t){const i=this.parser.json.materials[t];return!i.extensions||!i.extensions[this.name]?null:ut}extendMaterialParams(t,s){const n=this.parser.json.materials[t];if(!n.extensions||!n.extensions[this.name])return Promise.resolve();const o=n.extensions[this.name];return s.dispersion=o.dispersion!==void 0?o.dispersion:0,Promise.resolve()}}class pr{constructor(t){this.parser=t,this.name=$.KHR_MATERIALS_IRIDESCENCE}getMaterialType(t){const i=this.parser.json.materials[t];return!i.extensions||!i.extensions[this.name]?null:ut}extendMaterialParams(t,s){const i=this.parser,n=i.json.materials[t];if(!n.extensions||!n.extensions[this.name])return Promise.resolve();const o=[],a=n.extensions[this.name];return a.iridescenceFactor!==void 0&&(s.iridescence=a.iridescenceFactor),a.iridescenceTexture!==void 0&&o.push(i.assignTexture(s,"iridescenceMap",a.iridescenceTexture)),a.iridescenceIor!==void 0&&(s.iridescenceIOR=a.iridescenceIor),s.iridescenceThicknessRange===void 0&&(s.iridescenceThicknessRange=[100,400]),a.iridescenceThicknessMinimum!==void 0&&(s.iridescenceThicknessRange[0]=a.iridescenceThicknessMinimum),a.iridescenceThicknessMaximum!==void 0&&(s.iridescenceThicknessRange[1]=a.iridescenceThicknessMaximum),a.iridescenceThicknessTexture!==void 0&&o.push(i.assignTexture(s,"iridescenceThicknessMap",a.iridescenceThicknessTexture)),Promise.all(o)}}class mr{constructor(t){this.parser=t,this.name=$.KHR_MATERIALS_SHEEN}getMaterialType(t){const i=this.parser.json.materials[t];return!i.extensions||!i.extensions[this.name]?null:ut}extendMaterialParams(t,s){const i=this.parser,n=i.json.materials[t];if(!n.extensions||!n.extensions[this.name])return Promise.resolve();const o=[];s.sheenColor=new Q(0,0,0),s.sheenRoughness=0,s.sheen=1;const a=n.extensions[this.name];if(a.sheenColorFactor!==void 0){const c=a.sheenColorFactor;s.sheenColor.setRGB(c[0],c[1],c[2],yt)}return a.sheenRoughnessFactor!==void 0&&(s.sheenRoughness=a.sheenRoughnessFactor),a.sheenColorTexture!==void 0&&o.push(i.assignTexture(s,"sheenColorMap",a.sheenColorTexture,Ke)),a.sheenRoughnessTexture!==void 0&&o.push(i.assignTexture(s,"sheenRoughnessMap",a.sheenRoughnessTexture)),Promise.all(o)}}class vr{constructor(t){this.parser=t,this.name=$.KHR_MATERIALS_TRANSMISSION}getMaterialType(t){const i=this.parser.json.materials[t];return!i.extensions||!i.extensions[this.name]?null:ut}extendMaterialParams(t,s){const i=this.parser,n=i.json.materials[t];if(!n.extensions||!n.extensions[this.name])return Promise.resolve();const o=[],a=n.extensions[this.name];return a.transmissionFactor!==void 0&&(s.transmission=a.transmissionFactor),a.transmissionTexture!==void 0&&o.push(i.assignTexture(s,"transmissionMap",a.transmissionTexture)),Promise.all(o)}}class xr{constructor(t){this.parser=t,this.name=$.KHR_MATERIALS_VOLUME}getMaterialType(t){const i=this.parser.json.materials[t];return!i.extensions||!i.extensions[this.name]?null:ut}extendMaterialParams(t,s){const i=this.parser,n=i.json.materials[t];if(!n.extensions||!n.extensions[this.name])return Promise.resolve();const o=[],a=n.extensions[this.name];s.thickness=a.thicknessFactor!==void 0?a.thicknessFactor:0,a.thicknessTexture!==void 0&&o.push(i.assignTexture(s,"thicknessMap",a.thicknessTexture)),s.attenuationDistance=a.attenuationDistance||1/0;const c=a.attenuationColor||[1,1,1];return s.attenuationColor=new Q().setRGB(c[0],c[1],c[2],yt),Promise.all(o)}}class yr{constructor(t){this.parser=t,this.name=$.KHR_MATERIALS_IOR}getMaterialType(t){const i=this.parser.json.materials[t];return!i.extensions||!i.extensions[this.name]?null:ut}extendMaterialParams(t,s){const n=this.parser.json.materials[t];if(!n.extensions||!n.extensions[this.name])return Promise.resolve();const o=n.extensions[this.name];return s.ior=o.ior!==void 0?o.ior:1.5,Promise.resolve()}}class br{constructor(t){this.parser=t,this.name=$.KHR_MATERIALS_SPECULAR}getMaterialType(t){const i=this.parser.json.materials[t];return!i.extensions||!i.extensions[this.name]?null:ut}extendMaterialParams(t,s){const i=this.parser,n=i.json.materials[t];if(!n.extensions||!n.extensions[this.name])return Promise.resolve();const o=[],a=n.extensions[this.name];s.specularIntensity=a.specularFactor!==void 0?a.specularFactor:1,a.specularTexture!==void 0&&o.push(i.assignTexture(s,"specularIntensityMap",a.specularTexture));const c=a.specularColorFactor||[1,1,1];return s.specularColor=new Q().setRGB(c[0],c[1],c[2],yt),a.specularColorTexture!==void 0&&o.push(i.assignTexture(s,"specularColorMap",a.specularColorTexture,Ke)),Promise.all(o)}}class Tr{constructor(t){this.parser=t,this.name=$.EXT_MATERIALS_BUMP}getMaterialType(t){const i=this.parser.json.materials[t];return!i.extensions||!i.extensions[this.name]?null:ut}extendMaterialParams(t,s){const i=this.parser,n=i.json.materials[t];if(!n.extensions||!n.extensions[this.name])return Promise.resolve();const o=[],a=n.extensions[this.name];return s.bumpScale=a.bumpFactor!==void 0?a.bumpFactor:1,a.bumpTexture!==void 0&&o.push(i.assignTexture(s,"bumpMap",a.bumpTexture)),Promise.all(o)}}class Sr{constructor(t){this.parser=t,this.name=$.KHR_MATERIALS_ANISOTROPY}getMaterialType(t){const i=this.parser.json.materials[t];return!i.extensions||!i.extensions[this.name]?null:ut}extendMaterialParams(t,s){const i=this.parser,n=i.json.materials[t];if(!n.extensions||!n.extensions[this.name])return Promise.resolve();const o=[],a=n.extensions[this.name];return a.anisotropyStrength!==void 0&&(s.anisotropy=a.anisotropyStrength),a.anisotropyRotation!==void 0&&(s.anisotropyRotation=a.anisotropyRotation),a.anisotropyTexture!==void 0&&o.push(i.assignTexture(s,"anisotropyMap",a.anisotropyTexture)),Promise.all(o)}}class wr{constructor(t){this.parser=t,this.name=$.KHR_TEXTURE_BASISU}loadTexture(t){const s=this.parser,i=s.json,n=i.textures[t];if(!n.extensions||!n.extensions[this.name])return null;const o=n.extensions[this.name],a=s.options.ktx2Loader;if(!a){if(i.extensionsRequired&&i.extensionsRequired.indexOf(this.name)>=0)throw new Error("THREE.GLTFLoader: setKTX2Loader must be called before loading KTX2 textures");return null}return s.loadTextureImage(t,o.source,a)}}class Mr{constructor(t){this.parser=t,this.name=$.EXT_TEXTURE_WEBP}loadTexture(t){const s=this.name,i=this.parser,n=i.json,o=n.textures[t];if(!o.extensions||!o.extensions[s])return null;const a=o.extensions[s],c=n.images[a.source];let r=i.textureLoader;if(c.uri){const u=i.options.manager.getHandler(c.uri);u!==null&&(r=u)}return i.loadTextureImage(t,a.source,r)}}class gr{constructor(t){this.parser=t,this.name=$.EXT_TEXTURE_AVIF}loadTexture(t){const s=this.name,i=this.parser,n=i.json,o=n.textures[t];if(!o.extensions||!o.extensions[s])return null;const a=o.extensions[s],c=n.images[a.source];let r=i.textureLoader;if(c.uri){const u=i.options.manager.getHandler(c.uri);u!==null&&(r=u)}return i.loadTextureImage(t,a.source,r)}}class _r{constructor(t){this.name=$.EXT_MESHOPT_COMPRESSION,this.parser=t}loadBufferView(t){const s=this.parser.json,i=s.bufferViews[t];if(i.extensions&&i.extensions[this.name]){const n=i.extensions[this.name],o=this.parser.getDependency("buffer",n.buffer),a=this.parser.options.meshoptDecoder;if(!a||!a.supported){if(s.extensionsRequired&&s.extensionsRequired.indexOf(this.name)>=0)throw new Error("THREE.GLTFLoader: setMeshoptDecoder must be called before loading compressed files");return null}return o.then(function(c){const r=n.byteOffset||0,u=n.byteLength||0,h=n.count,v=n.byteStride,b=new Uint8Array(c,r,u);return a.decodeGltfBufferAsync?a.decodeGltfBufferAsync(h,v,b,n.mode,n.filter).then(function(g){return g.buffer}):a.ready.then(function(){const g=new ArrayBuffer(h*v);return a.decodeGltfBuffer(new Uint8Array(g),h,v,b,n.mode,n.filter),g})})}else return null}}class Rr{constructor(t){this.name=$.EXT_MESH_GPU_INSTANCING,this.parser=t}createNodeMesh(t){const s=this.parser.json,i=s.nodes[t];if(!i.extensions||!i.extensions[this.name]||i.mesh===void 0)return null;const n=s.meshes[i.mesh];for(const u of n.primitives)if(u.mode!==ze.TRIANGLES&&u.mode!==ze.TRIANGLE_STRIP&&u.mode!==ze.TRIANGLE_FAN&&u.mode!==void 0)return null;const a=i.extensions[this.name].attributes,c=[],r={};for(const u in a)c.push(this.parser.getDependency("accessor",a[u]).then(h=>(r[u]=h,r[u])));return c.length<1?null:(c.push(this.parser.createNodeMesh(t)),Promise.all(c).then(u=>{const h=u.pop(),v=h.isGroup?h.children:[h],b=u[0].count,g=[];for(const k of v){const O=new Vs,N=new H,F=new Jn,j=new H(1,1,1),B=new ni(k.geometry,k.material,b);for(let D=0;D<b;D++)r.TRANSLATION&&N.fromBufferAttribute(r.TRANSLATION,D),r.ROTATION&&F.fromBufferAttribute(r.ROTATION,D),r.SCALE&&j.fromBufferAttribute(r.SCALE,D),B.setMatrixAt(D,O.compose(N,F,j));for(const D in r)if(D==="_COLOR_0"){const te=r[D];B.instanceColor=new oi(te.array,te.itemSize,te.normalized)}else D!=="TRANSLATION"&&D!=="ROTATION"&&D!=="SCALE"&&k.geometry.setAttribute(D,r[D]);eo.prototype.copy.call(B,k),this.parser.assignFinalMaterial(B),g.push(B)}return h.isGroup?(h.clear(),h.add(...g),h):g[0]}))}}const mi="glTF",Bs=12,Yo={JSON:1313821514,BIN:5130562};class Pr{constructor(t){this.name=$.KHR_BINARY_GLTF,this.content=null,this.body=null;const s=new DataView(t,0,Bs),i=new TextDecoder;if(this.header={magic:i.decode(new Uint8Array(t.slice(0,4))),version:s.getUint32(4,!0),length:s.getUint32(8,!0)},this.header.magic!==mi)throw new Error("THREE.GLTFLoader: Unsupported glTF-Binary header.");if(this.header.version<2)throw new Error("THREE.GLTFLoader: Legacy binary file detected.");const n=this.header.length-Bs,o=new DataView(t,Bs);let a=0;for(;a<n;){const c=o.getUint32(a,!0);a+=4;const r=o.getUint32(a,!0);if(a+=4,r===Yo.JSON){const u=new Uint8Array(t,Bs+a,c);this.content=i.decode(u)}else if(r===Yo.BIN){const u=Bs+a;this.body=t.slice(u,u+c)}a+=c}if(this.content===null)throw new Error("THREE.GLTFLoader: JSON content not found.")}}class Cr{constructor(t,s){if(!s)throw new Error("THREE.GLTFLoader: No DRACOLoader instance provided.");this.name=$.KHR_DRACO_MESH_COMPRESSION,this.json=t,this.dracoLoader=s,this.dracoLoader.preload()}decodePrimitive(t,s){const i=this.json,n=this.dracoLoader,o=t.extensions[this.name].bufferView,a=t.extensions[this.name].attributes,c={},r={},u={};for(const h in a){const v=$n[h]||h.toLowerCase();c[v]=a[h]}for(const h in t.attributes){const v=$n[h]||h.toLowerCase();if(a[h]!==void 0){const b=i.accessors[t.attributes[h]],g=Ss[b.componentType];u[v]=g.name,r[v]=b.normalized===!0}}return s.getDependency("bufferView",o).then(function(h){return new Promise(function(v,b){n.decodeDracoFile(h,function(g){for(const k in g.attributes){const O=g.attributes[k],N=r[k];N!==void 0&&(O.normalized=N)}v(g)},c,u,yt,b)})})}}class Ar{constructor(){this.name=$.KHR_TEXTURE_TRANSFORM}extendTexture(t,s){return(s.texCoord===void 0||s.texCoord===t.channel)&&s.offset===void 0&&s.rotation===void 0&&s.scale===void 0||(t=t.clone(),s.texCoord!==void 0&&(t.channel=s.texCoord),s.offset!==void 0&&t.offset.fromArray(s.offset),s.rotation!==void 0&&(t.rotation=s.rotation),s.scale!==void 0&&t.repeat.fromArray(s.scale),t.needsUpdate=!0),t}}class Er{constructor(){this.name=$.KHR_MESH_QUANTIZATION}}class vi extends Pa{constructor(t,s,i,n){super(t,s,i,n)}copySampleValue_(t){const s=this.resultBuffer,i=this.sampleValues,n=this.valueSize,o=t*n*3+n;for(let a=0;a!==n;a++)s[a]=i[o+a];return s}interpolate_(t,s,i,n){const o=this.resultBuffer,a=this.sampleValues,c=this.valueSize,r=c*2,u=c*3,h=n-s,v=(i-s)/h,b=v*v,g=b*v,k=t*u,O=k-u,N=-2*g+3*b,F=g-b,j=1-N,B=F-b+v;for(let D=0;D!==c;D++){const te=a[O+D+c],Me=a[O+D+r]*h,ae=a[k+D+c],pe=a[k+D]*h;o[D]=j*te+B*Me+N*ae+F*pe}return o}}const Lr=new Jn;class kr extends vi{interpolate_(t,s,i,n){const o=super.interpolate_(t,s,i,n);return Lr.fromArray(o).normalize().toArray(o),o}}const ze={POINTS:0,LINES:1,LINE_LOOP:2,LINE_STRIP:3,TRIANGLES:4,TRIANGLE_STRIP:5,TRIANGLE_FAN:6},Ss={5120:Int8Array,5121:Uint8Array,5122:Int16Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array},qo={9728:ri,9729:yn,9984:ha,9985:ua,9986:fa,9987:ai},Qo={33071:pa,33648:da,10497:bn},jn={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT2:4,MAT3:9,MAT4:16},$n={POSITION:"position",NORMAL:"normal",TANGENT:"tangent",TEXCOORD_0:"uv",TEXCOORD_1:"uv1",TEXCOORD_2:"uv2",TEXCOORD_3:"uv3",COLOR_0:"color",WEIGHTS_0:"skinWeight",JOINTS_0:"skinIndex"},Nt={scale:"scale",translation:"position",rotation:"quaternion",weights:"morphTargetInfluences"},Dr={CUBICSPLINE:void 0,LINEAR:di,STEP:ga},Wn={OPAQUE:"OPAQUE",MASK:"MASK",BLEND:"BLEND"};function Ir(x){return x.DefaultMaterial===void 0&&(x.DefaultMaterial=new to({color:16777215,emissive:0,metalness:1,roughness:1,transparent:!1,depthTest:!0,side:Ra})),x.DefaultMaterial}function Yt(x,t,s){for(const i in s.extensions)x[i]===void 0&&(t.userData.gltfExtensions=t.userData.gltfExtensions||{},t.userData.gltfExtensions[i]=s.extensions[i])}function lt(x,t){t.extras!==void 0&&(typeof t.extras=="object"?Object.assign(x.userData,t.extras):console.warn("THREE.GLTFLoader: Ignoring primitive type .extras, "+t.extras))}function Nr(x,t,s){let i=!1,n=!1,o=!1;for(let u=0,h=t.length;u<h;u++){const v=t[u];if(v.POSITION!==void 0&&(i=!0),v.NORMAL!==void 0&&(n=!0),v.COLOR_0!==void 0&&(o=!0),i&&n&&o)break}if(!i&&!n&&!o)return Promise.resolve(x);const a=[],c=[],r=[];for(let u=0,h=t.length;u<h;u++){const v=t[u];if(i){const b=v.POSITION!==void 0?s.getDependency("accessor",v.POSITION):x.attributes.position;a.push(b)}if(n){const b=v.NORMAL!==void 0?s.getDependency("accessor",v.NORMAL):x.attributes.normal;c.push(b)}if(o){const b=v.COLOR_0!==void 0?s.getDependency("accessor",v.COLOR_0):x.attributes.color;r.push(b)}}return Promise.all([Promise.all(a),Promise.all(c),Promise.all(r)]).then(function(u){const h=u[0],v=u[1],b=u[2];return i&&(x.morphAttributes.position=h),n&&(x.morphAttributes.normal=v),o&&(x.morphAttributes.color=b),x.morphTargetsRelative=!0,x})}function Ur(x,t){if(x.updateMorphTargets(),t.weights!==void 0)for(let s=0,i=t.weights.length;s<i;s++)x.morphTargetInfluences[s]=t.weights[s];if(t.extras&&Array.isArray(t.extras.targetNames)){const s=t.extras.targetNames;if(x.morphTargetInfluences.length===s.length){x.morphTargetDictionary={};for(let i=0,n=s.length;i<n;i++)x.morphTargetDictionary[s[i]]=i}else console.warn("THREE.GLTFLoader: Invalid extras.targetNames length. Ignoring names.")}}function Fr(x){let t;const s=x.extensions&&x.extensions[$.KHR_DRACO_MESH_COMPRESSION];if(s?t="draco:"+s.bufferView+":"+s.indices+":"+Xn(s.attributes):t=x.indices+":"+Xn(x.attributes)+":"+x.mode,x.targets!==void 0)for(let i=0,n=x.targets.length;i<n;i++)t+=":"+Xn(x.targets[i]);return t}function Xn(x){let t="";const s=Object.keys(x).sort();for(let i=0,n=s.length;i<n;i++)t+=s[i]+":"+x[s[i]]+";";return t}function Zn(x){switch(x){case Int8Array:return 1/127;case Uint8Array:return 1/255;case Int16Array:return 1/32767;case Uint16Array:return 1/65535;default:throw new Error("THREE.GLTFLoader: Unsupported normalized accessor component type.")}}function Or(x){return x.search(/\.jpe?g($|\?)/i)>0||x.search(/^data\:image\/jpeg/)===0?"image/jpeg":x.search(/\.webp($|\?)/i)>0||x.search(/^data\:image\/webp/)===0?"image/webp":x.search(/\.ktx2($|\?)/i)>0||x.search(/^data\:image\/ktx2/)===0?"image/ktx2":"image/png"}const Br=new Vs;class zr{constructor(t={},s={}){this.json=t,this.extensions={},this.plugins={},this.options=s,this.cache=new lr,this.associations=new Map,this.primitiveCache={},this.nodeCache={},this.meshCache={refs:{},uses:{}},this.cameraCache={refs:{},uses:{}},this.lightCache={refs:{},uses:{}},this.sourceCache={},this.textureCache={},this.nodeNamesUsed={};let i=!1,n=-1,o=!1,a=-1;if(typeof navigator<"u"){const c=navigator.userAgent;i=/^((?!chrome|android).)*safari/i.test(c)===!0;const r=c.match(/Version\/(\d+)/);n=i&&r?parseInt(r[1],10):-1,o=c.indexOf("Firefox")>-1,a=o?c.match(/Firefox\/([0-9]+)\./)[1]:-1}typeof createImageBitmap>"u"||i&&n<17||o&&a<98?this.textureLoader=new ii(this.options.manager):this.textureLoader=new la(this.options.manager),this.textureLoader.setCrossOrigin(this.options.crossOrigin),this.textureLoader.setRequestHeader(this.options.requestHeader),this.fileLoader=new ti(this.options.manager),this.fileLoader.setResponseType("arraybuffer"),this.options.crossOrigin==="use-credentials"&&this.fileLoader.setWithCredentials(!0)}setExtensions(t){this.extensions=t}setPlugins(t){this.plugins=t}parse(t,s){const i=this,n=this.json,o=this.extensions;this.cache.removeAll(),this.nodeCache={},this._invokeAll(function(a){return a._markDefs&&a._markDefs()}),Promise.all(this._invokeAll(function(a){return a.beforeRoot&&a.beforeRoot()})).then(function(){return Promise.all([i.getDependencies("scene"),i.getDependencies("animation"),i.getDependencies("camera")])}).then(function(a){const c={scene:a[0][n.scene||0],scenes:a[0],animations:a[1],cameras:a[2],asset:n.asset,parser:i,userData:{}};return Yt(o,c,n),lt(c,n),Promise.all(i._invokeAll(function(r){return r.afterRoot&&r.afterRoot(c)})).then(function(){for(const r of c.scenes)r.updateMatrixWorld();t(c)})}).catch(s)}_markDefs(){const t=this.json.nodes||[],s=this.json.skins||[],i=this.json.meshes||[];for(let n=0,o=s.length;n<o;n++){const a=s[n].joints;for(let c=0,r=a.length;c<r;c++)t[a[c]].isBone=!0}for(let n=0,o=t.length;n<o;n++){const a=t[n];a.mesh!==void 0&&(this._addNodeRef(this.meshCache,a.mesh),a.skin!==void 0&&(i[a.mesh].isSkinnedMesh=!0)),a.camera!==void 0&&this._addNodeRef(this.cameraCache,a.camera)}}_addNodeRef(t,s){s!==void 0&&(t.refs[s]===void 0&&(t.refs[s]=t.uses[s]=0),t.refs[s]++)}_getNodeRef(t,s,i){if(t.refs[s]<=1)return i;const n=i.clone(),o=(a,c)=>{const r=this.associations.get(a);r!=null&&this.associations.set(c,r);for(const[u,h]of a.children.entries())o(h,c.children[u])};return o(i,n),n.name+="_instance_"+t.uses[s]++,n}_invokeOne(t){const s=Object.values(this.plugins);s.push(this);for(let i=0;i<s.length;i++){const n=t(s[i]);if(n)return n}return null}_invokeAll(t){const s=Object.values(this.plugins);s.unshift(this);const i=[];for(let n=0;n<s.length;n++){const o=t(s[n]);o&&i.push(o)}return i}getDependency(t,s){const i=t+":"+s;let n=this.cache.get(i);if(!n){switch(t){case"scene":n=this.loadScene(s);break;case"node":n=this._invokeOne(function(o){return o.loadNode&&o.loadNode(s)});break;case"mesh":n=this._invokeOne(function(o){return o.loadMesh&&o.loadMesh(s)});break;case"accessor":n=this.loadAccessor(s);break;case"bufferView":n=this._invokeOne(function(o){return o.loadBufferView&&o.loadBufferView(s)});break;case"buffer":n=this.loadBuffer(s);break;case"material":n=this._invokeOne(function(o){return o.loadMaterial&&o.loadMaterial(s)});break;case"texture":n=this._invokeOne(function(o){return o.loadTexture&&o.loadTexture(s)});break;case"skin":n=this.loadSkin(s);break;case"animation":n=this._invokeOne(function(o){return o.loadAnimation&&o.loadAnimation(s)});break;case"camera":n=this.loadCamera(s);break;default:if(n=this._invokeOne(function(o){return o!=this&&o.getDependency&&o.getDependency(t,s)}),!n)throw new Error("Unknown type: "+t);break}this.cache.add(i,n)}return n}getDependencies(t){let s=this.cache.get(t);if(!s){const i=this,n=this.json[t+(t==="mesh"?"es":"s")]||[];s=Promise.all(n.map(function(o,a){return i.getDependency(t,a)})),this.cache.add(t,s)}return s}loadBuffer(t){const s=this.json.buffers[t],i=this.fileLoader;if(s.type&&s.type!=="arraybuffer")throw new Error("THREE.GLTFLoader: "+s.type+" buffer type is not supported.");if(s.uri===void 0&&t===0)return Promise.resolve(this.extensions[$.KHR_BINARY_GLTF].body);const n=this.options;return new Promise(function(o,a){i.load(Gs.resolveURL(s.uri,n.path),o,void 0,function(){a(new Error('THREE.GLTFLoader: Failed to load buffer "'+s.uri+'".'))})})}loadBufferView(t){const s=this.json.bufferViews[t];return this.getDependency("buffer",s.buffer).then(function(i){const n=s.byteLength||0,o=s.byteOffset||0;return i.slice(o,o+n)})}loadAccessor(t){const s=this,i=this.json,n=this.json.accessors[t];if(n.bufferView===void 0&&n.sparse===void 0){const a=jn[n.type],c=Ss[n.componentType],r=n.normalized===!0,u=new c(n.count*a);return Promise.resolve(new cn(u,a,r))}const o=[];return n.bufferView!==void 0?o.push(this.getDependency("bufferView",n.bufferView)):o.push(null),n.sparse!==void 0&&(o.push(this.getDependency("bufferView",n.sparse.indices.bufferView)),o.push(this.getDependency("bufferView",n.sparse.values.bufferView))),Promise.all(o).then(function(a){const c=a[0],r=jn[n.type],u=Ss[n.componentType],h=u.BYTES_PER_ELEMENT,v=h*r,b=n.byteOffset||0,g=n.bufferView!==void 0?i.bufferViews[n.bufferView].byteStride:void 0,k=n.normalized===!0;let O,N;if(g&&g!==v){const F=Math.floor(b/g),j="InterleavedBuffer:"+n.bufferView+":"+n.componentType+":"+F+":"+n.count;let B=s.cache.get(j);B||(O=new u(c,F*g,n.count*g/h),B=new ca(O,g/h),s.cache.add(j,B)),N=new _a(B,r,b%g/h,k)}else c===null?O=new u(n.count*r):O=new u(c,b,n.count*r),N=new cn(O,r,k);if(n.sparse!==void 0){const F=jn.SCALAR,j=Ss[n.sparse.indices.componentType],B=n.sparse.indices.byteOffset||0,D=n.sparse.values.byteOffset||0,te=new j(a[1],B,n.sparse.count*F),Me=new u(a[2],D,n.sparse.count*r);c!==null&&(N=new cn(N.array.slice(),N.itemSize,N.normalized)),N.normalized=!1;for(let ae=0,pe=te.length;ae<pe;ae++){const he=te[ae];if(N.setX(he,Me[ae*r]),r>=2&&N.setY(he,Me[ae*r+1]),r>=3&&N.setZ(he,Me[ae*r+2]),r>=4&&N.setW(he,Me[ae*r+3]),r>=5)throw new Error("THREE.GLTFLoader: Unsupported itemSize in sparse BufferAttribute.")}N.normalized=k}return N})}loadTexture(t){const s=this.json,i=this.options,o=s.textures[t].source,a=s.images[o];let c=this.textureLoader;if(a.uri){const r=i.manager.getHandler(a.uri);r!==null&&(c=r)}return this.loadTextureImage(t,o,c)}loadTextureImage(t,s,i){const n=this,o=this.json,a=o.textures[t],c=o.images[s],r=(c.uri||c.bufferView)+":"+a.sampler;if(this.textureCache[r])return this.textureCache[r];const u=this.loadImageSource(s,i).then(function(h){h.flipY=!1,h.name=a.name||c.name||"",h.name===""&&typeof c.uri=="string"&&c.uri.startsWith("data:image/")===!1&&(h.name=c.uri);const b=(o.samplers||{})[a.sampler]||{};return h.magFilter=qo[b.magFilter]||yn,h.minFilter=qo[b.minFilter]||ai,h.wrapS=Qo[b.wrapS]||bn,h.wrapT=Qo[b.wrapT]||bn,h.generateMipmaps=!h.isCompressedTexture&&h.minFilter!==ri&&h.minFilter!==yn,n.associations.set(h,{textures:t}),h}).catch(function(){return null});return this.textureCache[r]=u,u}loadImageSource(t,s){const i=this,n=this.json,o=this.options;if(this.sourceCache[t]!==void 0)return this.sourceCache[t].then(v=>v.clone());const a=n.images[t],c=self.URL||self.webkitURL;let r=a.uri||"",u=!1;if(a.bufferView!==void 0)r=i.getDependency("bufferView",a.bufferView).then(function(v){u=!0;const b=new Blob([v],{type:a.mimeType});return r=c.createObjectURL(b),r});else if(a.uri===void 0)throw new Error("THREE.GLTFLoader: Image "+t+" is missing URI and bufferView");const h=Promise.resolve(r).then(function(v){return new Promise(function(b,g){let k=b;s.isImageBitmapLoader===!0&&(k=function(O){const N=new jo(O);N.needsUpdate=!0,b(N)}),s.load(Gs.resolveURL(v,o.path),k,void 0,g)})}).then(function(v){return u===!0&&c.revokeObjectURL(r),lt(v,a),v.userData.mimeType=a.mimeType||Or(a.uri),v}).catch(function(v){throw console.error("THREE.GLTFLoader: Couldn't load texture",r),v});return this.sourceCache[t]=h,h}assignTexture(t,s,i,n){const o=this;return this.getDependency("texture",i.index).then(function(a){if(!a)return null;if(i.texCoord!==void 0&&i.texCoord>0&&(a=a.clone(),a.channel=i.texCoord),o.extensions[$.KHR_TEXTURE_TRANSFORM]){const c=i.extensions!==void 0?i.extensions[$.KHR_TEXTURE_TRANSFORM]:void 0;if(c){const r=o.associations.get(a);a=o.extensions[$.KHR_TEXTURE_TRANSFORM].extendTexture(a,c),o.associations.set(a,r)}}return n!==void 0&&(a.colorSpace=n),t[s]=a,a})}assignFinalMaterial(t){const s=t.geometry;let i=t.material;const n=s.attributes.tangent===void 0,o=s.attributes.color!==void 0,a=s.attributes.normal===void 0;if(t.isPoints){const c="PointsMaterial:"+i.uuid;let r=this.cache.get(c);r||(r=new li,Hn.prototype.copy.call(r,i),r.color.copy(i.color),r.map=i.map,r.sizeAttenuation=!1,this.cache.add(c,r)),i=r}else if(t.isLine){const c="LineBasicMaterial:"+i.uuid;let r=this.cache.get(c);r||(r=new ma,Hn.prototype.copy.call(r,i),r.color.copy(i.color),r.map=i.map,this.cache.add(c,r)),i=r}if(n||o||a){let c="ClonedMaterial:"+i.uuid+":";n&&(c+="derivative-tangents:"),o&&(c+="vertex-colors:"),a&&(c+="flat-shading:");let r=this.cache.get(c);r||(r=i.clone(),o&&(r.vertexColors=!0),a&&(r.flatShading=!0),n&&(r.normalScale&&(r.normalScale.y*=-1),r.clearcoatNormalScale&&(r.clearcoatNormalScale.y*=-1)),this.cache.add(c,r),this.associations.set(r,this.associations.get(i))),i=r}t.material=i}getMaterialType(){return to}loadMaterial(t){const s=this,i=this.json,n=this.extensions,o=i.materials[t];let a;const c={},r=o.extensions||{},u=[];if(r[$.KHR_MATERIALS_UNLIT]){const v=n[$.KHR_MATERIALS_UNLIT];a=v.getMaterialType(),u.push(v.extendParams(c,o,s))}else{const v=o.pbrMetallicRoughness||{};if(c.color=new Q(1,1,1),c.opacity=1,Array.isArray(v.baseColorFactor)){const b=v.baseColorFactor;c.color.setRGB(b[0],b[1],b[2],yt),c.opacity=b[3]}v.baseColorTexture!==void 0&&u.push(s.assignTexture(c,"map",v.baseColorTexture,Ke)),c.metalness=v.metallicFactor!==void 0?v.metallicFactor:1,c.roughness=v.roughnessFactor!==void 0?v.roughnessFactor:1,v.metallicRoughnessTexture!==void 0&&(u.push(s.assignTexture(c,"metalnessMap",v.metallicRoughnessTexture)),u.push(s.assignTexture(c,"roughnessMap",v.metallicRoughnessTexture))),a=this._invokeOne(function(b){return b.getMaterialType&&b.getMaterialType(t)}),u.push(Promise.all(this._invokeAll(function(b){return b.extendMaterialParams&&b.extendMaterialParams(t,c)})))}o.doubleSided===!0&&(c.side=ci);const h=o.alphaMode||Wn.OPAQUE;if(h===Wn.BLEND?(c.transparent=!0,c.depthWrite=!1):(c.transparent=!1,h===Wn.MASK&&(c.alphaTest=o.alphaCutoff!==void 0?o.alphaCutoff:.5)),o.normalTexture!==void 0&&a!==ft&&(u.push(s.assignTexture(c,"normalMap",o.normalTexture)),c.normalScale=new we(1,1),o.normalTexture.scale!==void 0)){const v=o.normalTexture.scale;c.normalScale.set(v,v)}if(o.occlusionTexture!==void 0&&a!==ft&&(u.push(s.assignTexture(c,"aoMap",o.occlusionTexture)),o.occlusionTexture.strength!==void 0&&(c.aoMapIntensity=o.occlusionTexture.strength)),o.emissiveFactor!==void 0&&a!==ft){const v=o.emissiveFactor;c.emissive=new Q().setRGB(v[0],v[1],v[2],yt)}return o.emissiveTexture!==void 0&&a!==ft&&u.push(s.assignTexture(c,"emissiveMap",o.emissiveTexture,Ke)),Promise.all(u).then(function(){const v=new a(c);return o.name&&(v.name=o.name),lt(v,o),s.associations.set(v,{materials:t}),o.extensions&&Yt(n,v,o),v})}createUniqueName(t){const s=va.sanitizeNodeName(t||"");return s in this.nodeNamesUsed?s+"_"+ ++this.nodeNamesUsed[s]:(this.nodeNamesUsed[s]=0,s)}loadGeometries(t){const s=this,i=this.extensions,n=this.primitiveCache;function o(c){return i[$.KHR_DRACO_MESH_COMPRESSION].decodePrimitive(c,s).then(function(r){return $o(r,c,s)})}const a=[];for(let c=0,r=t.length;c<r;c++){const u=t[c],h=Fr(u),v=n[h];if(v)a.push(v.promise);else{let b;u.extensions&&u.extensions[$.KHR_DRACO_MESH_COMPRESSION]?b=o(u):b=$o(new pn,u,s),n[h]={primitive:u,promise:b},a.push(b)}}return Promise.all(a)}loadMesh(t){const s=this,i=this.json,n=this.extensions,o=i.meshes[t],a=o.primitives,c=[];for(let r=0,u=a.length;r<u;r++){const h=a[r].material===void 0?Ir(this.cache):this.getDependency("material",a[r].material);c.push(h)}return c.push(s.loadGeometries(a)),Promise.all(c).then(function(r){const u=r.slice(0,r.length-1),h=r[r.length-1],v=[];for(let g=0,k=h.length;g<k;g++){const O=h[g],N=a[g];let F;const j=u[g];if(N.mode===ze.TRIANGLES||N.mode===ze.TRIANGLE_STRIP||N.mode===ze.TRIANGLE_FAN||N.mode===void 0)F=o.isSkinnedMesh===!0?new xa(O,j):new xt(O,j),F.isSkinnedMesh===!0&&F.normalizeSkinWeights(),N.mode===ze.TRIANGLE_STRIP?F.geometry=Ho(F.geometry,Ea):N.mode===ze.TRIANGLE_FAN&&(F.geometry=Ho(F.geometry,La));else if(N.mode===ze.LINES)F=new ya(O,j);else if(N.mode===ze.LINE_STRIP)F=new ba(O,j);else if(N.mode===ze.LINE_LOOP)F=new Ta(O,j);else if(N.mode===ze.POINTS)F=new fi(O,j);else throw new Error("THREE.GLTFLoader: Primitive mode unsupported: "+N.mode);Object.keys(F.geometry.morphAttributes).length>0&&Ur(F,o),F.name=s.createUniqueName(o.name||"mesh_"+t),lt(F,o),N.extensions&&Yt(n,F,N),s.assignFinalMaterial(F),v.push(F)}for(let g=0,k=v.length;g<k;g++)s.associations.set(v[g],{meshes:t,primitives:g});if(v.length===1)return o.extensions&&Yt(n,v[0],o),v[0];const b=new fn;o.extensions&&Yt(n,b,o),s.associations.set(b,{meshes:t});for(let g=0,k=v.length;g<k;g++)b.add(v[g]);return b})}loadCamera(t){let s;const i=this.json.cameras[t],n=i[i.type];if(!n){console.warn("THREE.GLTFLoader: Missing camera parameters.");return}return i.type==="perspective"?s=new ui(hi.radToDeg(n.yfov),n.aspectRatio||1,n.znear||1,n.zfar||2e6):i.type==="orthographic"&&(s=new ei(-n.xmag,n.xmag,n.ymag,-n.ymag,n.znear,n.zfar)),i.name&&(s.name=this.createUniqueName(i.name)),lt(s,i),Promise.resolve(s)}loadSkin(t){const s=this.json.skins[t],i=[];for(let n=0,o=s.joints.length;n<o;n++)i.push(this._loadNodeShallow(s.joints[n]));return s.inverseBindMatrices!==void 0?i.push(this.getDependency("accessor",s.inverseBindMatrices)):i.push(null),Promise.all(i).then(function(n){const o=n.pop(),a=n,c=[],r=[];for(let u=0,h=a.length;u<h;u++){const v=a[u];if(v){c.push(v);const b=new Vs;o!==null&&b.fromArray(o.array,u*16),r.push(b)}else console.warn('THREE.GLTFLoader: Joint "%s" could not be found.',s.joints[u])}return new Sa(c,r)})}loadAnimation(t){const s=this.json,i=this,n=s.animations[t],o=n.name?n.name:"animation_"+t,a=[],c=[],r=[],u=[],h=[];for(let v=0,b=n.channels.length;v<b;v++){const g=n.channels[v],k=n.samplers[g.sampler],O=g.target,N=O.node,F=n.parameters!==void 0?n.parameters[k.input]:k.input,j=n.parameters!==void 0?n.parameters[k.output]:k.output;O.node!==void 0&&(a.push(this.getDependency("node",N)),c.push(this.getDependency("accessor",F)),r.push(this.getDependency("accessor",j)),u.push(k),h.push(O))}return Promise.all([Promise.all(a),Promise.all(c),Promise.all(r),Promise.all(u),Promise.all(h)]).then(function(v){const b=v[0],g=v[1],k=v[2],O=v[3],N=v[4],F=[];for(let B=0,D=b.length;B<D;B++){const te=b[B],Me=g[B],ae=k[B],pe=O[B],he=N[B];if(te===void 0)continue;te.updateMatrix&&te.updateMatrix();const Se=i._createAnimationTracks(te,Me,ae,pe,he);if(Se)for(let Ae=0;Ae<Se.length;Ae++)F.push(Se[Ae])}const j=new wa(o,void 0,F);return lt(j,n),j})}createNodeMesh(t){const s=this.json,i=this,n=s.nodes[t];return n.mesh===void 0?null:i.getDependency("mesh",n.mesh).then(function(o){const a=i._getNodeRef(i.meshCache,n.mesh,o);return n.weights!==void 0&&a.traverse(function(c){if(c.isMesh)for(let r=0,u=n.weights.length;r<u;r++)c.morphTargetInfluences[r]=n.weights[r]}),a})}loadNode(t){const s=this.json,i=this,n=s.nodes[t],o=i._loadNodeShallow(t),a=[],c=n.children||[];for(let u=0,h=c.length;u<h;u++)a.push(i.getDependency("node",c[u]));const r=n.skin===void 0?Promise.resolve(null):i.getDependency("skin",n.skin);return Promise.all([o,Promise.all(a),r]).then(function(u){const h=u[0],v=u[1],b=u[2];b!==null&&h.traverse(function(g){g.isSkinnedMesh&&g.bind(b,Br)});for(let g=0,k=v.length;g<k;g++)h.add(v[g]);return h})}_loadNodeShallow(t){const s=this.json,i=this.extensions,n=this;if(this.nodeCache[t]!==void 0)return this.nodeCache[t];const o=s.nodes[t],a=o.name?n.createUniqueName(o.name):"",c=[],r=n._invokeOne(function(u){return u.createNodeMesh&&u.createNodeMesh(t)});return r&&c.push(r),o.camera!==void 0&&c.push(n.getDependency("camera",o.camera).then(function(u){return n._getNodeRef(n.cameraCache,o.camera,u)})),n._invokeAll(function(u){return u.createNodeAttachment&&u.createNodeAttachment(t)}).forEach(function(u){c.push(u)}),this.nodeCache[t]=Promise.all(c).then(function(u){let h;if(o.isBone===!0?h=new Ma:u.length>1?h=new fn:u.length===1?h=u[0]:h=new eo,h!==u[0])for(let v=0,b=u.length;v<b;v++)h.add(u[v]);if(o.name&&(h.userData.name=o.name,h.name=a),lt(h,o),o.extensions&&Yt(i,h,o),o.matrix!==void 0){const v=new Vs;v.fromArray(o.matrix),h.applyMatrix4(v)}else o.translation!==void 0&&h.position.fromArray(o.translation),o.rotation!==void 0&&h.quaternion.fromArray(o.rotation),o.scale!==void 0&&h.scale.fromArray(o.scale);if(!n.associations.has(h))n.associations.set(h,{});else if(o.mesh!==void 0&&n.meshCache.refs[o.mesh]>1){const v=n.associations.get(h);n.associations.set(h,{...v})}return n.associations.get(h).nodes=t,h}),this.nodeCache[t]}loadScene(t){const s=this.extensions,i=this.json.scenes[t],n=this,o=new fn;i.name&&(o.name=n.createUniqueName(i.name)),lt(o,i),i.extensions&&Yt(s,o,i);const a=i.nodes||[],c=[];for(let r=0,u=a.length;r<u;r++)c.push(n.getDependency("node",a[r]));return Promise.all(c).then(function(r){for(let h=0,v=r.length;h<v;h++)o.add(r[h]);const u=h=>{const v=new Map;for(const[b,g]of n.associations)(b instanceof Hn||b instanceof jo)&&v.set(b,g);return h.traverse(b=>{const g=n.associations.get(b);g!=null&&v.set(b,g)}),v};return n.associations=u(o),o})}_createAnimationTracks(t,s,i,n,o){const a=[],c=t.name?t.name:t.uuid,r=[];Nt[o.path]===Nt.weights?t.traverse(function(b){b.morphTargetInfluences&&r.push(b.name?b.name:b.uuid)}):r.push(c);let u;switch(Nt[o.path]){case Nt.weights:u=Xo;break;case Nt.rotation:u=Ko;break;case Nt.translation:case Nt.scale:u=Wo;break;default:i.itemSize===1?u=Xo:u=Wo;break}const h=n.interpolation!==void 0?Dr[n.interpolation]:di,v=this._getArrayFromAccessor(i);for(let b=0,g=r.length;b<g;b++){const k=new u(r[b]+"."+Nt[o.path],s.array,v,h);n.interpolation==="CUBICSPLINE"&&this._createCubicSplineTrackInterpolant(k),a.push(k)}return a}_getArrayFromAccessor(t){let s=t.array;if(t.normalized){const i=Zn(s.constructor),n=new Float32Array(s.length);for(let o=0,a=s.length;o<a;o++)n[o]=s[o]*i;s=n}return s}_createCubicSplineTrackInterpolant(t){t.createInterpolant=function(i){const n=this instanceof Ko?kr:vi;return new n(this.times,this.values,this.getValueSize()/3,i)},t.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline=!0}}function Gr(x,t,s){const i=t.attributes,n=new Ca;if(i.POSITION!==void 0){const c=s.json.accessors[i.POSITION],r=c.min,u=c.max;if(r!==void 0&&u!==void 0){if(n.set(new H(r[0],r[1],r[2]),new H(u[0],u[1],u[2])),c.normalized){const h=Zn(Ss[c.componentType]);n.min.multiplyScalar(h),n.max.multiplyScalar(h)}}else{console.warn("THREE.GLTFLoader: Missing min/max properties for accessor POSITION.");return}}else return;const o=t.targets;if(o!==void 0){const c=new H,r=new H;for(let u=0,h=o.length;u<h;u++){const v=o[u];if(v.POSITION!==void 0){const b=s.json.accessors[v.POSITION],g=b.min,k=b.max;if(g!==void 0&&k!==void 0){if(r.setX(Math.max(Math.abs(g[0]),Math.abs(k[0]))),r.setY(Math.max(Math.abs(g[1]),Math.abs(k[1]))),r.setZ(Math.max(Math.abs(g[2]),Math.abs(k[2]))),b.normalized){const O=Zn(Ss[b.componentType]);r.multiplyScalar(O)}c.max(r)}else console.warn("THREE.GLTFLoader: Missing min/max properties for accessor POSITION.")}}n.expandByVector(c)}x.boundingBox=n;const a=new Aa;n.getCenter(a.center),a.radius=n.min.distanceTo(n.max)/2,x.boundingSphere=a}function $o(x,t,s){const i=t.attributes,n=[];function o(a,c){return s.getDependency("accessor",a).then(function(r){x.setAttribute(c,r)})}for(const a in i){const c=$n[a]||a.toLowerCase();c in x.attributes||n.push(o(i[a],c))}if(t.indices!==void 0&&!x.index){const a=s.getDependency("accessor",t.indices).then(function(c){x.setIndex(c)});n.push(a)}return Yn.workingColorSpace!==yt&&"COLOR_0"in i&&console.warn(`THREE.GLTFLoader: Converting vertex colors from "srgb-linear" to "${Yn.workingColorSpace}" not supported.`),lt(x,t),Gr(x,t,s),Promise.all(n).then(function(){return t.targets!==void 0?Nr(x,t.targets,s):x})}const dn={name:"CopyShader",uniforms:{tDiffuse:{value:null},opacity:{value:1}},vertexShader:`

		varying vec2 vUv;

		void main() {

			vUv = uv;
			gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );

		}`,fragmentShader:`

		uniform float opacity;

		uniform sampler2D tDiffuse;

		varying vec2 vUv;

		void main() {

			vec4 texel = texture2D( tDiffuse, vUv );
			gl_FragColor = opacity * texel;


		}`};class Zo extends Ms{constructor(t,s){super(),this.scene=t,this.camera=s,this.clear=!0,this.needsSwap=!1,this.inverse=!1}render(t,s,i){const n=t.getContext(),o=t.state;o.buffers.color.setMask(!1),o.buffers.depth.setMask(!1),o.buffers.color.setLocked(!0),o.buffers.depth.setLocked(!0);let a,c;this.inverse?(a=0,c=1):(a=1,c=0),o.buffers.stencil.setTest(!0),o.buffers.stencil.setOp(n.REPLACE,n.REPLACE,n.REPLACE),o.buffers.stencil.setFunc(n.ALWAYS,a,4294967295),o.buffers.stencil.setClear(c),o.buffers.stencil.setLocked(!0),t.setRenderTarget(i),this.clear&&t.clear(),t.render(this.scene,this.camera),t.setRenderTarget(s),this.clear&&t.clear(),t.render(this.scene,this.camera),o.buffers.color.setLocked(!1),o.buffers.depth.setLocked(!1),o.buffers.color.setMask(!0),o.buffers.depth.setMask(!0),o.buffers.stencil.setLocked(!1),o.buffers.stencil.setFunc(n.EQUAL,1,4294967295),o.buffers.stencil.setOp(n.KEEP,n.KEEP,n.KEEP),o.buffers.stencil.setLocked(!0)}}class Vr extends Ms{constructor(){super(),this.needsSwap=!1}render(t){t.state.buffers.stencil.setLocked(!1),t.state.buffers.stencil.setTest(!1)}}class Hr{constructor(t,s){if(this.renderer=t,this._pixelRatio=t.getPixelRatio(),s===void 0){const i=t.getSize(new we);this._width=i.width,this._height=i.height,s=new un(this._width*this._pixelRatio,this._height*this._pixelRatio,{type:hn}),s.texture.name="EffectComposer.rt1"}else this._width=s.width,this._height=s.height;this.renderTarget1=s,this.renderTarget2=s.clone(),this.renderTarget2.texture.name="EffectComposer.rt2",this.writeBuffer=this.renderTarget1,this.readBuffer=this.renderTarget2,this.renderToScreen=!0,this.passes=[],this.copyPass=new Qn(dn),this.copyPass.material.blending=ka,this.clock=new Da}swapBuffers(){const t=this.readBuffer;this.readBuffer=this.writeBuffer,this.writeBuffer=t}addPass(t){this.passes.push(t),t.setSize(this._width*this._pixelRatio,this._height*this._pixelRatio)}insertPass(t,s){this.passes.splice(s,0,t),t.setSize(this._width*this._pixelRatio,this._height*this._pixelRatio)}removePass(t){const s=this.passes.indexOf(t);s!==-1&&this.passes.splice(s,1)}isLastEnabledPass(t){for(let s=t+1;s<this.passes.length;s++)if(this.passes[s].enabled)return!1;return!0}render(t){t===void 0&&(t=this.clock.getDelta());const s=this.renderer.getRenderTarget();let i=!1;for(let n=0,o=this.passes.length;n<o;n++){const a=this.passes[n];if(a.enabled!==!1){if(a.renderToScreen=this.renderToScreen&&this.isLastEnabledPass(n),a.render(this.renderer,this.writeBuffer,this.readBuffer,t,i),a.needsSwap){if(i){const c=this.renderer.getContext(),r=this.renderer.state.buffers.stencil;r.setFunc(c.NOTEQUAL,1,4294967295),this.copyPass.render(this.renderer,this.writeBuffer,this.readBuffer,t),r.setFunc(c.EQUAL,1,4294967295)}this.swapBuffers()}Zo!==void 0&&(a instanceof Zo?i=!0:a instanceof Vr&&(i=!1))}}this.renderer.setRenderTarget(s)}reset(t){if(t===void 0){const s=this.renderer.getSize(new we);this._pixelRatio=this.renderer.getPixelRatio(),this._width=s.width,this._height=s.height,t=this.renderTarget1.clone(),t.setSize(this._width*this._pixelRatio,this._height*this._pixelRatio)}this.renderTarget1.dispose(),this.renderTarget2.dispose(),this.renderTarget1=t,this.renderTarget2=t.clone(),this.writeBuffer=this.renderTarget1,this.readBuffer=this.renderTarget2}setSize(t,s){this._width=t,this._height=s;const i=this._width*this._pixelRatio,n=this._height*this._pixelRatio;this.renderTarget1.setSize(i,n),this.renderTarget2.setSize(i,n);for(let o=0;o<this.passes.length;o++)this.passes[o].setSize(i,n)}setPixelRatio(t){this._pixelRatio=t,this.setSize(this._width,this._height)}dispose(){this.renderTarget1.dispose(),this.renderTarget2.dispose(),this.copyPass.dispose()}}class jr extends Ms{constructor(t,s,i=null,n=null,o=null){super(),this.scene=t,this.camera=s,this.overrideMaterial=i,this.clearColor=n,this.clearAlpha=o,this.clear=!0,this.clearDepth=!1,this.needsSwap=!1,this._oldClearColor=new Q}render(t,s,i){const n=t.autoClear;t.autoClear=!1;let o,a;this.overrideMaterial!==null&&(a=this.scene.overrideMaterial,this.scene.overrideMaterial=this.overrideMaterial),this.clearColor!==null&&(t.getClearColor(this._oldClearColor),t.setClearColor(this.clearColor,t.getClearAlpha())),this.clearAlpha!==null&&(o=t.getClearAlpha(),t.setClearAlpha(this.clearAlpha)),this.clearDepth==!0&&t.clearDepth(),t.setRenderTarget(this.renderToScreen?null:i),this.clear===!0&&t.clear(t.autoClearColor,t.autoClearDepth,t.autoClearStencil),t.render(this.scene,this.camera),this.clearColor!==null&&t.setClearColor(this._oldClearColor),this.clearAlpha!==null&&t.setClearAlpha(o),this.overrideMaterial!==null&&(this.scene.overrideMaterial=a),t.autoClear=n}}const Wr={uniforms:{tDiffuse:{value:null},luminosityThreshold:{value:1},smoothWidth:{value:1},defaultColor:{value:new Q(0)},defaultOpacity:{value:0}},vertexShader:`

		varying vec2 vUv;

		void main() {

			vUv = uv;

			gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );

		}`,fragmentShader:`

		uniform sampler2D tDiffuse;
		uniform vec3 defaultColor;
		uniform float defaultOpacity;
		uniform float luminosityThreshold;
		uniform float smoothWidth;

		varying vec2 vUv;

		void main() {

			vec4 texel = texture2D( tDiffuse, vUv );

			float v = luminance( texel.xyz );

			vec4 outputColor = vec4( defaultColor.rgb, defaultOpacity );

			float alpha = smoothstep( luminosityThreshold, luminosityThreshold + smoothWidth, v );

			gl_FragColor = mix( outputColor, texel, alpha );

		}`};class ws extends Ms{constructor(t,s=1,i,n){super(),this.strength=s,this.radius=i,this.threshold=n,this.resolution=t!==void 0?new we(t.x,t.y):new we(256,256),this.clearColor=new Q(0,0,0),this.needsSwap=!1,this.renderTargetsHorizontal=[],this.renderTargetsVertical=[],this.nMips=5;let o=Math.round(this.resolution.x/2),a=Math.round(this.resolution.y/2);this.renderTargetBright=new un(o,a,{type:hn}),this.renderTargetBright.texture.name="UnrealBloomPass.bright",this.renderTargetBright.texture.generateMipmaps=!1;for(let h=0;h<this.nMips;h++){const v=new un(o,a,{type:hn});v.texture.name="UnrealBloomPass.h"+h,v.texture.generateMipmaps=!1,this.renderTargetsHorizontal.push(v);const b=new un(o,a,{type:hn});b.texture.name="UnrealBloomPass.v"+h,b.texture.generateMipmaps=!1,this.renderTargetsVertical.push(b),o=Math.round(o/2),a=Math.round(a/2)}const c=Wr;this.highPassUniforms=vn.clone(c.uniforms),this.highPassUniforms.luminosityThreshold.value=n,this.highPassUniforms.smoothWidth.value=.01,this.materialHighPassFilter=new ct({uniforms:this.highPassUniforms,vertexShader:c.vertexShader,fragmentShader:c.fragmentShader}),this.separableBlurMaterials=[];const r=[3,5,7,9,11];o=Math.round(this.resolution.x/2),a=Math.round(this.resolution.y/2);for(let h=0;h<this.nMips;h++)this.separableBlurMaterials.push(this._getSeparableBlurMaterial(r[h])),this.separableBlurMaterials[h].uniforms.invSize.value=new we(1/o,1/a),o=Math.round(o/2),a=Math.round(a/2);this.compositeMaterial=this._getCompositeMaterial(this.nMips),this.compositeMaterial.uniforms.blurTexture1.value=this.renderTargetsVertical[0].texture,this.compositeMaterial.uniforms.blurTexture2.value=this.renderTargetsVertical[1].texture,this.compositeMaterial.uniforms.blurTexture3.value=this.renderTargetsVertical[2].texture,this.compositeMaterial.uniforms.blurTexture4.value=this.renderTargetsVertical[3].texture,this.compositeMaterial.uniforms.blurTexture5.value=this.renderTargetsVertical[4].texture,this.compositeMaterial.uniforms.bloomStrength.value=s,this.compositeMaterial.uniforms.bloomRadius.value=.1;const u=[1,.8,.6,.4,.2];this.compositeMaterial.uniforms.bloomFactors.value=u,this.bloomTintColors=[new H(1,1,1),new H(1,1,1),new H(1,1,1),new H(1,1,1),new H(1,1,1)],this.compositeMaterial.uniforms.bloomTintColors.value=this.bloomTintColors,this.copyUniforms=vn.clone(dn.uniforms),this.blendMaterial=new ct({uniforms:this.copyUniforms,vertexShader:dn.vertexShader,fragmentShader:dn.fragmentShader,blending:qn,depthTest:!1,depthWrite:!1,transparent:!0}),this._oldClearColor=new Q,this._oldClearAlpha=1,this._basic=new ft,this._fsQuad=new so(null)}dispose(){for(let t=0;t<this.renderTargetsHorizontal.length;t++)this.renderTargetsHorizontal[t].dispose();for(let t=0;t<this.renderTargetsVertical.length;t++)this.renderTargetsVertical[t].dispose();this.renderTargetBright.dispose();for(let t=0;t<this.separableBlurMaterials.length;t++)this.separableBlurMaterials[t].dispose();this.compositeMaterial.dispose(),this.blendMaterial.dispose(),this._basic.dispose(),this._fsQuad.dispose()}setSize(t,s){let i=Math.round(t/2),n=Math.round(s/2);this.renderTargetBright.setSize(i,n);for(let o=0;o<this.nMips;o++)this.renderTargetsHorizontal[o].setSize(i,n),this.renderTargetsVertical[o].setSize(i,n),this.separableBlurMaterials[o].uniforms.invSize.value=new we(1/i,1/n),i=Math.round(i/2),n=Math.round(n/2)}render(t,s,i,n,o){t.getClearColor(this._oldClearColor),this._oldClearAlpha=t.getClearAlpha();const a=t.autoClear;t.autoClear=!1,t.setClearColor(this.clearColor,0),o&&t.state.buffers.stencil.setTest(!1),this.renderToScreen&&(this._fsQuad.material=this._basic,this._basic.map=i.texture,t.setRenderTarget(null),t.clear(),this._fsQuad.render(t)),this.highPassUniforms.tDiffuse.value=i.texture,this.highPassUniforms.luminosityThreshold.value=this.threshold,this._fsQuad.material=this.materialHighPassFilter,t.setRenderTarget(this.renderTargetBright),t.clear(),this._fsQuad.render(t);let c=this.renderTargetBright;for(let r=0;r<this.nMips;r++)this._fsQuad.material=this.separableBlurMaterials[r],this.separableBlurMaterials[r].uniforms.colorTexture.value=c.texture,this.separableBlurMaterials[r].uniforms.direction.value=ws.BlurDirectionX,t.setRenderTarget(this.renderTargetsHorizontal[r]),t.clear(),this._fsQuad.render(t),this.separableBlurMaterials[r].uniforms.colorTexture.value=this.renderTargetsHorizontal[r].texture,this.separableBlurMaterials[r].uniforms.direction.value=ws.BlurDirectionY,t.setRenderTarget(this.renderTargetsVertical[r]),t.clear(),this._fsQuad.render(t),c=this.renderTargetsVertical[r];this._fsQuad.material=this.compositeMaterial,this.compositeMaterial.uniforms.bloomStrength.value=this.strength,this.compositeMaterial.uniforms.bloomRadius.value=this.radius,this.compositeMaterial.uniforms.bloomTintColors.value=this.bloomTintColors,t.setRenderTarget(this.renderTargetsHorizontal[0]),t.clear(),this._fsQuad.render(t),this._fsQuad.material=this.blendMaterial,this.copyUniforms.tDiffuse.value=this.renderTargetsHorizontal[0].texture,o&&t.state.buffers.stencil.setTest(!0),this.renderToScreen?(t.setRenderTarget(null),this._fsQuad.render(t)):(t.setRenderTarget(i),this._fsQuad.render(t)),t.setClearColor(this._oldClearColor,this._oldClearAlpha),t.autoClear=a}_getSeparableBlurMaterial(t){const s=[];for(let i=0;i<t;i++)s.push(.39894*Math.exp(-.5*i*i/(t*t))/t);return new ct({defines:{KERNEL_RADIUS:t},uniforms:{colorTexture:{value:null},invSize:{value:new we(.5,.5)},direction:{value:new we(.5,.5)},gaussianCoefficients:{value:s}},vertexShader:`varying vec2 vUv;
				void main() {
					vUv = uv;
					gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
				}`,fragmentShader:`#include <common>
				varying vec2 vUv;
				uniform sampler2D colorTexture;
				uniform vec2 invSize;
				uniform vec2 direction;
				uniform float gaussianCoefficients[KERNEL_RADIUS];

				void main() {
					float weightSum = gaussianCoefficients[0];
					vec3 diffuseSum = texture2D( colorTexture, vUv ).rgb * weightSum;
					for( int i = 1; i < KERNEL_RADIUS; i ++ ) {
						float x = float(i);
						float w = gaussianCoefficients[i];
						vec2 uvOffset = direction * invSize * x;
						vec3 sample1 = texture2D( colorTexture, vUv + uvOffset ).rgb;
						vec3 sample2 = texture2D( colorTexture, vUv - uvOffset ).rgb;
						diffuseSum += (sample1 + sample2) * w;
						weightSum += 2.0 * w;
					}
					gl_FragColor = vec4(diffuseSum/weightSum, 1.0);
				}`})}_getCompositeMaterial(t){return new ct({defines:{NUM_MIPS:t},uniforms:{blurTexture1:{value:null},blurTexture2:{value:null},blurTexture3:{value:null},blurTexture4:{value:null},blurTexture5:{value:null},bloomStrength:{value:1},bloomFactors:{value:null},bloomTintColors:{value:null},bloomRadius:{value:0}},vertexShader:`varying vec2 vUv;
				void main() {
					vUv = uv;
					gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
				}`,fragmentShader:`varying vec2 vUv;
				uniform sampler2D blurTexture1;
				uniform sampler2D blurTexture2;
				uniform sampler2D blurTexture3;
				uniform sampler2D blurTexture4;
				uniform sampler2D blurTexture5;
				uniform float bloomStrength;
				uniform float bloomRadius;
				uniform float bloomFactors[NUM_MIPS];
				uniform vec3 bloomTintColors[NUM_MIPS];

				float lerpBloomFactor(const in float factor) {
					float mirrorFactor = 1.2 - factor;
					return mix(factor, mirrorFactor, bloomRadius);
				}

				void main() {
					gl_FragColor = bloomStrength * ( lerpBloomFactor(bloomFactors[0]) * vec4(bloomTintColors[0], 1.0) * texture2D(blurTexture1, vUv) +
						lerpBloomFactor(bloomFactors[1]) * vec4(bloomTintColors[1], 1.0) * texture2D(blurTexture2, vUv) +
						lerpBloomFactor(bloomFactors[2]) * vec4(bloomTintColors[2], 1.0) * texture2D(blurTexture3, vUv) +
						lerpBloomFactor(bloomFactors[3]) * vec4(bloomTintColors[3], 1.0) * texture2D(blurTexture4, vUv) +
						lerpBloomFactor(bloomFactors[4]) * vec4(bloomTintColors[4], 1.0) * texture2D(blurTexture5, vUv) );
				}`})}}ws.BlurDirectionX=new we(1,0);ws.BlurDirectionY=new we(0,1);const rn={name:"OutputShader",uniforms:{tDiffuse:{value:null},toneMappingExposure:{value:1}},vertexShader:`
		precision highp float;

		uniform mat4 modelViewMatrix;
		uniform mat4 projectionMatrix;

		attribute vec3 position;
		attribute vec2 uv;

		varying vec2 vUv;

		void main() {

			vUv = uv;
			gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );

		}`,fragmentShader:`

		precision highp float;

		uniform sampler2D tDiffuse;

		#include <tonemapping_pars_fragment>
		#include <colorspace_pars_fragment>

		varying vec2 vUv;

		void main() {

			gl_FragColor = texture2D( tDiffuse, vUv );

			// tone mapping

			#ifdef LINEAR_TONE_MAPPING

				gl_FragColor.rgb = LinearToneMapping( gl_FragColor.rgb );

			#elif defined( REINHARD_TONE_MAPPING )

				gl_FragColor.rgb = ReinhardToneMapping( gl_FragColor.rgb );

			#elif defined( CINEON_TONE_MAPPING )

				gl_FragColor.rgb = CineonToneMapping( gl_FragColor.rgb );

			#elif defined( ACES_FILMIC_TONE_MAPPING )

				gl_FragColor.rgb = ACESFilmicToneMapping( gl_FragColor.rgb );

			#elif defined( AGX_TONE_MAPPING )

				gl_FragColor.rgb = AgXToneMapping( gl_FragColor.rgb );

			#elif defined( NEUTRAL_TONE_MAPPING )

				gl_FragColor.rgb = NeutralToneMapping( gl_FragColor.rgb );

			#elif defined( CUSTOM_TONE_MAPPING )

				gl_FragColor.rgb = CustomToneMapping( gl_FragColor.rgb );

			#endif

			// color space

			#ifdef SRGB_TRANSFER

				gl_FragColor = sRGBTransferOETF( gl_FragColor );

			#endif

		}`};class Xr extends Ms{constructor(){super(),this.uniforms=vn.clone(rn.uniforms),this.material=new Ia({name:rn.name,uniforms:this.uniforms,vertexShader:rn.vertexShader,fragmentShader:rn.fragmentShader}),this._fsQuad=new so(this.material),this._outputColorSpace=null,this._toneMapping=null}render(t,s,i){this.uniforms.tDiffuse.value=i.texture,this.uniforms.toneMappingExposure.value=t.toneMappingExposure,(this._outputColorSpace!==t.outputColorSpace||this._toneMapping!==t.toneMapping)&&(this._outputColorSpace=t.outputColorSpace,this._toneMapping=t.toneMapping,this.material.defines={},Yn.getTransfer(this._outputColorSpace)===Na&&(this.material.defines.SRGB_TRANSFER=""),this._toneMapping===Ua?this.material.defines.LINEAR_TONE_MAPPING="":this._toneMapping===Fa?this.material.defines.REINHARD_TONE_MAPPING="":this._toneMapping===Oa?this.material.defines.CINEON_TONE_MAPPING="":this._toneMapping===pi?this.material.defines.ACES_FILMIC_TONE_MAPPING="":this._toneMapping===Ba?this.material.defines.AGX_TONE_MAPPING="":this._toneMapping===za?this.material.defines.NEUTRAL_TONE_MAPPING="":this._toneMapping===Ga&&(this.material.defines.CUSTOM_TONE_MAPPING=""),this.material.needsUpdate=!0),this.renderToScreen===!0?(t.setRenderTarget(null),this._fsQuad.render(t)):(t.setRenderTarget(s),this.clear&&t.clear(t.autoClearColor,t.autoClearDepth,t.autoClearStencil),this._fsQuad.render(t))}dispose(){this.material.dispose(),this._fsQuad.dispose()}}const Kr={name:"FXAAShader",uniforms:{tDiffuse:{value:null},resolution:{value:new we(1/1024,1/512)}},vertexShader:`

		varying vec2 vUv;

		void main() {

			vUv = uv;
			gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );

		}`,fragmentShader:`

		uniform sampler2D tDiffuse;
		uniform vec2 resolution;
		varying vec2 vUv;

		#define EDGE_STEP_COUNT 6
		#define EDGE_GUESS 8.0
		#define EDGE_STEPS 1.0, 1.5, 2.0, 2.0, 2.0, 4.0
		const float edgeSteps[EDGE_STEP_COUNT] = float[EDGE_STEP_COUNT]( EDGE_STEPS );

		float _ContrastThreshold = 0.0312;
		float _RelativeThreshold = 0.063;
		float _SubpixelBlending = 1.0;

		vec4 Sample( sampler2D  tex2D, vec2 uv ) {

			return texture( tex2D, uv );

		}

		float SampleLuminance( sampler2D tex2D, vec2 uv ) {

			return dot( Sample( tex2D, uv ).rgb, vec3( 0.3, 0.59, 0.11 ) );

		}

		float SampleLuminance( sampler2D tex2D, vec2 texSize, vec2 uv, float uOffset, float vOffset ) {

			uv += texSize * vec2(uOffset, vOffset);
			return SampleLuminance(tex2D, uv);

		}

		struct LuminanceData {

			float m, n, e, s, w;
			float ne, nw, se, sw;
			float highest, lowest, contrast;

		};

		LuminanceData SampleLuminanceNeighborhood( sampler2D tex2D, vec2 texSize, vec2 uv ) {

			LuminanceData l;
			l.m = SampleLuminance( tex2D, uv );
			l.n = SampleLuminance( tex2D, texSize, uv,  0.0,  1.0 );
			l.e = SampleLuminance( tex2D, texSize, uv,  1.0,  0.0 );
			l.s = SampleLuminance( tex2D, texSize, uv,  0.0, -1.0 );
			l.w = SampleLuminance( tex2D, texSize, uv, -1.0,  0.0 );

			l.ne = SampleLuminance( tex2D, texSize, uv,  1.0,  1.0 );
			l.nw = SampleLuminance( tex2D, texSize, uv, -1.0,  1.0 );
			l.se = SampleLuminance( tex2D, texSize, uv,  1.0, -1.0 );
			l.sw = SampleLuminance( tex2D, texSize, uv, -1.0, -1.0 );

			l.highest = max( max( max( max( l.n, l.e ), l.s ), l.w ), l.m );
			l.lowest = min( min( min( min( l.n, l.e ), l.s ), l.w ), l.m );
			l.contrast = l.highest - l.lowest;
			return l;

		}

		bool ShouldSkipPixel( LuminanceData l ) {

			float threshold = max( _ContrastThreshold, _RelativeThreshold * l.highest );
			return l.contrast < threshold;

		}

		float DeterminePixelBlendFactor( LuminanceData l ) {

			float f = 2.0 * ( l.n + l.e + l.s + l.w );
			f += l.ne + l.nw + l.se + l.sw;
			f *= 1.0 / 12.0;
			f = abs( f - l.m );
			f = clamp( f / l.contrast, 0.0, 1.0 );

			float blendFactor = smoothstep( 0.0, 1.0, f );
			return blendFactor * blendFactor * _SubpixelBlending;

		}

		struct EdgeData {

			bool isHorizontal;
			float pixelStep;
			float oppositeLuminance, gradient;

		};

		EdgeData DetermineEdge( vec2 texSize, LuminanceData l ) {

			EdgeData e;
			float horizontal =
				abs( l.n + l.s - 2.0 * l.m ) * 2.0 +
				abs( l.ne + l.se - 2.0 * l.e ) +
				abs( l.nw + l.sw - 2.0 * l.w );
			float vertical =
				abs( l.e + l.w - 2.0 * l.m ) * 2.0 +
				abs( l.ne + l.nw - 2.0 * l.n ) +
				abs( l.se + l.sw - 2.0 * l.s );
			e.isHorizontal = horizontal >= vertical;

			float pLuminance = e.isHorizontal ? l.n : l.e;
			float nLuminance = e.isHorizontal ? l.s : l.w;
			float pGradient = abs( pLuminance - l.m );
			float nGradient = abs( nLuminance - l.m );

			e.pixelStep = e.isHorizontal ? texSize.y : texSize.x;

			if (pGradient < nGradient) {

				e.pixelStep = -e.pixelStep;
				e.oppositeLuminance = nLuminance;
				e.gradient = nGradient;

			} else {

				e.oppositeLuminance = pLuminance;
				e.gradient = pGradient;

			}

			return e;

		}

		float DetermineEdgeBlendFactor( sampler2D  tex2D, vec2 texSize, LuminanceData l, EdgeData e, vec2 uv ) {

			vec2 uvEdge = uv;
			vec2 edgeStep;
			if (e.isHorizontal) {

				uvEdge.y += e.pixelStep * 0.5;
				edgeStep = vec2( texSize.x, 0.0 );

			} else {

				uvEdge.x += e.pixelStep * 0.5;
				edgeStep = vec2( 0.0, texSize.y );

			}

			float edgeLuminance = ( l.m + e.oppositeLuminance ) * 0.5;
			float gradientThreshold = e.gradient * 0.25;

			vec2 puv = uvEdge + edgeStep * edgeSteps[0];
			float pLuminanceDelta = SampleLuminance( tex2D, puv ) - edgeLuminance;
			bool pAtEnd = abs( pLuminanceDelta ) >= gradientThreshold;

			for ( int i = 1; i < EDGE_STEP_COUNT && !pAtEnd; i++ ) {

				puv += edgeStep * edgeSteps[i];
				pLuminanceDelta = SampleLuminance( tex2D, puv ) - edgeLuminance;
				pAtEnd = abs( pLuminanceDelta ) >= gradientThreshold;

			}

			if ( !pAtEnd ) {

				puv += edgeStep * EDGE_GUESS;

			}

			vec2 nuv = uvEdge - edgeStep * edgeSteps[0];
			float nLuminanceDelta = SampleLuminance( tex2D, nuv ) - edgeLuminance;
			bool nAtEnd = abs( nLuminanceDelta ) >= gradientThreshold;

			for ( int i = 1; i < EDGE_STEP_COUNT && !nAtEnd; i++ ) {

				nuv -= edgeStep * edgeSteps[i];
				nLuminanceDelta = SampleLuminance( tex2D, nuv ) - edgeLuminance;
				nAtEnd = abs( nLuminanceDelta ) >= gradientThreshold;

			}

			if ( !nAtEnd ) {

				nuv -= edgeStep * EDGE_GUESS;

			}

			float pDistance, nDistance;
			if ( e.isHorizontal ) {

				pDistance = puv.x - uv.x;
				nDistance = uv.x - nuv.x;

			} else {

				pDistance = puv.y - uv.y;
				nDistance = uv.y - nuv.y;

			}

			float shortestDistance;
			bool deltaSign;
			if ( pDistance <= nDistance ) {

				shortestDistance = pDistance;
				deltaSign = pLuminanceDelta >= 0.0;

			} else {

				shortestDistance = nDistance;
				deltaSign = nLuminanceDelta >= 0.0;

			}

			if ( deltaSign == ( l.m - edgeLuminance >= 0.0 ) ) {

				return 0.0;

			}

			return 0.5 - shortestDistance / ( pDistance + nDistance );

		}

		vec4 ApplyFXAA( sampler2D  tex2D, vec2 texSize, vec2 uv ) {

			LuminanceData luminance = SampleLuminanceNeighborhood( tex2D, texSize, uv );
			if ( ShouldSkipPixel( luminance ) ) {

				return Sample( tex2D, uv );

			}

			float pixelBlend = DeterminePixelBlendFactor( luminance );
			EdgeData edge = DetermineEdge( texSize, luminance );
			float edgeBlend = DetermineEdgeBlendFactor( tex2D, texSize, luminance, edge, uv );
			float finalBlend = max( pixelBlend, edgeBlend );

			if (edge.isHorizontal) {

				uv.y += edge.pixelStep * finalBlend;

			} else {

				uv.x += edge.pixelStep * finalBlend;

			}

			return Sample( tex2D, uv );

		}

		void main() {

			gl_FragColor = ApplyFXAA( tDiffuse, resolution.xy, vUv );

		}`},Ce=(x,t,s=1)=>new Q().setHSL(x.h,Math.min(.94,Math.max(.48,x.s)*s),t,Ke),zs=x=>"#"+x.getHexString(),Jo=(x,t)=>({lights:[Ce(x,.66),Ce(t,.69),Ce(x,.89,.65),Ce(x,.61),Ce(t,.78),Ce(x,.59,1.6),Ce(t,.81)],cream:zs(Ce(x,.93,.85)),gold:zs(Ce(t,.62,1.8)),cold:zs(Ce(x,.64,1.65)),dark:zs(Ce(x,.075)),screen:zs(Ce(x,.19)),bulb:Ce(x,.81,.85)});function xi(x,t,s,i){return{primary:Ce(x,.65,1.35),accent:Ce(s,.68,1.35),front:Jo(x,t),back:Jo(s,i)}}function Yr(x){if(!x)return null;const t=n=>new Q(n).getHSL({},Ke),s=t(x.dominant),i=x.palette.map(t).find(({h:n,s:o})=>{const a=Math.abs(n-s.h);return o>.15&&Math.min(a,1-a)>.075})??{...s,h:s.h+.1};return xi(s,i,i,s)}function qr(x=Math.random(),t=null){const s=Math.abs(Number(x)||0),i=Math.sin(s*127.1+311.7)*43758.5453123;let n=(Math.floor((i-Math.floor(i))*4294967296)^2654435769)>>>0;const o=()=>{n=n+1831565813|0;let h=Math.imul(n^n>>>15,1|n);return h=h+Math.imul(h^h>>>7,61|h)^h,((h^h>>>14)>>>0)/4294967296},a=(h,v)=>{const b=Math.abs(h-v)%1;return Math.min(b,1-b)};let c=[];for(let h=0;h<60;h++){c=[];let v=0;for(;c.length<4&&v++<160;){const b=o();c.every(g=>a(g,b)>.085)&&c.push(b)}if(!(c.length<4)&&(!t||a(c[0],t.a)>.045&&a(c[2],t.b)>.045))break}for(;c.length<4;)c.push(o());const r=h=>({h,s:.66+o()*.26,l:.64}),u=xi(r(c[0]),r(c[1]),r(c[2]),r(c[3]));return u.hues=c.slice(),u}const Qr=`
  uniform vec2 lensFault;
  float hashBand(vec2 p) {
    return fract(52.982 * fract(dot(p, vec2(.06711056,.00583715))));
  }
  vec2 slip(vec2 uv, out float split, out float scan) {
    float power = lensFault.x;
    split = 0.;
    scan = 0.;
    if (power < .001) return uv;
    float tick = floor(lensFault.y * 26.);
    float strip = hashBand(vec2(floor(uv.y * 22.), tick));
    float line = hashBand(vec2(floor(uv.y * 130.), tick + 19.));
    float sweep = abs(fract(uv.y + lensFault.y * 2.4) - .5);
    float catchUp = 1. - smoothstep(.01, .085, sweep);
    float dx = (strip - .5) * (.012 + .11 * step(.78, strip))
             - .039 * catchUp - .027 * step(.94, line);
    float edge = smoothstep(0., .10, min(uv.x, 1. - uv.x));
    split = power * edge * (.004 + .22 * abs(dx));
    scan = power * (.16 * step(.92, line) + .18 * catchUp);
    return uv + vec2(dx * edge * power, 0.);
  }
`,$r=`
  uniform vec3 lensTurn; // x: power 0..1, y: mode index, z: time+seed
  vec2 turnUV(vec2 uv, out float split) {
    split = 0.;
    float power = lensTurn.x;
    if (power < .001) return uv;
    int mode = int(lensTurn.y + .5);
    float t = lensTurn.z;
    vec2 q = uv - .5;
    vec2 r = uv;
    if (mode == 0) {
      // Horizontal band slip, wider swaths than the idle glitch.
      float band = floor(uv.y * 16. + hashBand(vec2(t * 37.1, 1.7)) * 4.);
      float h = hashBand(vec2(band, floor(t * 18.)));
      r.x += (h - .5) * .12 * power * step(.35, h) + sin(uv.y * 40. + t * 23.) * .006 * power;
      split = power * (.007 + .03 * abs(r.x - uv.x));
    } else if (mode == 1) {
      // Vertical roll plus a diagonal shear.
      r.y = fract(r.y + (uv.x - .5) * .15 * power + t * .1 * power);
      r.x += (r.y - .5) * .035 * power;
      split = power * .014;
    } else if (mode == 2) {
      // Slow chromatic prism breathing zoom.
      float z = 1. - .032 * power * sin(t * 2.4 + uv.y * 3.);
      r = .5 + q * z;
      split = power * .02;
    } else if (mode == 3) {
      // Gentle barrel zoom with a slow swirl.
      float a = power * .03 * sin(t * 2. + uv.x * 4.);
      float c = cos(a), s = sin(a);
      r = .5 + mat2(c, -s, s, c) * q * (1. - .032 * power);
      split = power * .008;
    } else if (mode == 4) {
      // Horizontal strips shuffled sideways.
      float rows = 20.;
      float row = floor(uv.y * rows);
      float h = hashBand(vec2(row, floor(t * 22.)));
      r.x = fract(r.x + (h - .5) * .22 * power * step(.45, h));
      split = power * .022;
    } else if (mode == 5) {
      // Soft water-ripple warp.
      r.x += sin(uv.y * 36. + t * 21.) * .015 * power;
      r.y += sin(uv.x * 27. + t * 17.) * .01 * power;
      split = power * .013;
    } else if (mode == 6) {
      // Pixel-block mosaic sampling.
      vec2 cells = vec2(1.7777, 1.) * mix(180., 64., power);
      vec2 cell = floor(uv * cells);
      vec2 cellUV = (cell + .5) / cells;
      float h = hashBand(cell + floor(t * 16.));
      r = mix(uv, cellUV, step(.68, h) * power * .9);
      split = power * .02;
    } else {
      // Mirrored kaleidoscope fold.
      vec2 p = abs(fract(uv * vec2(1.8, 1.) + vec2(t * .05, 0.)) - .5);
      r = mix(uv, p, .26 * power);
      r.x += sin(uv.y * 22. + t * 16.) * .012 * power;
      split = power * .018;
    }
    return clamp(r, .001, .999);
  }
`,Zr=`
  vec2 tvUV = vMapUv;
  vec2 tvDx = dFdx(vMapUv), tvDy = dFdy(vMapUv);
  float fault = signalFX.x;
  float remaining = signalFX.y;
  float oldWeight = 0.;
  float oldMask = 1.;
  float newMask = 1.;
  vec2 oldUV = tvUV;
  vec2 ghostUV = tvUV;
  float ghostAmt = 0.;
  float styleSplit = 0.;
  float invNew = 0.;
  float flashNew = 0.;
  float tear = 0.;
  if (remaining > .001 && handoff.x > .001 && lyricWipe.z > 0.) {
    // Each lyric TV draws its own glitch entrance/exit from a pool of 12
    // styles. remaining runs 1 -> 0 over the cut; t runs 0 -> 1 with it.
    float t = 1. - remaining;
    float amp = clamp(handoff.x, 0., 1.);
    float rem = remaining * remaining * amp;
    float id = floor(glitchStyle.x + .5);
    float gv = glitchStyle.y;
    float gd = glitchStyle.z < 0. ? -1. : 1.;
    float ga = glitchStyle.w;
    float k = 1. - pow(1. - t, 2.);
    oldWeight = handoff.y * (1. - smoothstep(0., .46, t));
    if (id < .5) {
      // 0: vertical roll + slice tearing
      tvUV.y += gd * rem * (.55 + .25 * ga);
      tvUV.y += rem * .018 * sin(vMapUv.x * 20. + t * 34. + gv * 6.28);
      tvUV.x += remaining * .02 * sin(vMapUv.y * 26. + t * 40.);
      oldUV.y -= gd * k * (.42 + .2 * ga);
      oldWeight = handoff.y * (1. - smoothstep(.02, .5 + .12 * ga, t));
      styleSplit = rem * .035;
      float sl = floor(vMapUv.y * 18. + gv * 3.);
      float r = fract(sin(sl * 12.9898 + gv * 78.233) * 43758.5453);
      tvUV.x += remaining * step(.74, r) * (r - .6) * .26 * amp;
    } else if (id < 1.5) {
      // 1: horizontal whip with motion smear
      tvUV.x += gd * rem * (.62 + .18 * ga);
      tvUV.x += rem * .035 * sin(vMapUv.y * 70. + t * 46.);
      tvUV.y += rem * .012 * sin(vMapUv.y * 26. + gv * 5.);
      tvUV.x += remaining * step(.8, fract(vMapUv.y * 22. + gv)) * .06 * amp;
      oldUV.x -= gd * k * (.5 + .16 * ga);
      ghostAmt = clamp(rem * 1.15, 0., .72);
      ghostUV = tvUV - vec2(gd * (.09 + .03 * ga), 0.);
      styleSplit = rem * .04;
    } else if (id < 2.5) {
      // 2: horizontal slice shred with missing blocks
      float slices = 15. + floor(ga * 3.) * 3.;
      float sy = floor(vMapUv.y * slices);
      float tick = floor(t * 16.);
      float r = fract(sin(sy * 12.9898 + gv * 78.233 + tick * 3.71) * 43758.5453);
      float r0 = fract(sin(sy * 4.531 + gv * 37.719) * 43758.5453);
      float sh = (r - .5) * step(.35, r) * 2.;
      tvUV.x += sh * rem * .5;
      tvUV.x += remaining * .03 * sin(vMapUv.y * 44. + t * 50.);
      oldUV.x -= sh * k * .34 * amp;
      float hole = step(.82, r0);
      oldWeight = handoff.y * (1. - smoothstep(.02, .58, t)) * (1. - hole * (1. - smoothstep(0., .18, t)));
      newMask = mix(1., smoothstep(.1, .42, t), hole);
      styleSplit = rem * .06;
    } else if (id < 3.5) {
      // 3: chroma ghost / channel separation
      tvUV.x += gd * (.018 * remaining + .012 * sin(vMapUv.y * 50. + t * 30.) * remaining) * amp;
      tvUV.y += rem * .01 * sin(vMapUv.x * 16. + gv * 6.);
      oldUV.x -= gd * (.045 + .03 * ga) * k;
      oldWeight = handoff.y * (1. - smoothstep(.04, .5, t));
      styleSplit = rem * (.11 + .05 * ga);
      tear = max(tear, remaining * step(.55, fract(vMapUv.y * 34. + gv * 7.)));
    } else if (id < 4.5) {
      // 4: zoom punch with a slight twist
      float s = remaining * remaining * amp;
      float zoom = 1. + s * (.5 + .25 * ga);
      float ang = s * gd * .18;
      float cs = cos(ang), sn = sin(ang);
      vec2 c = tvUV - vec2(.5, .5);
      tvUV = vec2(.5, .5) + vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs) * zoom;
      tvUV.y += s * .02 * sin(vMapUv.x * 18. + gv * 6.);
      float z2 = 1. + k * .22 * amp;
      vec2 oc = oldUV - vec2(.5, .5);
      oldUV = vec2(.5, .5) + oc * z2;
      oldUV.x += gd * k * .1 * amp;
      oldWeight = handoff.y * (1. - smoothstep(.02, .52, t));
      styleSplit = s * .05;
    } else if (id < 5.5) {
      // 5: CRT collapse to a bright line, then unfold
      float cy = .5 + gd * .04;
      float bandNew = .5 * k;
      float bandOld = .5 * (1. - k);
      float dn = abs(vMapUv.y - cy);
      newMask = 1. - smoothstep(bandNew - .015, bandNew + .015, dn);
      oldMask = 1. - smoothstep(bandOld - .015, bandOld + .015, dn);
      tvUV.x += gd * (1. - k) * .12 * amp;
      oldUV.x -= gd * k * .12 * amp;
      oldWeight = handoff.y * (1. - smoothstep(.62, .86, t));
      flashNew = sin(3.14159 * clamp(t, 0., 1.)) * amp * 1.25;
      styleSplit = remaining * .03;
    } else if (id < 6.5) {
      // 6: block dissolve with shuffled cells
      vec2 cells = vec2(17. + floor(ga * 4.), 12.);
      vec2 cell = floor(vMapUv * cells);
      float r = fract(sin(dot(cell, vec2(127.1, 311.7)) + gv * 57.3) * 43758.5453);
      float r2 = fract(r * 91.7 + ga);
      float th = .08 + r * .7;
      newMask = 1. - smoothstep(th, th + .14, remaining);
      float th2 = .12 + r2 * .72;
      oldMask = smoothstep(th2, th2 + .12, remaining);
      vec2 cellSize = vec2(1., 1.) / cells;
      vec2 shift = (vec2(r, fract(r * 7.3 + gv)) - vec2(.5, .5)) * cellSize * remaining * 1.6 * amp;
      tvUV = vMapUv + shift;
      oldUV = vMapUv - shift * .7;
      oldWeight = handoff.y * (1. - smoothstep(.82, .98, t));
      styleSplit = remaining * .015;
      tear = max(tear, remaining * step(.6, r));
    } else if (id < 7.5) {
      // 7: tape wrap roll with split seam
      tvUV.y = fract(vMapUv.y + gd * remaining * (.32 + .3 * ga) * amp);
      tvUV.x += remaining * .03 * sin(vMapUv.y * 30. + t * 24.) * amp;
      oldUV.y = fract(vMapUv.y - gd * k * (.28 + .24 * ga) * amp);
      oldUV.x -= remaining * .02 * amp;
      oldWeight = handoff.y * (1. - smoothstep(.16, .5, t));
      styleSplit = remaining * (.05 + .04 * ga);
      ghostAmt = remaining * remaining * .5 * amp;
      ghostUV = tvUV - vec2(0., gd * .06);
      tear = max(tear, remaining * step(.7, fract(vMapUv.y * 21. + gv * 5.)));
    } else if (id < 8.5) {
      // 8: sine wave ripple
      float s = remaining * remaining * amp;
      tvUV.x += sin(vMapUv.y * 26. + t * 34. + gv * 6.28) * .055 * s;
      tvUV.y += sin(vMapUv.y * 11. + t * 20.) * .014 * s;
      tvUV.x += (vMapUv.y - .5) * .06 * s;
      oldUV.x -= sin(vMapUv.y * 22. - t * 28.) * .075 * k * amp;
      oldUV.y += cos(vMapUv.y * 15. + gv * 5.) * .022 * k * amp;
      oldWeight = handoff.y * (1. - smoothstep(.05, .52, t));
      styleSplit = rem * (.04 + .04 * ga);
    } else if (id < 9.5) {
      // 9: horizontal blind shutter
      float rows = 7. + floor(ga * 3.) * 2.;
      float ry = fract(vMapUv.y * rows);
      float r = fract(sin(floor(vMapUv.y * rows) * 91.7 + gv * 37.) * 43758.5453);
      float d = abs(ry - .5);
      newMask = step(d, clamp(t * 1.55 - r * .28, 0., 1.) * .5);
      oldMask = step(d, clamp(1. - t * 1.9 - r * .2, 0., .5));
      tvUV.x += (r - .5) * remaining * .08 * amp;
      oldUV.x -= (r - .5) * remaining * .08 * amp;
      oldWeight = handoff.y * (1. - smoothstep(.72, .97, t));
      styleSplit = remaining * .05 * amp;
    } else if (id < 10.5) {
      // 10: inverted strobe flash
      float s = remaining * remaining * amp;
      tvUV.x += gd * sin(t * 42. + gv * 6.28) * .045 * s;
      tvUV.y += cos(t * 33. + gv * 4.) * .02 * s;
      oldUV.x -= gd * k * .1 * amp;
      oldWeight = handoff.y * (1. - smoothstep(.02, .42, t));
      float strobe = step(.42, fract(t * 6. + gv));
      invNew = clamp(remaining * 1.4, 0., 1.) * amp * strobe;
      flashNew = remaining * remaining * remaining * amp * 1.1;
      styleSplit = s * .07;
    } else {
      // 11: heat melt / vertical drip
      float s = remaining * remaining * amp;
      tvUV.x += sin(vMapUv.y * 44. + t * 22. + gv * 6.) * .04 * s + gd * .07 * s;
      tvUV.y += (vMapUv.y - .5) * .05 * s;
      oldUV.x -= gd * .1 * k * amp;
      oldUV.y -= .04 * k * amp;
      oldWeight = handoff.y * (1. - smoothstep(.02, .5, t));
      ghostAmt = clamp(remaining * .85 * amp, 0., .7);
      ghostUV = tvUV + vec2(.012 * sin(vMapUv.y * 60.), .05 + .03 * ga);
      styleSplit = remaining * .05 * amp;
      tear = max(tear, remaining * step(.68, fract(vMapUv.y * 26. + gv * 9.)));
    }
  }
  if (fault > .001) {
    float tickTV = floor(glassTime * 24.) + signalFX.w;
    float groupTV = floor(vMapUv.y * 17.);
    float nTV = fract(sin(dot(vec2(groupTV,tickTV),vec2(12.9898,78.233))) * 43758.54);
    float bandTV = 1. - smoothstep(.01,.098,abs(fract(vMapUv.y - glassTime * 1.8 + signalFX.w) - .5));
    tear = max(tear, max(bandTV, step(.77, nTV)));
    tvUV.x += fault * (tear * (.034 + .11 * (nTV - .5)) + .003 * sin(tickTV + vMapUv.y * 308.));
  }
  vec4 tvPixel = signalMain(tvUV, tvDx, tvDy);
  if (ghostAmt > .001) {
    vec4 ghostPixel = signalMain(ghostUV, tvDx, tvDy);
    tvPixel.rgb = mix(tvPixel.rgb, ghostPixel.rgb, ghostAmt);
  }
  if (fault > .001 || styleSplit > .001) {
    vec2 splitTV = vec2(styleSplit + fault * (.008 + .028 * tear), 0.);
    tvPixel.r = signalMain(tvUV + splitTV, tvDx, tvDy).r;
    tvPixel.b = signalMain(tvUV - splitTV, tvDx, tvDy).b;
  }
  if (invNew > .001) tvPixel.rgb = mix(tvPixel.rgb, vec3(1.) - tvPixel.rgb, invNew);
  if (flashNew > .001) tvPixel.rgb += vec3(.62,.82,1.) * flashNew * newMask;
  if (fault > .001) {
    vec2 cellTV = floor(vMapUv * vec2(308.,164.)) + floor(glassTime * 32.);
    float snowTV = fract(52.982 * fract(dot(cellTV,vec2(.06711056,.00583715))));
    tvPixel.rgb += vec3(.64,.87,1.) * fault * (.045 + .38 * tear) * snowTV * snowTV;
  }
  if (lyricWipe.z > 0.) {
    tvPixel.rgb *= newMask;
    float row = step(.5,tvUV.y)*step(1.5,lyricWipe.z);
    float x = 1. - tvUV.x + (.09*400./512.) * tvUV.y;
    float cursor = mix(lyricWipe.x,lyricWipe.y,row);
    float feather = max(.012,1.15*fwidth(x));
    float sung = smoothstep(-feather,feather,cursor-x);
    float letter = smoothstep(.09,.36,min(tvPixel.g,tvPixel.b));
    float spark = exp(-abs(cursor-x)*36.) * mix(singing.x,singing.y,row);
    tvPixel.rgb *= mix(vec3(1.),ink,sung*letter);
    tvPixel.rgb += letter * spark * (.27*ink+.12);
    if (oldWeight > .001) {
      vec3 prior = signalPrev(oldUV,tvDx,tvDy).rgb;
      float oldLetter = smoothstep(.09,.36,min(prior.g,prior.b));
      prior *= mix(vec3(1.),ink,oldLetter);
      tvPixel.rgb = mix(tvPixel.rgb,prior * oldMask,oldWeight);
    }
  }
  diffuseColor *= tvPixel;
`,Jr=12;function Kn(x){return x=Math.imul(x^x>>>16,2246822507),x=Math.imul(x^x>>>13,3266489909),(x^x>>>16)>>>0}function el(x,t,s,i=0){const n=Math.imul(i|0,2246822507)>>>0,o=Kn((x+1)*7919+(t+1)*104729+(s+2)*1299709+n>>>0),a=Kn(o^2654435769),c=Kn(a+2135587861);return{id:o%Jr,gv:(a&65535)/65535,gd:a>>>16&1?-1:1,ga:(a>>>20&4095)/4095,delay:(c&65535)/65535*.16}}function tl(x,t,s,i){const{no:n,mat:o,tile:a,lyric:c}=x,r=c?t.screenFx?.[a>=0?a:4]:null,u=c&&r?r.phase:t.change,h=c?el(n,r?r.index:t.index,a,r?r.seed:0):null,v=h&&c&&!r?h.delay*t.transition:0,b=Math.min(1,Math.max(0,u/Math.max(.35,1-v))),g=b*b*(3-2*b),k=c?b:0,O=c?r?r.amp:t.transition:0,N=c?(r?r.prev:!1)&&!!t.previous:!1;o.handoff.value.set(O,N?Math.min(1,O*3):0),h?o.style.value.set(h.id,h.gv,h.gd,h.ga):o.style.value.set(0,0,1,0);const F=n*47%101/101;let j=g*(c?.32:1.1)+s*(c?.2:.84);if(!c){const B=(t.time*.28+F)%1;B<.055&&(j+=Math.sin(B*Math.PI/.055)*(.68+.42*i))}o.fx.value.set(Math.min(1,j)*t.glitch,k,(r?r.index:t.index)%3,F)}const yi=`
  uniform vec4 beamBase[4]; // ground centre and radius
  uniform vec3 beamUp[4];
  uniform vec4 beamTint[4]; // linear radiance and foreground attenuation
  uniform float rigPower;
`,sl=`
  ${yi}
  uniform sampler2D stageDepth;
  uniform mat4 viewToWorld, clipToView;

  vec3 eyeToSurface(vec2 uv) {
    uv = clamp(uv, 0., 1.);
    float z = texture2D(stageDepth, uv).r;
    vec4 hit = clipToView * vec4(uv * 2. - 1., z * 2. - 1., 1.);
    return hit.xyz / hit.w;
  }

  vec3 litMist(vec2 uv, vec2 blur) {
    if (rigPower <= 0.) return vec3(0.);
    vec3 eye = viewToWorld[3].xyz;
    vec3 path = mat3(viewToWorld) * eyeToSurface(uv);
    float stopAt = max(.001, length(path));
    vec3 ray = path / stopAt;
    vec3 result = vec3(0.);
    // Blur the occlusion along the same shutter path as the stage. Keep
    // separate depths at silhouettes so a far wall never moves a near edge.
    vec4 stops = vec4(stopAt);
    if (dot(blur,blur) > 1.e-8) {
      stops = vec4(length(eyeToSurface(uv - .8 * blur)), length(eyeToSurface(uv - .4 * blur)),
                   length(eyeToSurface(uv + .4 * blur)), length(eyeToSurface(uv + .8 * blur)));
    }

    for (int i = 0; i < 4; ++i) {
      vec3 axis = beamUp[i];
      vec3 rel = eye - beamBase[i].xyz;
      vec3 across = rel - axis * dot(rel, axis);
      vec3 slope = ray - axis * dot(ray, axis);
      // Closest approach to the beam, including a gentle vertical falloff.
      // This keeps the integral bounded even when looking along its axis.
      float spread = dot(slope, slope) + .042 * ray.y * ray.y + .002;
      float mid = -(dot(across, slope) + .042 * (rel.y - 3.6) * ray.y) / spread;
      float h = rel.y + mid * ray.y;
      // Diffuse the high end before it can narrow to a visible emitter.
      float radius = beamBase[i].w * clamp(1. - h / 12., .46, 1.);
      vec3 delta = across + slope * mid;
      float r2 = dot(delta, delta) / (radius * radius);
      float span = radius * inversesqrt(spread);
      // Approximate the integrated Gaussian between the eye and the first
      // opaque surface. A foreground object obscures only the mist behind it.
      float visible = smoothstep(-span, span, stopAt - mid)
                    + dot(smoothstep(-span, span, stops - mid), vec4(1.));
      // Stop the beam at its aim point instead of letting the cone run
      // through the tower to the floor behind it.
      float along = dot(rel + mid * ray, axis);
      float ending = smoothstep(-.95, .42, along);
      float coverage = smoothstep(-span, span, mid - .62) * visible * ending * .2;
      float altitude = smoothstep(-.55, 1.45, h) * (1. - smoothstep(4.3, 10.6, h));
      float fog = .74 * exp(-4.6 * r2) + .26 * exp(-1.42 * r2);
      float density = mix(.52, 1.35, smoothstep(.1, 5., h));
      result += beamTint[i].rgb * beamTint[i].a * fog * coverage * altitude * density;
    }
    return result * .32;
  }
`,nl=`
  ${yi}
  vec3 poolLight(vec3 p) {
    vec3 c = vec3(0.);
    if (rigPower <= 0.) return c;
    for (int i = 0; i < 4; ++i) {
      vec3 d = p - beamBase[i].xyz;
      vec3 ortho = d - beamUp[i] * dot(d, beamUp[i]);
      float radius = beamBase[i].w;
      float r2 = dot(ortho, ortho) / (radius * radius);
      c += beamTint[i].rgb * (.29 * exp(-3.8 * r2) + .065 * exp(-1.24 * r2));
    }
    return c;
  }
`;function ol(x){const t=[],s={beamBase:{value:[]},beamUp:{value:[]},beamTint:{value:[]},rigPower:{value:0}};for(const Z of[-1,1])for(const le of[-1,1]){const re=new xn(16777215,0,26,.16,.9,2);re.position.set(le*5.85,12,Z*6.15),x.add(re,re.target);const ce=new Ts,me=new H,ne=new Ts;s.beamBase.value.push(ce),s.beamUp.value.push(me),s.beamTint.value.push(ne),t.push({index:t.length,x:le,z:Z,light:re,base:ce,up:me,tint:ne,cold:new Q(le*Z>0?7396607:10197759),warm:new Q(le*Z>0?16750937:16770220)})}const i=new Q(1,1,1),n=(Z,le,re)=>Math.min(re,Math.max(le,Z)),o=[[[-1.75,2.95,1.15],[1.7,1.25,1.25],[-1.7,1.15,1.25],[1.75,2.95,1.15]],[[-.95,3.15,1.05],[.95,3.15,1.05],[-1.8,1.05,1.45],[1.8,1.05,1.45]],[[-1.75,1.25,1.25],[1.75,2.95,1.15],[-1.75,2.95,1.15],[1.75,1.25,1.25]],[[-.55,3.15,1.05],[.55,3.15,1.05],[-.55,1.35,1.32],[.55,1.35,1.32]],[[-1.8,2.85,1.22],[1.8,2.85,1.22],[-1.8,1.2,1.32],[1.8,1.2,1.32]],[[-1.65,3,1.15],[-.85,1.45,1.26],[.85,1.65,1.2],[1.65,3,1.15]]],a=o.length,c=(1<<a)-1;function r(Z){const le=[];for(let re=0;re<a;re++)Z&1<<re&&le.push(re);return le.length?le:Array.from({length:a},(re,ce)=>ce)}function u(Z,le,re){const ce=r(re);if(ce.length===1)return ce[0];const me=ce.filter(Ve=>Ve!==Z);let ne=le+2654435769>>>0;return ne=Math.imul(ne^ne>>>16,2246822507)>>>0,ne=Math.imul(ne^ne>>>13,3266489909)>>>0,ne=(ne^ne>>>16)>>>0,me[ne%me.length]}function h(Z,le,re){const ce=r(le);if(!re)return ce[Z%ce.length];let me=ce[0];for(let ne=1;ne<=Z;ne++)me=u(me,ne,le);return me}function v(Z,le,re,ce){const me=r(re);return me.length===1?me[0]:ce?u(Z,le,re):me[(me.indexOf(Z)+1)%me.length]}let b=-1,g=.52,k=0,O=0,N=0,F=0,j=0,B=0,D=.2,te=-10,Me=0,ae=c,pe=8,he=!0,Se=!1,Ae=0,bt=0;function gs(Z,le,re,ce,me,ne){ae=re,pe=ce,he=me,Se=ne,b=Z,g=.52,k=Math.max(0,Math.floor(Z/g)),F=Z-k*g;const Ve=Math.floor(k/pe);Ae=0,bt=0,O=h(Se?0:Ve,ae,he),N=!Se&&Ve>0?h(Ve-1,ae,he):O,j=Se?0:F+(k-Ve*pe)*g,D=Me=le,te=-10,B=Math.exp(-F*5.2)*(.62+.38*Math.min(1,le))}function Ge(Z){k+=1,F=0,B=Math.max(B,.62+.38*Math.min(1,Z)),!Se&&k%pe===0&&(N=O,O=v(N,k/pe,ae,he),j=0)}function Tt(Z,le,re,ce,me,ne,Ve,_s=0,He={}){s.rigPower.value=ne;const Ee=n(me||0,0,1.6),Ie=n(_s||0,0,1.5),Ye=n(Math.round(He.styles??c),1,c)||c,ke=n(Math.round(He.every??8),1,16),St=He.random!==!1,Ut=n(He.audio??1,0,1.5),wt=He.audioOff===!0,Mt=He.styleSource==="sound",se=He.beamSource==="sound",qe=.5+n(He.glide??.8,0,1)*3.5;if(b<0||Z<b-.05||Z-b>.35)gs(Z,Ie,Ye,ke,St,Mt);else if(Ye!==ae||ke!==pe||St!==he||Mt!==Se){const Ne=Mt!==Se,$e=ke!==pe,Ze=Ye!==ae||St!==he;ae=Ye,pe=ke,he=St;const ge=r(Ye);if(Ne)if(Se=Mt,N=O,Ae=0,Se)bt=0,O=h(0,ae,he),j=0;else{const _e=Math.floor(k/pe);O=h(_e,ae,he),j=F+(k-_e*pe)*g}else if($e&&!Se){const _e=Math.floor(k/pe);N=O,O=h(_e,ae,he),j=F+(k-_e*pe)*g}else if(Ze&&!ge.includes(O)){const _e=ge;N=O,O=_e[0]===O?_e[Math.min(1,_e.length-1)]:_e[0],j=0}else Ze&&!ge.includes(N)&&(N=O)}const ht=n(Z-b,0,.08);if(b=Z,ht>0&&(F+=ht,j+=ht,D+=(Ie-D)*n(ht*1.1,0,1),Ie>D*1.26+.04&&Ie>.14&&Ie>Me+.015&&F>Math.max(.3,g*.55)&&Z-te>.3?(F>.3&&F<.8&&(g+=(F-g)*.28),te=Z,Ge(Ie)):F>=g&&Ge(Ie),B*=Math.exp(-ht*5.2),Mt))for(Ae+=ht*(.45+1.55*n(Ie,0,1.25))/.52;Ae>=pe;)Ae-=pe,bt+=1,N=O,O=v(N,bt,ae,he),j=0;Me=Ie;const qt=wt?1.6:n(Ee*Ut,0,1.6),Ft=n(Math.max(0,qt-.06)*1.8,0,2.2),Ot=wt?1:B*n(Ut,0,1.5),Qe=wt?1:B*(.35+.65*n(Ee,0,1.2))*Ut,Hs=se?0:Qe,js=wt?3:n(se?.32+1.15*Ft+.95*Ot:.36+1.3*Ft+1.5*Qe,0,3),Ws=Math.max(.3,Math.min(qe,ke*.95)*g),Bt=n(j/Ws,0,1),Qt=Bt*Bt*Bt*(Bt*(Bt*6-15)+10),Tn=o[O],je=o[N],$t=Math.sin(le),Zt=Math.cos(le);for(const{index:Ne,x:$e,z:Ze,light:ge,base:_e,up:Rs,tint:Ps,cold:Xs,warm:Sn}of t){if(!ne){ge.intensity=0,Ps.set(0,0,0,0);continue}const gt=Z,Ue=je[Ne],zt=Tn[Ne];let dt=Ue[0]+(zt[0]-Ue[0])*Qt,_t=Ue[1]+(zt[1]-Ue[1])*Qt,Rt=Ue[2]+(zt[2]-Ue[2])*Qt;dt+=.13*Math.sin(gt*.42+Ne*1.7+O*.7),_t+=.09*Math.sin(gt*.36+Ne*2.1+O*.9),Rt*=1+.05*Math.sin(gt*.5+Ne*1.3+O),dt+=re*(.4*Ze*$t+.16*Zt);let Gt=-.66-.07*(.5+.5*Math.sin(gt*.44+Ne*1.4));Gt-=re*(.26*$e*Zt-.1*$t),dt=n(dt,-2.3,2.3),_t=n(_t,.72,3.42),Gt=n(Gt,-.84,-.58);const Pt=ge.target.position;Pt.set(dt,_t,Gt);const Ct=Rs.subVectors(ge.position,Pt).length();Rs.divideScalar(Ct),Rt*=.85+.22*n(qt,0,1.2)+.1*B,_e.set(Pt.x,Pt.y,Pt.z,Rt),ge.angle=Math.atan(Rt*1.08/Ct);const At=ne*js*(.95+.05*Math.sin(gt*.6+Ne)),De=hi.smoothstep(($e*$t+Ze*Zt)*Math.SQRT1_2,-.25,.86);if(Ve){const{primary:be,accent:Ht}=Ve;ge.color.lerpColors(be,Ht,$e*Ze>0?.3*ce:1-.3*ce),ge.color.lerp(i,.22*Hs)}else ge.color.lerpColors(Xs,Sn,ce);ge.intensity=Ct*Ct*9.2*At;const{r:Vt,g:wn,b:Mn}=ge.color;Ps.set(Vt*At,wn*At,Mn*At,1-.2*De)}return{flash:B,loud:qt}}return{uniforms:s,aim:Tt}}async function ll(x,t,s){const i=new URL("signal-v5/",document.baseURI),n=new ii,o=async()=>{const e=await fetch(new URL("stage.bin",i),{signal:s});if(!e.ok)throw new Error("Stage data "+e.status);const l=await e.arrayBuffer();return s.throwIfAborted(),new rr().parseAsync(l,"")},[a,c]=await Promise.all([o(),Promise.all(["AvatarPlatform","TV"].flatMap(e=>["D","M","N"].map(l=>n.loadAsync(new URL(e+"-"+l+".png",i).href))))]);s.throwIfAborted();const r=a.scene;let u=document.documentElement.classList.contains("is-gpu-starved"),h=u?.68:1;const v=()=>{const e=Math.max(1,x.clientWidth),l=Math.max(1,x.clientHeight),f=Math.min(1920/e,1080/l,devicePixelRatio)*h;return[Math.max(1,Math.round(e*f)),Math.max(1,Math.round(l*f))]};function b(e,l){let f=document.createElement("canvas");return f.width=e,f.height=l,f}const g=new Va({antialias:!1,powerPreference:"high-performance",canvas:t});g.shadowMap.enabled=!0,g.shadowMap.type=Ha,g.shadowMap.autoUpdate=!1,g.shadowMap.needsUpdate=!0;const k=g.getContext();k.getExtension("EXT_color_buffer_float");const O=Array.from(k.getInternalformatParameter(k.RENDERBUFFER,k.RGBA16F,k.SAMPLES)||[]),N=O.includes(4)?4:O.includes(2)?2:0,[F,j]=v();g.setSize(F,j,!1);const B=new ja,D=new ui(39,F/j,.07,44);g.toneMapping=pi,g.toneMappingExposure=1.04;const te=new Hr(g);te.readBuffer.samples=N;const Me=new Wa(F,j,Xa);te.readBuffer.depthTexture=Me,te.readBuffer.resolveDepthBuffer=!0,te.writeBuffer.depthBuffer=!1,te.addPass(new jr(B,D));const ae=ol(B),pe=.44,he=new ws(new we(F,j),pe,.55,.62);he.highPassUniforms.smoothWidth.value=.36;const Se=()=>u?.5:.85,Ae=Array.from({length:7},()=>new Ts(0,0,0,0)),bt=Array.from({length:7},()=>new Q(0,0,0)),gs=new Array(7).fill(0),Ge=new Qn({uniforms:{tDiffuse:{value:null},focusLoss:{value:0},dip:{value:0},pan:{value:0},lensFault:{value:new we},lensTurn:{value:new H(0,0,0)},lampGlow:{value:Ae},lampColor:{value:bt},lampDepth:{value:gs},lampAspect:{value:F/j}},vertexShader:"varying vec2 coord;void main(){coord=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",fragmentShader:`varying vec2 coord;uniform sampler2D tDiffuse;uniform float focusLoss,dip,pan;
uniform vec4 lampGlow[7];uniform vec3 lampColor[7];uniform float lampDepth[7];uniform float lampAspect;
${sl}
${Qr}
${$r}
void main(){
 float split,scan;
 vec2 uv=slip(coord,split,scan);
 float tsplit;
 vec2 tuv=turnUV(uv,tsplit);
 vec2 q=coord-.5; vec3 c=texture2D(tDiffuse,tuv).rgb;
 if(tsplit>.0005){
   vec2 tdx=vec2(tsplit*.9,0.);
   c=vec3(texture2D(tDiffuse,clamp(tuv+tdx,.001,.999)).r,c.g,texture2D(tDiffuse,clamp(tuv-tdx,.001,.999)).b);
 }
 vec2 s=focusLoss*q*.037+vec2(pan*.014,0.);
 if(focusLoss+abs(pan)>.008){
 for(int k=1;k<6;k++){
 float u=float(k)*.2;
 vec2 d=vec2(cos(float(k)*2.4),sin(float(k)*2.4))*vec2(.0025,.0044)*focusLoss;
 c+=texture2D(tDiffuse,clamp(tuv+s*u+d,.001,.999)).rgb+texture2D(tDiffuse,clamp(tuv-s*u-d,.001,.999)).rgb;
 }c/=11.;
 }
 if(split>0.){
   vec2 dx=vec2(split,0.);
   vec3 ghost=vec3(texture2D(tDiffuse,clamp(tuv+dx,.001,.999)).r,texture2D(tDiffuse,clamp(tuv-dx,.001,.999)).gb);
   c=mix(c,ghost,.86*lensFault.x)*(1.+scan)+scan*vec3(.04,.09,.11);
 }
 c+=litMist(tuv,s);
 for(int i=0;i<7;i++){
   vec4 g=lampGlow[i];
   if(g.w>0.001){
     vec2 lp=(coord-g.xy)*vec2(lampAspect,1.)/max(g.z,0.0001);
     float rr=dot(lp,lp);
     if(rr<1.){
       float a=exp(-rr*26.)*.55+exp(-rr*6.5)*.27+exp(-rr*1.7)*.08;
       a*=1.-smoothstep(.62,1.,sqrt(rr));
       float ld=lampDepth[i];
       vec2 po=vec2(g.z*.22/lampAspect,g.z*.22);
       float occ=0.;
       occ+=smoothstep(ld-.0045,ld-.0008,texture2D(stageDepth,clamp(g.xy+vec2(0.,0.),0.,1.)).r);
       occ+=smoothstep(ld-.0045,ld-.0008,texture2D(stageDepth,clamp(g.xy+po,0.,1.)).r);
       occ+=smoothstep(ld-.0045,ld-.0008,texture2D(stageDepth,clamp(g.xy-po,0.,1.)).r);
       occ+=smoothstep(ld-.0045,ld-.0008,texture2D(stageDepth,clamp(g.xy+vec2(po.x,-po.y),0.,1.)).r);
       occ+=smoothstep(ld-.0045,ld-.0008,texture2D(stageDepth,clamp(g.xy+vec2(-po.x,po.y),0.,1.)).r);
       c+=lampColor[i]*a*g.w*occ*.2;
     }
   }
 }
 c=mix(c,vec3(dot(c,vec3(.21,.71,.08))),dip*.73);
 gl_FragColor=vec4(c*(1.-dip*.42)*(1.-.78*dot(q,q)),1.);
}`});Object.assign(Ge.uniforms,ae.uniforms,{lampGlow:{value:Ae},lampColor:{value:bt},lampDepth:{value:gs},lampAspect:{value:F/j},stageDepth:{value:Me},clipToView:{value:D.projectionMatrixInverse},viewToWorld:{value:D.matrixWorld}}),te.addPass(Ge),te.addPass(he),te.addPass(new Xr);let Tt;N||(Tt=new Qn(Kr),Tt.needsSwap=!1,Tt.uniforms.resolution.value.set(1/F,1/j),te.addPass(Tt));let Z=0,le=0;const re=(e,l)=>{const f=Math.max(1,Math.round(e*Se())),m=Math.max(1,Math.round(l*Se()));f===Z&&m===le||(Z=f,le=m,he.setSize(f,m))};re(F,j),new H;function ce(e,l,f,m,y,S){let M=new ln(e,y,S,1.8);return M.position.set(l,f,m),B.add(M),M}function me(e,l,f,m,y){let S=new si(e,y);return S.position.set(l,f,m),B.add(S),S}const ne=me(10999807,-4,6,4,2.1);ne.castShadow=!0,ne.shadow.mapSize.set(1024,1024),ne.shadow.normalBias=.006,ne.shadow.bias=-15e-5,me(11255785,1,4,-4,2.35),me(12637951,5,1,0,1.35),B.add(new Ka(9279967,5723508,.92));const Ve=ce(2275839,-.9,.38,2.34,2.2,2.7),_s=ce(4352767,-2.45,2,.35,14,4),He=ce(16749622,2.34,2.6,1,8,3.5);ce(14477823,0,2.3,2.4,1.1,2.1);const Ee={value:0},Ie={value:1};let Ye=null,ke=null,St=!1,Ut="",wt=null,Mt=0,se=null,qe=null,ht=null,qt=null,Ft=!0,Ot=!0,Qe=!1;const Hs=e=>({lights:e.lights.map(l=>l.clone()),cream:new Q(e.cream),gold:new Q(e.gold),cold:new Q(e.cold),dark:new Q(e.dark),screen:new Q(e.screen),bulb:e.bulb.clone()}),js=e=>({primary:e.primary.clone(),accent:e.accent.clone(),front:Hs(e.front),back:Hs(e.back)}),Ws=(e,l)=>{for(let f=0;f<e.lights.length;f++)e.lights[f].copy(l.lights[f]);e.cream.copy(l.cream),e.gold.copy(l.gold),e.cold.copy(l.cold),e.dark.copy(l.dark),e.screen.copy(l.screen),e.bulb.copy(l.bulb)},Bt=(e,l)=>{e.primary.copy(l.primary),e.accent.copy(l.accent),Ws(e.front,l.front),Ws(e.back,l.back)},Qt=(e,l,f)=>{for(let m=0;m<e.lights.length;m++)e.lights[m].lerp(l.lights[m],f);e.cream.lerp(l.cream,f),e.gold.lerp(l.gold,f),e.cold.lerp(l.cold,f),e.dark.lerp(l.dark,f),e.screen.lerp(l.screen,f),e.bulb.lerp(l.bulb,f)},Tn=(e,l,f)=>{e.primary.lerp(l.primary,f),e.accent.lerp(l.accent,f),Qt(e.front,l.front,f),Qt(e.back,l.back,f)},je=(e,l,f=.003)=>Math.abs(e.r-l.r)<f&&Math.abs(e.g-l.g)<f&&Math.abs(e.b-l.b)<f,$t=(e,l)=>je(e.cream,l.cream)&&je(e.gold,l.gold)&&je(e.cold,l.cold)&&je(e.dark,l.dark)&&je(e.screen,l.screen)&&je(e.bulb,l.bulb)&&e.lights.every((f,m)=>je(f,l.lights[m])),Zt=(e,l)=>je(e.primary,l.primary)&&je(e.accent,l.accent)&&$t(e.front,l.front)&&$t(e.back,l.back),Ne=e=>({cream:"#"+e.cream.getHexString(),gold:"#"+e.gold.getHexString(),cold:"#"+e.cold.getHexString(),dark:"#"+e.dark.getHexString(),screen:"#"+e.screen.getHexString()}),$e={heat:Ee,intensity:Ie,coverLight:{value:new Ts}},Ze=`
    uniform float heat,intensity;
    uniform vec4 coverLight;
    vec3 studioTint(vec3 original, float gain) {
      return mix(original, coverLight.rgb * gain, coverLight.a);
    }
  `,ge=new xt(new Ya(10,10,30,128),new ct({side:qa,uniforms:$e,vertexShader:"varying vec3 w;void main(){w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}",fragmentShader:`
varying vec3 w;${Ze}
float outline(float r,float mid,float d){return 1.-smoothstep(.0,d,abs(r-mid));}
void main(){
vec3 ceiling=studioTint(vec3(.003,.007,.021),.014);
float h=max(0.,w.y);
if(h>=14.9){gl_FragColor=vec4(ceiling,1.);return;}
float a=atan(w.x,-w.z);
vec2 s=vec2(a*10.18591636,h/1.02);
vec2 uv=fract(s)-.5;
float l=length(uv),b=max(abs(uv.x),abs(uv.y));
float edge=outline(b,.459,.021)+outline(l,.32,.017)+.7*outline(l,.277,.019)+.7*outline(l,.12,.013);
float face=.85+.17*edge-.22*smoothstep(.45,.492,b)-.18*(1.-smoothstep(.12,.33,l))+.08*uv.y;
vec3 glow=studioTint(mix(vec3(.12,.33,.68),vec3(1.28,.425,.102),heat),1.05);
vec3 wall=vec3(.004,.014,.035)+vec3(.025,.048,.086)*exp(-h*.25)+vec3(.085,.086,.115)*exp(-.08*pow(h-6.,2.)-2.8*sin(a)*sin(a));
wall=studioTint(wall,.036+.085*exp(-h*.25)+.09*exp(-.08*(h-6.)*(h-6.)-2.8*sin(a)*sin(a)));
wall+=glow*intensity*(.66*exp(-h*.75)+.43*exp(-h*2.8)+3.5*exp(-h*21.));
wall*=mix(face,1.,.42+.58*smoothstep(3.,8.,h));
gl_FragColor=vec4(mix(wall,ceiling,smoothstep(8.,14.9,h)),1.);
}`.replace("pow(h-6.,2.)","(h-6.)*(h-6.)")}));B.add(ge);const _e=[[-161,7.1,4,1.22],[-136,6.38,3,1.08],[-124,8.51,5,1.05],[-95,7.9,3,1.36],[-72,6.9,4,1.15],[-54,8.25,3,1.18],[-42,6.4,4,1.04],[-27,8.65,2,1.2],[9,8.35,3,1.12],[31,7.68,3,1.21],[47,6.52,4,1.12],[61,8.43,5,1.03],[86,6.9,3,1.27],[109,8.5,4,1.17],[123,6.63,4,1.12],[141,8.6,3,1.12],[153,6.92,3,1.26],[179,8.67,2,1.09]],Rs=_e.reduce((e,l)=>e+l[2],0),Ps=new Qa(1,1,.84),Xs=new oi(new Float32Array(Rs*3),3);Ps.setAttribute("cabinet",Xs);const Sn=new ct({uniforms:$e,vertexShader:`
 attribute vec3 cabinet;
 varying vec2 tc;
 varying vec3 info;
 varying float front,sideLit;
 void main(){
 tc=uv-.5;info=cabinet;
 front=step(.95,normal.z);sideLit=normal.y;
 gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
 }`,fragmentShader:`
 varying vec2 tc;varying vec3 info;varying float front,sideLit;
 ${Ze}
 float band(float d,float radius,float w){return 1.-smoothstep(w,w+max(.001,fwidth(d)),abs(d-radius));}
 void main(){
 float rad=length(tc), edge=max(abs(tc.x),abs(tc.y));
 float cone=1.-smoothstep(.303,.32,rad);
 float bevel=band(edge,.474,.008)+.5*band(edge,.43,.004);
 float rim=band(rad,.355,.014)+band(rad,.316,.009)+band(rad,.133,.005);
 float screw=1.-smoothstep(.01,.021,length(abs(tc)-.401));
 float driver=.71-.38*cone+.34*rim+.13*bevel+.4*screw;
 driver+=.38*(1.-smoothstep(.025,.13,length(tc-vec2(-.025,.042))));
 driver+=.23*band(rad,.27,.038)*(.5-tc.y);
 float value=mix(.37+.18*bevel+.25*sideLit,driver,front);
 vec3 tint=studioTint(mix(vec3(.09,.165,.27),vec3(.34,.185,.15),heat),.34);
 vec3 body=vec3(.009,.017,.036)+tint*value*info.x*(.35+.65*intensity);
 vec3 lamp=studioTint(mix(vec3(.14,.52,.96),vec3(1.,.37,.055),heat),1.);
 float slit=band(tc.y,.446,.006)*(1.-smoothstep(.27,.285,abs(tc.x)));
 float pin=(1.-smoothstep(.012,.019,length(tc-vec2(.373,-.402))));
 body+=lamp*front*intensity*(slit*info.y*.51+pin*.66+info.z*.13*band(rad,.358,.006));
 gl_FragColor=vec4(body,1.);
 }`}),gt=new ni(Ps,Sn,Rs),Ue=new eo;let zt=0;for(const[e,l,f,m]of _e){const y=e*Math.PI/180;for(let S=0;S<f;S++)Ue.position.set(l*Math.sin(y),m*(S+.5),-l*Math.cos(y)),Ue.rotation.y=-y,Ue.scale.set(m*.99,m*.983,m),Ue.updateMatrix(),gt.setMatrixAt(zt,Ue.matrix),Xs.setXYZ(zt,(l>8?.21:.32)*(1-.075*S),S===f-1?1:0,S===1?1:0),zt++}B.add(gt);const dt=new xt(new $a(60,60),new ct({uniforms:{...$e,...ae.uniforms},vertexShader:"varying vec3 w;void main(){w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}",fragmentShader:`varying vec3 w;${Ze}
 ${nl}
 void main(){
 float r=length(w.xz);
 vec2 cell=w.xz*180.;
 float grain=fract(52.982*fract(dot(floor(cell),vec2(.06711056,.00583715))));
 grain=mix(grain,.5,smoothstep(.6,2.2,length(fwidth(cell))));
 vec3 col=studioTint(mix(vec3(.066,.129,.208),vec3(.34,.151,.071),heat),.32);
 float falloff=.019+.14*smoothstep(1.45,3.35,r)+.74*exp(-.95*abs(10.-r));
 gl_FragColor=vec4(vec3(.002,.004,.011)+(col*falloff*intensity+poolLight(w))*(.74+grain*.44),1.);
 }`}));dt.rotation.x=-Math.PI/2,dt.position.y=-.015,B.add(dt);let _t=14;function Rt(){return _t=_t*16807%2147483647,_t/2147483647}const Gt=new pn,Pt=[];for(let e=0;e<680;e++)Pt.push(Rt()*12-6,Rt()*6-.3,Rt()*6-3);Gt.setAttribute("position",new mn(Pt,3));let Ct=new fi(Gt,new li({color:8895999,size:.006,transparent:!0,opacity:.52,depthWrite:!1,blending:qn}));B.add(Ct);const At=[],De={texture:1};let Vt=!1;const wn={cream:"#ddf9ff",gold:"#ffcc21",cold:"#38c5ff",dark:"#04132a",screen:"#0b3562"},Mn={cream:"#fff3cb",gold:"#ffac18",cold:"#ff7030",dark:"#210911",screen:"#451807"},be=e=>Math.min(1,Math.max(0,e)),Ht=e=>be(e)**2*(3-2*be(e)),no={value:0},oo={value:1};function io(e,l=null){const f=new ft({map:e});return f.fx={value:new Ts},f.handoff={value:new we},f.singing={value:new we},f.progress={value:new H(-1,-1,0)},f.ink={value:new Q},f.style={value:new Ts(0,0,1,0)},f.faceX=new H,f.faceY=new H,f.onBeforeCompile=m=>{if(m.uniforms.signalFX=f.fx,m.uniforms.handoff=f.handoff,m.uniforms.singing=f.singing,l){for(let S=0;S<4;S++)m.uniforms["heroMain"+S]={value:l.main[S]},m.uniforms["heroPrev"+S]={value:l.history[S]};m.uniforms.previousMap={value:l.history[0]}}else m.uniforms.previousMap={value:f.history??e};m.uniforms.lyricWipe=f.progress,m.uniforms.ink=f.ink,m.uniforms.glitchStyle=f.style,m.uniforms.faceX={value:f.faceX},m.uniforms.faceY={value:f.faceY},m.uniforms.glassTime=no,m.uniforms.boot=oo,m.vertexShader=`uniform vec3 faceX,faceY;varying vec3 gleamN;varying vec3 gleamV;
`+m.vertexShader.replace("#include <project_vertex>",`#include <project_vertex>
 vec2 uvq=uv-.5;gleamN=normalMatrix*(cross(faceY,faceX)+faceX*uvq.x*.36+faceY*uvq.y*.33);gleamV=-mvPosition.xyz;`);const y=l?`uniform sampler2D heroMain0,heroMain1,heroMain2,heroMain3,heroPrev0,heroPrev1,heroPrev2,heroPrev3;
vec4 signalHero(sampler2D a,sampler2D b,sampler2D c,sampler2D d,vec2 uv,vec2 dx,vec2 dy){
 vec2 suv=clamp(uv,0.0,1.0); vec2 h=suv*2.0; vec2 idx=min(floor(h),vec2(1.0));
 vec2 luv=clamp(h-idx,0.0,1.0); vec2 gdx=dx*2.0; vec2 gdy=dy*2.0;
 vec4 ca=textureGrad(a,luv,gdx,gdy), cb=textureGrad(b,luv,gdx,gdy), cc=textureGrad(c,luv,gdx,gdy), cd=textureGrad(d,luv,gdx,gdy);
 vec4 top=mix(ca,cb,step(.5,idx.x)), bot=mix(cc,cd,step(.5,idx.x));
 return mix(top,bot,step(.5,idx.y));
}
#define signalMain(uv,dx,dy) signalHero(heroMain0,heroMain1,heroMain2,heroMain3,uv,dx,dy)
#define signalPrev(uv,dx,dy) signalHero(heroPrev0,heroPrev1,heroPrev2,heroPrev3,uv,dx,dy)
`:`#define signalMain(uv,dx,dy) textureGrad(map,uv,dx,dy)
#define signalPrev(uv,dx,dy) textureGrad(previousMap,uv,dx,dy)
`;m.fragmentShader=y+`uniform float glassTime,boot;uniform vec3 lyricWipe,ink; varying vec3 gleamN;varying vec3 gleamV;
uniform vec4 signalFX,glitchStyle;uniform vec2 handoff,singing;uniform sampler2D previousMap;
`+m.fragmentShader.replace("#include <map_fragment>",Zr).replace("#include <opaque_fragment>",`
 vec3 norm=normalize(gleamN);
 vec3 eye=normalize(gleamV);
 vec3 refl=reflect(-eye,norm);
 vec2 q=vMapUv-.5;
 float edge=dot(q,q);
 float pxPerScan=fwidth(vMapUv.y)*80.;
 float linescan=cos(502.654825*vMapUv.y)*(1.-smoothstep(.21,.57,pxPerScan));
 outgoingLight*=.82-.14*linescan;
 float f=1.-abs(dot(eye,norm));
 float strip=abs(refl.y+.23*refl.x-.53);
 float lightBar=.12*exp(-strip*31.)+.032*exp(-strip*4.);
 float tube=1.-smoothstep(.0,.023,abs(refl.y-.43-.21*refl.x));
 float scan=exp(-55.*abs(fract(vMapUv.y-glassTime*.38)-.5));
 outgoingLight*=1.-.49*edge+.05*scan;
 if(boot<1.){
 float tubeOpen=1.-smoothstep(.0,.014,abs(q.y)-boot*boot*.54);
 outgoingLight=outgoingLight*tubeOpen+vec3(.67,.89,1.)*exp(-abs(q.y)*140.)*(1.-boot)*3.;
 }
 outgoingLight+=vec3(.72,.86,1.)*(.007+.068*f*f+lightBar+.031*tube+.065*edge*edge);
 #include <opaque_fragment>`)},f.customProgramCacheKey=()=>l?"zilux-signal-hero-tiles-1":"zilux-signal-crt-single-1",f}function We(e,l,f,m,y,S){e.beginPath(),e.moveTo(l+S,f),e.arcTo(l+m,f,l+m,f+y,S),e.arcTo(l+m,f+y,l,f+y,S),e.arcTo(l,f+y,l,f,S),e.arcTo(l,f,l+m,f,S),e.closePath()}function Ks(e,l,f,m,y,S,M=0){e.beginPath();for(let T=0;T<m*2;T++){const P=M+T*Math.PI/m,_=T%2?S:y,X=l+Math.cos(P)*_,L=f+Math.sin(P)*_;T===0?e.moveTo(X,L):e.lineTo(X,L)}e.closePath()}function bi(e,l,f,m,y,S){const{cream:M,gold:T,cold:P,dark:_,screen:X}=m,L=f,G=Math.abs(l),I='"Yu Gothic","Microsoft YaHei","Noto Sans JP",Impact,sans-serif';if(e.save(),e.textAlign="center",e.textBaseline="middle",e.fillStyle=_,e.fillRect(0,0,512,400),S){e.fillStyle=T,e.beginPath(),e.moveTo(0,0),e.lineTo(286,0),e.lineTo(196,300),e.lineTo(0,300),e.closePath(),e.fill(),e.save(),e.globalAlpha=.14,e.fillStyle=_;for(let d=-2;d<8;d++){const p=d*52+L*5%52;e.beginPath(),e.moveTo(0,p),e.lineTo(300,p-76),e.lineTo(300,p-56),e.lineTo(0,p+20),e.closePath(),e.fill()}e.restore(),e.textAlign="left",e.font="italic 900 196px Impact,sans-serif",e.fillStyle=_,e.fillText(String(y+1).padStart(2,"0"),22,168),e.fillStyle=_,e.fillRect(0,300,512,100),e.fillStyle=T,e.fillRect(0,294,512,8),e.fillStyle=M,e.font="italic 900 74px Impact,sans-serif",e.fillText("ON AIR",24,352),e.fillStyle=L%10<6?T:P,e.beginPath(),e.arc(444,350,20,0,Math.PI*2),e.fill(),e.fillStyle=M,e.font='700 20px "Microsoft YaHei",sans-serif',e.fillText("ZILUX2 TV · CH "+String(y+1).padStart(2,"0"),302,32),e.restore();return}const V=(((G*5+3)%12+12)%12+Math.floor((L+G*29%84)/84))%12;if(V===0){const d=["放送中","深夜便","電波良好","NO SIGNAL","ZERO","お届け中"],p=d[G%d.length],w=Math.sin(L*.5)*4;e.save(),e.translate(256,196),e.rotate(-.08),e.globalAlpha=.2,e.fillStyle=T;for(let Y=-5;Y<6;Y++)e.fillRect(-380,Y*58+L*6%58,760,22);e.globalAlpha=1;let R=138;e.font=`italic 900 ${R}px ${I}`;const E=e.measureText(p).width;E>430&&(R=R*430/E,e.font=`italic 900 ${R}px ${I}`),e.lineJoin="round",e.strokeStyle=P,e.lineWidth=18,e.strokeText(p,12,12+w),e.fillStyle=_,e.fillText(p,12,12+w),e.strokeStyle=M,e.lineWidth=7,e.strokeText(p,-3,w),e.fillStyle=T,e.fillText(p,-3,w),e.restore(),e.fillStyle=M,e.fillRect(0,0,512,34),e.fillStyle=_,e.font="italic 900 23px Impact,sans-serif",e.fillText("ZILUX2 BROADCAST",256,18),e.fillStyle=P,e.fillRect(0,358,512,42),e.save(),e.beginPath(),e.rect(0,358,512,42),e.clip(),e.fillStyle=_,e.font='700 22px "Microsoft YaHei",sans-serif';const A="◆ 深夜放送 ◆ SIGNAL ONLINE ◆ 请勿转台 ◆ ",z=L*10%640;e.fillText(A+A,320-z,380),e.restore()}else if(V===1){const d=[M,T,P,M,_,T,P];for(let w=0;w<7;w++)e.fillStyle=d[w],e.fillRect(w*512/7,0,512/7+1,246);e.fillStyle=_,e.fillRect(0,246,512,154),e.strokeStyle=M,e.lineWidth=8,e.beginPath(),e.arc(256,152,92,0,Math.PI*2),e.moveTo(256,58),e.lineTo(256,288),e.moveTo(104,152),e.lineTo(408,152),e.stroke(),e.fillStyle=P,e.fillRect(148,266,216,36),e.fillStyle=_,e.font="italic 900 26px Impact,sans-serif",e.fillText("TV TEST / 検査",256,285),e.fillStyle="rgba(255,255,255,.2)";const p=L*14%470-30;e.fillRect(0,p,512,12),e.strokeStyle=M,e.lineWidth=4,e.strokeRect(18,18,476,364),e.fillStyle=T,e.font='700 20px "Microsoft YaHei",sans-serif',e.fillText("CH "+String(10+G).padStart(2,"0")+"  //  SIGNAL OK",256,338)}else if(V===2){e.save(),e.beginPath(),e.rect(0,0,512,400),e.clip(),e.globalAlpha=.34,e.fillStyle=T;const d=L*7%64;for(let A=-8;A<20;A++){const z=A*64+d;e.beginPath(),e.moveTo(z,0),e.lineTo(z+34,0),e.lineTo(z+34-300,400),e.lineTo(z-300,400),e.closePath(),e.fill()}e.restore(),e.fillStyle=_,e.fillRect(0,128,512,144),e.fillStyle=M,e.fillRect(0,128,512,6),e.fillRect(0,266,512,6);const p=["NEXT ▶","つづく","STAY TUNED","次へ→"],w=p[G%p.length];let R=76;e.font=`italic 900 ${R}px ${I}`;const E=e.measureText(w).width;E>400&&(R=R*400/E,e.font=`italic 900 ${R}px ${I}`),e.fillStyle=M,e.fillText(w,256+Math.sin(L*.8)*6,202);for(let A=0;A<5;A++)e.fillStyle=A===Math.floor(L*.5)%5?T:P,e.fillRect(216+A*20,300,12,12);e.fillStyle=P,e.font='700 20px "Microsoft YaHei",sans-serif',e.fillText("COMING UP · 放送予定",256,350)}else if(V===3){e.globalAlpha=.35,e.fillStyle=X;for(let d=0;d<11;d++)for(let p=0;p<18;p++)e.beginPath(),e.arc(18+p*28,20+d*36,5,0,Math.PI*2),e.fill();e.globalAlpha=1,e.strokeStyle=M,e.lineWidth=10,We(e,60,72,392,232,26),e.stroke(),e.fillStyle=T,We(e,92,100,328,86,10),e.fill(),e.fillStyle=_,e.font="italic 900 40px Impact,sans-serif",e.fillText("MIX TAPE",256,128),e.font='700 20px "Microsoft YaHei",sans-serif',e.fillText("SIDE A  ·  "+String(G).padStart(3,"0"),256,164);for(const d of[166,346]){e.strokeStyle=M,e.lineWidth=6,e.beginPath(),e.arc(d,250,34,0,Math.PI*2),e.stroke(),e.save(),e.translate(d,250),e.rotate(L*.35*(d<256?1:-1)),e.fillStyle=M;for(let p=0;p<3;p++)e.rotate(Math.PI*2/3),e.fillRect(-4,-26,8,18);e.beginPath(),e.arc(0,0,8,0,Math.PI*2),e.fill(),e.restore()}e.strokeStyle=P,e.lineWidth=5,We(e,216,230,80,48,10),e.stroke(),e.fillStyle=P,e.font="italic 900 22px Impact,sans-serif",e.fillText("PLAY ▶  012",256,350)}else if(V===4){e.globalAlpha=.24,e.fillStyle=T;for(let p=0;p<8;p++)for(let w=0;w<10;w++)e.beginPath(),e.arc(20+w*26,22+p*24,6,0,Math.PI*2),e.fill();e.globalAlpha=1;const d=Math.sin(L*.4)*3;e.strokeStyle=M,e.lineWidth=8,e.beginPath(),e.moveTo(232,118+d),e.lineTo(192,62+d),e.moveTo(282,118+d),e.lineTo(322,58+d),e.stroke(),e.fillStyle=T,e.beginPath(),e.arc(192,62+d,10,0,Math.PI*2),e.arc(322,58+d,10,0,Math.PI*2),e.fill(),e.fillStyle=P,We(e,116,116+d,280,196,30),e.fill(),e.fillStyle=_,We(e,136,136+d,240,156,22),e.fill(),e.fillStyle=M,e.beginPath(),e.arc(206,196+d,17,0,Math.PI*2),e.fill(),L%16<3?e.fillRect(280,197+d,40,8):(e.fillStyle=P,e.beginPath(),e.arc(300,196+d,17,0,Math.PI*2),e.fill(),e.fillStyle=M,e.beginPath(),e.arc(300,196+d,8,0,Math.PI*2),e.fill()),e.strokeStyle=T,e.lineWidth=8,e.lineCap="round",e.beginPath(),e.arc(256,232+d,46,.15*Math.PI,.85*Math.PI),e.stroke(),e.lineCap="butt",e.fillStyle=M,e.fillRect(184,312+d,22,26),e.fillRect(306,312+d,22,26),e.fillStyle=T,e.fillRect(0,354,512,46),e.fillStyle=_,e.font="italic 900 24px Impact,sans-serif",e.fillText("KEEP WATCHING!!  //  TV-KUN",256,378,470)}else if(V===5){e.save(),e.translate(256,200),e.rotate(-.05+Math.sin(L*.3)*.02),e.fillStyle=M,We(e,-196,-142,392,292,18),e.fill(),e.fillStyle=T,e.fillRect(-196,-142,392,62),e.fillStyle=_,e.font="italic 900 44px Impact,sans-serif",e.fillText("SIGNAL TAG",0,-110),e.font='700 22px "Microsoft YaHei",sans-serif',e.fillText("频道 "+String(G).padStart(3,"0")+" · SPECIMEN",0,-56);let d=G*13+7,p=-152;for(e.fillStyle=_;p<148;){d=(d*37+11)%97;const w=2+d%4;d%3&&e.fillRect(p,-26,w,96),p+=w+3}e.font="700 20px Impact,sans-serif",e.fillText("0 0 2 6 0 9 7 4 0 1",0,88),e.fillStyle=T,e.fillRect(-196,110,392,40),e.fillStyle=_,e.font="italic 900 24px Impact,sans-serif",e.fillText("★  CERTIFIED LOUD  ★",0,131),e.save(),e.translate(146,-136),e.rotate(.35+Math.sin(L*.3)*.08),e.fillStyle=P,Ks(e,0,0,12,48,23,0),e.fill(),e.fillStyle=_,e.font="italic 900 24px Impact,sans-serif",e.fillText("ON!",0,1),e.restore(),e.restore()}else if(V===6){e.strokeStyle=P;for(const[R,E,A]of[[52,5,.9],[94,3,.55],[136,3,.55]])e.globalAlpha=A,e.lineWidth=E,e.beginPath(),e.arc(256,190,R,0,Math.PI*2),e.stroke();e.globalAlpha=1,e.lineWidth=3,e.beginPath(),e.moveTo(102,190),e.lineTo(410,190),e.moveTo(256,36),e.lineTo(256,344),e.stroke(),e.save(),e.translate(256,190),e.rotate(L*.22),e.globalAlpha=.22,e.fillStyle=P,e.beginPath(),e.moveTo(0,0),e.arc(0,0,138,-.55,0),e.closePath(),e.fill(),e.globalAlpha=1,e.strokeStyle=M,e.lineWidth=5,e.beginPath(),e.moveTo(0,0),e.lineTo(138,0),e.stroke(),e.restore();const w=[[90,-52],[-68,44],[30,102],[-110,-20]];for(let R=0;R<w.length;R++){const E=(L*.5+R)%4;E<2.4&&(e.globalAlpha=Math.max(0,1-E/2.4),e.fillStyle=R%2?T:M,e.beginPath(),e.arc(256+w[R][0],190+w[R][1],8,0,Math.PI*2),e.fill())}e.globalAlpha=1,e.fillStyle=T,e.fillRect(0,0,512,34),e.fillStyle=_,e.font="italic 900 22px Impact,sans-serif",e.fillText("TRACKING // 追尾中",256,18),e.fillStyle=M,e.font="italic 900 22px Impact,sans-serif",e.fillText("LOCK ON  "+(L%2?"●":"○"),256,374)}else if(V===7){e.save(),e.translate(256,196),e.rotate(L*.06);for(let d=0;d<18;d++)e.fillStyle=d%2?T:P,e.globalAlpha=d%2?.85:.32,e.beginPath(),e.moveTo(0,0),e.arc(0,0,330,d*Math.PI/9,(d+.55)*Math.PI/9),e.closePath(),e.fill();e.globalAlpha=1,e.restore(),e.fillStyle=_;for(let d=0;d<16;d++){const p=d*Math.PI/8+L*.03;e.beginPath(),e.arc(256+Math.cos(p)*176,196+Math.sin(p)*176,12+d%3*6,0,Math.PI*2),e.fill()}e.save(),e.translate(256,196),e.rotate(-.12+Math.sin(L*.25)*.04),e.fillStyle=_,We(e,-128,-74,256,148,26),e.fill(),e.strokeStyle=M,e.lineWidth=9,We(e,-128,-74,256,148,26),e.stroke(),e.fillStyle=M,e.font=`italic 900 90px ${I}`,e.fillText(["BZ!","GO!","!?","押!"][G%4],0,4),e.restore(),e.fillStyle=P,e.fillRect(0,0,512,28),e.fillStyle=_,e.font='700 18px "Microsoft YaHei",sans-serif',e.fillText("超・刺激放送 / SUPER SIGNAL",256,15)}else if(V===8){e.fillStyle=M,e.fillRect(28,54,456,4);for(let d=0;d<22;d++){const p=.5+.5*Math.sin(d*1.9+L*.55)*Math.sin(d*.37+L*.31),w=26+250*Math.pow(p,1.35),R=Math.floor(w/23),E=36+d*20;for(let A=0;A<R;A++)e.fillStyle=A>9?M:A>5?T:P,e.fillRect(E,332-A*23,14,16)}e.fillStyle=T,e.fillRect(30,342,452,4),e.font="italic 900 24px Impact,sans-serif",e.fillStyle=T,e.fillText("AUDIO // LEVEL",256,26),e.fillStyle=P,e.font='700 18px "Microsoft YaHei",sans-serif',e.fillText("LO",20,365),e.fillText("HI",490,365)}else if(V===9){e.strokeStyle=P,e.globalAlpha=.22,e.lineWidth=1.5;for(let p=32;p<=480;p+=32)e.beginPath(),e.moveTo(p,64),e.lineTo(p,336),e.stroke();for(let p=70;p<=330;p+=32)e.beginPath(),e.moveTo(24,p),e.lineTo(488,p),e.stroke();e.globalAlpha=1;const d=(p,w,R,E)=>{e.beginPath();for(let A=28;A<=484;A+=8){const z=(A-28)/456,Y=Math.sin(z*Math.PI),ie=200+Math.sin(z*p-L*w+E)*R*Y*(.55+.45*Math.sin(z*5.2+L*.4));A===28?e.moveTo(A,ie):e.lineTo(A,ie)}e.stroke()};e.lineJoin="round",e.lineCap="round",e.strokeStyle=T,e.globalAlpha=.35,e.lineWidth=14,d(16,1.3,80,0),e.globalAlpha=1,e.strokeStyle=M,e.lineWidth=6,d(16,1.3,80,0),e.strokeStyle=P,e.lineWidth=3,d(24,1.7,34,1.2),e.lineCap="butt",e.fillStyle=T,e.fillRect(0,0,512,32),e.fillStyle=_,e.font="italic 900 20px Impact,sans-serif",e.fillText("SCOPE // WAVE IN",256,16),e.fillStyle=M,e.font='700 20px "Microsoft YaHei",sans-serif',e.fillText("≈  "+String(G).padStart(3,"0")+"  ≈",256,364)}else if(V===10){e.strokeStyle=T,e.lineWidth=8,We(e,48,64,416,214,30),e.stroke(),e.fillStyle=T,e.beginPath(),e.arc(108,122,12,0,Math.PI*2),e.fill(),e.fillStyle=M,e.font="italic 900 44px Impact,sans-serif",e.fillText("PLEASE STAND BY",256,122,360),e.font='700 24px "Microsoft YaHei",sans-serif',e.fillText("少々お待ちください",256,172);for(let p=0;p<3;p++){const w=Math.max(0,Math.sin(L*.55-p*.8));e.fillStyle=p===1?T:P,e.beginPath(),e.arc(206+p*50,232-w*18,12,0,Math.PI*2),e.fill()}e.strokeStyle=M,e.lineWidth=5,We(e,86,316,340,28,14),e.stroke();const d=Math.max(22,L*5%320);e.fillStyle=P,We(e,93,323,d,14,7),e.fill(),e.fillStyle=M,e.font="italic 900 18px Impact,sans-serif",e.fillText("TUNING CHANNEL ...",256,368)}else{for(let d=0;d<9;d++)for(let p=0;p<2;p++)(d+p)%2===0&&(e.fillStyle=p?T:P,e.fillRect(d*26,p*24,26,24),e.fillRect(486-d*26,352-p*24,26,24));e.save(),e.translate(256,196),e.rotate(L*.09),e.fillStyle=T,Ks(e,0,0,12,172,76,0),e.fill(),e.fillStyle=_,Ks(e,0,0,12,114,52,0),e.fill(),e.fillStyle=M,Ks(e,0,0,12,88,40,0),e.fill(),e.fillStyle=_,e.font="italic 900 30px Impact,sans-serif",e.fillText("GO!",0,2),e.restore();for(let d=0;d<6;d++){const p=L*.12+d*1.05;e.save(),e.translate(256+Math.cos(p)*204,196+Math.sin(p)*148),e.rotate(p),e.fillStyle=d%2?P:M,e.fillRect(-8,-8,16,16),e.restore()}}e.restore()}const Cs=["glow","sunburst","hazard","paper","mixtape","grid","barcode","ink","echoType","street","night","glitch","heartbeat"],Ys=(e,l=0,f=0)=>{let m=Math.imul((e|0)^2654435769,2246822507)^Math.imul((l|0)+2135587861|0,3266489909)^Math.imul((f|0)+374761393|0,668265263);return m^=m>>>15,m=Math.imul(m,739982445),m^=m>>>12,m=Math.imul(m,695872825),m^=m>>>15,(m>>>0)/4294967296},q=(e,l)=>{let f=String(e||"#ffffff").replace("#","");f.length===3&&(f=f.split("").map(y=>y+y).join(""));const m=parseInt(f.slice(0,6),16);return Number.isFinite(m)?"rgba("+(m>>16&255)+","+(m>>8&255)+","+(m&255)+","+l+")":"rgba(255,255,255,"+l+")"},Et=(e,l,f,m,y,S)=>{e.beginPath(),e.moveTo(l+S,f),e.arcTo(l+m,f,l+m,f+y,S),e.arcTo(l+m,f+y,l,f+y,S),e.arcTo(l,f+y,l,f,S),e.arcTo(l,f,l+m,f,S),e.closePath()},Ti=(e,l,f,m,y,S,M=0)=>{e.beginPath();for(let T=0;T<m*2;T++){const P=M+T*Math.PI/m,_=T%2?S:y,X=l+Math.cos(P)*_,L=f+Math.sin(P)*_;T===0?e.moveTo(X,L):e.lineTo(X,L)}e.closePath()};function Si(e,l,f){if(Number.isFinite(f)&&f>=0)return Math.floor(f)%Cs.length;const m=Math.round(e.start||0),y=String(e.rows?.[0]?.text??"")+String(e.rows?.[1]?.text??"")+(e.tiles||[]).map(M=>String(M.text??"")).join("");let S=null;return/[夜月星梦空云]/.test(y)&&(S=["night","grid","sunburst","ink"]),/[光闪亮燃火阳照耀]/.test(y)&&(S=["sunburst","glitch","street","echoType"]),/[心爱恋吻抱喜欢]/.test(y)&&(S=["heartbeat","sunburst","echoType"]),/[电波信号失真噪频率]/.test(y)&&(S=["glitch","barcode","hazard","grid"]),S&&Ys(l*131+7,m,20973)<.66?Cs.indexOf(S[Math.floor(Ys(l*37+3,m,40503)*S.length)%S.length]):Math.floor(Ys(l*2654435761,m,2135587861)*Cs.length)%Cs.length}function wi(e,l,f,m,y,S,M){const{cream:T,gold:P,cold:_,dark:X,screen:L}=M,G=Cs[l],I=Math.round(f.start||0)+m*977,U=d=>Ys(I,m*131+d*17,d*7919),V=y?String(f.rows[0]?.text??"")+String(f.rows[1]?.text??""):String(f.tiles?.[S]?.text??"");if(G==="glow"){const d=e.createRadialGradient(256,185,0,256,190,320);d.addColorStop(0,L),d.addColorStop(.62,X),d.addColorStop(1,"#010315"),e.fillStyle=d,e.fillRect(0,0,512,400);const p=e.createRadialGradient(256,210,20,256,210,285);return p.addColorStop(0,q(_,.16)),p.addColorStop(.55,q(_,.04)),p.addColorStop(1,q(_,0)),e.fillStyle=p,e.fillRect(0,0,512,400),{ink:T,sub:P,accent:_,wipe:P,vignette:1,shadow:null}}if(G==="sunburst"){const d=e.createLinearGradient(0,0,0,400);d.addColorStop(0,"#130a2a"),d.addColorStop(.55,"#2a0b3a"),d.addColorStop(1,"#0a0820"),e.fillStyle=d,e.fillRect(0,0,512,400),e.save(),e.beginPath(),e.rect(0,0,512,400),e.clip();const p=U(1)*Math.PI*2;for(let Y=0;Y<20;Y++){const ie=p+Y*Math.PI/10,Re=ie+Math.PI/20;e.beginPath(),e.moveTo(256,440),e.arc(256,440,680,ie,Re),e.closePath(),e.fillStyle=Y%2?q(P,.2):q("#ff4d9a",.13),e.fill()}const w=424,R=58,E=84,A=e.createLinearGradient(0,R-E,0,R+E);A.addColorStop(0,"#ffe770"),A.addColorStop(.5,"#ff9a3c"),A.addColorStop(1,"#ff3d81"),e.fillStyle=A,e.beginPath(),e.arc(w,R,E,0,Math.PI*2),e.fill(),e.fillStyle="#1a0a2c";for(let Y=0;Y<5;Y++)e.fillRect(w-E-4,R+16+Y*15,E*2+8,3+Y*1.3);e.fillStyle="rgba(7,4,18,.78)",e.beginPath(),e.moveTo(0,372);let z=0;for(;z<512;){const Y=18+Math.floor(U(40+z)*28),ie=14+Math.floor(U(80+z)*34);e.lineTo(z,372-ie),e.lineTo(z+Y,372-ie),e.lineTo(z+Y,372),z+=Y+4}return e.lineTo(512,400),e.lineTo(0,400),e.closePath(),e.fill(),e.restore(),{ink:"#fff7e0",sub:"#ffd23f",accent:"#ff5c9a",wipe:"#ffbb3f",vignette:.75,shadow:"rgba(8,3,18,.8)"}}if(G==="hazard"){e.fillStyle="#0a0a0d",e.fillRect(0,0,512,400),e.save(),e.beginPath(),e.rect(0,0,512,42),e.rect(0,358,512,42),e.clip(),e.fillStyle="#f2c51d",e.fillRect(0,0,512,400),e.fillStyle="#0a0a0d";for(let d=-60;d<580;d+=34)for(const p of[0,358])e.beginPath(),e.moveTo(d,p+42),e.lineTo(d+17,p+42),e.lineTo(d+17+42,p),e.lineTo(d+42,p),e.closePath(),e.fill();e.restore(),e.fillStyle="#111118",e.fillRect(22,52,468,296),e.strokeStyle=q("#f2c51d",.55),e.lineWidth=2,e.strokeRect(30,60,452,280),e.strokeStyle=q("#f2c51d",.9),e.lineWidth=4;for(const[d,p,w,R]of[[30,60,1,1],[482,60,-1,1],[30,340,1,-1],[482,340,-1,-1]])e.beginPath(),e.moveTo(d+w*26,p),e.lineTo(d,p),e.lineTo(d,p+R*26),e.stroke();return e.fillStyle=q("#f2c51d",.16),e.fillRect(0,42,12,316),e.fillRect(500,42,12,316),e.fillStyle=q("#ff5a36",.5),e.fillRect(34,64,92,5),{ink:"#fff7d6",sub:"#f2c51d",accent:"#ff5a36",wipe:"#f2c51d",vignette:.85,shadow:"rgba(0,0,0,.7)"}}if(G==="paper"){const d=e.createLinearGradient(0,0,512,400);d.addColorStop(0,"#d9cba8"),d.addColorStop(.5,"#c9b68c"),d.addColorStop(1,"#9c8763"),e.fillStyle=d,e.fillRect(0,0,512,400),e.fillStyle="rgba(27,26,36,.30)";for(let p=18;p<150;p+=14)for(let w=290;w<520;w+=14){const R=Math.max(0,1-Math.hypot(w-470,p-20)/220);R>.15&&(e.beginPath(),e.arc(w,p,.6+4.6*R,0,6.283),e.fill())}return e.fillStyle="#e3352b",e.beginPath(),e.arc(26,32,92,0,6.283),e.fill(),e.strokeStyle="#e3352b",e.lineWidth=5,e.beginPath(),e.arc(26,32,108,0,6.283),e.stroke(),e.save(),e.translate(0,326),e.fillStyle="#15141c",e.beginPath(),e.moveTo(0,74),e.lineTo(196,74),e.lineTo(122,0),e.lineTo(0,0),e.closePath(),e.fill(),e.fillStyle="#e3352b",e.beginPath(),e.moveTo(206,74),e.lineTo(238,74),e.lineTo(164,0),e.lineTo(132,0),e.closePath(),e.fill(),e.restore(),e.strokeStyle="#15141c",e.lineWidth=3,e.beginPath(),e.moveTo(0,352),e.lineTo(512,304),e.stroke(),e.fillStyle="rgba(21,20,28,.55)",e.fillRect(392,352,60,8),e.fillRect(392,366,38,8),e.fillRect(450,366,20,8),{ink:"#14131b",sub:"#7d1d16",accent:"#e3352b",wipe:"#e3352b",vignette:.12,shadow:null}}if(G==="mixtape"){const d=e.createLinearGradient(0,0,512,400);d.addColorStop(0,"#2a1408"),d.addColorStop(.55,"#171026"),d.addColorStop(1,"#070b18"),e.fillStyle=d,e.fillRect(0,0,512,400),e.save(),e.translate(256,205),e.rotate(-.085),Et(e,-224,-132,448,264,20),e.fillStyle="rgba(0,0,0,.32)",e.fill(),e.strokeStyle=q(P,.55),e.lineWidth=4,Et(e,-224,-132,448,264,20),e.stroke(),e.fillStyle=q(P,.18),e.fillRect(-224,36,448,84),e.fillStyle=q(T,.1),e.fillRect(-224,-132,448,46);for(const p of[-118,118]){e.strokeStyle=q(_,.3),e.lineWidth=6,e.beginPath(),e.arc(p,-88,34,0,6.283),e.stroke(),e.lineWidth=3,e.beginPath(),e.arc(p,-88,12,0,6.283),e.stroke();for(let w=0;w<3;w++){const R=w*2.094+U(p+w);e.beginPath(),e.moveTo(p+Math.cos(R)*14,-88+Math.sin(R)*14),e.lineTo(p+Math.cos(R)*32,-88+Math.sin(R)*32),e.stroke()}}e.fillStyle=q(X,.8);for(const p of[-70,70])e.beginPath(),e.arc(p,88,7,0,6.283),e.fill();return e.restore(),e.fillStyle=q(T,.05),e.beginPath(),e.moveTo(0,42),e.lineTo(512,6),e.lineTo(512,34),e.lineTo(0,70),e.closePath(),e.fill(),{ink:"#fff3d6",sub:"#ffbf3f",accent:"#ff7a45",wipe:"#ffb03a",vignette:.7,shadow:"rgba(6,4,10,.75)"}}if(G==="grid"){const d=e.createLinearGradient(0,0,0,400);d.addColorStop(0,"#0a0620"),d.addColorStop(.55,"#1b0730"),d.addColorStop(1,"#07172b"),e.fillStyle=d,e.fillRect(0,0,512,400);const p=e.createLinearGradient(0,168,0,262);p.addColorStop(0,"rgba(255,61,154,0)"),p.addColorStop(.55,"rgba(255,61,154,.32)"),p.addColorStop(.75,"rgba(49,200,255,.26)"),p.addColorStop(1,"rgba(49,200,255,0)"),e.fillStyle=p,e.fillRect(0,160,512,110),e.save(),e.beginPath(),e.rect(0,218,512,182),e.clip(),e.strokeStyle=q("#ff4d9a",.55),e.lineWidth=1.5;for(let E=-12;E<=12;E++)e.beginPath(),e.moveTo(256+E*10,218),e.lineTo(256+E*72,400),e.stroke();for(let E=0;E<7;E++){const A=218+Math.pow(E/6,1.8)*182;e.beginPath(),e.moveTo(0,A),e.lineTo(512,A),e.stroke()}e.restore();const w=e.createLinearGradient(0,40,0,190);w.addColorStop(0,"#31c8ff"),w.addColorStop(1,"#ff4d9a"),e.strokeStyle=w,e.lineWidth=6,e.globalAlpha=.55,e.beginPath(),e.arc(256,122,76,0,6.283),e.stroke(),e.lineWidth=2,e.beginPath(),e.arc(256,122,92,0,6.283),e.stroke(),e.globalAlpha=1;const R=e.createLinearGradient(0,66,0,352);return R.addColorStop(0,"rgba(7,5,22,0)"),R.addColorStop(.28,"rgba(7,5,22,.5)"),R.addColorStop(.72,"rgba(7,5,22,.5)"),R.addColorStop(1,"rgba(7,5,22,0)"),e.fillStyle=R,e.fillRect(0,56,512,300),{ink:"#f4fbff",sub:"#ff5ca8",accent:"#31e0d0",wipe:"#ff5ca8",vignette:.7,shadow:"rgba(4,2,16,.8)"}}if(G==="barcode"){const d=e.createLinearGradient(0,0,512,400);d.addColorStop(0,"#061a2b"),d.addColorStop(.55,"#0a2436"),d.addColorStop(1,"#05101c"),e.fillStyle=d,e.fillRect(0,0,512,400),e.strokeStyle=q(_,.09),e.lineWidth=1;for(let w=0;w<=512;w+=32)e.beginPath(),e.moveTo(w,0),e.lineTo(w,400),e.stroke();for(let w=0;w<=400;w+=32)e.beginPath(),e.moveTo(0,w),e.lineTo(512,w),e.stroke();e.fillStyle=q(_,.13),e.beginPath(),e.moveTo(0,310),e.lineTo(512,128),e.lineTo(512,196),e.lineTo(0,378),e.closePath(),e.fill(),e.fillStyle=q(T,.06),e.fillRect(388,66,104,300),e.fillStyle=q(T,.6);let p=398;for(;p<480;){const w=1+Math.floor(U(p)*4);U(p+50)>.34&&e.fillRect(p,84,w,150),p+=w+2+Math.floor(U(p+9)*2)}e.fillStyle=q(T,.5);for(let w=0;w<12;w++)e.fillRect(396+w*7,246+w%3*8,3,2+w%2*6);e.strokeStyle=q(P,.65),e.lineWidth=2;for(const[w,R]of[[40,46],[40,356]])e.beginPath(),e.arc(w,R,12,0,6.283),e.stroke(),e.beginPath(),e.moveTo(w-20,R),e.lineTo(w+20,R),e.moveTo(w,R-20),e.lineTo(w,R+20),e.stroke();return e.strokeStyle=q(_,.35),e.lineWidth=2,e.strokeRect(20,20,472,360),e.fillStyle=q(P,.55),e.fillRect(24,30,54,5),e.fillRect(24,44,34,3),{ink:"#f2fbff",sub:"#63d8ff",accent:"#ffc83d",wipe:"#63d8ff",vignette:.7,shadow:"rgba(2,8,16,.75)"}}if(G==="ink"){const d=e.createRadialGradient(256,196,20,256,200,340);d.addColorStop(0,"#1a1621"),d.addColorStop(.6,"#0d0b12"),d.addColorStop(1,"#050508"),e.fillStyle=d,e.fillRect(0,0,512,400),e.save(),e.lineCap="round",e.strokeStyle=q(T,.15),e.lineWidth=52,e.beginPath(),e.moveTo(48,336),e.bezierCurveTo(150,118,330,322,470,78),e.stroke(),e.strokeStyle=q(_,.36),e.lineWidth=9,e.beginPath(),e.moveTo(86,360),e.bezierCurveTo(190,152,322,352,478,116),e.stroke(),e.strokeStyle=q(P,.25),e.lineWidth=5,e.beginPath(),e.moveTo(60,300),e.bezierCurveTo(160,96,318,288,452,62),e.stroke(),e.fillStyle=q(T,.2);for(let p=0;p<14;p++){const w=1+U(300+p)*5;e.beginPath(),e.arc(60+U(400+p)*400,80+U(500+p)*270,w,0,6.283),e.fill()}return e.restore(),e.save(),e.translate(452,330),e.rotate(.06),e.fillStyle="#c92f2a",Et(e,-24,-24,48,48,6),e.fill(),e.strokeStyle="#f6e6d2",e.lineWidth=2,Et(e,-18,-18,36,36,3),e.stroke(),e.fillStyle="#f6e6d2",e.font='bold 26px "Yu Gothic","Microsoft YaHei",sans-serif',e.textAlign="center",e.textBaseline="middle",e.fillText("真",0,1),e.restore(),{ink:"#f7f0e0",sub:"#ffd166",accent:"#d13a30",wipe:"#ffd166",vignette:.75,shadow:"rgba(0,0,0,.65)"}}if(G==="echoType"){const d=e.createLinearGradient(0,0,512,400);d.addColorStop(0,"#19062a"),d.addColorStop(.5,"#071226"),d.addColorStop(1,"#2b0a24"),e.fillStyle=d,e.fillRect(0,0,512,400);const p=(V.replace(/\s+/g,"")||"失真").slice(0,4);e.save(),e.font="italic 900 150px "+(f.font||"Impact"),e.textAlign="center",e.textBaseline="middle",e.lineJoin="round";for(let R=0;R<5;R++){const E=30+R*88;for(let A=0;A<3;A++)e.save(),e.translate(78+A*178+(R%2?64:0),E),e.rotate((R%2?-1:1)*.085),e.globalAlpha=.11+.045*((R+A)%3),e.strokeStyle=(R+A)%2?P:_,e.lineWidth=2.2,e.strokeText(p,0,0,230),e.restore()}e.restore();const w=e.createLinearGradient(0,62,0,356);return w.addColorStop(0,"rgba(5,7,20,0)"),w.addColorStop(.25,"rgba(5,7,20,.52)"),w.addColorStop(.75,"rgba(5,7,20,.52)"),w.addColorStop(1,"rgba(5,7,20,0)"),e.fillStyle=w,e.fillRect(0,52,512,310),e.fillStyle=q(P,.55),e.fillRect(36,30,86,4),e.fillRect(390,370,86,4),{ink:"#fff8ea",sub:"#ffd23f",accent:"#31c8ff",wipe:"#ffd23f",vignette:.65,shadow:"rgba(0,0,0,.6)"}}if(G==="street"){e.fillStyle="#0b0b12",e.fillRect(0,0,512,400),e.save(),e.fillStyle="#ff3d81",e.beginPath(),e.moveTo(0,0),e.lineTo(246,0),e.lineTo(118,400),e.lineTo(0,400),e.closePath(),e.fill(),e.fillStyle="#ffb62e",e.beginPath(),e.moveTo(246,0),e.lineTo(292,0),e.lineTo(164,400),e.lineTo(118,400),e.closePath(),e.fill(),e.fillStyle="#196b8f",e.beginPath(),e.moveTo(332,0),e.lineTo(512,0),e.lineTo(512,152),e.lineTo(356,152),e.closePath(),e.fill(),e.fillStyle="#221a3d",e.beginPath(),e.moveTo(382,248),e.lineTo(512,200),e.lineTo(512,400),e.lineTo(270,400),e.closePath(),e.fill(),e.save(),e.translate(356,300),e.rotate(-.22);for(let d=0;d<6;d++)for(let p=0;p<12;p++)e.fillStyle=(p+d)%2?"rgba(255,225,77,.82)":"rgba(10,10,16,.85)",e.fillRect(-90+p*22,d*22,22,22);return e.restore(),e.fillStyle="rgba(6,6,16,.62)",e.beginPath(),e.moveTo(36,70),e.lineTo(476,34),e.lineTo(488,340),e.lineTo(24,360),e.closePath(),e.fill(),e.restore(),e.strokeStyle="rgba(255,255,255,.25)",e.lineWidth=2,e.beginPath(),e.moveTo(46,88),e.lineTo(452,58),e.stroke(),e.fillStyle="#0b0b12",Et(e,396,64,86,30,4),e.fill(),e.fillStyle="#ffe14d",e.fillRect(402,71,58,5),e.fillRect(402,81,36,4),{ink:"#ffffff",sub:"#ffe14d",accent:"#ff3d81",wipe:"#ffe14d",vignette:.55,shadow:"rgba(0,0,0,.7)"}}if(G==="night"){const d=e.createLinearGradient(0,0,0,400);d.addColorStop(0,"#050b1e"),d.addColorStop(.55,"#0d1b3e"),d.addColorStop(1,"#1c2757"),e.fillStyle=d,e.fillRect(0,0,512,400);for(let z=0;z<80;z++){const Y=U(600+z)*512,ie=U(700+z)*400,Re=.6+U(800+z)*1.6;e.fillStyle=q("#eaf4ff",.25+U(900+z)*.6),e.beginPath(),e.arc(Y,ie,Re,0,6.283),e.fill()}const p=418,w=82,R=58;e.save(),e.beginPath(),e.arc(p,w,R,0,Math.PI*2),e.arc(p-20,w-7,R*.86,0,Math.PI*2,!0);const E=e.createLinearGradient(0,w-R,0,w+R);E.addColorStop(0,"#fff4c7"),E.addColorStop(1,"#ffc65c"),e.fillStyle=E,e.fill("evenodd"),e.restore(),e.fillStyle="rgba(220,235,255,.08)",Et(e,-30,122,280,28,14),e.fill(),Et(e,240,172,310,24,12),e.fill(),Et(e,30,286,300,26,13),e.fill(),e.strokeStyle=q("#cfe8ff",.65),e.lineWidth=2,e.beginPath(),e.moveTo(64,74),e.lineTo(148,52),e.stroke(),e.fillStyle="#cfe8ff",e.beginPath(),e.arc(64,74,3,0,6.283),e.fill(),e.fillStyle="rgba(5,8,22,.6)",e.beginPath(),e.moveTo(0,374);let A=0;for(;A<512;){const z=24+Math.floor(U(1e3+A)*34),Y=12+Math.floor(U(1200+A)*26);e.lineTo(A,374-Y),e.lineTo(A+z,374-Y),e.lineTo(A+z,374),A+=z+3}return e.lineTo(512,400),e.lineTo(0,400),e.closePath(),e.fill(),{ink:"#eef6ff",sub:"#a8d8ff",accent:"#ffd166",wipe:"#a8d8ff",vignette:.7,shadow:"rgba(2,6,20,.8)"}}if(G==="glitch"){e.fillStyle="#07070b",e.fillRect(0,0,512,400);const d=(R,E,A,z)=>{e.save(),e.translate(256+E,198+A),e.rotate(.12+U(2)*.4),e.fillStyle=q(R,z),Ti(e,0,0,9,172,72,U(3)*6.283),e.fill(),e.restore()};d("#ff2e5b",-11,5,.5),d("#2ee6ff",11,-4,.5),d("#ffe94d",0,0,.13);const p=[[26,10,"#ff2e5b",.55],[70,5,"#2ee6ff",.5],[112,14,"#ffe94d",.28],[302,8,"#2ee6ff",.5],[340,15,"#ff2e5b",.45],[378,6,"#ffe94d",.5]];for(const[R,E,A,z]of p){const Y=U(40+R)*190,ie=140+U(60+R)*240;e.fillStyle=q(A,z),e.fillRect(Y,R,ie,E),e.fillStyle=q(A,z*.5),e.fillRect(512-Y-ie*.6,R+E+3,ie*.6,Math.max(2,E*.35))}for(let R=0;R<16;R++){const E=U(130+R)*480,A=U(160+R)*384,z=8+U(190+R)*34,Y=3+U(220+R)*6;e.fillStyle=q(R%2?"#ffffff":_,.1+U(240+R)*.22),e.fillRect(E,A,z,Y)}const w=e.createLinearGradient(0,60,0,360);return w.addColorStop(0,"rgba(4,4,10,0)"),w.addColorStop(.25,"rgba(4,4,10,.58)"),w.addColorStop(.75,"rgba(4,4,10,.58)"),w.addColorStop(1,"rgba(4,4,10,0)"),e.fillStyle=w,e.fillRect(0,50,512,312),{ink:"#ffffff",sub:"#ffe94d",accent:"#ff2e5b",wipe:"#2ee6ff",vignette:.6,shadow:"rgba(0,0,0,.65)"}}if(G==="heartbeat"){const d=e.createLinearGradient(0,0,512,400);d.addColorStop(0,"#240814"),d.addColorStop(.55,"#3b0d22"),d.addColorStop(1,"#12050d"),e.fillStyle=d,e.fillRect(0,0,512,400),e.fillStyle=q("#ff8fb1",.16);for(let w=16;w<400;w+=22)for(let R=16;R<512;R+=22)e.beginPath(),e.arc(R,w,1.4,0,6.283),e.fill();e.save(),e.translate(256,186),e.scale(1.12,1.12),e.strokeStyle=q("#ff6b9d",.35),e.lineWidth=4,e.beginPath(),e.moveTo(0,64),e.bezierCurveTo(-96,-6,-154,44,-70,104),e.bezierCurveTo(-30,130,0,154,0,176),e.bezierCurveTo(0,154,30,130,70,104),e.bezierCurveTo(154,44,96,-6,0,64),e.closePath(),e.stroke(),e.restore();const p=304;return e.save(),e.lineJoin="round",e.lineCap="round",e.strokeStyle=q("#ff5c8a",.3),e.lineWidth=8,e.beginPath(),e.moveTo(0,p),e.lineTo(130,p),e.lineTo(152,p-12),e.lineTo(170,p+14),e.lineTo(188,p-56),e.lineTo(208,p+38),e.lineTo(226,p-14),e.lineTo(246,p),e.lineTo(330,p),e.lineTo(350,p-10),e.lineTo(368,p+12),e.lineTo(384,p-44),e.lineTo(402,p+30),e.lineTo(418,p-10),e.lineTo(438,p),e.lineTo(512,p),e.stroke(),e.strokeStyle="#ffb3c9",e.lineWidth=3,e.shadowColor="#ff4d7f",e.shadowBlur=14,e.stroke(),e.restore(),e.fillStyle=q("#ff6b9d",.25),e.fillRect(32,30,120,4),e.fillRect(360,372,120,4),{ink:"#fff2f5",sub:"#ff8fb1",accent:"#ff3d7f",wipe:"#ff8fb1",vignette:.7,shadow:"rgba(20,3,10,.75)"}}return e.fillStyle=X,e.fillRect(0,0,512,400),{ink:T,sub:P,accent:_,wipe:P,vignette:1,shadow:null}}function ao(e){const l=[101,2,4,5].indexOf(e),f=e===300,m=l>=0||f;let y,S,M,T,P=null,_=null,X=null,L=null,G=null,I=null,U=null;if(f){_=b(1024,800),L=_.getContext("2d",{willReadFrequently:!0}),X=b(1024,800),G=X.getContext("2d",{willReadFrequently:!0});const C=()=>{const J=b(512,400),fe=new an(J);return fe.flipY=!1,fe.colorSpace=Ke,fe.anisotropy=4,{cv:J,ctx:J.getContext("2d"),tex:fe}};I=[C(),C(),C(),C()],U=[C(),C(),C(),C()],y=_,S=L,M=I[0].tex,T=io(M,{main:I.map(J=>J.tex),history:U.map(J=>J.tex)}),T.history=U[0].tex}else y=b(m?512:256,m?400:200),S=y.getContext("2d"),M=new an(y),M.flipY=!1,M.colorSpace=Ke,m?M.anisotropy=4:(M.generateMipmaps=!1,M.minFilter=yn,M.anisotropy=1,S.scale(.5,.5)),T=io(M),P=m?b(y.width,y.height):null,P&&(T.history=new an(P),T.history.flipY=!1,T.history.colorSpace=Ke);let V=-1,d=null,p=null,w=null,R=0,E=null,A=null;const z=[],Y=[],ie=[],Re=e===1||e===202,it=(e*.6180339887%1+1)%1;function hs(C,J,fe,Le){const Fe=C?.length-1;let xe=J>=1?2:-1,ye=0;if(Fe>0&&J>0&&J<1){const Oe=J*Fe,Te=Math.min(Fe-1,Math.floor(Oe));xe=C[Te]+(C[Te+1]-C[Te])*(Oe-Te),Le||(ye=Math.sin(Math.PI*(Oe-Te)))}T.progress.value.setComponent(fe,xe),T.singing.value.setComponent(fe,ye)}function Ns(C){const{index:J,cue:fe,time:Le,progress:Fe}=C,xe=ht??(Vt?Mn:wn),ye=m?C.backdrop:void 0,Oe=performance.now();if(f){const Te=V!==0||p!==fe||w!==ye,ue=z.length>0||Y.length>0;if(Te?E={cue:fe,index:J,colors:xe,backdrop:ye}:!E&&!ue&&d!==xe&&Oe-R>=240&&(E={cue:fe,index:J,colors:xe,backdrop:ye}),!ue&&E){const oe=E;if(E=null,V===0&&C.previous&&(oe.cue!==p||oe.backdrop!==w)){G.save(),G.setTransform(1,0,0,1,0,0),G.globalCompositeOperation="copy",G.drawImage(_,0,0),G.restore();for(let ee=0;ee<4;ee++)Y.push({tile:U[ee],src:X,col:ee%2,row:ee>>1});T.lastPrevious=C.previous,T.previousColors=oe.colors,T.lastBackdrop=oe.backdrop}V=0,d=oe.colors,p=oe.cue,w=oe.backdrop,ie.length=0,at(L,oe.cue,oe.index,0,oe.colors,ie,oe.backdrop);for(let ee=0;ee<4;ee++)z.push({tile:I[ee],src:_,col:ee%2,row:ee>>1});R=Oe,De.texture=0}else if(!ue&&!E&&V===0&&C.previous){const oe=T.lastPrevious!==C.previous,Pe=T.previousColors!==xe||T.lastBackdrop!==ye;if(oe||Pe&&!Qe){at(G,C.previous,J-1,0,xe,null,ye);for(let ee=0;ee<4;ee++)Y.push({tile:U[ee],src:X,col:ee%2,row:ee>>1});T.lastPrevious=C.previous,T.previousColors=xe,T.lastBackdrop=ye,De.texture=0}}if(De.texture>0){const oe=z.length?z:Y;if(oe.length){const Pe=oe.shift();Pe.tile.ctx.save(),Pe.tile.ctx.setTransform(1,0,0,1,0,0),Pe.tile.ctx.globalCompositeOperation="copy",Pe.tile.ctx.drawImage(Pe.src,Pe.col*512,Pe.row*400,512,400,0,0,512,400),Pe.tile.ctx.restore(),Pe.tile.tex.needsUpdate=!0,De.texture--}}}else if(m){if(V!==0||p!==fe||w!==ye)if(E={cue:fe,index:J,colors:xe,backdrop:ye},V===0&&P&&C.previous&&(fe!==p||ye!==w)){const ue=P.getContext("2d");ue.save(),ue.setTransform(1,0,0,1,0,0),ue.globalCompositeOperation="copy",ue.drawImage(y,0,0),ue.restore(),A={upload:!0,previous:C.previous,colors:xe,backdrop:ye}}else A=null;else if(!E&&d!==xe){const ue=f?240:150+e*17%4*24;Oe-R>=ue&&(E={cue:fe,index:J,colors:xe,backdrop:ye})}if(E&&De.texture>0){const ue=E;E=null,V=0,d=ue.colors,p=ue.cue,w=ue.backdrop,ie.length=0,at(S,ue.cue,ue.index,0,ue.colors,ie,ue.backdrop),M.needsUpdate=!0,R=Oe,De.texture--}}else{const Te=Math.floor(Le*9+it);V!==Te&&De.texture>0&&(V=Te,d=xe,p=fe,w=ye,ie.length=0,at(S,fe,J,Te,xe,ie,ye),M.needsUpdate=!0,R=Oe,De.texture--)}if(m){if(!f){const Te=T.lastPrevious!==C.previous,ue=T.previousColors!==xe||T.lastBackdrop!==ye;if(!E&&!A&&V===0&&C.previous&&(Te||ue&&!Qe)&&(A={previous:C.previous,index:J-1,colors:xe,backdrop:ye}),A&&De.texture>0){const oe=A;A=null,oe.upload||at(P.getContext("2d"),oe.previous,oe.index,0,oe.colors,null,oe.backdrop),T.history.needsUpdate=!0,T.lastPrevious=oe.previous,T.previousColors=oe.colors,T.lastBackdrop=oe.backdrop,De.texture--}}T.progress.value.z=f&&fe.rows[1].text?2:1,p===fe&&(hs(ie[0],Fe[f?4:l],0,C.reduced),f&&hs(ie[1],Fe[5],1,C.reduced))}}function at(C,J,fe,Le,Fe,xe,ye){const{cream:Oe,gold:Te,cold:ue,dark:oe,screen:Pe}=Fe;let ee=null;if(C.save(),C.translate(m?y.width:512,0),C.scale(-1,1),f&&C.scale(2,2),C.fillStyle=oe,C.fillRect(0,0,512,400),C.textAlign="center",C.textBaseline="middle",m){let It=function(mt,Xe,Us,rt){const ps=mt.text||(f?"":"✦");C.save(),C.translate(Xe,Us),C.transform(1,0,-.09,1,0,0),ee.shadow&&(C.shadowColor=ee.shadow,C.shadowBlur=16,C.shadowOffsetX=0,C.shadowOffsetY=3),C.font=rt+"px "+J.font;const ms=Math.min(1,435/Math.max(1,C.measureText(ps).width));if(C.font=Math.max(5,rt*ms)+"px "+J.font,C.fillStyle=ee.ink,C.fillText(ps,0,0,435),xe){const vs=C.measureText(ps),xs=Math.min(1,435/Math.max(1,vs.width)),ys=Xe+.09*Us,vt=ys-.5*xs*vs.width,Fs=[(ys-xs*vs.actualBoundingBoxLeft-5)/512];let on="";for(let Os=0;Os+1<mt.chars.length;Os++)on+=mt.chars[Os].text,Fs.push((vt+xs*C.measureText(on).width)/512);Fs.push((ys+xs*vs.actualBoundingBoxRight+5)/512),xe.push(Fs)}C.restore()};if(ee=wi(C,Si(J,e,ye),J,e,f,l,Fe),T.ink.value.set(ee.wipe||ee.sub||Te),f)It(J.rows[0],253,J.rows[1].text?136:200,J.rows[1].text?134:200),It(J.rows[1],256,262,124),C.fillStyle=ee.sub,C.fillRect(164,54,184,3),C.fillRect(164,345,184,3);else{const mt=J.tiles[l];It(mt,254,206,mt.chars.length<=1?298:241);for(let Xe=0;Xe<4;Xe++)C.fillStyle=Xe===l?ee.accent:ee.sub,C.globalAlpha=Xe===l?1:.3,C.fillRect(172+Xe*43,343,35,8);C.globalAlpha=1}}else bi(C,e,Le,Fe,fe,Re);let ds=C.createRadialGradient(256,190,92,256,200,335);ds.addColorStop(0,"#00163600"),ds.addColorStop(1,m?"#01041374":"#010413df"),C.fillStyle=ds,C.globalAlpha=ee?ee.vignette:1,C.fillRect(0,0,512,400),C.globalAlpha=1,C.restore()}return At.push({no:e,mat:T,update:Ns,tile:l,hero:f,lyric:m}),T}r.scale.x=-1,B.add(r),c.forEach((e,l)=>{e.flipY=!1,e.wrapS=e.wrapT=bn,l%3===0&&(e.colorSpace=Ke)});const Mi=r.getObjectByName("Tv2_GachaStage_Prop_TV_01").material;function ro(e){return new to({map:c[e],metalnessMap:c[e+1],roughnessMap:c[e+1],normalMap:c[e+2]})}const gi=ro(3);r.traverse(e=>{if(!e.isMesh)return;if(e.name.startsWith("GachaStage_Prop_Line_02")){e.visible=!1;return}e.name==="Tv101_GachaStage_Prop_TV_01"&&e.geometry.translate(-.57,-1.16,0).rotateZ(.32).translate(.57,1.16,0),e.name==="GachaStage_Prop_Stage_01"&&(e.material=ro(0)),/^Tv[1237]$/.test(e.name)&&(e.material=Mi),/^Tv[456]$/.test(e.name)&&(e.material=gi),e.name==="Tv6"&&(e.position.y=.384,e.position.z=-.005),e.receiveShadow=!0,e.castShadow=!0;const l=e.material;l.metalness=.23,l.roughness=l.roughnessMap?2.3:.52,l.normalMap&&(l.onBeforeCompile=X=>{X.fragmentShader=X.fragmentShader.replace("#include <normal_fragment_maps>",Za.normal_fragment_maps.replace("vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;","vec2 xyN=texture2D(normalMap,vNormalMapUv).ag*2.-1.;vec3 mapN=vec3(xyN,sqrt(max(0.0001,1.-dot(xyN,xyN))));"))});const f=e.name.match(/^Tv(\d+)_GachaStage_Prop_TV_0(\d)/),m=e.name.match(/^Tv(\d+)$/);if(e.name==="Tv6X"){e.visible=!1;return}if(!f&&!m)return;const y=f?+f[1]:200+Number(m[1]),[S,M]=f?[[0,0],[184,544],[324,544],[486,480]][+f[2]]:[[],[184,544],[324,544],[486,480],[406,288],[304,288],[20,288],[526,544]][+m[1]],T=S*3,P=M*3,_=e.geometry;_.clearGroups(),_.addGroup(0,T,0),_.addGroup(T,P,1),_.addGroup(T+P,_.index.count-T-P,0),e.material=[l,ao(y)]});const gn=r.getObjectByName("Tv2_GachaStage_Prop_TV_01"),Jt=gn.geometry.clone();Jt.applyQuaternion(gn.quaternion);const _n=new H(.615,-.024,.317).normalize(),Rn=new H(.068,.51,-.094).normalize(),lo=_n.clone().cross(Rn).normalize();Rn.crossVectors(lo,_n),Jt.applyMatrix4(new Vs().makeBasis(_n,Rn,lo).invert()),Jt.center();const jt=new xt(Jt,[gn.material[0],ao(300)]);jt.rotation.y=Math.PI,jt.scale.set(1.94,1.65,1.18),Jt.computeBoundingBox(),jt.position.set(0,.641-Jt.boundingBox.min.y*jt.scale.y,-1.397),jt.castShadow=jt.receiveShadow=!0,r.add(jt),At.sort((e,l)=>Number(l.hero)-Number(e.hero));const As=new xt(new Ja(.561,.009,8,96),new ft({color:16759846}));As.rotation.x=Math.PI/2,As.position.set(0,.624,-1.387),r.add(As);const Pn=ce(16760148,0,2.26,-1.91,.8,1.95);r.add(Pn);const es=r.getObjectByName("GachaStage_Prop_StageShelf_01"),Es=[],Lt=es.geometry,Cn=[es.material],_i=[[964,10],[1106,10],[1248,10],[1390,10],[1532,10],[1674,10],[2028,48]],co=b(512,512),An=co.getContext("2d");let fo=An.createRadialGradient(256,256,0,256,256,256);for(const[e,l]of[[0,1],[.05,.72],[.14,.32],[.28,.12],[.53,.035],[1,0]])fo.addColorStop(e,"rgba(255,255,255,"+l+")");An.fillStyle=fo,An.fillRect(0,0,512,512);const uo=new an(co);function ho(e,l,f){const m=new sr({map:uo,transparent:!0,depthWrite:!1,blending:qn,opacity:.58}),y=new nr(m);return e.add(y),y.position.copy(l),y.scale.setScalar(f),y}let ts=0;const En={value:0},qs={value:new Q(1,.36,.72)},po={value:.65},mo={value:0};Lt.clearGroups();for(const[e,l]of _i){const f=new H,m=new H,y=new er,S=new H;for(let U=e;U<e+l;U++){for(let V=0;V<3;V++)[y.a,y.b,y.c][V].fromBufferAttribute(Lt.attributes.position,Lt.index.getX(U*3+V));f.add(y.a).add(y.b).add(y.c),m.add(y.getNormal(S))}f.divideScalar(l*3),m.normalize();const M=l===48,T={value:1},P={value:new Q(1,.96,.86)},_={value:Es.length*.55},X=new ct({uniforms:{power:T,color:P,ctr:{value:f.clone()},ring:{value:M?1:0},flowPhase:En,flowAmount:po,pulse:mo,offset:_},vertexShader:"varying vec3 v;void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",fragmentShader:`uniform vec3 ctr,color;uniform float power,ring,flowPhase,flowAmount,pulse,offset;varying vec3 v;
 void main(){
 vec2 a=(v-ctr).xy;float r=length(a);
 float rim=1.-smoothstep(.251,.263,r);
 float stripes=smoothstep(.005,.011,abs(abs(a.x)-abs(a.y)));
 float mask=mix(1.,smoothstep(.095,.103,r)*rim*(.012+.988*stripes),ring);
 float wave=.5+.5*sin(flowPhase+offset);
 vec3 lit=mix(color,vec3(1.),clamp(flowAmount*.05*wave*wave,0.,1.));
 float breathe=1.+pulse*(.35+.65*wave);
 gl_FragColor=vec4(mix(vec3(.047,.046,.063),lit*power*breathe,mask),1.);
 }`});Lt.addGroup(ts*3,(e-ts)*3,0),Lt.addGroup(e*3,l*3,Cn.length),ts=e+l,Cn.push(X);const L=M?2.25:.68;es.updateWorldMatrix(!0,!1);const G=new H;G.copy(f).applyMatrix4(es.matrixWorld);const I=m.clone().transformDirection(es.matrixWorld);Es.push({power:T,color:P,ring:M,size:L,center:f,normal:m,worldCenter:G,worldNormal:I,lift:M?.3:.16,offset:_.value,offsetU:_})}Lt.index.count>ts*3&&Lt.addGroup(ts*3,Lt.index.count-ts*3,0),es.material=Cn,[...Es].sort((e,l)=>e.center.x-l.center.x).forEach((e,l)=>{e.offset=l*.72,e.offsetU.value=e.offset});const ss=new xn(16771804,5,4,1.14,.82,1.6);ss.position.set(0,2.75,-.85),ss.target.position.set(0,.65,-1.47),r.add(ss,ss.target);const Qs=new ln(11389439,2,2.8,1.3);Qs.position.set(0,2.38,-1.41),r.add(Qs);const $s=new ln(16777215,0,8.5,1.4);$s.position.set(0,1.45,.25),B.add($s);const Ri=11,ns=new Q,vo=new Q(1,1,1),Ln=new H,os=new H,xo=ho(r,new H(0,2.32,-1),2.55),Pi=new Q(.55,.71,1),Ci=new Q(1,.73,.58),yo=new Q(.2,.62,1),bo=new Q(1,.52,.18),Zs=new Q,To=new Q,kn=new Q,Dn=new Q;function Ai(e,l,f){return e=(e%1+1)%1,e<1/3?f.copy(l).lerp(qs.value,e*3):e<2/3?f.copy(qs.value).lerp(Zs,(e-1/3)*3):f.copy(Zs).lerp(l,(e-2/3)*3),f}const In=new H(.351,.281,-.893).normalize(),is=new H(.8469,1.9919,-1.3462),Ei=new Q(1,.86,.68),Js=new Q,So=new ft({color:16769720,side:ci}),wo=new fn;{const e=r.getObjectByName("GachaStage_Prop_Light_01");if(e?.isMesh){e.updateWorldMatrix(!0,!1);const l=e.geometry,f=l.attributes.position,m=l.index,y=m?m.count:f.count,S=[];for(let M=0;M<y;M+=3){const T=m?m.getX(M):M,P=m?m.getX(M+1):M+1,_=m?m.getX(M+2):M+2,X=[T,P,_].map(L=>new H().fromBufferAttribute(f,L).applyMatrix4(e.matrixWorld));if(X.every(L=>L.distanceTo(is)<=.07))for(const L of X)L.sub(is).multiplyScalar(1.015).add(is),S.push(L.x,L.y,L.z)}if(S.length){const M=new pn;M.setAttribute("position",new mn(S,3)),wo.add(new xt(M,So))}}}B.add(wo);const Nn=ho(B,is.clone().addScaledVector(In,.045),.62),as=new xn(16764820,0,8,.56,.9,1.5);as.position.copy(is).addScaledVector(In,.16),as.target.position.copy(is).addScaledVector(In,2.2),B.add(as,as.target);function Li(e,l,f,m,y,S,M=0){ns.lerpColors(se?.front.bulb??Pi,se?.back.bulb??Ci,Ee.value),se?Zs.lerpColors(se.accent,se.primary,Ee.value):Zs.lerpColors(bo,yo,Ee.value),se?Dn.lerpColors(se.primary,se.accent,Ee.value):Dn.lerpColors(yo,bo,Ee.value);const T=be(S?.lampFlow??.65),P=Math.max(0,S?.lampFlowSpeed??1),_=be(S?.audioPulse??1),X=_<=1e-4,L=S?.lampSource==="beat"?be(M)*_:be(Je)*_,G=be(f)*_,I=X?2.1:be(Math.max(0,L-.05)*1.9+G*1.15);En.value=e*1.9*P,po.value=T,se?qs.value.copy(se.accent):qs.value.setRGB(1,.36,.72),mo.value=.5*I;const U=be(T*1.25),V=Math.tan(D.fov*Math.PI/360)*D.zoom;for(let p=0;p<Es.length;p++){const{power:w,color:R,ring:E,size:A,offset:z,worldCenter:Y,worldNormal:ie}=Es[p];w.value=(E?.76:.8)*l*(1+.85*I),kn.copy(Dn).lerp(vo,E?0:.08);const Re=((En.value+z)*.15915494%1+1)%1;Ai(Re,kn,To),R.value.copy(kn).lerp(To,U),Ln.subVectors(D.position,Y);const it=Math.max(.001,Ln.length()),hs=ie.dot(Ln)/it,Ns=Ht(be((hs-.05)/.22));os.copy(Y).project(D);const at=(E?.5:.36)*l*y*(.62+.78*I)*Ns;if(at>.001&&os.z>-1&&os.z<1){const C=1+.34*I,J=A*C/(4*Math.max(.16,it)*V);Ae[p].set(os.x*.5+.5,os.y*.5+.5,J,at),gs[p]=os.z*.5+.5,bt[p].copy(R.value)}else Ae[p].set(0,0,0,0)}xo.material.opacity=.1*l*y*(1+.3*I),xo.material.color.copy(ns),ss.color.copy(ns),ss.intensity=4.1*l*y*(1+.55*I),Qs.color.copy(ns),Qs.intensity=2.45*l*y*(1+.5*I),Pn.intensity=.8*y*(1+.4*I),$s.color.copy(ns).lerp(vo,.35),$s.intensity=Ri*y*l*(1+.5*I);const d=.45+.35*l+.85*I;Js.copy(Ei).lerp(ns,.22),So.color.copy(Js).multiplyScalar(2.1*d),Nn.material.color.copy(Js),Nn.material.opacity=.34*l*y*(.55+.95*I),Nn.scale.setScalar(.62*(1+.4*I)),as.color.copy(Js),as.intensity=16*l*y*(1+.9*I),Ie.value=(.73+.35*Ee.value)*m+f*.82}const en=[],Mo={value:0};let Ls;for(const e of r.children){if(!e.isMesh)continue;const l=e.geometry;if(e.name.includes("Prop_RecorderTape_")){const f=new H(1,1,0).normalize(),m=new H(1,-1,0).normalize(),y=l.attributes.position;let S=1/0,M=-1/0;for(let P=0;P<y.count;P++){const _=(y.getX(P)-y.getY(P))*Math.SQRT1_2;S=Math.min(_,S),M=Math.max(_,M)}const T=m.multiplyScalar((S+M)*.5);T.z=-1.30817,l.translate(-T.x,-T.y,-T.z),e.position.add(T.applyQuaternion(e.quaternion)),en.push({o:e,pivot:f,q:e.quaternion.clone()})}if(e.name.includes("Prop_Audio_02")){const f=l.attributes.position,m=l.attributes.normal,y=new H,S=new Map;let M=0;for(let I=0;I<f.count;I++){const U=m.getX(I),V=m.getY(I),d=m.getZ(I);if(Math.abs(d)>.04)continue;const p=Math.round(U*90)*200+Math.round(V*90),w=1+(S.get(p)||0);S.set(p,w),w>M&&(y.set(U,V,0).normalize(),M=w)}let T=1/0,P=-1/0,_=1/0,X=-1/0;for(let I=0;I<f.count;I++){const U=f.getX(I)*y.y-f.getY(I)*y.x;T=Math.min(T,U),P=Math.max(P,U),_=Math.min(_,f.getZ(I)),X=Math.max(X,f.getZ(I))}const L=new Float32Array(f.count*3);let G=!1;for(let I=0;I<f.count;I++){const U=f.getX(I)*y.y-f.getY(I)*y.x-(T+P)*.5,V=Math.hypot(U,f.getZ(I)-(_+X)*.5);if(V>.169)continue;const d=.018*(1-Ht((V-.088)/.081));L[I*3]=y.x*d,L[I*3+1]=y.y*d,G=!0}if(G){if(!Ls){Ls=e.material.clone();const I=e.material.onBeforeCompile;Ls.onBeforeCompile=U=>{I.call(Ls,U),U.uniforms.kick=Mo,U.vertexShader=`attribute vec3 bassOffset;uniform float kick;
`+U.vertexShader.replace("#include <begin_vertex>","vec3 transformed = position + bassOffset*kick;")}}e.material=Ls,l.setAttribute("bassOffset",new cn(L,3))}}}const tn=new Map;for(const e of r.children)!e.isMesh||!e.visible||e.children.length||Array.isArray(e.material)||!e.name.startsWith("GachaStage_Prop_")||en.some(l=>l.o===e)||(tn.has(e.material)||tn.set(e.material,[]),tn.get(e.material).push(e));for(const[e,l]of tn){if(l.length<2)continue;const f=l.map(y=>(y.updateMatrix(),y.geometry.clone().applyMatrix4(y.matrix))),m=aa(f);if(f.forEach(y=>y.dispose()),m){const y=new xt(m,e);y.castShadow=y.receiveShadow=!0;for(const S of l)r.remove(S);r.add(y)}}const ki=new tr(.0062,8,6),Un=[];for(const e of[...r.children]){if(!e.isMesh||!Array.isArray(e.material)||!e.material[1]?.faceX)continue;const l=e.geometry,f=l.groups[1],m=l.attributes.uv,y=(X,L)=>{let G=1/0,I=0;for(let U=f.start;U<f.start+f.count;U++){const V=l.index.getX(U),d=(m.getX(V)-X)**2+(m.getY(V)-L)**2;d<G&&(G=d,I=V)}return new H().fromBufferAttribute(l.attributes.position,I)},S=y(.5,.5),M=y(.99,.5).sub(y(.01,.5)),T=y(.5,.99).sub(y(.5,.01)),P=T.clone().cross(M).normalize();if(e.material[1].faceX.copy(M).normalize(),e.material[1].faceY.copy(T).normalize(),M.length()<.48)continue;const _=new xt(ki,new ft({color:16777215}));_.position.copy(S).addScaledVector(T,.557).addScaledVector(M,.284).addScaledVector(P,.009),e.add(_),Un.push(_)}const Di=new Jn;function Ii(e,l){for(let f=0;f<en.length;f++){const{o:m,pivot:y,q:S}=en[f];m.quaternion.copy(S).multiply(Di.setFromAxisAngle(y,-e*(2.35+f*.15)))}Mo.value=l;for(let f=0;f<Un.length;f++){const m=f%4===0||l>.17+f%4*.14?2.1+.65*l:.24,y=Un[f].material.color;se?y.copy(f%3===0?se.accent:se.primary):y.setHex(f%3===0?16733209:4784025),y.multiplyScalar(m)}no.value=e}const Ni=1.38,Ui=2.85;function rs(e,l=.7){const f=be(e),m=f*f*f,y=m*(10+f*(6*f-15)),S=m*(20+f*(-45+f*(36-10*f)));return y+(S-y)*l}function Fn(e){return 180*rs(e/2.34,.94)}const Wt=(e,l,f)=>e+(l-e)*f,Fi=[6854399,7973887,13622783,6985694,8895999,3334143,11729663].map(e=>new Q(e)),Oi=[16757363,16744496,16773087,16755299,16764016,16757796,16761969].map(e=>new Q(e)),go=[_s.color,He.color,ne.color,Ve.color,Ct.material.color,As.material.color,Pn.color];let Je=0;const Xt=new H(0,1,0),et=new H,_o=e=>rs(e,.63),K={yaw:0,pitch:0,zoom:1,panX:0,panY:0},W={yaw:0,pitch:0,zoom:1,panX:0,panY:0},ks=new H(0,1.5,-1.397),Bi=.06,zi=.0052,Gi=.0036,Ro=-1.2,Po=1.05,Vi=.55,Hi=2,sn=1.6,ji=3e3,tt={lo:Ro,hi:Po},kt=new H,ls=new H,Ds=new H,st=new H,Is=new H,Co=new H;let ve=null,cs=!0,On=0,Kt=0;const Dt=[],Ao=new H,Eo=new H;let fs=null,Lo=!1;const nt={pxX:0,pxY:0,roll:0,zoom:1};function Wi(e,l,f){const m=Math.min(2,Math.max(0,l/100));if(m<=0)return 1;const y=Math.min(3e3,Math.max(0,f)),S=Math.min(1,Math.max(0,(e-y)/1900));return Math.min(1,Math.max(0,1-m*S*S*(3-2*S)))}function Xi(e,l,f){const m=Math.max(.2,l.shakeElastic),y=Math.max(.15,l.shakeDamping),S=Wi(f,l.shakeSpeedDamp,l.shakeSpeedFrom),M=.68+.32*S,T=Math.max(.005,l.shakeAttack),P=Math.max(0,l.shakeSwing),_=Math.max(.02,.14*m/y*(.55+.45*S)),X=P<.02?0:46/Math.sqrt(m)*P*M;Dt.push({start:e.at,angle:e.angle,pxX:l.shakeX*S,pxY:l.shakeY*S,depth:l.shakeDepth/100*S,z:l.shakeZ*S,rollDeg:l.shakeRollDeg*S,attack:T,decay:_,omega:X}),Dt.length>6&&Dt.shift()}function Ki(e,l,f){if(nt.pxX=0,nt.pxY=0,nt.roll=0,nt.zoom=1,l.reduced)return Dt.length=0,fs=e,nt;if(fs===null)fs=e;else{const m=fs,y=e-m;if(y<-.05||y>.6)Dt.length=0,fs=e;else if(y>0){for(const S of l.impacts||[])S.at>m&&S.at<=e&&Xi(S,l,f);fs=e}}for(let m=Dt.length-1;m>=0;m--){const y=Dt[m],S=e-y.start,M=y.attack+y.decay*6.5;if(S>M+.4){Dt.splice(m,1);continue}if(S<0)continue;const T=Math.min(1,S/y.attack),P=T*T*(3-2*T)*Math.exp(-Math.max(0,S-y.attack)/y.decay),_=y.omega,X=_?Math.sin(S*_):1,L=_?Math.sin(S*_+.55):1,G=_?Math.sin(S*_*.74+2.1):1,I=_?Math.sin(S*_*.65+1.4):1,U=_?Math.sin(S*_*.85+.9):1;nt.pxX+=y.pxX*P*X,nt.pxY+=y.pxY*P*L,nt.roll+=y.rollDeg*Math.PI/180*(Math.cos(y.angle)>=0?1:-1)*P*G,nt.zoom*=(1-y.depth*Math.max(0,Math.exp(-S/(y.decay*.5)))+y.depth*.6*P*I)*(1+y.z/2400*P*U)}return nt}const ot=(e,l,f)=>Math.min(f,Math.max(l,e)),pt=new AbortController;let nn=0,Bn=1,us=-1,ko=!1;const Yi=e=>{const l=Math.sin(e*12.9898+1.37)*43758.5453;return l-Math.floor(l)};function Do(){W.yaw=0,W.pitch=0,W.zoom=1,W.panX=0,W.panY=0,cs=!1,Kt=performance.now()}function qi(e){if(!e.isPrimary)return;const l=e.button===1||e.button===2;if(e.button!==0&&!l)return;const f=t.getBoundingClientRect();if(!(!f.width||!f.height)){e.preventDefault(),ve||(Kt=performance.now()),ve={id:e.pointerId,x:e.clientX,y:e.clientY,height:f.height,pan:l,start:{...W}};try{t.setPointerCapture(e.pointerId)}catch{}}}function Qi(e){if(!ve||e.pointerId!==ve.id)return;e.preventDefault();const l=e.clientX-ve.x,f=e.clientY-ve.y,m=ve.start;ve.pan?(W.panX=ot(m.panX-l/ve.height*2,-sn,sn),W.panY=ot(m.panY+f/ve.height*2,-sn,sn)):(W.yaw=m.yaw-l*zi,W.pitch=ot(m.pitch+f*Gi,tt.lo,tt.hi)),cs=!1,Kt=performance.now()}function zn(e){if(!ve||e&&e.pointerId!==ve.id)return;const l=ve.id;ve=null,Kt=performance.now();try{t.hasPointerCapture?.(l)&&t.releasePointerCapture(l)}catch{}}function $i(e){if(e.ctrlKey)return;e.preventDefault();const l=e.deltaMode===1?e.deltaY*30:e.deltaMode===2?e.deltaY*300:e.deltaY,f=ot(W.zoom*Math.exp(-l*.0013),Vi,Hi);f!==W.zoom&&(W.zoom=f,cs=!1,Kt=performance.now())}t.addEventListener("pointerdown",qi,{signal:pt.signal}),t.addEventListener("pointermove",Qi,{signal:pt.signal}),t.addEventListener("pointerup",zn,{signal:pt.signal}),t.addEventListener("pointercancel",zn,{signal:pt.signal}),t.addEventListener("lostpointercapture",zn,{signal:pt.signal}),t.addEventListener("wheel",$i,{signal:pt.signal,passive:!1}),t.addEventListener("contextmenu",e=>e.preventDefault(),{signal:pt.signal}),t.addEventListener("dblclick",Do,{signal:pt.signal});function Io(){return Math.abs(W.yaw)>5e-4||Math.abs(W.pitch)>5e-4||Math.abs(W.zoom-1)>5e-4||Math.abs(W.panX)>5e-4||Math.abs(W.panY)>5e-4}function Zi(){return!ve&&Io()&&performance.now()-Kt>=ji&&Do(),ve||!cs||Math.abs(W.yaw-K.yaw)>5e-4||Math.abs(W.pitch-K.pitch)>5e-4||Math.abs(W.zoom-K.zoom)>5e-4||Math.abs(W.panX-K.panX)>5e-4||Math.abs(W.panY-K.panY)>5e-4||Qe?!0:!!Io()}const No=e=>{const l=Math.sin(e*12.9898+4.17)*43758.5453;return l-Math.floor(l)};function Ji(e,l,f){if(f<=1e-4)return 1;const m=Math.floor(l*24),y=f*.034;for(let S=0;S<5;S++){const M=m-S;if(No(e*3.17+M*13.71)<y){const P=2+Math.floor(No(e*9.1+M*5.3)*3);if(S<P)return S%2===0?.3:1.26}}return 1}function ea(e){const{face:l,elapsed:f,invert:m,intro:y,reduced:S}=e,M=S?0:e.time;De.texture=1,oo.value=Ht(.16+y*5.6);const T=f>=0,P=l===1,_=Math.sin(M*Math.PI/9.2),X=f-(P?0:.34),L=Fn(X),G=.042*Math.sin(M*.7-.9)+.014*Math.sin(M*1.07),I=Math.PI*(l+L/180)+G,U=(Fn(X+.008)-Fn(X-.008))/.016/230,V=rs((X-.84)/1.6,.4),d=P?1-V:V,p=T?P?1-_o((f-.82)/2.03):_o(f/1.62):l,w=T&&!P?f-Ni:4.6,R=Math.exp(-((w-.84)**2)/.045)*d,E=Math.exp(-((w-.57)**2)/.029)*d,A=Math.exp(-((w-.69)**2)/.009)*d,z=1-.39*E,Y=T?P?1-rs(X/1.04):rs((X-1.28)/.93):l;Ee.value=m?1-Y:Y,Vt=Ee.value>.5;const ie=performance.now(),Re=On?Math.min(.05,(ie-On)/1e3):0;On=ie;const it=1-Math.exp(-10*Re);if(e.randomPalette===!0){const de=`${e.trackKey??""}|${e.index}|${e.cue?.start??0}`;if(!St||de!==Ut){const Be=Number.isFinite(e.paletteSeed)?e.paletteSeed+(e.index??0)*1.6180339887+Mt*.137:Math.random();ke=qr(Be,wt),wt={a:ke.hues[0],b:ke.hues[2]},Mt++,Ut=de,St=!0,Ye=void 0,Ft=!0}}else St=!1,Ut="",wt=null,Ye!==e.cover&&(Ye=e.cover,ke=Yr(Ye),Ft=!0);ke?((Ft||!qe)&&(qe=js(ke),Ft=!1,se||(se=js(ke),Qe=!1,Ot=!0)),Zt(se,qe)||(Re>0&&Tn(se,qe,1-Math.exp(-2.4*Re)),Zt(se,qe)?(Bt(se,qe),Qe=!1):Qe=!0,Ot=!0)):(se||qe)&&(se=null,qe=null,Qe=!1,Ot=!0),(Ot||qt!==Vt)&&(ht=se?Ne(Vt?se.back:se.front):null,qt=Vt,Ot=!1);const hs=se?.front.lights??Fi,Ns=se?.back.lights??Oi;for(let de=0;de<go.length;de++)go[de].lerpColors(hs[de],Ns[de],Ee.value);const{r:at,g:C,b:J}=_s.color;$e.coverLight.value.set(at,C,J,se?1:0),As.material.color.multiplyScalar(2),Ge.uniforms.focusLoss.value=A*.75,Ge.uniforms.dip.value=E*.86,Ge.uniforms.pan.value=U*.54,Ge.uniforms.lensFault.value.set(e.cameraGlitch,M);const fe=S?0:be(e.energy);Je=Wt(Je,fe,fe>Je?.84:.41),Ii(M,Je);const Le=1-rs(y/1.43,.18),Fe=.105*Math.sin(M*.79+.27),xe=T?Math.sin(Math.PI*f/Ui)**4:0,ye=Wt(39,45.5,p)-6*Le;D.fov=2*Math.atan(Math.tan(ye*Math.PI/360)*Math.max(1,1.32/D.aspect))*180/Math.PI,D.zoom=1,D.updateProjectionMatrix();const Oe=1.03*p-.98*d;D.position.set(Wt(-.12-.21*_,.045*_,p)+.115*xe-.38*Le,Wt(1.53+.075*Math.cos(M*.86),.19+.026*Math.sin(M*.84),p)+.1*d+.81*Le,Wt(4.45+.115*Math.sin(M*1.26),4.84,p)+.37*Oe+Fe-2.06*Le),D.position.applyAxisAngle(Xt,I),et.set(Wt(-.026,.018*_,p)-.7*Le,Wt(2.04,1.46,p)-.024*d+.35*Le,1.22-.21*Le).applyAxisAngle(Xt,I),kt.copy(D.position).sub(ks),ls.copy(et).sub(ks),kt.applyAxisAngle(Xt,K.yaw),ls.applyAxisAngle(Xt,K.yaw),Ds.copy(ls).sub(kt).normalize(),st.crossVectors(Ds,Xt).normalize(),Co.crossVectors(st,Xt);const Te=kt.y,ue=kt.dot(Co),oe=Math.hypot(Te,ue)||1,Pe=ot((Bi-ks.y)/oe,-1,1),ee=Math.acos(Pe),ds=Math.atan2(ue,Te);if(tt.lo=Math.max(Ro,ds-ee),tt.hi=Math.min(Po,ds+ee),W.pitch=ot(W.pitch,tt.lo,tt.hi),K.pitch=ot(K.pitch,tt.lo,tt.hi),ve&&!ve.pan&&(ve.start.pitch=ot(ve.start.pitch,tt.lo,tt.hi)),K.yaw+=(W.yaw-K.yaw)*it,K.pitch+=(W.pitch-K.pitch)*it,K.zoom+=(W.zoom-K.zoom)*it,K.panX+=(W.panX-K.panX)*it,K.panY+=(W.panY-K.panY)*it,!ve&&Math.abs(K.yaw)>Math.PI&&Math.abs(W.yaw-K.yaw)<.03){const de=Math.round(K.yaw/(Math.PI*2))*Math.PI*2;K.yaw-=de,W.yaw-=de}!ve&&Math.abs(W.yaw-K.yaw)<5e-4&&Math.abs(W.pitch-K.pitch)<5e-4&&Math.abs(W.zoom-K.zoom)<5e-4&&Math.abs(W.panX-K.panX)<5e-4&&Math.abs(W.panY-K.panY)<5e-4&&(K.yaw=W.yaw,K.pitch=W.pitch,K.zoom=W.zoom,K.panX=W.panX,K.panY=W.panY,cs=!0),kt.applyAxisAngle(st,-K.pitch),ls.applyAxisAngle(st,-K.pitch),kt.multiplyScalar(1/K.zoom),ls.multiplyScalar(1/K.zoom),D.position.copy(ks).add(kt),et.copy(ks).add(ls),Ds.subVectors(et,D.position).normalize(),st.crossVectors(Ds,Xt).normalize(),Is.crossVectors(st,Ds).normalize();const It=et.distanceTo(D.position)*Math.tan(D.fov*Math.PI/360),mt=K.panX*It,Xe=K.panY*It;D.position.addScaledVector(st,mt).addScaledVector(Is,Xe),et.addScaledVector(st,mt).addScaledVector(Is,Xe);let Us=0;if(Lo&&Re>.001){const de=D.position.distanceTo(Ao)+et.distanceTo(Eo);Us=Math.min(6e3,de*.5*1080/(2*Math.max(.001,It)*Re))}Ao.copy(D.position),Eo.copy(et),Lo=!0;const rt=Ki(M,e,Us),ps=It/540;if(rt.pxX||rt.pxY){const de=rt.pxX*ps,Be=-rt.pxY*ps;D.position.addScaledVector(st,de).addScaledVector(Is,Be),et.addScaledVector(st,de).addScaledVector(Is,Be)}D.lookAt(et),D.rotateZ(.014*_*(1-p)+.009*xe-.032*Le+rt.roll),Math.abs(rt.zoom-1)>1e-4&&(D.zoom=ot(rt.zoom,.5,2),D.updateProjectionMatrix()),D.updateMatrixWorld();const ms=T&&!P,vs=Math.max(0,e.turnMs??900),xs=ms&&f*1e3<vs,ys=Number.isFinite(e.turnStyles)?Math.trunc(e.turnStyles)&255:12,vt=[];for(let de=0;de<8;de++)ys&1<<de&&vt.push(de);ms&&!ko&&(Bn=1+Math.floor(Math.random()*997),us=-1,nn=0),ko=ms,nn=ot(nn+(xs?Re*3.2:-Re*3.4),0,1);const Fs=be((e.turnFx??75)/75),on=be(nn*Fs*.4);ms&&(us<0||!(ys&1<<us))&&(us=vt.length?vt[Math.floor(Yi(Bn*2.17)*vt.length)%vt.length]:-1);const Os=vt.length&&us>=0?us:0;Ge.uniforms.lensTurn.value.set(vt.length?on:0,Os,M+Bn*3.7);const Gn=e.glow/.65;he.enabled=Gn>0,he.strength=pe*Gn*(u?.72:1);const Oo=be(e.audioPulse??1),Bo=be(Math.abs(U)),sa=ae.aim(M,I+K.yaw,Bo,Ee.value,Je,e.spotlights*z,se,fe,{styles:e.lightStyles??63,random:e.lightRandom!==!1,every:e.lightEvery??8,glide:e.lightGlide??.8,audio:Oo,audioOff:Oo<=1e-4,styleSource:e.styleSource??"beat",beamSource:e.beamSource??"beat"});Li(M,(1+R*.81)*z,R,z,Gn,e,sa.flash),g.toneMappingExposure=(1+.11*R)*(.84+.16*z);const zo=be(e.flicker??.3);for(const de of At){const{no:Be,mat:na,update:oa,tile:Go,hero:Vo,lyric:ia}=de;oa(e),tl(de,e,Bo,Je);let bs=ia?1.32:.41+.16*Je+.08*Math.cos(M*Math.PI+Be);if(Go>=0&&(bs+=.32*Math.sin(Math.PI*e.progress[Go])),(Be===1||Be===202)&&(bs=.78),Vo?bs=(1.26*z+.18*R)*(.75+.25*Ht((w-.52)/.29)):Be>=200&&(bs*=.22+.77*Ht((w-.59)/.3)),!S&&zo>1e-4&&Be!==1&&Be!==202){const Vn=Ji(Be,M,zo);Vn!==1&&(bs*=Vo?1+(Vn-1)*.55:Vn)}na.color.setScalar(bs)}return Ct.rotation.y=M*Math.PI/36.8,_s.intensity=4+Je*1.5,He.intensity=3+Je*1.2,te.render(),I}function Uo(){const[e,l]=v();(e!==t.width||l!==t.height)&&(g.setSize(e,l,!1),D.aspect=e/l,D.updateProjectionMatrix(),te.setSize(e,l),Ge.uniforms.lampAspect.value=e/l,Tt&&Tt.uniforms.resolution.value.set(1/e,1/l)),re(e,l)}const Fo=e=>{const l=!!e.detail?.starved;l!==u&&(u=l,h=u?.68:1,Uo())};window.addEventListener("zilux2:gpu-starved",Fo);function ta(){window.removeEventListener("zilux2:gpu-starved",Fo),pt.abort();const e=new Set([...c,uo]);B.traverse(l=>{l.geometry&&e.add(l.geometry),l.isInstancedMesh&&e.add(l);for(const f of Array.isArray(l.material)?l.material:[l.material])if(f){e.add(f);for(const m of Object.values(f))m?.isTexture&&e.add(m)}});for(const l of e)l.dispose();for(const l of te.passes)l.dispose?.();te.dispose(),g.dispose(),g.forceContextLoss()}return{resize:Uo,draw:ea,needsFrame:Zi,dispose:ta,viewState:()=>({...K,target:{...W},settled:cs,dragging:!!ve,lastInput:Kt})}}export{ll as createSignalWorld};
