import * as THREE from 'three';
import { paint, box, cyl } from './kitlib.js';

// 窗后纵深：不是一个贴图，而是一个真能看进去的小房间。
// 侧墙 / 地面 / 天花板 / 后墙各占不同深度，骑过去时产生视差；
// 后墙与侧墙用顶点色做上亮下暗的渐变，再补一道更深的暗门洞与后墙前的货架，
// 房间就有了"里面还有空间"的感觉。
export function windowRoom(parts, x, y, front, w, h, use) {
  const depth = Math.min(1.52,w*.98);
  const sill = y-h/2;
  function plane(width,height,color,rx,ry,px,py,pz){
    const g=paint(new THREE.PlaneGeometry(width,height),color);
    g.rotateX(rx).rotateY(ry).translate(px,py,pz);
    parts.push(g);
  }
  // 渐变的面：沿平面局部 Y 从 low 过渡到 high（0 段 → 4 段，便于插值出柔和的明暗）
  function gradPlane(width,height,low,high,rx,ry,px,py,pz,seg=4){
    const g=new THREE.PlaneGeometry(width,height,1,seg);
    const pos=g.attributes.position;
    const col=new Float32Array(pos.count*3);
    const c0=new THREE.Color(low), c1=new THREE.Color(high), c=new THREE.Color();
    for(let i=0;i<pos.count;i++){
      const t=Math.max(0,Math.min(1,pos.getY(i)/height+0.5));
      const k=t*t*(3-2*t);
      c.copy(c0).lerp(c1,k);
      col[i*3]=c.r; col[i*3+1]=c.g; col[i*3+2]=c.b;
    }
    g.setAttribute('color',new THREE.BufferAttribute(col,3));
    g.rotateX(rx).rotateY(ry).translate(px,py,pz);
    parts.push(g);
  }
  const home=use==='home';
  // 后墙：室内最深处，顶部被室内的灯照亮
  gradPlane(w,h,home?0x5f4e3d:0x6b563e,home?0xc0a480:0xe0bd92,0,0,x,y,front-depth);
  if(!home){
    // 更深处的暗门洞：房间后面还有别的空间
    plane(w*.30,h*.72,0x2a2018,0,0,x+w*.17,sill+h*.36,front-depth+0.012);
    // 后墙前的货架与货品：视差最强的一层
    parts.push(box(w*.88,.05,.24,x,sill+h*.30,front-depth*.12,0x6b533a));
    for(let i=0;i<3;i++){
      const xx=x+w*(i-1)*.27;
      parts.push(box(w*.15,h*.14,w*.16,xx,sill+h*.37,front-depth*.11,i%2?0x8a6a45:0x7d6144));
    }
  }
  // 侧墙：上亮下暗
  for(const side of [-1,1]){
    gradPlane(depth,h,side===1?0x4d4036:0x61523f,side===1?0x8b7763:0xa08a74,
      0,-side*Math.PI/2,x+side*w/2,y,front-depth/2);
  }
  // 地面：靠窗一侧被天光照亮，往里越来越暗
  gradPlane(w,depth,0x7a6449,0x453830,-Math.PI/2,0,x,sill,front-depth/2);
  // 天花板：暗
  gradPlane(w,depth,0x584a3b,0x2f2820,Math.PI/2,0,x,sill+h,front-depth/2);
  if(home){
    for(const side of [-1,1]){
      const g=new THREE.PlaneGeometry(w*.29,h*.94,6,2);
      const pos=g.attributes.position;
      for(let i=0;i<pos.count;i++){
        const u=g.attributes.uv.getX(i), v=g.attributes.uv.getY(i);
        const draw=.57+.43*v;
        pos.setXYZ(i,side*w*.475-side*w*.29*u*draw,(v-.5)*h*.94,.035*Math.cos(u*Math.PI*6));
      }
      // UV direction reverses the right curtain, so orient the woven face outward.
      if(side===1) {const idx=g.index.array;for(let i=0;i<idx.length;i+=3)[idx[i+1],idx[i+2]]=[idx[i+2],idx[i+1]];}
      g.computeVertexNormals();parts.push(paint(g,side<0?0xebd8b8:0xd5c3a7).translate(x,y,front-.15));
    }
  }else{
    parts.push(box(w*.96,.065,depth*.46,x,sill+h*.23,front-depth*.50,0x785941));
    for(let i=0;i<3;i++){
      const xx=x+w*(i-1)*.268, z=front-depth*(.40+.16*(i%2)), top=sill+h*.23+.034;
      if(use==='cafe'||use==='ramen'){
        parts.push(cyl(w*.09,w*.052,h*.116,9,xx,top+h*.058,z,i%2?0x49756e:0xd7c398));
      }else{
        const loaf=new THREE.SphereGeometry(1,8,3,0,Math.PI*2,0,Math.PI*.62).scale(w*.105,h*(i%2?.063:.085),depth*.115);
        parts.push(paint(loaf,i%2?0xc48d52:0xddae69).translate(xx,top+h*.043,z));
      }
    }
    parts.push(cyl(.011,.011,h*.20,5,x+w*.19,sill+h*.90,front-depth*.53,0x796644),
      cyl(.039,w*.13,h*.095,10,x+w*.19,sill+h*.758,front-depth*.53,0xdcb576));
  }
}
