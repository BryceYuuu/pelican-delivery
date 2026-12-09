import * as THREE from 'three';
import { FOODS } from '../world/kit/deliveryLayout.js';
import { merge, paint, tubePath } from '../world/kit/kitlib.js';
import { markHeroMaterial } from '../render/PostPipeline.js';
import { drawDish } from './menuArt.js';

const tile = 256;
function parcelAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = tile * 4; canvas.height = tile * 2;
  const ctx = canvas.getContext('2d');
  for (const [i,food] of FOODS.entries()) {
    ctx.save();
    ctx.translate(i%4*tile, Math.floor(i/4)*tile);
    ctx.fillStyle='#e4ba82'; ctx.fillRect(0,0,tile,tile);
    ctx.fillStyle='#f8edce';ctx.beginPath();ctx.roundRect(20,20,216,148,15);ctx.fill();
    ctx.strokeStyle='#295953';ctx.lineWidth=7;ctx.stroke();
    drawDish(ctx,food,128,93,135);
    ctx.fillStyle='#356b64';ctx.fillRect(0,201,tile,28);
    ctx.fillStyle='#fff';ctx.fillRect(0,244,12,12); // solid texel for the cord handles
    ctx.restore();
  }
  const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;
  map.anisotropy=4;return map;
}
function parcelGeometry(cell) {
  const positions=[], uv=[], indices=[];
  const atlas=(u,v)=>[(cell%4+u)/4,(1-Math.floor(cell/4)+v)/2];
  const outline=(x,z,y)=>[
    [-x,y,-z+.013],[-x,y,z-.013],[-x+.013,y,z],[x-.013,y,z],
    [x,y,z-.013],[x,y,-z+.013],[x-.013,y,-z],[-x+.013,y,-z]
  ];
  const rings=[outline(.115,.153,0),outline(.125,.162,.255),outline(.061,.145,.415)];
  for(let j=0;j<2;j++)for(let i=0;i<8;i++){
    const next=(i+1)%8;
    const base=positions.length/3;
    const printed=i%2===0;
    for(const [layer,corner,u] of [[j,i,0],[j,next,1],[j+1,next,1],[j+1,i,0]]){
      positions.push(...rings[layer][corner]);
      const v=[.025,.60,.98][layer];
      // Narrow folded corners sample plain kraft, the broad panels carry the dish.
      uv.push(...atlas(printed ? .02+u*.96 : .016, v));
    }
    indices.push(base,base+1,base+2,base,base+2,base+3);
  }
  const paper=new THREE.BufferGeometry();
  paper.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  paper.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  paper.setIndex(indices);paper.computeVertexNormals();
  const top=paint(new THREE.BoxGeometry(.122,.008,.267).translate(0,.414,0),0xbb9063);
  const trim=[top];
  for(const face of [-1,1]){
    const path=[];
    for(let j=0;j<=12;j++){
      const a=Math.PI*j/12;
      path.push(new THREE.Vector3(face*(.061+.012*Math.sin(a)),.397+.098*Math.sin(a),.078*Math.cos(a)));
    }
    trim.push(tubePath(path,path.map(()=>.007),6,0x82674b));
  }
  for(const g of trim){
    const uv=g.attributes.uv;
    for(let i=0;i<uv.count;i++)uv.setXY(i,...atlas(.024,.023));
  }
  return merge([paint(paper,0xffffff),...trim]);
}

export class CargoBags {
  constructor(hero) {
    const material=new THREE.MeshStandardMaterial({map:parcelAtlas(),vertexColors:true,roughness:.84});
    markHeroMaterial(material);
    this.geometry=Object.fromEntries(FOODS.map((food,i)=>[food,parcelGeometry(i)]));
    this.group=new THREE.Group();
    this.group.name='packed-orders';
    const bike=hero.model.bike;
    if(bike?.rearCrate)bike.rearCrate.add(this.group);
    else {
      hero.model.root.add(this.group);
      this.group.position.copy(hero.model.anchors.rearBasket).y-=.14;
    }
    this.original=bike?.rearCargo;
    for(let i=0;i<4;i++){
      const bag=new THREE.Mesh(this.geometry[FOODS[0]],material);
      bag.visible=false;
      this.group.add(bag);
    }
  }
  update(orders, count) {
    count=Math.max(0,Math.min(4,count));
    if(this.original)this.original.visible=count===0;
    for(const [i,bag] of this.group.children.entries()){
      bag.visible=i<count;
      if(!bag.visible)continue;
      bag.geometry=this.geometry[orders[i]];
      const rows=count>1, cols=count>2;
      bag.scale.set(rows ? .70 : 1, cols ? .84 : 1, cols ? .51 : 1);
      bag.position.set(rows ? (i%2-.5)*.194 : -.02, -.082+(i%2)*.026, cols ? (Math.floor(i/2)-.5)*.17 : 0);
    }
  }
}
