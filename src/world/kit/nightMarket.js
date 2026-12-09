import * as THREE from 'three';
import { box, paint } from './kitlib.js';

// Position, kerb side, sign height and artwork within the repeating city block.
export const MARKET_SIGNS = [
  [20,-7.9,5.7,0],[44,8.1,7.2,1],[73,-8.4,6.6,2],
  [102,8.3,8.3,3],[137,-7.9,6.0,1],[164,8.15,7.2,0],[194,-8.25,6.2,3],[221,8.25,7.8,2]
];
const ART = [
  ['潮汐','TIDE RADIO','#4eeedc'],['夜茶','TEA ROOM','#fa76a7'],
  ['月港','LUNAR PORT','#9aa7ff'],['深夜麵','NOODLE BAR','#ffc67e'],
  ['鲸落','WHALE FALL','#ff9d5c'],['星港','STAR PORT','#7de3ff'],
  ['夜航','NIGHT FERRY','#c79bff'],['渔火','FISH MARKET','#ffe27a'],
];
// 图集布局：上面两行是 8 块竖招牌（每块 192×448），最下面一条是横幅海报（768×256）。
const ATLAS_W = 768;
const ATLAS_H = 1152;
const BLADE_W = 192;
const BLADE_H = 448;
const POSTER_Y = 896;
const POSTER_H = 256;

function signAtlas(){
  const c=document.createElement('canvas');
  c.width=ATLAS_W;c.height=BLADE_H*2;
  const g=c.getContext('2d');
  ART.forEach(([name,en,neon],i)=>{
    g.save();g.translate((i%4)*BLADE_W,Math.floor(i/4)*BLADE_H);
    g.fillStyle='#101e2d';g.fillRect(0,0,BLADE_W,BLADE_H);
    g.strokeStyle=neon;g.lineWidth=5;g.strokeRect(10,10,172,428);
    g.lineWidth=2;g.strokeRect(17,17,158,414);
    g.textAlign='center';g.fillStyle=neon;
    g.font='bold 17px sans-serif';g.fillText(en,96,405);
    g.beginPath();g.arc(96,64,25,0,2*Math.PI);g.stroke();
    g.beginPath();g.moveTo(59,71);g.bezierCurveTo(86,87,104,42,133,55);g.stroke();
    const chars=[...name];
    g.font='bold '+(chars.length===3?73:95)+'px "PingFang SC", sans-serif';
    chars.forEach((ch,j)=>g.fillText(ch,96,chars.length===3?178+j*87:212+j*120));
    g.fillRect(41,377,110,2);
    g.restore();
  });
  // A separate landscape panel shares the same atlas as the narrow blade signs.
  const atlas=document.createElement('canvas');
  atlas.width=ATLAS_W;atlas.height=ATLAS_H;
  const poster=atlas.getContext('2d');
  poster.drawImage(c,0,0);
  poster.save();poster.translate(0,POSTER_Y);
  const bg=poster.createLinearGradient(0,0,768,256);
  bg.addColorStop(0,'#0c2637');bg.addColorStop(.60,'#2c2548');bg.addColorStop(1,'#471f42');
  poster.fillStyle=bg;poster.fillRect(0,0,768,256);
  poster.fillStyle='#ecab92';poster.beginPath();poster.arc(548,111,82,0,Math.PI*2);poster.fill();
  poster.strokeStyle='#6acbd0';poster.lineWidth=2;
  for(let j=0;j<6;j++){
    poster.beginPath();poster.moveTo(0,164+j*13);
    poster.bezierCurveTo(207,70+j*15,395,240+j*3,768,116+j*16);poster.stroke();
  }
  // Curved body, forked tail, translucent pectoral fins and a pale belly line.
  poster.save();poster.translate(541,121);poster.rotate(-.23);
  poster.fillStyle='#68e6dd';poster.beginPath();poster.moveTo(92,-5);
  poster.bezierCurveTo(69,-42,8,-37,-47,-5);poster.quadraticCurveTo(-70,2,-103,-26);
  poster.quadraticCurveTo(-100,-1,-82,12);poster.lineTo(-100,39);
  poster.quadraticCurveTo(-76,34,-53,9);poster.bezierCurveTo(9,13,64,32,92,-5);poster.fill();
  poster.fillStyle='#ef887c';poster.beginPath();poster.ellipse(28,-8,23,12,.15,0,Math.PI*2);poster.fill();
  poster.fillStyle='#162b44';poster.beginPath();poster.arc(72,-11,3.5,0,Math.PI*2);poster.fill();
  poster.fillStyle='#f3ccad';poster.beginPath();poster.moveTo(8,7);poster.quadraticCurveTo(-2,33,-24,36);
  poster.lineTo(-8,7);poster.fill();poster.restore();
  poster.textAlign='left';poster.fillStyle='#f6dfc4';
  poster.font='bold 49px "PingFang SC", sans-serif';poster.fillText('深海電台',30,86);
  poster.font='bold 22px sans-serif';poster.fillStyle='#6ad6ce';poster.fillText('TIDAL FM   /   88.6',33,126);
  poster.fillRect(34,145,130,3);poster.restore();
  const tex=new THREE.CanvasTexture(atlas);tex.colorSpace=THREE.SRGBColorSpace;tex.anisotropy=4;
  return tex;
}

/** 竖招牌的印刷面：局部 +Z 为正面，UV 落在图集里第 id 块招牌上（调用方自己转向）。 */
export function bladeArt(id, w, h) {
  const face = paint(new THREE.PlaneGeometry(w, h), 0xffffff);
  const uv = face.attributes.uv;
  const col = id % 4;
  const row = Math.floor(id / 4);
  const yTop = row * BLADE_H + 5;
  const yBottom = row * BLADE_H + BLADE_H - 5;
  for (let k = 0; k < uv.count; k++) {
    const v = uv.getY(k);
    uv.setXY(k, 20 + (col + 0.025 + uv.getX(k) * 0.95) / 4, 1 - (yBottom - v * (yBottom - yTop)) / ATLAS_H);
  }
  return face;
}

/** 横幅海报的印刷面：局部 +Z 为正面。 */
export function posterArt(w, h) {
  const face = paint(new THREE.PlaneGeometry(w, h), 0xffffff);
  const uv = face.attributes.uv;
  const yTop = POSTER_Y + 3;
  const yBottom = POSTER_Y + POSTER_H - 3;
  for (let k = 0; k < uv.count; k++) {
    const v = uv.getY(k);
    uv.setXY(k, 20.002 + uv.getX(k) * 0.996, 1 - (yBottom - v * (yBottom - yTop)) / ATLAS_H);
  }
  return face;
}

export function marketSigns(body,light,tag,groundAt) {
  for(const [x,z,h,id] of MARKET_SIGNS){
    const side=Math.sign(z),g=groundAt(x,z),w=1.62,ht=3.72;
    const end=z+side*.42;
    body.push(tag(box(.14,h+ht/2,.14,x,g+(h+ht/2)/2,z+side*1.45,0x3c4951),x));
    for(const dy of [-ht*.39,ht*.39]){
      body.push(tag(box(.11,.10,1.1,x,g+h+dy,z+side*.91,0x55616b),x));
    }
    body.push(tag(box(.21,ht+.16,w+.12,x,g+h,end,0x293540),x));
    for(const dir of [-1,1]){
      light.push(tag(bladeArt(id,w,ht).rotateY(dir*Math.PI/2).translate(x+dir*.111,g+h,end),x));
    }
  }
  for(const [x,z] of [[57,-13.5],[183,10.6]]){
    const y=groundAt(x,z)+8.1,angle=z<0?-1.10:-1.96;
    const orient=(geo,dx=0,dy=0,dz=0)=>geo.translate(dx,dy,dz).rotateY(angle).translate(x,y,z);
    body.push(tag(orient(box(7.22,2.57,.20,0,0,0,0x263744)),x));
    for(const sx of [-2.54,2.54]){
      body.push(tag(orient(box(.20,7.0,.23,0,0,0,0x51616b),sx,-4.55,-.18),x));
      body.push(tag(orient(box(.13,2.70,.30,0,0,0,0x485563),sx,0,-.22),x));
    }
    for(const dir of [-1,1]){
      light.push(tag(orient(posterArt(7,2.35).rotateY(dir===1?0:Math.PI),0,0,dir*.106),x));
    }
  }
}
export function printNeon(material,shared){
  const base=material.onBeforeCompile;
  const atlas=signAtlas();
  material.onBeforeCompile=shader=>{
    base(shader);
    shader.uniforms.uMarketArt={value:atlas};
    shader.uniforms.uMarketNight=shared.uNight;
    shader.uniforms.uMarketTime=shared.uTime;
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec2 vMarketUv;')
      .replace('#include <uv_vertex>','#include <uv_vertex>\n vMarketUv=uv;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',
      '#include <common>\nuniform sampler2D uMarketArt;uniform float uMarketNight,uMarketTime;varying vec2 vMarketUv;')
      .replace('#include <color_fragment>',`#include <color_fragment>
        if(vMarketUv.x>=20.0){
          vec2 st=vMarketUv-vec2(20.0,0.0);
          vec3 printColor=texture2D(uMarketArt,st).rgb;
          float sweep=.5+.5*cos(6.28318*(st.y-.065*uMarketTime+floor(st.x*4.0)*.24));
          diffuseColor.rgb=printColor*(.84+uMarketNight*(1.35+.30*sweep));
        }`);
  };
  material.customProgramCacheKey=()=> 'city-crest-market-print';
}
