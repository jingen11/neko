(function(){
const stage=document.getElementById('stage');
if(!window.THREE||!THREE.OrbitControls){stage.insertAdjacentHTML('beforeend','<div class="err">The 3D engine could not load. Check your connection and reload the page.</div>');return;}

/* ---------- scene ---------- */
const renderer=new THREE.WebGLRenderer({antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
renderer.shadowMap.enabled=true; renderer.shadowMap.type=THREE.PCFSoftShadowMap;
stage.prepend(renderer.domElement);
const scene=new THREE.Scene();
const camera=new THREE.PerspectiveCamera(40,1,0.1,400);
const controls=new THREE.OrbitControls(camera,renderer.domElement);
controls.enableDamping=true; controls.maxPolarAngle=Math.PI*0.49; controls.minDistance=3; controls.maxDistance=70;

const sky=new THREE.HemisphereLight(0xffffff,0x8a8f86,0.75); scene.add(sky);
const sun=new THREE.DirectionalLight(0xfff4e2,0.85);
sun.position.set(14,22,-9); sun.target.position.set(4,0,5);
sun.castShadow=true; sun.shadow.mapSize.set(2048,2048);
Object.assign(sun.shadow.camera,{left:-16,right:16,top:16,bottom:-16,near:1,far:70});
sun.shadow.bias=-0.0006;
scene.add(sun,sun.target);

function readTheme(){
  const cs=getComputedStyle(document.documentElement);
  scene.background=new THREE.Color(cs.getPropertyValue('--scene').trim()||'#e4e9ec');
}
readTheme();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',readTheme);
new MutationObserver(readTheme).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});

/* All geometry below is written in centimetres, in the floor plan's own coordinates:
   x runs west→east, z runs front (north) → back (south). The root group scales to metres. */
const root=new THREE.Group(); root.scale.setScalar(0.01); scene.add(root);
const G={};['g','u','roof','proof','site','nb','ov','facade'].forEach(k=>{G[k]=new THREE.Group();root.add(G[k]);});
const H=250, UB=265;

const std=(c,o={})=>new THREE.MeshStandardMaterial(Object.assign({color:c,roughness:.85,metalness:0},o));
const M={
  wall:std(0xf7f8f6), cap:std(0xd7dadd), frame:std(0xfbfdfd,{roughness:.42}),
  glass:std(0x68889b,{transparent:true,opacity:.38,roughness:.12,metalness:.18,depthWrite:false}),
  door:std(0x4a2d25,{roughness:.64}), idoor:std(0x98755a,{roughness:.7}),
  floorIn:std(0xdcd6cb), floorUp:std(0xd8cdb9), tileOut:std(0xb3bab8), porch:std(0xb7c0c1),
  grass:std(0x648a54), ground:std(0xaab3ae), road:std(0x5e6467), roof:std(0x434a53,{roughness:.82,side:THREE.DoubleSide}),
  ptile:std(0x464d55,{roughness:.75}), counter:std(0xe9e5dc), top:std(0x2e3337,{roughness:.4}),
  stair:std(0xcdbfa8), steel:std(0xb3c2c8,{metalness:.75,roughness:.23}), gate:std(0x242e39,{metalness:.42,roughness:.43}),
  fence:std(0x584638), trunk:std(0x73604a), leaf:std(0x3f7044), leaf2:std(0x507d4c),
  ghost:std(0xcfd4d7,{transparent:true,opacity:.42,depthWrite:false}),
  frost:std(0xe6edf0,{transparent:true,opacity:.82,roughness:.6}),
  frostDoor:std(0x8d9ba3,{transparent:true,opacity:.9,roughness:.5}),
  inox:std(0xd8e1e5,{metalness:.85,roughness:.19}), pergola:std(0x222a31,{metalness:.42,roughness:.4}),
  gateInset:std(0x303c49,{metalness:.55,roughness:.43}), metalDetail:std(0x82929b,{metalness:.74,roughness:.3}),
  woodGroove:std(0x322321,{roughness:.8}), concrete:std(0xd9dcdb),
  balconyGlass:std(0x83bec4,{transparent:true,opacity:.44,metalness:.14,roughness:.1,depthWrite:false,side:THREE.DoubleSide}),
  glassDark:std(0x526b7b,{metalness:.3,roughness:.14,transparent:true,opacity:.68,depthWrite:false}),
  roofEdge:std(0x363c44), terracotta:std(0xb9a9a0),
};

// Repeatable roof-tile pattern based on the charcoal overlapping tiles in the reference photos.
function roofTexture(){
  const c=document.createElement('canvas'); c.width=256; c.height=256;
  const q=c.getContext('2d'); q.fillStyle='#4a5058';q.fillRect(0,0,256,256);
  for(let row=0;row<8;row++){
    const y=row*32,offset=row%2?32:0;
    for(let col=-1;col<5;col++){
      const x=col*64+offset;
      q.fillStyle=(row+col)%3===0?'#505760':(row+col)%3===1?'#464d55':'#4b5159';
      q.fillRect(x+2,y+2,60,29);
      q.strokeStyle='rgba(21,28,34,.40)';q.lineWidth=2;
      q.beginPath();q.moveTo(x+1,y+29);q.quadraticCurveTo(x+32,y+38,x+63,y+29);q.stroke();
      q.strokeStyle='rgba(203,214,224,.13)';q.lineWidth=1;
      q.beginPath();q.moveTo(x+6,y+4);q.lineTo(x+6,y+25);q.stroke();
    }
  }
  const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;
  t.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  t.colorSpace=THREE.SRGBColorSpace||undefined;
  return t;
}
const tileTexture=roofTexture();
const roofMaterial=std(0xffffff,{map:tileTexture,roughness:.86,side:THREE.DoubleSide});
const porchTileTexture=tileTexture.clone();porchTileTexture.repeat.set(12,12);porchTileTexture.needsUpdate=true;
const porchRoofMaterial=std(0xffffff,{map:porchTileTexture,roughness:.84});

// Low-contrast irregular stone paving, made without external images.
function pavingMaterial(repx,repz){
  const c=document.createElement('canvas');c.width=256;c.height=256;const q=c.getContext('2d');
  q.fillStyle='#aab5b7';q.fillRect(0,0,256,256);
  for(let r=0;r<4;r++)for(let k=0;k<4;k++){
    const x=k*64+(r%2)*32-32,y=r*64;
    q.fillStyle=['#aab5b7','#b5c0c0','#a3adae','#bdc5c4'][(k+r*3+8)%4];
    q.fillRect(x+1,y+1,62,62);
    q.fillStyle='rgba(240,244,242,.40)';q.fillRect(x+1,y+1,62,1);
  }
  const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(repx,repz);
  return std(0xffffff,{map:t,roughness:.92});
}
function box(g,x0,x1,y0,y1,z0,z1,mat,shadow=true){
  const m=new THREE.Mesh(new THREE.BoxGeometry(Math.max(x1-x0,.2),Math.max(y1-y0,.2),Math.max(z1-z0,.2)),mat);
  m.position.set((x0+x1)/2,(y0+y1)/2,(z0+z1)/2);
  if(shadow){m.castShadow=true;m.receiveShadow=true;}
  g.add(m); return m;
}
const OP={w3:[90,210],w2:[90,210],wk:[105,210],lv:[175,208],slide:[0,210],steel:[0,212],door:[0,210]};
// each window's glass is one mesh per panel, so a sensor on one panel moves only that panel (OPENINGS finds them here)
const PANE_GLASS=new Map(), paneKey=(ax,c,base,s)=>`${ax}|${c}|${base}|${Math.round(s)}`;
function fill(g,ax,c,s,e,base,y0,y1,type){
  if(type==='door'||type==='steel')return;
  const P=(ps,pe,a,b,d,mat)=>ax==='x'?box(g,ps,pe,base+a,base+b,c-d/2,c+d/2,mat,false):box(g,c-d/2,c+d/2,base+a,base+b,ps,pe,mat,false);
  const f=4;
  P(s,e,y0,y0+f,8,M.frame);P(s,e,y1-f,y1,8,M.frame);P(s,s+f,y0,y1,8,M.frame);P(e-f,e,y0,y1,8,M.frame);
  // toilet window: one high, top-hung frosted pane
  if(type==='lv'){PANE_GLASS.set(paneKey(ax,c,base,s),P(s+f,e-f,y0+f,y1-f,1.5,M.frost));return;}
  const n=(type==='w3'||type==='wk')?3:2;
  for(let i=0;i<n;i++){
    const ps=s+(e-s)*i/n, pe=s+(e-s)*(i+1)/n;
    PANE_GLASS.set(paneKey(ax,c,base,ps),P(i?ps+2:s+f,i<n-1?pe-2:e-f,y0+f,y1-f,1.5,type==='slide'?M.frost:M.glass));
  }
  for(let i=1;i<n;i++){const x=s+(e-s)*i/n;P(x-2,x+2,y0,y1,7,M.frame);}
}
/* An axis-aligned wall on a centreline. ax 'x': runs along x at z=c; 'z': runs along z at x=c.
   ops: [start,end,type] openings measured along the wall. */
function wall(g,ax,c,a,b,t,base,ops=[]){
  const seg=(s,e,y0,y1,mat=M.wall)=>ax==='x'?box(g,s,e,base+y0,base+y1,c-t/2,c+t/2,mat):box(g,c-t/2,c+t/2,base+y0,base+y1,s,e,mat);
  const A=a-t/2,B=b+t/2; let cur=A;
  ops.slice().sort((p,q)=>p[0]-q[0]).forEach(([s,e,type])=>{
    const [sill,head]=OP[type];
    if(s>cur)seg(cur,s,0,H);
    if(sill>0)seg(s,e,0,sill);
    if(head<H)seg(s,e,head,H);
    fill(g,ax,c,s,e,base,sill,head,type); cur=e;
  });
  if(B>cur)seg(cur,B,0,H);
  seg(A,B,H,H+1.5,M.cap);
}
function leaf(g,x1,z1,x2,z2,base,mat){
  if(mat==='wet'){ // waterproof toilet door: white aluminium frame, frosted panel
    const a=Math.min(x1===x2?z1:x1,x1===x2?z2:x2),b=Math.max(x1===x2?z1:x1,x1===x2?z2:x2);
    const P=(s,e,y0,y1,d,m)=>x1===x2?box(g,x1-d/2,x1+d/2,base+y0,base+y1,s,e,m):box(g,s,e,base+y0,base+y1,z1-d/2,z1+d/2,m);
    P(a,b,1,9,4,M.frame);P(a,b,197,205,4,M.frame);P(a,a+7,1,205,4,M.frame);P(b-7,b,1,205,4,M.frame);
    P(a+7,b-7,9,197,2,M.frostDoor);
    return;
  }
  if(x1===x2)box(g,x1-2,x1+2,base+1,base+205,Math.min(z1,z2),Math.max(z1,z2),mat);
  else box(g,Math.min(x1,x2),Math.max(x1,x2),base+1,base+205,z1-2,z1+2,mat);
}
function shape(pts,holes=[]){
  const s=new THREE.Shape(pts.map(p=>new THREE.Vector2(p[0],p[1])));
  holes.forEach(h=>s.holes.push(new THREE.Path(h.map(p=>new THREE.Vector2(p[0],p[1])))));
  return s;
}
function slab(g,pts,top,depth,mat,holes){
  const geo=new THREE.ExtrudeGeometry(shape(pts,holes),{depth,bevelEnabled:false});
  const m=new THREE.Mesh(geo,mat); m.rotation.x=Math.PI/2; m.position.y=top;
  m.receiveShadow=true; m.castShadow=true; g.add(m); return m;
}
const rect=(x0,x1,z0,z1)=>[[x0,z0],[x1,z0],[x1,z1],[x0,z1]];
function railing(g,ax,c,a,b,base){
  const P=(s,e,y0,y1,d,mat,sh)=>ax==='x'?box(g,s,e,base+y0,base+y1,c-d/2,c+d/2,mat,sh):box(g,c-d/2,c+d/2,base+y0,base+y1,s,e,mat,sh);
  P(a,b,0,12,14,M.wall,true);
  P(a,b,14,100,1.5,M.balconyGlass,false);
  P(a,b,100,104,5,M.steel,true);
  P(a,b,13,16,2,M.steel,true);
  const n=Math.max(1,Math.round((b-a)/110));
  for(let i=0;i<=n;i++){const x=a+(b-a)*i/n;P(x-2.5,x+2.5,12,104,5,M.steel,true);}
}
function branch(group,a,b,r,material){
  const p=new THREE.Vector3(...a),q=new THREE.Vector3(...b),delta=new THREE.Vector3().subVectors(q,p);
  const mesh=new THREE.Mesh(new THREE.CylinderGeometry(Math.max(1,r*.68),r,delta.length(),7),material);
  mesh.position.copy(p.add(q).multiplyScalar(.5));mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),delta.normalize());
  mesh.castShadow=true;group.add(mesh);
}
function roofQuad(group,a,b,c,d,th,material){
  const pts=[a,b,c,d];
  const down=pts.map(([x,y,z])=>[x,y-th,z]);
  const faces=[
    [a,b,c],[a,c,d], // top
    [down[2],down[1],down[0]],[down[3],down[2],down[0]], // bottom
    [a,d,down[3]],[a,down[3],down[0]],
    [d,c,down[2]],[d,down[2],down[3]],
    [c,b,down[1]],[c,down[1],down[2]],
    [b,a,down[0]],[b,down[0],down[1]],
  ];
  const geo=new THREE.BufferGeometry();
  const vertices=faces.flat(1), positions=[],uv=[];
  for(const p of vertices){
    positions.push(...p);
    // Same world-scale UVs as hipRoof: charcoal tiles match the main/porch roof.
    uv.push(p[0]/160,p[2]/140);
  }
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.computeVertexNormals();
  const mesh=new THREE.Mesh(geo,material);
  mesh.castShadow=mesh.receiveShadow=true;group.add(mesh);
  return mesh;
}
function foliage(group,x,y,z,rx,ry,rz,i=0){
  const m=new THREE.Mesh(new THREE.SphereGeometry(1,12,8),i%3===0?M.leaf2:M.leaf);
  m.position.set(x,y,z);m.scale.set(rx,ry,rz);m.castShadow=true;m.receiveShadow=true;group.add(m);
}
function tree(group,x,z,s=1){
  // Flat, sculpted evergreen crowns and exposed branching trunks, like the real side garden.
  branch(group,[x,1,z],[x+5*s,114*s,z+2*s],7*s,M.trunk);
  [[-24,134,-8],[-42,157,8],[26,143,4],[44,169,-7]].forEach(([dx,dy,dz])=>
    branch(group,[x+5*s,108*s,z+2*s],[x+dx*s,dy*s,z+dz*s],3*s,M.trunk));
  [[0,192,0,60,26,50],[-41,164,3,46,24,39],[41,169,-5,42,24,42],
    [8,227,10,46,25,42],[-11,119,8,37,20,34],[29,124,-9,31,19,31]].forEach((a,i)=>
      foliage(group,x+a[0]*s,a[1]*s,z+a[2]*s,a[3]*s,a[4]*s,a[5]*s,i));
}
function shrub(group,x,z,s=1){
  branch(group,[x,3,z],[x,39*s,z],3*s,M.trunk);
  [[-11,40,1],[9,46,-6],[0,52,12]].forEach(([dx,y,dz],i)=>
    foliage(group,x+dx*s,y*s,z+dz*s,23*s,17*s,21*s,i));
}

/* ---------- ground floor ---------- */
const g=G.g;
slab(g,[[6,6],[624,6],[624,840],[714,840],[714,1434],[6,1434]],1,12,M.floorIn);
wall(g,'x',6,6,624,15,0,[[90,270,'door'],[370,550,'w3']]);
wall(g,'z',624,6,840,15,0,[[570,750,'slide']]);
wall(g,'x',840,624,714,15,0);
wall(g,'z',714,840,1434,15,0,[[951,1131,'wk'],[1236,1326,'steel']]);
// kitchen side door: 0.9 m stainless steel barn-style panel on an outside top rail, slides south; grille in the upper half
(function(){
  const x0=723,x1=727,z0=1230,z1=1332;
  box(g,x0,x1,1,212,z0,z1,M.inox);
  for(let y=128;y<204;y+=11)box(g,x1,x1+3,y,y+3,z0+12,z1-12,M.inox);
  box(g,x1,x1+2,125,127,z0+10,z1-10,M.inox);box(g,x1,x1+2,204,206,z0+10,z1-10,M.inox);
  box(g,724,729,216,220,1226,1438,M.inox);
  [1236,1300,1370].forEach(z=>box(g,722,725,212,222,z-3,z+3,M.inox));
})();
wall(g,'x',1434,6,714,15,0,[[16,116,'w2'],[231,291,'lv'],[414,594,'w3']]);
wall(g,'z',6,6,1434,15,0);
wall(g,'x',474,6,336,12,0);
wall(g,'x',694,6,336,10,0);
wall(g,'z',336,694,1254,10,0,[[724,814,'door']]);
wall(g,'z',126,1254,1434,10,0);
wall(g,'x',1254,126,396,10,0,[[134,209,'door']]);
wall(g,'z',396,1254,1434,10,0,[[1262,1337,'door']]);
box(g,624,714,0,H,1206,1236,M.wall); box(g,624,714,H,H+1.5,1206,1236,M.cap);
box(g,102,312,0,H,580,590,M.wall);
// C-shaped stair: long first flight climbs west, landing at the west wall, short second flight back east
const R=UB/15;
for(let i=0;i<10;i++)box(g,312-(i+1)*21,312-i*21,0,(i+1)*R,480,580,M.stair);
box(g,13,102,0,10*R,480,690,M.stair);
for(let j=0;j<5;j++)box(g,102+j*20.4,102+(j+1)*20.4,0,(11+j)*R,590,690,M.stair);
// counters
box(g,648,708,0,86,846,1206,M.counter); box(g,646,710,86,92,844,1206,M.top);
box(g,400,708,0,86,1368,1428,M.counter); box(g,400,710,86,92,1366,1430,M.top);
[[336,724,246,724,M.idoor],[134,1254,134,1329,'wet'],[396,1262,321,1262,'wet']]
  .forEach(([a,b,c,d,m])=>leaf(g,a,b,c,d,0,m));
/* doors that swing with their sensor: each leaf turns on its hinge, closed in the wall line, open into the room.
   Keyed by opening id (OPENINGS below); `outside` holds the street-side panels hidden while the door is open. */
const SWING={};
// base: floor height; rot0: the leaf's turn when closed (0: along x, PI/2: along -z), so walls along z work too
function swingLeaf(id,grp,hx,hz,len,openAngle,mat,base=0,rot0=0){
  const pivot=new THREE.Group(); pivot.position.set(hx,base,hz); pivot.rotation.y=rot0; grp.add(pivot);
  // the leaf runs along +x from the hinge (len<0: along -x), 4 cm thick, like leaf()
  const m=new THREE.Mesh(new THREE.BoxGeometry(Math.abs(len),204,4),mat);
  m.position.set(len/2,103,0); m.castShadow=true; m.receiveShadow=true; pivot.add(m);
  const s=SWING[id]||(SWING[id]={leaves:[],outside:[],target:0,k:0});
  s.leaves.push({pivot,openAngle,rot0});
  return s;
}
// main timber double doors: hinges at x=90 and x=270 on the front wall (z=6), meeting at x=180, opening into the lobby (+z)
swingLeaf('door-front',g,90,6,90,-Math.PI/2,M.door);
swingLeaf('door-front',g,270,6,-90,Math.PI/2,M.door);
const shaking=new Set(), noMotion=matchMedia('(prefers-reduced-motion: reduce)');
function stepShakes(now){
  shaking.forEach(o=>{
    if(!o.pane)return;
    const t=(now%1600)/1000, amp=noMotion.matches?0:t<.7?2.2*(1-t/.7):0; // cm
    const w=Math.sin(now/1000*2*Math.PI*14)*amp, a=Math.sin(now/1000*2*Math.PI*9+1)*amp*.5;
    // across the wall (its normal) and a little along it
    o.pane.position.set(o.paneAt.x+(o.ax==='z'?w:a),o.paneAt.y,o.paneAt.z+(o.ax==='x'?w:a));
  });
}
function setShaking(o,on){
  if(!o.pane||on===shaking.has(o))return;
  if(on)shaking.add(o); else{shaking.delete(o);o.pane.position.copy(o.paneAt);}
}
function stepSwings(){
  Object.values(SWING).forEach(s=>{
    s.k+=(s.target-s.k)*.12; if(Math.abs(s.target-s.k)<.002)s.k=s.target;
    s.leaves.forEach(l=>{l.pivot.rotation.y=l.rot0+l.openAngle*s.k;});
    s.outside.forEach(m=>{m.visible=s.k<.5;});
  });
}

/* ---------- upper floor ---------- */
const u=G.u;
slab(u,[[6,6],[624,6],[624,1124],[314,1124],[314,1434],[6,1434]],UB,15,M.floorUp,[rect(8,202,480,690)]);
slab(u,[[624,540],[714,540],[714,1434],[314,1434],[314,1124],[624,1124]],UB,15,M.tileOut);
wall(u,'x',6,6,624,15,UB,[[61,121,'lv'],[369,549,'w3']]);
wall(u,'z',624,6,1124,15,UB,[[286,406,'w2'],[546,726,'slide'],[884,1004,'w2']]);
wall(u,'z',6,6,1434,15,UB);
wall(u,'x',1434,6,314,15,UB,[[156,276,'w2']]);
wall(u,'x',474,6,624,10,UB,[[224,314,'door']]);
wall(u,'z',176,6,276,10,UB);
wall(u,'x',276,6,176,10,UB,[[80,170,'door']]);
wall(u,'x',694,6,206,10,UB);
wall(u,'z',206,694,914,10,UB,[[702,777,'door']]);
wall(u,'x',914,6,206,10,UB);
wall(u,'x',794,206,624,10,UB,[[212,302,'door'],[322,412,'door']]);
wall(u,'z',314,794,1434,10,UB,[[1180,1270,'door']]);
wall(u,'x',1124,314,624,10,UB,[[374,464,'door']]);
railing(u,'x',540,624,714,UB); railing(u,'z',714,540,1434,UB); railing(u,'x',1434,314,714,UB); railing(u,'z',202,480,590,UB);
[[224,474,224,384,M.idoor],[170,276,170,186,'wet'],[206,702,131,702,'wet'],[302,794,302,884,M.idoor],[322,794,322,884,M.idoor]]
  .forEach(([a,b,c,d,m])=>leaf(u,a,b,c,d,UB,m));
// bedroom corridor doors swing with their contact sensors (door-bed1, door-bed2), opening into the bedroom
// bedroom 1: hinge at x=374 on the z=1124 wall, closed along +x to 464, opens to -z
swingLeaf('door-bed1',u,374,1124,90,Math.PI/2,M.idoor,UB);
// bedroom 2: hinge at z=1270 on the x=314 wall, closed along -z to 1180, opens to -x
swingLeaf('door-bed2',u,314,1270,90,Math.PI/2,M.idoor,UB,Math.PI/2);

/* ---------- roofs ---------- */
slab(G.roof,rect(-1,631,-1,1441),UB+H+12,12,M.wall);
/* One hip roof shared with the semi-D neighbour: the ridge runs east–west across the party wall (x=-1), so our half
   has three faces, the north and south slopes (trapezoids) and a sloped hip on the east end. Our west side carries on
   over the neighbour's half, drawn faded like their house. */
const RF={y:UB+H+12,rise:360,z0:-50,z1:1490,xw:-1,xe:680,hip:400};
RF.zr=(RF.z0+RF.z1)/2; RF.top=RF.y+RF.rise; RF.xr=RF.xe-RF.hip; // ridge's east end
RF.pitch=Math.atan2(RF.rise,RF.zr-RF.z0); RF.slope=Math.hypot(RF.rise,RF.zr-RF.z0);
function roofHalf(g,xw,xe,mat,edges){
  const xr=xe-Math.sign(xe-xw)*RF.hip;
  const A=[xw,RF.y,RF.z0],B=[xe,RF.y,RF.z0],C=[xe,RF.y,RF.z1],D=[xw,RF.y,RF.z1],Re=[xr,RF.top,RF.zr],Rw=[xw,RF.top,RF.zr];
  const pos=[],uv=[];
  for(const face of [[A,Rw,Re],[A,Re,B],[D,C,Re],[D,Re,Rw],[B,Re,C]])for(const q of face){pos.push(...q);uv.push(q[0]/160,q[2]/140);}
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.computeVertexNormals();
  const m=new THREE.Mesh(geo,mat);m.castShadow=edges;m.receiveShadow=edges;g.add(m);
  if(!edges)return;
  const [lo,hi]=[Math.min(xw,xe),Math.max(xw,xe)];
  box(g,lo,hi,RF.y-8,RF.y-1,RF.z0-5,RF.z0+5,M.roofEdge); // north and south eaves
  box(g,lo,hi,RF.y-8,RF.y-1,RF.z1-5,RF.z1+5,M.roofEdge);
  box(g,xe-5,xe+5,RF.y-8,RF.y-1,RF.z0,RF.z1,M.roofEdge); // east eave
  box(g,Math.min(xw,xr),Math.max(xw,xr),RF.top-3,RF.top+3,RF.zr-5,RF.zr+5,M.roofEdge); // ridge
  branch(g,B,Re,4,M.roofEdge); branch(g,C,Re,4,M.roofEdge); // hips
}
roofHalf(G.roof,RF.xw,RF.xe,roofMaterial,true);
roofHalf(G.nb,RF.xw,-667,(()=>{const m=M.ghost.clone();m.side=THREE.DoubleSide;return m;})(),false);

/* Solar panels: 12 in portrait (113 × 228 cm), PV1's 5 on the north slope and PV2's 7 on the south, two rows each
   (the east hip narrows the slopes towards the ridge). ROOF_SURF outlines each row for the Roof location. */
const ROOF_SURF=[];
(function(){
  const PW=113,PL=228,GAP=2,LIFT=8,WEST=30;
  const c=document.createElement('canvas');c.width=120;c.height=240;
  const q=c.getContext('2d');
  q.fillStyle='#c5cbd1';q.fillRect(0,0,120,240); // aluminium frame
  q.fillStyle='#172338';q.fillRect(3,3,114,234);
  q.strokeStyle='rgba(150,175,210,.35)';q.lineWidth=1;
  for(let i=1;i<6;i++){q.beginPath();q.moveTo(3+i*19,3);q.lineTo(3+i*19,237);q.stroke();}
  for(let i=1;i<10;i++){q.beginPath();q.moveTo(3,3+i*23.4);q.lineTo(117,3+i*23.4);q.stroke();}
  const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace||undefined;
  tex.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  const glass=new THREE.MeshStandardMaterial({map:tex,roughness:.32,metalness:.25});
  const frame=new THREE.MeshStandardMaterial({color:0xc5cbd1,roughness:.5,metalness:.6});
  const mats=[frame,frame,glass,frame,frame,frame];
  const geo=new THREE.BoxGeometry(PW,4,PL);
  const cos=Math.cos(RF.pitch),sin=Math.sin(RF.pitch);
  // side 1: north slope (rises as z grows), -1: south (rises as z falls); t: how far up the slope, 0 eave to 1 ridge
  const onSlope=(side,x,t,lift)=>[x,RF.y+RF.rise*t+lift*cos,(side>0?RF.z0+(RF.zr-RF.z0)*t:RF.z1-(RF.z1-RF.zr)*t)-side*lift*sin];
  function rows(side,counts){
    let t=.1;
    for(const n of counts){
      const t1=t+PL/RF.slope;
      for(let i=0;i<n;i++){
        const x=RF.xw+WEST+PW/2+i*(PW+GAP);
        const m=new THREE.Mesh(geo,mats);
        m.position.set(...onSlope(side,x,(t+t1)/2,LIFT));
        m.rotation.x=side>0?-RF.pitch:RF.pitch;
        if(side<0)m.rotation.y=Math.PI; // so the cells' texture reads up the slope on both sides
        m.castShadow=true;m.receiveShadow=true;G.roof.add(m);
      }
      const x0=RF.xw+WEST-4,x1=RF.xw+WEST+n*(PW+GAP)-GAP+4;
      ROOF_SURF.push([onSlope(side,x0,t-.006,LIFT+4),onSlope(side,x1,t-.006,LIFT+4),onSlope(side,x1,t1+.006,LIFT+4),onSlope(side,x0,t1+.006,LIFT+4)]);
      t=t1+.015;
    }
  }
  rows(1,[3,2]);  // PV1, north
  rows(-1,[4,3]); // PV2, south
})();
// The upstairs front elevation has a triangular gable and a smaller tiled hood over
// its three-panel window. Both are cosmetic, not changes to the existing floor plan.
(function(){
  const z=-56, x0=351,x1=573,base=UB+H+11,apex=base+65,mid=(x0+x1)/2;
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute([x0,base,z,x1,base,z,mid,apex,z],3));
  geo.computeVertexNormals();
  const face=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({color:0xe6e8e9,side:THREE.DoubleSide,roughness:.95}));
  G.roof.add(face);
  branch(G.roof,[x0,base,z-5],[mid,apex,z-5],4,M.roofEdge);
  branch(G.roof,[mid,apex,z-5],[x1,base,z-5],4,M.roofEdge);
  box(G.roof,x0-8,x1+8,base-7,base+1,z-9,z+20,M.roofEdge);
})();
/* The front porch roof, shared with the semi-D neighbour like the main roof: a north slope (trapezoid) rising from the
   front eave to a straight top edge on the house's front wall, under the master toilet's louvre (x 61..121), and a
   sloped hip (triangle) on the east. The west side carries on over the neighbour's porch, drawn faded.
   East of the house the hip's plane carries on south as the side canopy over the paving by the garden (x 624..730, to
   z=540), so it starts at the groove between the floors (the upper slab's edge, UB-15..UB) on the east wall: that's
   what sets the porch's height. */
(function(){
  const zFront=-660, zWall=6, xW=-1, xE=730, xTop=121, xHouseEdge=624;
  const pitch=124/609, yGroove=UB-7.5; // the hip's rise per cm, and the groove's middle
  const yEave=yGroove-(xE-xHouseEdge)*pitch, yTop=yEave+(xE-xTop)*pitch; // ~2.36 m and ~3.60 m
  const hipY=x=>yEave+(xE-x)*pitch; // the east hip's height depends on x only
  const thickness=9;
  const A=[xW,yEave,zFront],B=[xE,yEave,zFront],C=[xE,yEave,zWall],Tw=[xW,yTop,zWall],Te=[xTop,yTop,zWall];
  const S1=[xHouseEdge,yGroove,zWall],S3=[xE,yEave,540],S4=[xHouseEdge,yGroove,540];
  const faces=[[A,Tw,Te],[A,Te,B],[B,Te,C],[S1,C,S3],[S1,S3,S4]]; // north trapezoid, east hip, side canopy
  const top=[],bottom=[],fascia=[];
  for(const f of faces){top.push(...f.flat());bottom.push(...f.map(([x,y,z])=>[x,y-thickness,z]).reverse().flat());}
  // the exposed eaves get a fascia: front, then east down the side canopy
  for(const [p,q] of [[A,B],[B,C],[C,S3]]){
    const pl=[p[0],p[1]-thickness,p[2]],ql=[q[0],q[1]-thickness,q[2]];
    fascia.push(...p,...q,...ql,...p,...ql,...pl);
  }
  function surface(vertices,material,g=G.proof){
    const geo=new THREE.BufferGeometry(),tex=[];
    for(let i=0;i<vertices.length;i+=3)tex.push(vertices[i]/160,vertices[i+2]/140);
    geo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    geo.setAttribute('uv',new THREE.Float32BufferAttribute(tex,2));
    geo.computeVertexNormals();
    const mesh=new THREE.Mesh(geo,material);
    mesh.castShadow=mesh.receiveShadow=g===G.proof;g.add(mesh);
  }
  surface(top,roofMaterial);
  surface(bottom,M.concrete);
  const fasciaMaterial=M.roofEdge.clone();
  fasciaMaterial.side=THREE.DoubleSide;
  surface(fascia,fasciaMaterial);
  // trims: the eaves, the hip, the flashing along the wall, and the side canopy's house-side and back edges
  const lo=([x,y,z])=>[x,y-3,z];
  branch(G.proof,lo(A),lo(B),3.5,M.roofEdge);
  branch(G.proof,lo(B),lo(C),3.5,M.roofEdge);
  branch(G.proof,lo(C),lo(S3),3.5,M.roofEdge);
  branch(G.proof,lo(S1),lo(S4),3.5,M.roofEdge);
  branch(G.proof,lo(S4),lo(S3),3.5,M.roofEdge);
  branch(G.proof,[B[0],B[1]+1,B[2]],[Te[0],Te[1]+1,Te[2]],4.5,M.roofEdge); // hip
  branch(G.proof,[xW,yTop+1,zWall],[xTop,yTop+1,zWall],3,M.roofEdge);       // top edge, under the louvre
  branch(G.proof,[xTop,yTop+1,zWall],[xHouseEdge,hipY(xHouseEdge)+1,zWall],3,M.roofEdge); // hip meets the wall
  // the neighbour's porch roof: the mirror image over the party wall (x=-1), faded
  const mx=([x,y,z])=>[-2-x,y,z];
  const ghost=M.ghost.clone();ghost.side=THREE.DoubleSide;
  surface([[A,Tw,Te],[A,Te,B],[B,Te,C]].flatMap(f=>f.map(mx).flat()),ghost,G.nb);
  // The two front porch pillars and the beam under the roof: the only pillars (the side and back canopies have none).
  box(G.proof,20,46,0,yEave-thickness,-555,-529,M.wall);
  box(G.proof,578,604,0,yEave-thickness,-555,-529,M.wall);
  box(G.proof,-6,644,yEave-thickness-9,yEave-thickness,-666,-646,M.concrete);

})();

/* The back-yard roofs start from the groove between the floors (the upper slab's edge, UB-15..UB), at its middle,
   like the side canopy (part of the porch roof, above), and slope down away from the house (24 cm in 1.8 m):
   - the rear side roof (x 714..894, z 540..1542) from the ground floor's east wall at x=714, under the upper corridor;
     where it meets the side canopy (z=540) it's about 18 cm higher, its north fascia closing the step
   - the back-yard roof (z 1434..1542) from the back wall, meeting the rear side roof at a hip along the corner's
     diagonal, (714,1434) to (894,1542): both reach the same eave height there
   The paving outside the side sliding door is under the upper corridor, which shelters it: no roof of its own. */
(function(){
  const yStart=UB-7.5, fall=24/180;
  const eave=yStart-(894-714)*fall;
  const IN=[714,yStart,1434], OUT=[894,eave,1542];
  const S1=[714,yStart,540], S2=[894,eave,540];  // rear side roof's north end
  const B1=[6,yStart,1434], B4=[6,eave,1542];    // back-yard roof's west end, at the party wall
  roofQuad(G.proof,S1,S2,OUT,IN,8,roofMaterial); // rear side trapezoid
  roofQuad(G.proof,B1,IN,OUT,B4,8,roofMaterial); // back-yard trapezoid
  [[S1,S2],[S2,OUT],[IN,S1],[B1,IN],[OUT,B4],[B4,B1]].forEach(([p,q])=>branch(G.proof,p,q,4,M.roofEdge));
  branch(G.proof,[IN[0],IN[1]+1,IN[2]],[OUT[0],OUT[1]+1,OUT[2]],4.5,M.roofEdge); // the hip
})();

/* ---------- site ---------- */
const s=G.site;
box(s,-2500,3200,-6,-2,-2400,3200,M.ground,false).receiveShadow=true;
box(s,-2500,3200,-2,0,-1450,-720,M.road,false).receiveShadow=true;
box(s,6,624,0,2,-654,6,pavingMaterial(2.8,3.2));
box(s,624,730,0,2.5,-654,840,pavingMaterial(.8,6));
box(s,714,894,0,2.5,550,1534,pavingMaterial(1.2,4.3));
box(s,6,894,0,2.5,1434,1534,pavingMaterial(4,.7));
box(s,730,887,0,3,-654,550,M.grass);
box(s,887,901,0,150,-661,1541,M.wall); box(s,6,887,0,150,1527,1541,M.wall);
[[6,44],[740,777],[852,887]].forEach(([a,b])=>box(s,a,b,0,150,-661,-647,M.wall));
[[44,62],[600,636],[724,740]].forEach(([a,b])=>box(s,a,b,0,178,-666,-642,M.wall));
// Front boundary rebuilt from the street-facing reference photo.
// Restrict all geometry changes to this site/front-boundary segment.
// The actual driveway gate has FOUR black mesh leaves following one shallow,
// curved/arched crown. It is not four flat-topped opaque panels.
(function(){
  const front=-666;
  const metal=M.gate;
  const mesh=new THREE.MeshStandardMaterial({
    color:0x202b35,roughness:.72,metalness:.22,
    transparent:true,opacity:.77,depthWrite:false,side:THREE.DoubleSide
  });
  const detail=new THREE.MeshStandardMaterial({color:0x303c46,roughness:.78,metalness:.28});
  const yCrown=x=>154+54*Math.pow(Math.sin(Math.PI*(x-62)/538),1.12);
  const steelTube=(a,b,r=2.6,mat=metal)=>branch(s,a,b,r,mat);
  // The dark infill is a shallow, curved panel, with the carport visible through it.
  function meshPanel(l,r,top){
    const sh=new THREE.Shape();sh.moveTo(l+3,12);sh.lineTo(r-3,12);
    sh.lineTo(r-3,top(r-3)-3);
    for(let k=15;k>=0;k--){const x=l+3+(r-l-6)*k/15;sh.lineTo(x,top(x)-3);}
    sh.closePath();
    const m=new THREE.Mesh(new THREE.ShapeGeometry(sh),mesh);
    m.position.z=-657;m.renderOrder=1;s.add(m);
  }
  const edges=[62,196.5,331,465.5,600];
  for(let i=0;i<4;i++){
    const l=edges[i],r=edges[i+1];
    meshPanel(l,r,yCrown);
    // Thin framed edges around each hinged folding section.
    box(s,l,l+5,9,yCrown(l)-2,front-2,front+12,metal);
    box(s,r-5,r,9,yCrown(r)-2,front-2,front+12,metal);
    box(s,l,r,7,14,front-2,front+11,metal);
    // Two horizontal strengthening rails across the mesh, seen in the photo.
    box(s,l+3,r-3,68,72,front-3,front+8,metal);
    box(s,l+3,r-3,133,137,front-3,front+8,metal);
    // Slightly recessed rectangular lower and upper panel borders.
    box(s,l+9,r-9,18,20,front-3,front-1,detail,false);
    box(s,l+9,r-9,124,126,front-3,front-1,detail,false);
    const steps=10;
    for(let k=0;k<steps;k++){
      const x0=l+(r-l)*k/steps,x1=l+(r-l)*(k+1)/steps;
      steelTube([x0,yCrown(x0),front],[x1,yCrown(x1),front],3.2,metal);
    }
    // Raised border follows the curved top on each folding leaf.
    steelTube([l+7,145,front-1],[r-7,145,front-1],1.5,detail);
  }
  // Main gate centre line: distinct, thin meeting stile and floor guide.
  box(s,329,333,8,208,front-4,front+11,metal);
  box(s,322,340,8,11,front-5,front+8,detail);

  // Narrow PEDESTRIAN entrance beside the large driveway gate.
  // The street photo shows a black metal mesh door, not vertical wooden boards.
  // It sits between the two existing white pillars and remains rectangular.
  const l=637,r=723;
  const gateShape=new THREE.Shape();
  gateShape.moveTo(l+4,8);gateShape.lineTo(r-4,8);
  gateShape.lineTo(r-4,153);gateShape.lineTo(l+4,153);gateShape.closePath();
  const sideMesh=new THREE.Mesh(new THREE.ShapeGeometry(gateShape),mesh);
  sideMesh.position.z=-658;sideMesh.renderOrder=1;s.add(sideMesh);
  box(s,l,l+5,6,158,-670,-649,metal);
  box(s,r-5,r,6,158,-670,-649,metal);
  box(s,l,r,5,12,-670,-649,metal);
  box(s,l,r,151,158,-670,-649,metal);
  box(s,l+5,r-5,68,73,-671,-650,metal);
  box(s,l+5,r-5,117,122,-671,-650,metal);
  // Simple black latch at the driveway-facing edge.
  box(s,l+7,l+11,76,96,-677,-671,detail,false);
  box(s,l+11,l+17,85,90,-680,-674,M.steel,false);
})();

// The low fence LEFT of the pedestrian entrance (as seen from the road) is a
// continuous plastered WHITE WALL, same existing 150 cm fence height. The
// former brown timber pickets here belonged to neither the street photo nor
// the house's front boundary, so remove them entirely.
box(s,740,887,0,150,-666,-646,M.wall);
box(s,738,889,148,154,-669,-642,M.concrete);
// Concrete-grey caps on the original, unchanged-height gate piers.
for(const [a,b] of [[44,62],[600,636],[724,740]]){
  box(s,a-4,b+4,176,183,-673,-637,M.concrete);
  box(s,a,b,183,185,-667,-643,M.cap);
  const x=(a+b)/2;
  // Small square slatted metal light fixtures visible on each white pillar.
  box(s,x-12,x+12,185,188,-662,-648,M.steel,false);
  box(s,x-11,x+11,207,210,-663,-647,M.steel,false);
  for(const xx of [x-10,x-5,x,x+5,x+10])
    box(s,xx-0.9,xx+0.9,188,207,-663,-649,M.steel,false);
}
// Shorter solid boundary-wall cap by the garden; never add neighbour railings.
box(s,740,777,150,155,-673,-640,M.concrete);
box(s,852,887,150,155,-673,-640,M.concrete);
tree(s,814,-400,1); tree(s,817,250,.87);
for(const [x,z,size] of [[795,-155,.7],[851,-50,.55],[827,110,.6],[812,390,.68],[766,-535,.48]])shrub(s,x,z,size);
/* ---------- photo-specific exterior details ---------- */
// Only rendered in Outside mode: floor openings and all sensor hotspots remain untouched.
(function(){
  const f=G.facade;
  // Main timber double doors: dark mahogany, curved routed detailing and chrome handles.
  const outside=SWING['door-front'].outside;
  [[94,177],[181,266]].forEach(([l,r],i)=>{
    outside.push(box(f,l,r,1,210,-5,-2,M.door));
    outside.push(box(f,l+8,r-8,9,201,-7,-5,M.door));
    outside.push(box(f,l+17,r-17,31,33,-8,-6,M.woodGroove,false));
    outside.push(box(f,l+17,r-17,124,126,-8,-6,M.woodGroove,false));
    // Sweeping routed groove traced into each door panel.
    const pts=[];
    for(let j=0;j<=20;j++){
      const yy=26+j*8;const bend=16*Math.sin((yy-26)/160*Math.PI);
      pts.push(new THREE.Vector3((i?l+27:r-27)+(i?-bend:bend),yy,-8));
    }
    const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),new THREE.LineBasicMaterial({color:0x352520}));f.add(line);outside.push(line);
  });
  outside.push(box(f,168,172,99,116,-11,-8,M.inox,false));
  outside.push(box(f,179,183,99,116,-11,-8,M.inox,false));
  box(f,82,278,209,218,-8,9,M.concrete);
  // Exterior window trims make the glazing look like actual aluminium-frame windows.
  function windowTrim(ax,c,l,r,base,sill,head,panes=3){
    const p=(a,b,y0,y1,d,mat)=>ax==='x'
      ?box(f,a,b,y0,y1,c-d/2,c+d/2,mat,false)
      :box(f,c-d/2,c+d/2,y0,y1,a,b,mat,false);
    const v0=base+sill,v1=base+head,outer=5;
    p(l,r,v0,v0+outer,7,M.frame);p(l,r,v1-outer,v1,7,M.frame);
    p(l,l+outer,v0,v1,7,M.frame);p(r-outer,r,v0,v1,7,M.frame);
    p(l+outer,r-outer,v0+outer,v1-outer,1.5,M.glassDark);
    for(let k=1;k<panes;k++){
      const a=l+(r-l)*k/panes;p(a-2.5,a+2.5,v0,v1,7,M.frame);
    }
    // Slightly raised lower sliding-track line.
    p(l+outer,r-outer,v0+7,v0+9,8,M.frame);
  }
  windowTrim('x',-7,370,550,0,90,210);
  windowTrim('x',-7,369,549,UB,90,210);
  // Upper-floor side windows have two panels; only the front window has three.
  windowTrim('z',635,286,406,UB,90,210,2);
  windowTrim('z',635,884,1004,UB,90,210,2);
  // The small projecting dark-grey tile awning above the upstairs front window.
  (function(){
    const x0=345,x1=573,y0=UB+225;
    box(f,x0,x1,y0-2,y0+3,-58,-4,M.roofEdge);
    box(f,x0+4,x1-4,y0+3,y0+9,-53,0,porchRoofMaterial);
    box(f,x0+2,x1-2,y0-12,y0-2,-58,-52,M.roofEdge);
    box(f,x0+5,x0+11,y0-12,y0+3,-57,-6,M.concrete);
    box(f,x1-11,x1-5,y0-12,y0+3,-57,-6,M.concrete);
  })();
  // Stainless/glass upper corridor, with square railing posts and glass clamps.
  for(const z of [570,680,790,900,1010,1120,1230,1340,1428]){
    box(f,717,721,UB+42,UB+51,z-3,z+3,M.inox,false);
    box(f,717,721,UB+74,UB+83,z-3,z+3,M.inox,false);
  }
  // Kitchen-side extended roof removed as requested; keep the service area open.
  // Wall-mounted air-conditioning outdoor compressor (only one; not neighbour's).
  box(f,630,680,UB+15,UB+76,105,172,M.concrete);
  box(f,680,691,UB+18,UB+73,119,158,M.inox);
  const fan=new THREE.Mesh(new THREE.TorusGeometry(21,3,8,24),M.metalDetail);
  fan.rotation.y=Math.PI/2;fan.position.set(693,UB+46,138);f.add(fan);
})();

// the attached semi-D neighbour, shown faded for context
box(G.nb,-618,-2,0,UB+H+12,6,1434,M.ghost,false);

/* ---------- rooms ---------- */
const ROOMS=[
  {id:'lobby',name:'Lobby',lv:'g',p:rect(6,336,6,474)},
  {id:'living',name:'Living area',lv:'g',p:[[336,6],[624,6],[624,694],[336,694]]},
  {id:'stairs',name:'Stairs',lv:'g',p:rect(6,336,474,694)},
  {id:'work',name:'Work room',lv:'g',p:[[6,694],[336,694],[336,1254],[126,1254],[126,1434],[6,1434]]},
  {id:'dining',name:'Dining area',lv:'g',p:[[336,694],[624,694],[624,840],[714,840],[714,1254],[336,1254]]},
  {id:'kitchen',name:'Kitchen',lv:'g',p:rect(396,714,1254,1434)},
  {id:'wc-g',name:'Toilet (ground)',lv:'g',p:rect(126,396,1254,1434)},
  {id:'master',name:'Master room',lv:'u',p:[[176,6],[624,6],[624,474],[6,474],[6,276],[176,276]]},
  {id:'wc-m',name:'Master toilet',lv:'u',p:rect(6,176,6,276)},
  {id:'uliving',name:'Upper living',lv:'u',p:[[202,474],[624,474],[624,794],[206,794],[206,690],[202,690]]},
  {id:'wc-u',name:'Toilet (upper)',lv:'u',p:rect(6,206,694,914)},
  {id:'bed2',name:'Bedroom 2',lv:'u',p:[[206,794],[314,794],[314,1434],[6,1434],[6,914],[206,914]]},
  {id:'bed1',name:'Bedroom 1',lv:'u',p:rect(314,624,794,1124)},
  {id:'corridor',name:'Corridor',lv:'u',p:[[624,540],[714,540],[714,1434],[314,1434],[314,1124],[624,1124]]},
  {id:'porch',name:'Porch',lv:'out',p:rect(6,624,-654,6)},
  {id:'garden',name:'Garden',lv:'out',p:rect(730,887,-654,550)},
  {id:'roof',name:'Roof',lv:'out',p:rect(RF.xw,RF.xe,RF.z0,RF.z1),y:RF.top,surf:ROOF_SURF},
  {id:'yard',name:'Side & back yard',lv:'out',p:[[624,-654],[730,-654],[730,550],[887,550],[887,1527],[6,1527],[6,1434],[714,1434],[714,840],[624,840]]},
];
const LVNAME={out:'Outside',g:'Ground floor',u:'Upper floor'};
const BASE={g:4,u:UB+3,out:6};
const ROOM_BY_ID={};
ROOMS.forEach(r=>{
  let a=0,cx=0,cz=0,minx=1e9,maxx=-1e9,minz=1e9,maxz=-1e9;
  r.p.forEach((q,k)=>{const n=r.p[(k+1)%r.p.length];const c=q[0]*n[1]-n[0]*q[1];a+=c;cx+=(q[0]+n[0])*c;cz+=(q[1]+n[1])*c;
    minx=Math.min(minx,q[0]);maxx=Math.max(maxx,q[0]);minz=Math.min(minz,q[1]);maxz=Math.max(maxz,q[1]);});
  a/=2; r.area=Math.abs(a)/10000; r.c=[cx/(6*a),cz/(6*a)]; r.span=Math.max(maxx-minx,maxz-minz);
  const mat=new THREE.MeshBasicMaterial({color:0x0a84ff,transparent:true,opacity:0,depthWrite:false,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-2});
  // a room up off the ground (the roof) is drawn on its own 3D surface, quads [[x,y,z]×4]; the rest flat on its floor
  let m;
  if(r.surf){
    const pos=r.surf.flatMap(([a,b,c,d])=>[a,b,c,a,c,d].flat());
    const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    m=new THREE.Mesh(geo,mat);
  } else {m=new THREE.Mesh(new THREE.ShapeGeometry(shape(r.p)),mat);m.rotation.x=Math.PI/2;m.position.y=BASE[r.lv];}
  m.userData.room=r; m.renderOrder=5;
  r.mesh=m; G.ov.add(m); ROOM_BY_ID[r.id]=r;
});

/* ---------- doors and windows ----------
   Every external door and every window panel, on the model's own wall lines (cm, like the walls above).
   A contact or vibration sensor is put on one by its id in layout.json: "opening": "door-front".
   ax 'x': the wall runs along x at z=c; 'z': along z at x=c. d: depth of the marker through the wall. */
const PANES={w3:3,wk:3,w2:2,lv:1};
const OPENINGS=[],OPEN_BY_ID={};
function door(id,name,room,lv,ax,c,s,e,d=19){OPENINGS.push({id,name,room,lv,kind:'door',ax,c,s,e,y0:0,y1:210,d});}
// a two-panel glass sliding door: one opening per panel, each with its own (vibration) sensor and glass
function slider(id,name,room,lv,ax,c,s,e,d=19){
  for(let i=0;i<2;i++)OPENINGS.push({id:`${id}-${i+1}`,name:`${name}, panel ${i+1}`,room,lv,kind:'door',ax,c,s:s+(e-s)*i/2,e:s+(e-s)*(i+1)/2,y0:0,y1:210,d});
}
function panes(id,name,room,lv,ax,c,s,e,type,d=19){
  const n=PANES[type],[sill,head]=OP[type];
  for(let i=0;i<n;i++)OPENINGS.push({id:n>1?`${id}-${i+1}`:id,name:n>1?`${name}, panel ${i+1}`:name,room,lv,kind:'window',
    ax,c,s:s+(e-s)*i/n,e:s+(e-s)*(i+1)/n,y0:sill,y1:head,d});
}
door('door-front','Front door','lobby','g','x',6,90,270,32);
slider('door-living','Living sliding door','living','g','z',624,570,750);
door('door-kitchen','Kitchen side door','kitchen','g','z',719,1236,1326,24);
panes('win-living','Living front window','living','g','x',6,370,550,'w3');
panes('win-dining','Dining window','dining','g','z',714,951,1131,'wk');
panes('win-work','Work room window','work','g','x',1434,16,116,'w2');
panes('win-kitchen','Kitchen window','kitchen','g','x',1434,414,594,'w3');
slider('door-upper-living','Upper living sliding door','uliving','u','z',624,546,726);
door('door-bed1','Bedroom 1 corridor door','bed1','u','x',1124,374,464,14);
door('door-bed2','Bedroom 2 corridor door','bed2','u','z',314,1180,1270,14);
panes('win-master-front','Master front window','master','u','x',6,369,549,'w3');
panes('win-master-side','Master side window','master','u','z',624,286,406,'w2');
panes('win-bed1','Bedroom 1 window','bed1','u','z',624,884,1004,'w2');
panes('win-bed2','Bedroom 2 window','bed2','u','x',1434,156,276,'w2');
// each gets a tint over its whole opening (shown while open) and a small sensor puck on its head
OPENINGS.forEach(o=>{
  const base=o.lv==='u'?UB:0, grp=o.lv==='u'?G.u:G.g;
  const place=(m,s,e,y0,y1,d)=>{
    m.scale.set(o.ax==='x'?e-s:d,y1-y0,o.ax==='x'?d:e-s);
    m.position.set(o.ax==='x'?(s+e)/2:o.c,base+(y0+y1)/2,o.ax==='x'?o.c:(s+e)/2);
    grp.add(m); return m;
  };
  const unit=new THREE.BoxGeometry(1,1,1);
  o.tint=place(new THREE.Mesh(unit,new THREE.MeshBasicMaterial({color:0xf39a38,transparent:true,opacity:0,depthWrite:false})),o.s+3,o.e-3,o.y0+3,o.y1-3,o.d);
  o.tint.renderOrder=4;
  const mid=(o.s+o.e)/2,w=Math.min(16,(o.e-o.s)*.5);
  o.puck=place(new THREE.Mesh(unit,new THREE.MeshStandardMaterial({color:0xc5cbd3,roughness:.5})),mid-w/2,mid+w/2,o.y1-9,o.y1-2,o.d+6);
  // window panels and sliding door panels have their own glass, which shakes with a vibration sensor
  o.pane=PANE_GLASS.get(paneKey(o.ax,o.c,base,o.s))||null;
  if(o.pane)o.paneAt=o.pane.position.clone();
  o.tagAt=new THREE.Vector3((o.ax==='x'?mid:o.c)/100,(base+o.y1+25)/100,(o.ax==='x'?o.c:mid)/100);
  OPEN_BY_ID[o.id]=o;
});

/* ---------- live sensor data ----------
   The server (src/broker.ts) streams devices and entities from MQTT discovery over server-sent events.
   Each device carries the room id it was given in layout.json; nothing is stored on the page. */
const live={connected:false,everConnected:false,brokerUp:false,devices:new Map(),entities:new Map()};
const OCC=['occupancy','presence','motion'];
const entitiesOf=id=>[...live.entities.values()].filter(e=>e.device===id);
// the room card shows what a device is for; diagnostics (battery, link quality, ...) stay on the Devices tab,
// except connectivity, so a device made only of diagnostics (the Zigbee2MQTT bridge) still shows if it's up
const cardEntitiesOf=id=>entitiesOf(id).filter(e=>!e.diagnostic||e.deviceClass==='connectivity');
const occupancyOf=id=>entitiesOf(id).find(e=>e.component==='binary_sensor'&&OCC.includes(e.deviceClass||''));
const distanceOf=id=>entitiesOf(id).find(e=>e.component==='sensor'&&e.unit==='cm');
const devicesIn=r=>[...live.devices.values()].filter(d=>d.room===r.id).sort((a,b)=>a.label.localeCompare(b.label));
const unplaced=()=>[...live.devices.values()].filter(d=>!ROOM_BY_ID[d.room]&&!OPEN_BY_ID[d.opening]);
const devicesAt=o=>[...live.devices.values()].filter(d=>d.opening===o.id);
const CONTACT=['door','window','opening','garage_door','vibration','moving'];
const contactOf=id=>entitiesOf(id).find(e=>e.component==='binary_sensor'&&CONTACT.includes(e.deviceClass||''));
/** st: 'open' · 'shaking' (a vibration sensor) · 'closed' · 'offline' · 'unknown' · 'none' (no sensor here yet) */
function openingState(o){
  const ds=devicesAt(o).filter(d=>contactOf(d.id));
  if(!ds.length)return {st:'none'};
  const up=ds.filter(d=>d.available!==false);
  if(!up.length)return {st:'offline'};
  const es=up.map(d=>contactOf(d.id)), hot=es.find(e=>e.value===true);
  if(hot)return {st:hot.deviceClass==='vibration'?'shaking':'open',at:hot.at};
  if(es.some(e=>e.value===false))return {st:'closed',at:Math.max(0,...es.map(e=>e.at||0))||null};
  return {st:'unknown'};
}
const OWORD={open:'Open',shaking:'Shaking',closed:'Closed',offline:'Offline',unknown:'No reading yet',none:'No sensor'};
const isAlert=st=>st==='open'||st==='shaking';
const sensorRooms=()=>ROOMS.filter(r=>devicesIn(r).length);

/* ---------- lights and fans: a wall switch's rockers, a plug's relay ----------
   Each switch entity (command: true) can be given an appliance in layout.json (device.loads, keyed by the switch's object id). */
const KIND={light:{name:'Light',icon:'light'},fan:{name:'Fan',icon:'ceiling-fan'},purifier:{name:'Air purifier',icon:'air-purifier'}};
const objOf=e=>e.id.split('/').pop();
const switchesOf=id=>entitiesOf(id).filter(e=>e.command);
/** a siren's on/off switch is a reading here, "Sounding" or "Quiet": it follows the alarm, and Clear siren (Alarm tab) or disarming stops it */
const asReading=e=>objOf(e)==='switch_siren_on'?{...e,command:false,name:'Siren',deviceClass:'siren'}:e;
const loadOf=e=>live.devices.get(e.device)?.loads?.[objOf(e)]||null;
// "Top", "Center", "Bottom" for an Aqara rocker; a plug's only relay has no name of its own
const switchName=e=>e.name&&e.name!=='switch'?e.name:'Relay';
// a remote's fan has a name of its own ("Dining room fan"); a rocker's is just "Top"
const loadName=e=>{const l=loadOf(e);return l?(l.label||(e.component==='fan'&&e.name)||KIND[l.kind]?.name||l.kind):switchName(e);};
/** the room an appliance is in: its own (a lobby light on the living room's switch), else its switch's */
const loadRoom=(e,d)=>ROOM_BY_ID[loadOf(e)?.room]||ROOM_BY_ID[d.room]||null;
/** switches with an appliance in a room, optionally only one room's: [{e, d, r}] */
const appliances=room=>[...live.devices.values()]
  .flatMap(d=>switchesOf(d.id).filter(loadOf).map(e=>({e,d,r:loadRoom(e,d)})))
  .filter(a=>a.r&&(!room||a.r===room))
  .sort((a,b)=>a.r.name.localeCompare(b.r.name)||loadName(a.e).localeCompare(loadName(b.e)));
const isRunning=a=>a.e.value===true&&a.d.available!==false;
/** how hard a running appliance runs, 0..1: a fan with speeds by its speed (the slowest still turns), anything else 1 */
const runLevel=a=>!isRunning(a)?0:a.e.speeds&&a.e.speed?.35+.65*(a.e.speed-1)/Math.max(1,a.e.speeds-1):1;
/* An air purifier: a fan whose board also has a mode select, a PM2.5 sensor and settings. */
const modeOf=e=>e.component==='fan'?entitiesOf(e.device).find(x=>x.options&&objOf(x)==='mode'):undefined;
const isPurifier=e=>loadOf(e)?.kind==='purifier';
/** "Auto · PM2.5 3 µg/m³": what an air purifier is doing and reading */
function airText(e){
  const es=entitiesOf(e.device),m=modeOf(e),pm=es.find(x=>x.deviceClass==='pm25'&&typeof x.value==='number');
  return [e.value===true&&m?.value,pm&&`PM2.5 ${formatValue(pm)}`].filter(Boolean).join(' · ');
}
const sw={busy:new Map(),error:null}; // entity id -> when the command went out
/** body: {on} to switch, {speed} or {mode} to set a fan's speed or mode (which turns it on), {option} for a setting's select */
async function flip(id,body){
  const e=live.entities.get(id); if(!e||sw.busy.has(id))return;
  const [node,obj]=[e.id.slice(0,e.id.lastIndexOf('/')),objOf(e)];
  const t=Date.now(); sw.busy.set(id,t); sw.error=null; render();
  try{
    const r=await fetch(`api/${e.setting?'settings':'switches'}/${encodeURIComponent(node)}/${encodeURIComponent(obj)}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body||{on:e.value!==true})});
    const j=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(j.error||`HTTP ${r.status}`);
    // the button stays busy until the switch reports its new state (apply() clears it), or gives up after a while
    setTimeout(()=>{if(sw.busy.get(id)===t){sw.busy.delete(id);sw.error=`${loadName(e)} didn’t answer`;render();}},6000);
  }catch(err){sw.busy.delete(id);sw.error=`${loadName(e)}: ${err.message}`;render();}
}
function switchBtn(e,d){
  const off=d.available===false, on=e.value===true, busy=sw.busy.has(e.id);
  return `<button class="sw${on?' on':''}" data-sw="${esc(e.id)}" aria-pressed="${on}" aria-label="${esc(loadName(e))}"${off||e.value===null?' disabled':''}>
    <span class="knob"></span><span class="sw-word">${busy?'…':off?'Offline':e.value===null?'—':on?'On':'Off'}</span></button>`;
}
/** a fan with speeds: one button per speed, the one it runs at marked. A speed turns it on. */
function speedBtns(e,d){
  if(!e.speeds)return '';
  const off=d.available===false||e.value===null, busy=sw.busy.has(e.id), on=e.value===true&&!off;
  return `<div class="speeds" role="group" aria-label="${esc(loadName(e))} speed">${Array.from({length:e.speeds},(_,i)=>i+1).map(n=>{
    const cur=on&&e.speed===n;
    return `<button class="spd${cur?' on':''}" data-speed="${esc(e.id)}" data-n="${n}" aria-pressed="${cur}" aria-label="Speed ${n}"${off||busy?' disabled':''}>${n}</button>`;
  }).join('')}</div>`;
}
/** an air purifier's modes, one button each; a mode turns it on. The one it's in does nothing, so it can't be pressed. */
function modeBtns(e,d){
  const m=modeOf(e); if(!m)return '';
  const off=d.available===false||e.value===null, busy=sw.busy.has(e.id);
  return `<div class="speeds modes" role="group" aria-label="${esc(loadName(e))} mode">${m.options.map(o=>{
    const cur=!off&&e.value===true&&m.value===o;
    return `<button class="spd${cur?' on':''}" data-mode="${esc(e.id)}" data-v="${esc(o)}" aria-pressed="${cur}"${off||busy||cur?' disabled':''}>${esc(o)}</button>`;
  }).join('')}</div>`;
}
/** a board's setting: a switch, or one button per option */
function settingCtl(e,d){
  if(!e.options)return switchBtn(e,d);
  const off=d.available===false||e.value===null, busy=sw.busy.has(e.id);
  return `<div class="speeds modes" role="group" aria-label="${esc(e.name)}">${e.options.map(o=>{
    const cur=e.value===o;
    return `<button class="spd${cur?' on':''}" data-option="${esc(e.id)}" data-v="${esc(o)}" aria-pressed="${cur}"${off||busy||cur?' disabled':''}>${esc(o)}</button>`;
  }).join('')}</div>`;
}
function applianceRow({e,d,r},showRoom){
  const l=loadOf(e),on=e.value===true&&d.available!==false;
  // a fan entity (sensors/rf-remote) is driven by radio with no reply: its state is what was last sent or heard from its remote
  const how=isPurifier(e)?airText(e)||'no reading yet':e.component==='fan'?'as last sent':switchName(e).toLowerCase();
  return `<li class="appl${e.speeds?' has-speeds':''}"><span class="ico ${on?'on':d.available===false?'off':''}">${IMG(KIND[l.kind]?.icon||'power')}</span>
    <span class="appl-name"><b>${esc(loadName(e))}</b><small>${isPurifier(e)?esc(how):`${showRoom?esc(r.name)+' · ':''}${esc(d.label)} · ${esc(how)}`}</small></span>
    ${switchBtn(e,d)}${isPurifier(e)?modeBtns(e,d):''}${speedBtns(e,d)}</li>`;
}
/* Switch buttons are found by their switch id, not by element: readings redraw the panel up to once a second, and a
   button replaced between press and release would lose the click. Bound once on the panel and the room card. */
function bindSwitches(el){
  let down=null;
  // a button's key: its entity and what it sends, as JSON (a switch's has nothing to send: it toggles)
  const keyOf=b=>{const {sw:s,speed,n,mode,option,v}=b.dataset;
    return JSON.stringify(s!==undefined?[s]:speed!==undefined?[speed,{speed:Number(n)}]:mode!==undefined?[mode,{mode:v}]:[option,{option:v}]);};
  const BTN='[data-sw],[data-speed],[data-mode],[data-option]';
  const at=ev=>{const b=ev.target.closest(BTN);return b&&!b.disabled?keyOf(b):null;}; // pointer events reach disabled buttons too
  const go=k=>flip(...JSON.parse(k));
  el.addEventListener('pointerdown',ev=>{down=ev.button===0?at(ev):null;});
  el.addEventListener('pointerup',ev=>{const k=at(ev);if(k&&k===down)go(k);down=null;});
  // keyboard (Enter, Space) clicks have no pointer
  el.addEventListener('click',ev=>{const b=ev.target.closest(BTN);if(b&&!b.disabled&&ev.detail===0)go(keyOf(b));});
}

/** st: 'on' someone there · 'clear' · 'offline' (every presence sensor offline: its last reading isn't counted)
    · 'unknown' (online, no reading yet) · 'none' (no presence sensor in the room) */
function roomState(r){
  const ds=devicesIn(r).filter(d=>occupancyOf(d.id));
  if(!ds.length)return {st:'none'};
  const up=ds.filter(d=>d.available!==false);
  if(!up.length)return {st:'offline',at:Math.max(0,...ds.map(d=>d.availableAt||0))||null};
  const on=up.filter(d=>occupancyOf(d.id).value===true);
  if(on.length)return {st:'on',dist:on.map(d=>distanceOf(d.id)?.value).find(v=>typeof v==='number')};
  if(up.some(d=>occupancyOf(d.id).value===false))return {st:'clear',at:Math.max(0,...up.map(d=>occupancyOf(d.id).at||0))||null};
  return {st:'unknown'};
}
const metres=cm=>(cm/100).toFixed(1)+' m';
const WORD={on:'Occupied',clear:'Clear',offline:'Offline',unknown:'No reading yet',none:'No sensor'};

function ago(t){
  if(!t)return null;
  const s=(Date.now()-t)/1000;
  if(s<45)return 'just now';
  if(s<3600)return `${Math.round(s/60)} min ago`;
  if(s<86400)return `${Math.round(s/3600)} h ago`;
  return new Date(t).toLocaleDateString(undefined,{day:'numeric',month:'short'});
}
const clockTime=t=>new Date(t).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'});
function formatValue(e){
  if(e.value===null||e.value===undefined)return '—';
  if(typeof e.value==='boolean'){
    const pair={occupancy:['Occupied','Clear'],presence:['Present','Clear'],motion:['Motion','Still'],door:['Open','Closed'],window:['Open','Closed'],vibration:['Shaking','Still'],siren:['Sounding','Quiet']}[e.deviceClass]||['On','Off'];
    return e.value?pair[0]:pair[1];
  }
  if(typeof e.value==='number')return `${Number.isInteger(e.value)?e.value:e.value.toFixed(1)}${e.unit?(e.unit==='%'?'%':' '+e.unit):''}`;
  return String(e.value);
}
function esc(t){return String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));}

/* ---------- icons: the cat-home PNG packs in assets/icons ---------- */
const IMG=n=>`<img src="assets/icons/${n}.png" alt="" width="24" height="24">`;
const ICON={close:IMG('close')};
const ROOM_ICON={lobby:'entrance',living:'living-room',stairs:'stairs',work:'work',dining:'dining',kitchen:'kitchen','wc-g':'toilet',master:'bed','wc-m':'toilet',
  uliving:'living-room','wc-u':'toilet',bed2:'bed',bed1:'bed',corridor:'balcony',porch:'carport',garden:'garden',yard:'garden'};
const roomIcon=r=>IMG(ROOM_ICON[r.id]||'rooms');
const openingIconName=(o,st)=>o.kind==='door'?(st==='open'||st==='shaking'?'door-open':'rooms'):(st==='open'||st==='shaking'?'window-open':'window');
const openingIcon=(o,st)=>IMG(openingIconName(o,st));
const CAT=m=>`assets/cat/${m}_256.png`;

/* ---------- view state ---------- */
let view='out',sel=null,hover=null,page='overview';
const ZOOM_OUT=2;
controls.maxDistance=Math.max(controls.maxDistance,22.4*ZOOM_OUT*1.2); // scroll can reach it too
const PRESET={
  // the whole-house view starts ZOOM_OUT times farther from the house than the sample did
  out:{pos:[4.2+(15.5-4.2)*ZOOM_OUT,1.6+(11.5-1.6)*ZOOM_OUT,3.6+(-13-3.6)*ZOOM_OUT],tgt:[4.2,1.6,3.6]},
  g:{pos:[10.5,17,16.5],tgt:[3.7,0,7]},
  u:{pos:[10.5,19.5,16.5],tgt:[3.7,2.65,7]},
};
let tween=null;
function flyTo(pos,tgt,ms=850){
  const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(reduce){camera.position.set(...pos);controls.target.set(...tgt);return;}
  tween={t0:performance.now(),ms,p0:camera.position.clone(),q0:controls.target.clone(),p1:new THREE.Vector3(...pos),q1:new THREE.Vector3(...tgt)};
}
function applyVisibility(){
  G.roof.visible=view==='out'; G.nb.visible=view==='out'; G.facade.visible=view==='out';
  G.u.visible=view!=='g'; G.proof.visible=view==='out';
  ROOMS.forEach(r=>{r.mesh.visible=r.lv===view;});
}
function markView(){document.querySelectorAll('.seg button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===view)));}
function setView(v,fly=true){
  view=v; if(sel&&sel.lv!==v)sel=null;
  markView(); applyVisibility();
  if(fly){const p=PRESET[v];flyTo(p.pos,p.tgt);}
  render();
}
function select(r){
  sel=r;
  if(r){
    if(r.lv!==view){view=r.lv;markView();applyVisibility();}
    const y=(r.y??(r.lv==='u'?UB:0))/100, c=[r.c[0]/100,y,r.c[1]/100], d=r.span/100*1.25+4.5;
    flyTo([c[0]+d*.3,y+d*1.25,c[2]+d*.45],c);
  } else {const p=PRESET[view];flyTo(p.pos,p.tgt);}
  render();
}
// occupied rooms glow cat-orange on their floor; selection and hover use the accent
const C_ACC=new THREE.Color(0x0a84ff),C_WARM=new THREE.Color(0xf39a38);
/* a ceiling lamp in every room with a light assigned to a switch (lit while it's on), or else with a presence
   sensor (lit while someone is there). Made on first use, so the light count (which recompiles materials) only
   changes when a board or an appliance appears. */
const C_BULB_ON=new THREE.Color(0xffd08a),C_BULB_OFF=new THREE.Color(0x9aa3ad);
const lamps=[];
function lampOf(r){
  if(r.lamp)return r.lamp;
  const base=r.lv==='u'?UB:0, x=r.c[0], z=r.c[1], y=base+H-30;
  const bulb=new THREE.Mesh(new THREE.SphereGeometry(9,16,12),new THREE.MeshBasicMaterial({color:C_BULB_OFF.clone()}));
  const halo=new THREE.Mesh(new THREE.SphereGeometry(22,16,12),new THREE.MeshBasicMaterial({color:0xffc27a,transparent:true,opacity:0,depthWrite:false}));
  const cord=new THREE.Mesh(new THREE.CylinderGeometry(.8,.8,22,6),new THREE.MeshBasicMaterial({color:0x6b737c}));
  bulb.position.set(x,y,z); halo.position.set(x,y,z); cord.position.set(x,y+15,z);
  (r.lv==='u'?G.u:G.g).add(bulb,halo,cord); // hidden with its floor
  // in the scene itself (metres), not a floor group: a hidden group would drop the light and recompile materials
  const light=new THREE.PointLight(0xffc27a,0,Math.max(4,r.span/100*1.4),1.6);
  light.position.set(x/100,(y-10)/100,z/100); scene.add(light);
  r.lamp={r,bulb,halo,cord,light,target:0,k:0}; lamps.push(r.lamp);
  return r.lamp;
}
const LAMP_MAX=2.4;
function moveLamp(l,x,z){
  const y=l.bulb.position.y;
  l.bulb.position.set(x,y,z); l.halo.position.set(x,y,z); l.cord.position.set(x,y+15,z); l.light.position.set(x/100,(y-10)/100,z/100);
}
/* a ceiling fan in every room with a fan assigned to a switch: spins up while it's on (faster at a higher speed, for a
   fan with speeds) and runs down when it's off.
   With reduced motion the blades stay still; the ring under the hub shows on or off either way. */
const C_FAN_ON=new THREE.Color(0xf39a38),C_FAN_OFF=new THREE.Color(0x9aa3ad);
const fans=[];
function fanOf(r){
  if(r.fan)return r.fan;
  const metal=std(0xeef0f2,{roughness:.45,metalness:.25}), wood=std(0x9b7653,{roughness:.7});
  const grp=new THREE.Group();
  const rod=new THREE.Mesh(new THREE.CylinderGeometry(1.5,1.5,26,8),metal); rod.position.y=-13;
  const hub=new THREE.Mesh(new THREE.CylinderGeometry(11,9,10,20),metal); hub.position.y=-31;
  const ring=new THREE.Mesh(new THREE.CylinderGeometry(7,7,1.5,20),new THREE.MeshBasicMaterial({color:C_FAN_OFF.clone()})); ring.position.y=-36.5;
  const rotor=new THREE.Group(); rotor.position.y=-31;
  for(let i=0;i<4;i++){
    const arm=new THREE.Group(); arm.rotation.y=i*Math.PI/2;
    const blade=new THREE.Mesh(new THREE.BoxGeometry(56,1.2,13),wood); blade.position.x=40; blade.rotation.x=.18; // a little pitch
    arm.add(blade); rotor.add(arm);
  }
  grp.add(rod,hub,ring,rotor); grp.position.set(r.c[0],(r.lv==='u'?UB:0)+H-4,r.c[1]);
  (r.lv==='u'?G.u:G.g).add(grp); // hidden with its floor
  r.fan={r,grp,rotor,ring,target:0,k:0}; fans.push(r.fan);
  return r.fan;
}
/* an air purifier on the floor of every room with one: a white tower whose ring is lit while it runs */
function purifierOf(r){
  if(r.purifier)return r.purifier;
  const grp=new THREE.Group();
  const body=new THREE.Mesh(new THREE.CylinderGeometry(16,18,56,28),std(0xf4f6f8,{roughness:.5})); body.position.y=28;
  const grille=new THREE.Mesh(new THREE.CylinderGeometry(12,12,2,24),std(0x39424e,{roughness:.8})); grille.position.y=57;
  const ring=new THREE.Mesh(new THREE.TorusGeometry(14,1.8,8,32),new THREE.MeshBasicMaterial({color:C_FAN_OFF.clone()}));
  ring.rotation.x=Math.PI/2; ring.position.y=57;
  grp.add(body,grille,ring);
  // off the middle of the room, on its long side, so it isn't under the lamp and fan
  const xs=r.p.map(q=>q[0]),zs=r.p.map(q=>q[1]),w=Math.max(...xs)-Math.min(...xs),d=Math.max(...zs)-Math.min(...zs);
  grp.position.set(r.c[0]+(w>d?w*.3:0),r.lv==='u'?UB:0,r.c[1]+(w>d?0:d*.3));
  (r.lv==='u'?G.u:G.g).add(grp); // hidden with its floor
  r.purifier={grp,ring};
  return r.purifier;
}
function stepFans(dt){
  fans.forEach(f=>{
    f.k+=(f.target-f.k)*Math.min(1,dt*1.2); if(Math.abs(f.target-f.k)<.002)f.k=f.target; // a couple of seconds to spin up or run down
    if(!noMotion.matches)f.rotor.rotation.y-=f.k*dt*2*Math.PI*1.3;
    f.ring.material.color.copy(C_FAN_OFF).lerp(C_FAN_ON,f.target>0?1:0);
  });
}
/** a room with both a lamp and a fan: one each side of the middle, along the room's long side */
function placeFixtures(r){
  if(!r.fan&&!r.lamp)return;
  let off=[0,0];
  if(r.fan&&r.lamp){
    const xs=r.p.map(q=>q[0]),zs=r.p.map(q=>q[1]),w=Math.max(...xs)-Math.min(...xs),d=Math.max(...zs)-Math.min(...zs);
    const k=Math.min(.22*Math.max(w,d),110); off=w>d?[k,0]:[0,k];
  }
  if(r.lamp)moveLamp(r.lamp,r.c[0]-off[0],r.c[1]-off[1]);
  if(r.fan)r.fan.grp.position.set(r.c[0]+off[0],r.fan.grp.position.y,r.c[1]+off[1]);
}
function stepLamps(){
  lamps.forEach(l=>{
    l.k+=(l.target-l.k)*.12; if(Math.abs(l.target-l.k)<.002)l.k=l.target;
    l.light.intensity=LAMP_MAX*l.k;
    l.bulb.material.color.copy(C_BULB_OFF).lerp(C_BULB_ON,l.k);
    l.halo.material.opacity=.35*l.k;
  });
}
function paint(){
  ROOMS.forEach(r=>{
    const on=roomState(r).st==='on';
    // the ground-floor view hides the upper floor: its lamps would light the rooms below through the missing slab
    const hidden=view==='g'&&r.lv==='u';
    const here=appliances(r), lights=here.filter(a=>loadOf(a.e).kind==='light'), fansHere=here.filter(a=>loadOf(a.e).kind==='fan');
    if(lights.length)lampOf(r).target=lights.some(isRunning)&&!hidden?1:0;
    else if(devicesIn(r).some(d=>occupancyOf(d.id)))lampOf(r).target=on&&!hidden?1:0;
    else if(r.lamp)r.lamp.target=0;
    if(fansHere.length)fanOf(r).target=Math.max(0,...fansHere.map(runLevel));
    else if(r.fan)r.fan.target=0;
    if(r.fan)r.fan.grp.visible=fansHere.length>0;
    const purifiers=here.filter(a=>loadOf(a.e).kind==='purifier');
    if(purifiers.length)purifierOf(r).ring.material.color.copy(purifiers.some(isRunning)?C_FAN_ON:C_FAN_OFF);
    if(r.purifier)r.purifier.grp.visible=purifiers.length>0;
    placeFixtures(r);
    r.mesh.material.color.copy(on?C_WARM:C_ACC);
    r.mesh.material.opacity=r===sel?(on?.5:.3):r===hover?(on?.42:.14):on?.32:0;
  });
  OPENINGS.forEach(o=>{
    const st=openingState(o).st;
    // no sensor, offline or no reading yet: drawn closed
    if(SWING[o.id])SWING[o.id].target=isAlert(st)?1:0;
    setShaking(o,st==='shaking');
    o.tint.material.opacity=isAlert(st)?.55:0;
    o.puck.material.color.setHex(isAlert(st)?0xf39a38:st==='closed'?0x0f9d6a:st==='none'?0xc5cbd3:0x93a1b8);
  });
}

/* ---------- the HUD panel ---------- */
const panel=document.getElementById('panel');
function readLine(r){
  const s=roomState(r),where=LVNAME[r.lv];
  if(s.st==='on')return `${where} · <b>Occupied</b>${typeof s.dist==='number'?` · ${metres(s.dist)}`:''}`;
  if(s.st==='clear')return `${where} · <b>Clear</b>${s.at?` · ${ago(s.at)}`:''}`;
  if(s.st==='offline')return `${where} · Offline${s.at?` · ${ago(s.at)}`:''}`;
  return `${where} · ${WORD[s.st]}`;
}
function statusHtml(ds){
  if(!ds.length)return '<span></span>';
  const up=ds.filter(d=>d.available!==false).length;
  return up===ds.length?`<span class="status up">Online</span>`:up?`<span class="status down">${up}/${ds.length} online</span>`:`<span class="status down">Offline</span>`;
}
function headHtml(title,sub){
  const now=new Date();
  return `<header class="head"><div><h1>${title}</h1><p>${sub}</p></div>
    <div class="clock"><b>${now.toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'})}</b>${now.toLocaleDateString(undefined,{weekday:'short',day:'numeric',month:'short'})}</div></header>`;
}
/** the pixel cat shows how the house is: asleep when nobody's home, curious at an open door or window */
function catMood(rooms,on,off,hot){
  if(!live.everConnected)return 'neutral';
  if(hot.some(([,s])=>s.st==='shaking'))return 'surprised';
  if(hot.length)return 'curious';
  if(rooms.length&&off.length===rooms.length)return 'crying';
  if(on.length)return 'happy';
  return rooms.length?'sleeping':'neutral';
}
function overviewHtml(){
  const rooms=sensorRooms(), states=rooms.map(roomState);
  const on=rooms.filter((r,i)=>states[i].st==='on'), off=rooms.filter((r,i)=>states[i].st==='offline');
  const ops=OPENINGS.map(o=>[o,openingState(o)]), hot=ops.filter(([,s])=>isAlert(s.st));
  let big,note,cls='';
  if(!live.everConnected){big='Connecting';note='Waiting for the box';cls='off';}
  else if(!rooms.length){big='No sensors yet';note=live.devices.size?'Place a board in a room in layout.json':'Boards appear as soon as they announce themselves';cls='off';}
  else if(on.length){big='Someone’s home';note=on.map(r=>{const d=roomState(r).dist;return `${r.name}${typeof d==='number'?`, ${metres(d)} from the sensor`:''}`;}).join(' · ');cls='on';}
  else if(off.length===rooms.length){big='Can’t tell';note='Every presence sensor is offline';cls='off';}
  else{big='Nobody home';note=off.length?`${off.map(r=>r.name).join(', ')} offline, not counted`:'Every room with a sensor is clear';}
  const devs=[...live.devices.values()];
  const times=[...rooms.flatMap(r=>devicesIn(r).map(d=>occupancyOf(d.id)?.at)),...devs.map(d=>d.availableAt)].filter(Boolean);
  const rows=rooms.map(r=>{const s=roomState(r);return `<li><button class="row ${s.st==='on'?'on':''}" data-id="${r.id}" aria-pressed="${r===sel}">
      <span class="ico ${s.st==='on'?'on':s.st==='offline'?'off':''}">${roomIcon(r)}</span>
      <span><span class="name">${esc(r.name)}</span><span class="read">${readLine(r)}</span></span>
      ${statusHtml(devicesIn(r))}</button></li>`;}).join('');
  const lost=unplaced();
  return `${headHtml('My home','Malaysia · live from your sensors')}
    <article class="panel-card">
      <div class="mood ${cls}"><img src="${CAT(catMood(rooms,on,off,hot))}" alt="" width="96" height="96">
        <div><span class="label">Right now</span><strong class="big">${big}</strong><p class="note">${esc(note)}</p></div></div>
      <div class="stats">
        <div class="stat"><span class="label">Occupied</span><strong>${rooms.length?`${on.length}/${rooms.length}`:'—'}</strong></div>
        <div class="stat"><span class="label">Online</span><strong>${devs.length?`${devs.filter(d=>d.available!==false).length}/${devs.length}`:'—'}</strong></div>
        <div class="stat"><span class="label">Changed</span><strong>${times.length?ago(Math.max(...times)).replace(' ago',''):'—'}</strong></div>
      </div>
    </article>
    ${openingsHtml(ops,hot)}
    ${appliancesHtml()}
    <h2 class="section">Rooms with sensors</h2>
    ${rooms.length?`<ul class="rows">${rows}</ul>`:`<p class="empty">${live.everConnected?'No room has a sensor yet.':'Connecting…'}</p>`}
    ${lost.length?`<p class="empty">Not placed: ${lost.map(d=>`<b>${esc(d.label)}</b>${d.room||d.opening?` (no “${esc(d.room||d.opening)}”)`:''}`).join(', ')}. Give ${lost.length===1?'it':'each'} a <code>room</code> or <code>opening</code> in <code>layout.json</code> and restart the server.</p>`:''}`;
}
function openingsHtml(states,hot){
  const fitted=states.filter(([,s])=>s.st!=='none'), off=fitted.filter(([,s])=>s.st==='offline');
  const doors=OPENINGS.filter(o=>o.kind==='door').length, wins=OPENINGS.length-doors;
  let big,note,cls='';
  if(!fitted.length){big='No sensors yet';note=`${doors} doors and ${wins} window panels are marked for one`;cls='off';}
  else if(hot.length){big=hot.length===1?`${hot[0][0].name} ${OWORD[hot[0][1].st].toLowerCase()}`:`${hot.length} open`;note=hot.length>1?'':(hot[0][1].at?`Since ${ago(hot[0][1].at)}`:'');cls='on';}
  else if(off.length===fitted.length){big='Can’t tell';note='Every door and window sensor is offline';cls='off';}
  else{big='All closed';note=off.length?`${off.length} offline, not counted`:'';}
  const rows=hot.map(([o,s])=>`<li><button class="mini" data-room="${o.room}"><span>${esc(o.name)}</span><b class="on">${OWORD[s.st]}</b></button></li>`).join('');
  return `<article class="panel-card">
    <div class="card-head ${cls}"><span class="ico ${cls}">${IMG('security')}</span>
      <div><span class="label">Doors and windows</span><strong class="big">${esc(big)}</strong>${note?`<p class="note">${esc(note)}</p>`:''}</div></div>
    ${rows&&hot.length>1?`<ul class="minis">${rows}</ul>`:''}
    <div class="stats">
      <div class="stat"><span class="label">Open</span><strong>${fitted.length?hot.length:'—'}</strong></div>
      <div class="stat"><span class="label">Fitted</span><strong>${fitted.length}/${OPENINGS.length}</strong></div>
      <div class="stat"><span class="label">Offline</span><strong>${fitted.length?off.length:'—'}</strong></div>
    </div></article>`;
}
function appliancesHtml(){
  const list=appliances(null);
  const spare=[...live.devices.values()].filter(d=>ROOM_BY_ID[d.room]).flatMap(d=>switchesOf(d.id).filter(e=>!loadOf(e)));
  if(!list.length&&!spare.length)return '';
  const on=list.filter(isRunning);
  return `<article class="panel-card">
    <div class="card-head ${on.length?'on':''}"><span class="ico ${on.length?'on':''}">${IMG('lighting')}</span>
      <div><span class="label">Lights, fans and air</span><strong class="big">${list.length?(on.length?`${on.length} on`:'All off'):'None assigned'}</strong>
      ${list.length?'':`<p class="note">Give each switch an appliance on the Devices tab.</p>`}</div></div>
    ${list.length?`<ul class="appls">${list.map(a=>applianceRow(a,true)).join('')}</ul>`:''}
    ${sw.error?`<p class="note err-note" role="alert">${esc(sw.error)}</p>`:''}</article>`;
}
/* ---------- temperature & humidity history (recorded every minute by the server, climate.ts) ----------
   Two small charts per sensor, one per measure (different units, so never one shared axis). */
const CLIM_RANGES={24:'24 h',168:'7 days',720:'30 days'};
const clim={hours:24,data:new Map(),rain:null,loading:false};
try{const h=Number(localStorage.getItem('climate-hours'));if(CLIM_RANGES[h])clim.hours=h;}catch{}
/** the rain sensors' raining-or-not flags (Zigbee2MQTT's `rain` binary sensor), live */
const rainEntities=()=>[...live.entities.values()].filter(e=>e.component==='binary_sensor'&&!e.diagnostic&&(e.id.endsWith('/rain')||/^rain$/i.test(e.name||'')));
/** the device classes the Climate tab charts (recorded by climate.ts) */
const CLIM_CLASSES=new Set(['temperature','humidity','carbon_dioxide','illuminance','pm25']);
/** a UPS (the NUT bridge, ~/homesvc/nut): told apart by its input_voltage sensor; climate.ts records its voltage, power, battery and outages */
const isUpsEntity=e=>e.id.slice(e.id.lastIndexOf('/')+1)==='input_voltage';
/** devices with a (non-diagnostic) temperature, humidity, CO2 or light sensor, and UPSes, live */
function climateDevices(){
  const ids=new Set([...live.entities.values()].filter(e=>(!e.diagnostic&&CLIM_CLASSES.has(e.deviceClass))||isUpsEntity(e)).map(e=>e.device));
  return [...ids].map(id=>live.devices.get(id)).filter(Boolean);
}
async function loadClimate(){
  if(clim.loading)return; clim.loading=true;
  try{
    const ids=climateDevices().map(d=>d.id),hours=clim.hours;
    const rain=rainEntities().length?fetch(`api/rain?hours=${hours}`).then(r=>r.ok?r.json():null).then(j=>{if(j)clim.rain={hours,bucket:j.bucket,items:j.items};}).catch(()=>{}):null;
    await Promise.all([rain,...ids.map(async id=>{
      const r=await fetch(`api/climate/${encodeURIComponent(id)}?hours=${clim.hours}`);
      // a failed load keeps what was shown (or nothing), and is retried on the next minute's refresh
      clim.data.set(id,{hours:clim.hours,items:r.ok?(await r.json()).items:clim.data.get(id)?.items||[]});
    })]);
  }catch{} finally{clim.loading=false;}
  if(page==='climate')renderPanel();
}
setInterval(()=>{if(page==='climate'&&!document.hidden)loadClimate();},60_000);
const CW=340,CH=118,CL=34,CR=8,CT=8,CB=20; // chart box and its margins (viewBox units)
function climTicks(lo,hi){
  // the smallest of .5, 1, 2, 5, 10, 20, 50, 100 … giving at most 4 steps (CO2 and light span hundreds or thousands)
  const span=hi-lo||1, steps=[.5];
  for(let m=1;m<=1e6;m*=10)steps.push(m,2*m,5*m);
  const step=steps.find(s=>span/s<=4);
  const a=Math.floor(lo/step)*step,b=Math.ceil(hi/step)*step,t=[];
  for(let v=a;v<=b+1e-9;v+=step)t.push(+v.toFixed(2));
  return t;
}
/** spans of time it rained, merged from the rain buckets: [[start,end],...] */
function rainSpans(from,to){
  const r=clim.rain; if(!r||r.hours!==clim.hours)return [];
  const out=[];
  for(const b of r.items){
    if(!(b.rain>0))continue;
    const s=Math.max(b.at,from),e=Math.min(b.at+r.bucket,to); if(e<=s)continue;
    const last=out.at(-1); if(last&&s<=last[1])last[1]=Math.max(last[1],e); else out.push([s,e]);
  }
  return out;
}
/** spans of time a UPS was on battery, from its recorded buckets (on_battery is 1 if it was at any point in one) */
function outageSpans(items,from,to){
  const bucket=Math.max(60_000,Math.round(clim.hours*3_600_000/720/60_000)*60_000),out=[];
  for(const r of items){
    if(!(r.on_battery>0))continue;
    const s=Math.max(r.at,from),e=Math.min(r.at+bucket,to); if(e<=s)continue;
    const last=out.at(-1); if(last&&s<=last[1])last[1]=Math.max(last[1],e); else out.push([s,e]);
  }
  return out;
}
const rainAt=t=>{const r=clim.rain;if(!r||r.hours!==clim.hours)return null;const b=r.items.find(i=>t>=i.at&&t<i.at+r.bucket);return b?b.rain>0:null;};
/** the printer's power chart: a colour per status (what printer.ts records with each reading) */
const PRT_COLOR={Heating:'var(--warm)',Printing:'var(--accent)',Paused:'var(--co2)',Finished:'var(--ok)',Idle:'var(--off)',Cancelled:'var(--pm25)',Error:'var(--power)','Klipper not ready':'var(--light)',Offline:'var(--ink)'};
/** spans of time the printer was in each status: [[start,end,status],...] */
function statusSpans(items,from,to){
  const bucket=Math.max(60_000,Math.round(clim.hours*3_600_000/720/60_000)*60_000),out=[];
  for(const r of items){
    if(!r.status)continue;
    const s=Math.max(r.at,from),e=Math.min(r.at+bucket,to); if(e<=s)continue;
    const last=out.at(-1); if(last&&s<=last[1]&&last[2]===r.status)last[1]=e; else out.push([s,e,r.status]);
  }
  return out;
}
/** one chart; `outage` (a UPS's charts) shades its power cuts instead of the rain; readings with a `status` (the printer's) are shaded by it */
function climChart(id,key,label,unit,color,items,from,to,outage=false){
  const pts=items.filter(r=>typeof r[key]==='number');
  const head=`<div class="clim-head"><span class="label">${label}</span>`;
  if(!pts.length)return `<div class="clim">${head}</div><p class="note">No readings yet. One is saved each minute.</p></div>`;
  const vals=pts.map(r=>r[key]),lo=Math.min(...vals),hi=Math.max(...vals),pad=Math.max(.5,(hi-lo)*.1);
  const ticks=climTicks(lo>=0?Math.max(0,lo-pad):lo-pad,hi+pad),y0=ticks[0],y1=ticks.at(-1); // no axis below 0 for readings that can't be (light at night)
  const X=t=>CL+(t-from)/(to-from)*(CW-CL-CR), Y=v=>CT+(1-(v-y0)/(y1-y0))*(CH-CT-CB);
  // break the line where readings are missing for more than 3 buckets (sensor offline, server down)
  const gap=(to-from)/720*3+60_000*2;
  let d='',prev=null;
  for(const r of pts){d+=`${prev&&r.at-prev.at<=gap?'L':'M'}${X(r.at).toFixed(1)},${Y(r[key]).toFixed(1)}`;prev=r;}
  const fmtT=t=>{const dt=new Date(t);return clim.hours<=24?dt.toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'}):dt.toLocaleDateString(undefined,{day:'numeric',month:'short'});};
  const xs=[from,(from+to)/2,to];
  const last=pts.at(-1);
  const rain=outage?outageSpans(items,from,to):rainSpans(from,to);
  const rainBands=rain.map(([s,e])=>{const x1=X(s),w=Math.max(1.5,X(e)-x1);return `<rect class="${outage?'clim-outage':'clim-rain'}" x="${x1.toFixed(1)}" y="${CT}" width="${w.toFixed(1)}" height="${CH-CT-CB}"/>`;}).join('');
  const rainKey=rain.length?(outage?`<span class="clim-rain-key clim-outage-key"><i></i>Power cut</span>`:`<span class="clim-rain-key"><i></i>Rain</span>`):'';
  return `<div class="clim">${head}${rainKey}<span class="clim-range mono">${fmt1(lo)}–${fmt1(hi)} ${unit}</span></div>
    <div class="clim-plot" data-clim="${esc(id)}" data-key="${key}" data-unit="${esc(unit)}" data-from="${from}" data-to="${to}" data-y0="${y0}" data-y1="${y1}"${outage?' data-outage="1"':''}>
    <svg viewBox="0 0 ${CW} ${CH}" role="img" aria-label="${esc(label)} over the last ${CLIM_RANGES[clim.hours]}: from ${fmt1(lo)} to ${fmt1(hi)} ${esc(unit)}, now ${fmt1(last[key])} ${esc(unit)}${rain.length?(outage?`; ${rain.length} power cut${rain.length>1?'s':''}`:`; rained in ${rain.length} spell${rain.length>1?'s':''}`):''}">
      ${statusSpans(items,from,to).map(([s,e,st])=>`<rect x="${X(s).toFixed(1)}" y="${CT}" width="${(X(e)-X(s)).toFixed(1)}" height="${CH-CT-CB}" style="fill:${PRT_COLOR[st]||'var(--off)'};stroke:none" opacity=".2"/>`).join('')}
      ${rainBands}
      ${ticks.map(v=>`<line class="clim-grid" x1="${CL}" x2="${CW-CR}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="clim-ax" x="${CL-6}" y="${(Y(v)+3.5).toFixed(1)}" text-anchor="end">${fmtAx(v)}</text>`).join('')}
      ${xs.map((t,i)=>`<text class="clim-ax" x="${X(t).toFixed(1)}" y="${CH-4}" text-anchor="${['start','middle','end'][i]}">${fmtT(t)}</text>`).join('')}
      <path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${X(last.at).toFixed(1)}" cy="${Y(last[key]).toFixed(1)}" r="4" fill="${color}" stroke="#fff" stroke-width="2"/>
      <g class="clim-hover" hidden><line y1="${CT}" y2="${CH-CB}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="2 3"/><circle r="4" fill="${color}" stroke="#fff" stroke-width="2"/></g>
    </svg><div class="clim-tip mono" hidden></div></div></div>`;
}
/** several lines on one axis, e.g. the solar strings: series [{key,name,color,detail(r)}]. Its hover shows every line. */
const MULTI=new Map();
function multiChart(id,label,unit,series,items,from,to){
  const mid=`${id}:${label}`; MULTI.set(mid,series);
  const valsOf=x=>items.map(r=>r[x.key]).filter(v=>typeof v==='number');
  const rng=x=>{const v=valsOf(x);return v.length?[Math.min(...v),Math.max(...v)]:null;};
  const legend=`<span class="clim-legend">${series.map(x=>{const r=x.own&&rng(x);
    return `<span><i style="background:${x.color}"></i>${esc(x.name)}${r?` <span class="mono">${fmt1(r[0])}–${fmt1(r[1])} ${esc(x.own)}</span>`:''}</span>`;}).join('')}</span>`;
  const head=`<div class="clim-head"><span class="label">${label}</span>${legend}`;
  const axis=series.filter(x=>!x.own),vals=axis.flatMap(valsOf);
  if(!vals.length)return `<div class="clim">${head}</div><p class="note">No readings yet. One is saved each minute.</p></div>`;
  const lo=Math.min(...vals),hi=Math.max(...vals),pad=Math.max(.5,(hi-lo)*.1);
  const ticks=climTicks(lo>=0?Math.max(0,lo-pad):lo-pad,hi+pad);
  // each series' [y0,y1]: the axis for the plain ones, its own padded range for an `own` one
  series.forEach(x=>{const r=x.own&&rng(x);x.y=r?[r[0]-Math.max(.5,(r[1]-r[0])*.1),r[1]+Math.max(.5,(r[1]-r[0])*.1)]:[ticks[0],ticks.at(-1)];});
  const X=t=>CL+(t-from)/(to-from)*(CW-CL-CR), Ys=(x,v)=>CT+(1-(v-x.y[0])/(x.y[1]-x.y[0]))*(CH-CT-CB), Y=v=>Ys(axis[0],v);
  const gap=(to-from)/720*3+60_000*2;
  const fmtT=t=>{const dt=new Date(t);return clim.hours<=24?dt.toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'}):dt.toLocaleDateString(undefined,{day:'numeric',month:'short'});};
  const lines=series.map(x=>{
    const pts=items.filter(r=>typeof r[x.key]==='number'); if(!pts.length)return '';
    let d='',prev=null; for(const r of pts){d+=`${prev&&r.at-prev.at<=gap?'L':'M'}${X(r.at).toFixed(1)},${Ys(x,r[x.key]).toFixed(1)}`;prev=r;}
    const last=pts.at(-1);
    return `<path d="${d}" fill="none" stroke="${x.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${X(last.at).toFixed(1)}" cy="${Ys(x,last[x.key]).toFixed(1)}" r="4" fill="${x.color}" stroke="#fff" stroke-width="2"/>`;}).join('');
  const now=series.map(x=>{const l=items.filter(r=>typeof r[x.key]==='number').at(-1);return l?`${x.name} ${fmt1(l[x.key])} ${x.own||unit}`:null;}).filter(Boolean).join(', ');
  return `<div class="clim">${head}</div>
    <div class="clim-plot" data-clim="${esc(id)}" data-multi="${esc(mid)}" data-unit="${esc(unit)}" data-from="${from}" data-to="${to}">
    <svg viewBox="0 0 ${CW} ${CH}" role="img" aria-label="${esc(label)} over the last ${CLIM_RANGES[clim.hours]}: now ${esc(now)}">
      ${ticks.map(v=>`<line class="clim-grid" x1="${CL}" x2="${CW-CR}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="clim-ax" x="${CL-6}" y="${(Y(v)+3.5).toFixed(1)}" text-anchor="end">${fmtAx(v)}</text>`).join('')}
      ${[from,(from+to)/2,to].map((t,i)=>`<text class="clim-ax" x="${X(t).toFixed(1)}" y="${CH-4}" text-anchor="${['start','middle','end'][i]}">${fmtT(t)}</text>`).join('')}
      ${lines}
      <g class="clim-hover" hidden><line y1="${CT}" y2="${CH-CB}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="2 3"/>${series.map(x=>`<circle r="4" fill="${x.color}" stroke="#fff" stroke-width="2"/>`).join('')}</g>
    </svg><div class="clim-tip mono" hidden></div></div></div>`;
}
/** one decimal for temperature and humidity; whole numbers from 100 up (CO2 ppm, lux) */
const fmt1=v=>Math.abs(v)>=100?String(Math.round(v)):(Math.round(v*10)/10).toFixed(1);
/** axis labels: like fmt1, but 0 plain (next to 500, 1000) and 10000 and up as 10k so they fit the margin */
const fmtAx=v=>v===0?'0':Math.abs(v)>=10000?`${+(v/1000).toFixed(1)}k`:fmt1(v);
/** the Climate tab: one card per sensor, under one time-range switch */
function climateHtml(){
  const ds=climateDevices();
  const head=headHtml('Climate','Temperature, humidity, CO₂, light, PM2.5, rain and the UPS');
  if(!ds.length)return `${head}<p class="empty">${live.everConnected?'No temperature, humidity, CO₂, light or PM2.5 sensor yet. Pair one in Zigbee2MQTT and it shows up here.':'Connecting…'}</p>`;
  if(!clim.loading&&ds.some(d=>clim.data.get(d.id)?.hours!==clim.hours))setTimeout(loadClimate);
  const to=Date.now(),from=to-clim.hours*3_600_000;
  return `${head}
    <div class="tabs clim-tabs" role="group" aria-label="Time range">${Object.entries(CLIM_RANGES).map(([k,n])=>`<button data-crange="${k}" aria-pressed="${Number(k)===clim.hours}">${n}</button>`).join('')}</div>
    ${ds.map(d=>{
    const es=entitiesOf(d.id),of=c=>es.find(e=>e.deviceClass===c&&!e.diagnostic);
    const t=of('temperature'),h=of('humidity'),co2=of('carbon_dioxide'),lux=of('illuminance'),pm=of('pm25');
    const items=clim.data.get(d.id)?.hours===clim.hours?clim.data.get(d.id).items:[];
    const room=ROOM_BY_ID[d.room]?.name;
    if(es.some(isUpsEntity)){
      const obj=o=>es.find(e=>e.id.slice(e.id.lastIndexOf('/')+1)===o)?.value;
      const v=obj('input_voltage'),w=obj('power'),b=obj('battery'),st=obj('status');
      const now=[typeof st==='string'?st:null,typeof v==='number'?`${Math.round(v)} V`:null,typeof w==='number'?`${Math.round(w)} W`:null,typeof b==='number'?`${Math.round(b)}%`:null].filter(Boolean).join(' · ')||'—';
      return `<article class="panel-card">
      <div class="card-head"><div><span class="label">${esc(d.label)}</span><strong class="big">${esc(now)}</strong>
        ${d.available===false?'<p class="note">UPS offline: nothing is recorded until it\'s back.</p>':''}</div></div>
      ${climChart(d.id,'voltage','Mains voltage','V','var(--volt)',items,from,to,true)}
      ${climChart(d.id,'power','Power drawn','W','var(--power)',items,from,to,true)}
      ${climChart(d.id,'battery','Battery','%','var(--ok)',items,from,to,true)}
    </article>`;
    }
    const rainNow=rainEntities().filter(e=>live.devices.get(e.device)?.available!==false&&typeof e.value==='boolean');
    const wet=rainNow.length?(rainNow.some(e=>e.value)?'Raining':'Dry'):null;
    const now=[typeof t?.value==='number'?`${fmt1(t.value)} °C`:null,typeof h?.value==='number'?`${Math.round(h.value)}% RH`:null,typeof co2?.value==='number'?`${Math.round(co2.value)} ppm`:null,typeof pm?.value==='number'?`PM2.5 ${Math.round(pm.value)} µg/m³`:null,wet].filter(Boolean).join(' · ')||'—';
    return `<article class="panel-card">
      <div class="card-head"><div><span class="label">${esc(room?`${room} climate`:d.label)}</span><strong class="big">${now}</strong>
        ${d.available===false?'<p class="note">Sensor offline: nothing is recorded until it\'s back.</p>':''}</div></div>
      ${t?climChart(d.id,'temperature','Temperature','°C','var(--warm)',items,from,to):''}
      ${h?climChart(d.id,'humidity','Humidity','%','var(--accent)',items,from,to):''}
      ${co2?climChart(d.id,'co2','CO₂','ppm','var(--co2)',items,from,to):''}
      ${lux?climChart(d.id,'illuminance','Light','lx','var(--light)',items,from,to):''}
      ${pm?climChart(d.id,'pm25','PM2.5','µg/m³','var(--pm25)',items,from,to):''}
    </article>`;}).join('')}`;
}
/* ---------- solar: the Huawei inverter (read by the server every 30 s, solar.ts) ----------
   Uses the Climate tab's time range and chart; its history is kept under SOLAR_ID in clim.data so the hover works. */
const SOLAR_ID='__solar';
const sol={now:null,days:null,loading:false};
async function loadSolar(){
  if(sol.loading)return; sol.loading=true;
  const hours=clim.hours;
  try{
    const [now,hist,days]=await Promise.all([
      fetch('api/solar').then(r=>r.ok?r.json():null),
      fetch(`api/solar/history?hours=${hours}`).then(r=>r.ok?r.json():null),
      fetch('api/solar/days?days=30').then(r=>r.ok?r.json():null)]);
    if(now)sol.now=now;
    if(hist)clim.data.set(SOLAR_ID,{hours,items:hist.items.map(r=>{
      const o={...r};(r.strings||[]).forEach((x,i)=>{o[`pv${i+1}`]=x.power;o[`pv${i+1}V`]=x.voltage;o[`pv${i+1}A`]=x.current;});return o;})});
    if(days)sol.days=days.items;
  }catch{} finally{sol.loading=false;}
  if(page==='solar')renderPanel();
}
setInterval(()=>{if(page==='solar'&&!document.hidden)loadSolar();},30_000);
/** W as "850 W" or "3.42 kW"; kWh as "28.9 kWh" or "16.3 MWh" */
const fmtW=w=>typeof w!=='number'?'—':Math.abs(w)>=1000?`${(w/1000).toFixed(2)} kW`:`${Math.round(w)} W`;
const fmtKwh=k=>typeof k!=='number'?'—':k>=1000?`${(k/1000).toFixed(1)} MWh`:`${k.toFixed(1)} kWh`;
/** the last 30 days' yield as bars; a day with no record is an empty slot */
function solarDaysChart(items){
  const byDay=new Map((items||[]).map(r=>[r.day,r.yield])),days=[];
  const key=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  for(let i=29;i>=0;i--){const d=new Date();d.setHours(12,0,0,0);d.setDate(d.getDate()-i);days.push({d,v:byDay.get(key(d))});}
  const vals=days.map(x=>x.v).filter(v=>typeof v==='number');
  const head=`<div class="clim-head"><span class="label">Energy per day</span>`;
  if(!vals.length)return `<div class="clim">${head}</div><p class="note">No days yet. Each day's total is saved while the panels produce.</p></div>`;
  const ticks=climTicks(0,Math.max(...vals)*1.05),y1=ticks.at(-1);
  const plotW=CW-CL-CR,slot=plotW/days.length,Y=v=>CT+(1-v/y1)*(CH-CT-CB);
  const lbl=d=>d.toLocaleDateString(undefined,{day:'numeric',month:'short'});
  const avg=vals.reduce((a,b)=>a+b,0)/vals.length;
  return `<div class="clim">${head}<span class="clim-range mono">avg ${avg.toFixed(1)} kWh/day</span></div>
    <div class="sol-plot"><svg viewBox="0 0 ${CW} ${CH}" role="img" aria-label="Solar energy per day over the last 30 days: average ${avg.toFixed(1)} kWh, best ${Math.max(...vals).toFixed(1)} kWh">
      ${ticks.map(v=>`<line class="clim-grid" x1="${CL}" x2="${CW-CR}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="clim-ax" x="${CL-6}" y="${(Y(v)+3.5).toFixed(1)}" text-anchor="end">${fmtAx(v)}</text>`).join('')}
      ${days.map((x,i)=>typeof x.v!=='number'?'':`<rect class="sol-bar${i===days.length-1?' today':''}" x="${(CL+i*slot+slot*.15).toFixed(1)}" y="${Y(x.v).toFixed(1)}" width="${(slot*.7).toFixed(1)}" height="${(CH-CB-Y(x.v)).toFixed(1)}" rx="1.5"><title>${lbl(x.d)}: ${x.v.toFixed(2)} kWh${i===days.length-1?' (so far)':''}</title></rect>`).join('')}
      ${[0,14,29].map((i,k)=>`<text class="clim-ax" x="${(CL+i*slot+slot/2).toFixed(1)}" y="${CH-4}" text-anchor="${['start','middle','end'][k]}">${lbl(days[i].d)}</text>`).join('')}
    </svg></div></div>`;
}
/** the Solar tab: what the inverter does now, today's power curve and the last 30 days */
function solarHtml(){
  const s=sol.now;
  const head=headHtml('Solar',s?.model?`Huawei ${esc(s.model)}: what the panels make`:'What the panels make');
  if(!s)return `${head}<p class="empty">Loading…</p>`;
  if(!s.configured)return `${head}<p class="empty">No inverter set up. Set SOLAR_HOST (and SOLAR_PORT, SOLAR_UNIT) in neko-home's .env and restart it.</p>`;
  if(!clim.data.get(SOLAR_ID)||clim.data.get(SOLAR_ID).hours!==clim.hours)setTimeout(loadSolar);
  const items=clim.data.get(SOLAR_ID)?.hours===clim.hours?clim.data.get(SOLAR_ID).items:[];
  const to=Date.now(),from=to-clim.hours*3_600_000;
  const strings=(s.strings||[]).map((p,i)=>`<div class="stat"><span class="label">PV${i+1}</span><strong>${typeof p.voltage==='number'?`${Math.round(p.voltage)} V`:'—'}</strong><span class="note mono">${typeof p.current==='number'?`${p.current.toFixed(2)} A`:''}${typeof p.current==='number'&&typeof p.voltage==='number'?` · ${fmtW(p.voltage*p.current)}`:''}</span></div>`).join('');
  return `${head}
    <article class="panel-card${s.producing?' on':' off'}">
      <div class="card-head"><div><span class="label">${esc(s.statusText||'Inverter')}</span><strong class="big">${s.available?fmtW(s.power):'Offline'}</strong>
        ${!s.available?`<p class="note">The inverter isn't answering${s.error?` (${esc(s.error)})`:''}. Nothing is recorded until it's back.</p>`:''}</div></div>
      <div class="stats">
        <div class="stat"><span class="label">Today</span><strong>${fmtKwh(s.dailyYield)}</strong></div>
        <div class="stat"><span class="label">Total</span><strong>${fmtKwh(s.totalYield)}</strong></div>
        <div class="stat"><span class="label">Panels</span><strong>${fmtW(s.inputPower)}</strong>${s.producing&&typeof s.efficiency==='number'?`<span class="note mono">${s.efficiency.toFixed(1)}% to AC</span>`:''}</div>
      </div>
      ${strings?`<div class="stats">${strings}<div class="stat"><span class="label">Inside</span><strong>${typeof s.temperature==='number'&&s.producing?`${fmt1(s.temperature)} °C`:'—'}</strong></div></div>`:''}
    </article>
    <div class="tabs clim-tabs" role="group" aria-label="Time range">${Object.entries(CLIM_RANGES).map(([k,n])=>`<button data-crange="${k}" aria-pressed="${Number(k)===clim.hours}">${n}</button>`).join('')}</div>
    <article class="panel-card">
      ${multiChart(SOLAR_ID,'Output','W',[
        {key:'power',name:'AC output',color:'var(--solar)'},
        {key:'efficiency',name:'Efficiency',color:'var(--pv1)',own:'%'},
        {key:'temperature',name:'Inside',color:'var(--sol-temp)',own:'°C'}],items,from,to)}
      <p class="note">The axis is AC output in W, what the inverter sends to the house and grid. Efficiency (AC output ÷ panel power, while the panels give at least 100 W) and the temperature inside (while it produces) are each stretched to the chart's height: their ranges are in the legend, their values in the hover.</p>
    </article>
    <article class="panel-card">
      ${multiChart(SOLAR_ID,'Strings','W',(s.strings||[]).map((_,i)=>({key:`pv${i+1}`,name:`PV${i+1}`,color:`var(--pv${i+1},var(--muted))`,
        detail:r=>typeof r[`pv${i+1}V`]==='number'?` ${Math.round(r[`pv${i+1}V`])} V ${r[`pv${i+1}A`].toFixed(2)} A`:''})),items,from,to)}
      <p class="note">Each string's power is its voltage × current; together they make the panel power.</p>
    </article>
    <article class="panel-card">
      ${solarDaysChart(sol.days)}
      <p class="note">Production only: without a power meter the inverter can't tell what the house uses or what goes to the grid.</p>
    </article>`;
}
/* ---------- the 3D printer (read by the server every 10 s, printer.ts) ---------- */
const prt={now:null,error:false,loading:false,shot:0,power:null,seq:0,plugErr:null};
const PRT_ID='__printer'; // its power history in clim.data, so the charts' hover works
async function loadPrinter(){
  if(prt.loading)return; prt.loading=true;
  try{const r=await fetch('api/printer');if(!r.ok)throw 0;prt.now=await r.json();prt.error=false;prt.shot=Date.now();}
  catch{prt.error=true;} finally{prt.loading=false;}
  if(page==='printer')renderPanel();
}
setInterval(()=>{if(page==='printer'&&!document.hidden)loadPrinter();},10_000);
/** the plugs, the chosen one and its power history, on the Climate tab's time range. Only the latest request counts: an older one may still have the previous plug or range */
async function loadPrinterPower(){
  const n=++prt.seq,hours=clim.hours;
  try{
    const r=await fetch(`api/printer/power?hours=${hours}`); if(!r.ok||n!==prt.seq)return;
    const j=await r.json(); if(n!==prt.seq)return;
    prt.power=j; clim.data.set(PRT_ID,{hours,items:j.items});
  }catch{return;}
  if(page==='printer')renderPanel();
}
setInterval(()=>{if(page==='printer'&&!document.hidden)loadPrinterPower();},30_000);
async function choosePlug(sel){
  const plug=sel.value||null; prt.plugErr=null; prt.seq++; // drop a load that's under way
  try{
    const r=await fetch('api/printer/plug',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({plug})});
    if(!r.ok)throw 0;
  }catch{prt.plugErr="Couldn't save the plug. Try again."; sel.value=prt.power?.plug||'';}
  renderPanel(); loadPrinterPower();
}
panel.addEventListener('change',ev=>{if(ev.target.id==='prt-plug')choosePlug(ev.target);});
/** what each status drew on average over the chart's period: also the key to its colours */
function printerStatusHtml(list){
  if(!list?.length)return '';
  return `<table class="prt-st"><thead><tr><th>Status</th><th>Average</th><th>Time</th></tr></thead><tbody>${list.map(r=>
    `<tr><td><i style="background:${PRT_COLOR[r.status]||'var(--off)'}"></i>${esc(r.status)}</td><td class="mono">${fmtW(r.power)}</td><td class="mono">${fmtDur(r.minutes*60)}</td></tr>`).join('')}</tbody></table>`;
}
/** kWh per hour or day as bars, under the power line; an hour or day with nothing recorded is an empty slot */
function printerEnergyHtml(en){
  if(!en)return '';
  const vals=en.items.map(x=>x.kwh).filter(v=>typeof v==='number');
  const kwh=v=>`${v.toFixed(2)} kWh`;
  const head=`<div class="clim-head"><span class="label">Energy per ${en.by}</span><span class="clim-range mono">total ${kwh(en.total)}</span></div>`;
  if(!vals.length)return `<div class="clim">${head}<p class="note">No readings yet. One is saved each minute.</p></div>`;
  const max=Math.max(...vals),wh=max<1,k=wh?1000:1,unit=wh?'Wh':'kWh'; // small bars in Wh, so the axis has steps
  const ticks=climTicks(0,Math.max(max*k*1.05,1)),y1=ticks.at(-1),slot=(CW-CL-CR)/en.items.length,Y=v=>CT+(1-v/y1)*(CH-CT-CB);
  const lbl=t=>{const d=new Date(t);return en.by==='hour'?d.toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'}):d.toLocaleDateString(undefined,{day:'numeric',month:'short'});};
  const last=en.items.length-1;
  return `<div class="clim">${head}
    <div class="sol-plot"><svg viewBox="0 0 ${CW} ${CH}" role="img" aria-label="Energy per ${en.by} in ${unit}: total ${kwh(en.total)}">
      ${ticks.map(v=>`<line class="clim-grid" x1="${CL}" x2="${CW-CR}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="clim-ax" x="${CL-6}" y="${(Y(v)+3.5).toFixed(1)}" text-anchor="end">${fmtAx(v)}</text>`).join('')}
      ${en.items.map((x,i)=>typeof x.kwh!=='number'?'':`<rect class="sol-bar prt-ebar${i===last?' today':''}" x="${(CL+i*slot+slot*.15).toFixed(1)}" y="${Y(x.kwh*k).toFixed(1)}" width="${(slot*.7).toFixed(1)}" height="${(CH-CB-Y(x.kwh*k)).toFixed(1)}" rx="1.5"><title>${lbl(x.at)}: ${wh?`${Math.round(x.kwh*1000)} Wh`:kwh(x.kwh)}${i===last?' (so far)':''}</title></rect>`).join('')}
      ${[0,Math.floor(last/2),last].map((i,j)=>`<text class="clim-ax" x="${(CL+i*slot+slot/2).toFixed(1)}" y="${CH-4}" text-anchor="${['start','middle','end'][j]}">${lbl(en.items[i].at)}</text>`).join('')}
    </svg></div>
    <p class="note">Bars are in ${unit}.${en.print?` This print: ${kwh(en.print.kwh)}${en.print.partial?', since recording started partway through':' so far'}.`:''}</p></div>`;
}
/** the power card: which plug the printer is on, and what it drew */
function printerPowerHtml(){
  const w=prt.power; if(!w)return '';
  const cur=w.plugs.find(x=>x.id===w.plug),opt=(v,t)=>`<option value="${esc(v)}"${v===(w.plug||'')?' selected':''}>${esc(t)}</option>`;
  const live_=live.entities.get(w.plug)?.value,now=typeof live_==='number'?live_:cur?.power;
  const to=Date.now(),from=to-clim.hours*3_600_000,d=clim.data.get(PRT_ID),items=d?.hours===clim.hours?d.items:[];
  return `<article class="panel-card">
      <div class="card-head"><div><span class="label">Power</span><strong class="big">${!w.plug?'No plug chosen':cur&&!cur.available?'Plug offline':typeof now==='number'?fmtW(now):'—'}</strong></div></div>
      <label class="prt-plug"><span class="label">Smart plug the printer is on</span>
        <select class="field" id="prt-plug">${opt('','None')}${w.plugs.map(x=>opt(x.id,x.label)).join('')}${w.plug&&!cur?opt(w.plug,`${w.plug} (not found)`):''}</select></label>
      ${prt.plugErr?`<p class="note err-note" role="alert">${esc(prt.plugErr)}</p>`:''}
      ${w.plug?`<div class="tabs clim-tabs" role="group" aria-label="Time range">${Object.entries(CLIM_RANGES).map(([k,n])=>`<button data-crange="${k}" aria-pressed="${Number(k)===clim.hours}">${n}</button>`).join('')}</div>
      ${climChart(PRT_ID,'power','Power drawn','W','var(--power)',items,from,to,true)}
      ${printerStatusHtml(w.byStatus)}
      ${printerEnergyHtml(w.energy)}`
      :`<p class="note">${w.plugs.length?'Choose a plug to record its power every minute.':'No smart plug with a power reading found.'}</p>`}
    </article>`;
}
/** seconds as "19 h 32 min" or "8 min" */
const fmtDur=s=>{if(typeof s!=='number')return '—';const m=Math.round(s/60);return m>=60?`${Math.floor(m/60)} h ${m%60} min`:`${m} min`;};
/** the Printer tab: the print, temperatures and the webcam */
function printerHtml(){
  const p=prt.now, head=headHtml('3D printer','Ender 3: the print, temperatures and webcam');
  if(prt.error&&!p)return `${head}<p class="empty">Couldn't load the printer from neko-home. Trying again every 10 s.</p>`;
  if(!p)return `${head}<p class="empty">Loading…</p>`;
  if(!p.configured)return `${head}<p class="empty">No printer set up. Set PRINTER_URL in neko-home's .env and restart it.</p>`;
  const busy=p.state==='printing'||p.state==='paused';
  const end=busy&&typeof p.remaining==='number'?new Date(p.at+p.remaining*1000):null;
  const temp=(name,t)=>`<div class="stat"><span class="label">${name}</span><strong>${typeof t.temperature==='number'?`${Math.round(t.temperature)} °C`:'—'}</strong><span class="note mono">${t.target?`of ${t.target}°`:'heater off'}</span></div>`;
  const used=typeof p.filamentUsed==='number'?`${p.filamentUsed.toFixed(1)}${p.filamentTotal?` of ${p.filamentTotal.toFixed(1)}`:''} m`:'';
  const link=`<a class="btn prt-open" href="${esc(p.url)}" target="_blank" rel="noopener">Open Mainsail</a>`;
  if(!p.available)return `${head}
    <article class="panel-card off"><div class="card-head"><div><span class="label">Printer</span><strong class="big">Offline</strong>
      <p class="note">${p.error?`The printer isn't answering (${esc(p.error)}).`:'Waiting for the printer to answer.'}</p></div></div></article>${printerPowerHtml()}${link}`;
  return `${head}
    <article class="panel-card${busy?' on':' off'}">
      <div class="card-head"><div><span class="label">${esc(p.statusText)}</span><strong class="big">${busy?`${p.progress}%`:p.state==='klipper'?'Not ready':esc(p.statusText)}</strong>
        ${p.file?`<p class="note prt-file">${esc(p.file)}</p>`:''}
        ${p.message?`<p class="note prt-file">${esc(p.message)}</p>`:''}</div></div>
      ${busy?`<div class="prt-bar" role="progressbar" aria-label="Print progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p.progress}"><i style="width:${p.progress}%"></i></div>
      <p class="note">${end?`About ${fmtDur(p.remaining)} left, done ${end.toLocaleString(undefined,{weekday:'short',hour:'2-digit',minute:'2-digit'})}`:'Time left unknown'}</p>`:''}
      ${p.file?`<p class="note">${busy?'Running for':'Took'} ${fmtDur(p.elapsed)}${used?` · ${used}${p.filamentType?` ${esc(p.filamentType)}`:''}`:''}</p>`:''}
      ${p.state==='klipper'?'':`<div class="stats">${temp('Nozzle',p.nozzle)}${temp('Bed',p.bed)}<div class="stat"><span class="label">Fan</span><strong>${p.fan??'—'}%</strong></div></div>`}
    </article>
    ${printerPowerHtml()}
    <article class="panel-card"><span class="label">Webcam</span><img class="prt-cam" src="api/printer/snapshot?t=${prt.shot}" alt="What the printer's webcam sees now"></article>
    ${link}`;
}
// range buttons and the hover crosshair, delegated so they survive the panel's live redraws
panel.addEventListener('click',ev=>{
  const b=ev.target.closest('[data-crange]'); if(!b)return;
  clim.hours=Number(b.dataset.crange); try{localStorage.setItem('climate-hours',clim.hours);}catch{}
  renderPanel(); if(page==='solar')loadSolar(); else if(page==='printer')loadPrinterPower(); else loadClimate();
});
function climHover(ev){
  const p=ev.target.closest?.('.clim-plot'); 
  panel.querySelectorAll('.clim-plot').forEach(o=>{if(o!==p){o.querySelector('.clim-hover').hidden=true;o.querySelector('.clim-tip').hidden=true;}});
  if(!p)return;
  const {clim:id,key,unit}=p.dataset,from=+p.dataset.from,to=+p.dataset.to,y0=+p.dataset.y0,y1=+p.dataset.y1;
  if(p.dataset.multi){multiHover(p,ev,id,unit,from,to);return;}
  const pts=(clim.data.get(id)?.items||[]).filter(r=>typeof r[key]==='number'); if(!pts.length)return;
  const svg=p.querySelector('svg'),box=svg.getBoundingClientRect(),vx=(ev.clientX-box.left)/box.width*CW;
  const t=from+(vx-CL)/(CW-CL-CR)*(to-from);
  let best=pts[0];for(const r of pts)if(Math.abs(r.at-t)<Math.abs(best.at-t))best=r;
  const x=CL+(best.at-from)/(to-from)*(CW-CL-CR),y=CT+(1-(best[key]-y0)/(y1-y0))*(CH-CT-CB);
  const g=p.querySelector('.clim-hover'),tip=p.querySelector('.clim-tip');
  g.hidden=false; g.querySelector('line').setAttribute('x1',x);g.querySelector('line').setAttribute('x2',x);
  g.querySelector('circle').setAttribute('cx',x);g.querySelector('circle').setAttribute('cy',y);
  const when=new Date(best.at).toLocaleString(undefined,{weekday:'short',hour:'2-digit',minute:'2-digit'});
  const wet=p.dataset.outage?null:rainAt(best.at),cut=p.dataset.outage&&typeof best.on_battery==='number'?best.on_battery>0:null;
  tip.hidden=false; tip.innerHTML=`<b>${fmt1(best[key])} ${esc(unit)}</b> ${esc(when)}${wet===null?'':wet?' · raining':' · dry'}${cut===null?'':cut?' · on battery':' · on mains'}${best.status?` · ${esc(best.status)}`:''}`;
  const px=x/CW*box.width; tip.style.left=`${Math.min(Math.max(px,60),box.width-60)}px`;
}
function multiHover(p,ev,id,unit,from,to){
  const series=MULTI.get(p.dataset.multi)||[];
  const pts=(clim.data.get(id)?.items||[]).filter(r=>series.some(x=>typeof r[x.key]==='number')); if(!pts.length)return;
  const svg=p.querySelector('svg'),box=svg.getBoundingClientRect(),vx=(ev.clientX-box.left)/box.width*CW;
  const t=from+(vx-CL)/(CW-CL-CR)*(to-from);
  let best=pts[0];for(const r of pts)if(Math.abs(r.at-t)<Math.abs(best.at-t))best=r;
  const x=CL+(best.at-from)/(to-from)*(CW-CL-CR);
  const g=p.querySelector('.clim-hover'),tip=p.querySelector('.clim-tip');
  g.hidden=false; g.querySelector('line').setAttribute('x1',x);g.querySelector('line').setAttribute('x2',x);
  g.querySelectorAll('circle').forEach((c,i)=>{const v=best[series[i]?.key];
    if(typeof v!=='number'){c.style.display='none';return;}
    const [y0,y1]=series[i].y;c.style.display='';c.setAttribute('cx',x);c.setAttribute('cy',CT+(1-(v-y0)/(y1-y0))*(CH-CT-CB));});
  const when=new Date(best.at).toLocaleString(undefined,{weekday:'short',hour:'2-digit',minute:'2-digit'});
  tip.hidden=false; tip.innerHTML=`${esc(when)}`+series.filter(x=>typeof best[x.key]==='number')
    .map(x=>`<br><i class="tip-key" style="background:${x.color}"></i><b>${esc(x.name)} ${fmt1(best[x.key])} ${esc(x.own||unit)}</b>${esc(x.detail?x.detail(best):'')}`).join('');
  const px=x/CW*box.width; tip.style.left=`${Math.min(Math.max(px,90),box.width-90)}px`;
}
panel.addEventListener('pointermove',climHover);
panel.addEventListener('pointerleave',()=>panel.querySelectorAll('.clim-hover,.clim-tip').forEach(e=>e.hidden=true));
/* ---------- editing a device: label it, put it in a room or on a door/window ----------
   (its name is Zigbee2MQTT's or ESPHome's: rename it there). The form's values live here, not in the DOM:
   the Devices tab redraws on every live reading. */
const edit={id:null,label:'',place:'',loads:{},busy:false,error:null};
const loadsOf=d=>Object.fromEntries(switchesOf(d.id).map(e=>{const l=loadOf(e);return [objOf(e),{kind:l?.kind||'',label:l?.label||'',room:l?.room||''}];}));
const placeOf=d=>d.room?`room:${d.room}`:d.opening?`opening:${d.opening}`:'';
function placeOptions(cur){
  const opt=(v,t)=>`<option value="${v}"${v===cur?' selected':''}>${esc(t)}</option>`;
  const lv=['g','u','out'];
  return opt('','Not placed')
    +lv.map(l=>`<optgroup label="Rooms · ${LVNAME[l]}">${ROOMS.filter(r=>r.lv===l).map(r=>opt('room:'+r.id,r.name)).join('')}</optgroup>`).join('')
    +['g','u'].map(l=>`<optgroup label="Doors and windows · ${LVNAME[l]}">${OPENINGS.filter(o=>o.lv===l).map(o=>opt('opening:'+o.id,o.name)).join('')}</optgroup>`).join('');
}
function editHtml(d){
  const dis=edit.busy?' disabled':'';
  return `<form class="dev-edit" data-form="${esc(d.id)}">
    <label><span class="label">Label on the dashboard</span>
      <input class="field" id="ed-label" value="${esc(edit.label)}" maxlength="60" autocomplete="off"${dis}></label>
    <label><span class="label">Place</span>
      <select class="field" id="ed-place"${dis}>${placeOptions(edit.place)}</select>
      <small class="note">Presence boards and plugs go in a room; door and window sensors on their door or window.</small></label>
    ${switchesOf(d.id).map(e=>{const k=objOf(e),v=edit.loads[k]||{kind:'',label:'',room:''};
      return `<fieldset class="load"><legend class="label">${esc(switchName(e))} switch drives</legend>
        <select class="field" data-load="${esc(k)}" aria-label="${esc(switchName(e))} switch drives"${dis}>
          ${[['','Nothing'],...Object.entries(KIND).map(([id,x])=>[id,x.name])].map(([id,t])=>`<option value="${id}"${id===v.kind?' selected':''}>${t}</option>`).join('')}</select>
        <input class="field" data-load-label="${esc(k)}" value="${esc(v.label)}" maxlength="60" placeholder="${esc(KIND[v.kind]?.name||'Name')}, e.g. ${egName(v.kind)}" aria-label="${esc(switchName(e))} appliance name" autocomplete="off"${dis||(v.kind?'':' disabled')}>
        <select class="field wide" data-load-room="${esc(k)}" aria-label="${esc(switchName(e))} appliance room"${dis||(v.kind?'':' disabled')}>
          <option value="">In the switch’s room</option>${['g','u','out'].map(l=>`<optgroup label="${LVNAME[l]}">${ROOMS.filter(r=>r.lv===l).map(r=>`<option value="${r.id}"${r.id===v.room?' selected':''}>In ${esc(r.name)}</option>`).join('')}</optgroup>`).join('')}</select>
      </fieldset>`;}).join('')}
    ${edit.error?`<p class="note err-note" role="alert">${esc(edit.error)}</p>`:''}
    <div class="actions"><button class="btn primary" type="submit"${dis}>${edit.busy?'Saving…':'Save'}</button>
      <button class="btn ghost" type="button" data-act="edit-cancel"${dis}>Cancel</button></div>
  </form>`;
}
const egName=k=>({fan:'Ceiling fan',purifier:'Living room purifier'})[k]||'Ceiling light';
async function saveDevice(d){
  const body={}, [kind,where]=edit.place?edit.place.split(':'):[null,null];
  const label=edit.label.trim();
  if(label&&label!==d.label)body.label=label;
  if(edit.place!==placeOf(d)){if(kind==='opening')body.opening=where;else body.room=where;}
  const was=loadsOf(d),loads={};
  for(const [k,v] of Object.entries(edit.loads)){
    const label=v.label.trim(), room=v.room||'';
    if(v.kind===(was[k]?.kind||'')&&(!v.kind||(label===(was[k]?.label||'')&&room===(was[k]?.room||''))))continue;
    loads[k]=v.kind?{kind:v.kind,...(label?{label}:{}),...(room?{room}:{})}:null;
  }
  if(Object.keys(loads).length)body.loads=loads;
  if(!Object.keys(body).length){edit.id=null;render();return;}
  edit.busy=true;edit.error=null;render();
  try{
    const r=await fetch(`api/devices/${encodeURIComponent(d.id)}`,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    const j=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(j.error&&j.message?j.message:j.error||`HTTP ${r.status}`);
    edit.id=null;
  }catch(err){edit.error=err.message;}
  edit.busy=false;render();
}
function bindDevices(){
  const q=panel.querySelector('#dev-q');
  if(q){
    q.oninput=()=>{devView.q=q.value;render();};
    q.onkeydown=e=>{if(e.key==='Escape'&&q.value){e.preventDefault();q.value='';devView.q='';render();}};
  }
  panel.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{
    devView.tab=b.dataset.tab; devView.open=null;
    try{localStorage.setItem('devices-tab',devView.tab);}catch{}
    render();
  });
  panel.querySelectorAll('[data-roomcard]').forEach(b=>b.onclick=()=>{
    const k=b.dataset.roomcard, open=b.getAttribute('aria-expanded')==='true';
    if(open&&devWords().length){devView.q='';devView.room=k;} // a search had every room open: keep this one, drop the search
    else devView.room=open?null:k;
    devView.open=null; edit.id=null; render();
    requestAnimationFrame(()=>panel.querySelector(`[data-roomcard="${CSS.escape(k)}"]`)?.closest('.ctl-room')?.scrollIntoView({block:'nearest',behavior:'smooth'}));
  });
  panel.querySelectorAll('.dev-row').forEach(b=>b.onclick=()=>{
    const id=b.dataset.dev, open=b.getAttribute('aria-expanded')==='true';
    if(open&&edit.busy)return; // a save is on its way
    devView.open=open?null:id;
    if(open&&edit.id===id)edit.id=null;
    // a search down to one device keeps it open: closing it clears the search instead of leaving an empty page
    if(open&&devWords().length&&panel.querySelectorAll('.dev-row').length===1){devView.q='';}
    render();
  });
  panel.querySelectorAll('[data-act="edit"]').forEach(b=>b.onclick=()=>{
    const d=live.devices.get(b.dataset.dev); if(!d)return;
    devView.open=d.id;
    Object.assign(edit,{id:d.id,label:d.label,place:placeOf(d),loads:loadsOf(d),busy:false,error:null}); render();
    requestAnimationFrame(()=>panel.querySelector('#ed-label')?.focus());
  });
  panel.querySelectorAll('[data-act="edit-cancel"]').forEach(b=>b.onclick=()=>{edit.id=null;render();});
  const form=panel.querySelector('.dev-edit'); if(!form)return;
  const d=live.devices.get(form.dataset.form);
  // handlers are properties, not listeners: the panel is patched in place, so these elements are bound again on every redraw
  form.querySelector('#ed-label').oninput=e=>{edit.label=e.target.value;};
  form.querySelector('#ed-place').onchange=e=>{edit.place=e.target.value;};
  form.querySelectorAll('[data-load]').forEach(s=>s.onchange=e=>{
    const k=e.target.dataset.load; edit.loads[k]={...edit.loads[k],kind:e.target.value};
    // the name box enables with a kind; redraw now (the select keeps focus, so a live redraw would wait)
    const inp=form.querySelector(`[data-load-label="${CSS.escape(k)}"]`); inp.disabled=!e.target.value;
    form.querySelector(`[data-load-room="${CSS.escape(k)}"]`).disabled=!e.target.value;
    inp.placeholder=`${KIND[e.target.value]?.name||'Name'}, e.g. ${egName(e.target.value)}`;
  });
  form.querySelectorAll('[data-load-label]').forEach(i=>i.oninput=e=>{const k=e.target.dataset.loadLabel;edit.loads[k]={...edit.loads[k],label:e.target.value};});
  form.querySelectorAll('[data-load-room]').forEach(i=>i.onchange=e=>{const k=e.target.dataset.loadRoom;edit.loads[k]={...edit.loads[k],room:e.target.value};});
  form.onsubmit=e=>{e.preventDefault(); if(d&&!edit.busy)saveDevice(d);};
}
/* ---------- the Devices tab: two sections (sensors · switches and remotes), each grouped by room, with a search ----------
   A row per device with its reading; a row opens to the device's details and edit form. */
const DEV_TABS={sensors:'Sensors',controls:'Switches & remotes'};
// room: the room card open on Switches & remotes (a room id, or '_lost' for devices placed nowhere)
const devView={tab:'sensors',q:'',open:null,room:null};
try{const t=localStorage.getItem('devices-tab');if(DEV_TABS[t])devView.tab=t;}catch{}
// a switch or remote: something the page can turn on and off (a wall switch's rockers, a plug's relay, a fan remote),
// or a Zigbee remote that reports button presses as an `action`
const isControl=d=>entitiesOf(d.id).some(e=>e.command||(e.component==='sensor'&&objOf(e)==='action'));
const isPlaced=d=>!!(ROOM_BY_ID[d.room]||OPEN_BY_ID[d.opening]);
/** the room a device is listed under: its own, or for a door or window sensor the room of its door or window */
const roomOfDevice=d=>ROOM_BY_ID[d.room]||ROOM_BY_ID[OPEN_BY_ID[d.opening]?.room]||null;
const devWords=()=>devView.q.toLowerCase().split(/\s+/).filter(Boolean);
function devMatches(d,words){
  if(!words.length)return true;
  const r=roomOfDevice(d),op=OPEN_BY_ID[d.opening];
  const text=[d.label,d.id,d.model,r?.name,r&&LVNAME[r.lv],op?.name,...switchesOf(d.id).filter(loadOf).map(loadName)]
    .filter(Boolean).join(' ').toLowerCase();
  return words.every(w=>text.includes(w));
}
function devIcon(d){
  const op=OPEN_BY_ID[d.opening]; if(op)return openingIcon(op,openingState(op).st);
  const es=entitiesOf(d.id);
  if(es.some(e=>e.deviceClass==='siren'))return IMG('alarm');
  if(es.some(isPurifier))return IMG('air-purifier');
  if(es.some(e=>e.component==='fan'))return IMG('fan');
  const n=switchesOf(d.id).length; if(n)return IMG(n>1?'lighting':'power');
  if(occupancyOf(d.id))return IMG('motion');
  if(es.some(e=>e.deviceClass==='temperature'))return IMG('temperature');
  return IMG('devices');
}
/** where it is, for its row: the door or window it's on, else its model */
const devWhere=d=>OPEN_BY_ID[d.opening]?.name||d.model||'';
/** its reading, for its row: open/closed, occupied, how many switches are on, or its first reading */
function devReading(d){
  if(d.available===false)return {text:'Offline'};
  const c=contactOf(d.id)||occupancyOf(d.id);
  if(c)return {text:`${formatValue(c)}${c.at?`, ${ago(c.at)}`:''}`,hot:c.value===true};
  const ss=switchesOf(d.id);
  if(ss.length){
    const on=ss.filter(e=>e.value===true).length, names=ss.filter(loadOf).map(loadName);
    const state=ss.length===1?(ss[0].value===null?'—':on?'On':'Off'):`${on} of ${ss.length} on`;
    // repeated names read as one with a count: "Light ×3", not "Light, Light, Light"
    const counts=new Map(); names.forEach(n=>counts.set(n,(counts.get(n)||0)+1));
    const list=[...counts].map(([n,k])=>k>1?`${n} ×${k}`:n).join(', ');
    return {text:list?`${state} · ${list}`:state,hot:on>0};
  }
  const e=entitiesOf(d.id).find(e=>!e.diagnostic&&e.value!==null);
  return {text:e?`${e.name} ${formatValue(e)}`:'No reading yet',hot:e?.deviceClass==='siren'&&e.value===true};
}
function devRowHtml(d,open,tile=false){
  const r=devReading(d), st=d.available===false?'down':d.available?'up':'';
  return `<li class="dev-item${tile?' tile':''}${open?' open':''}">
    <button class="dev-row" data-dev="${esc(d.id)}" aria-expanded="${open}">
      <span class="ico sm ${d.available===false?'off':r.hot?'on':''}">${devIcon(d)}</span>
      <span class="dev-row-text"><b title="${esc(d.label)}">${esc(d.label)}</b>
        <small>${[`<span class="${r.hot?'hot':''}">${esc(tile?r.text.split(' · ')[0]:r.text)}</span>`,!tile&&devWhere(d)&&esc(devWhere(d))].filter(Boolean).join(' · ')}</small></span>
      <span class="pip ${st}" title="${st==='down'?'Offline':st==='up'?'Online':'Online state unknown'}"></span>${tile?'':'<span class="chev" aria-hidden="true"></span>'}
    </button>
    ${open?`<div class="dev-detail">${devDetailHtml(d)}</div>`:''}</li>`;
}
/** a fan a remote drives, as its own tile in the fan's room: on/off and its speeds */
function fanTileHtml({e,d}){
  const off=d.available===false, on=e.value===true&&!off;
  const state=off?'Offline':e.value===null?'No state yet':on?(e.speed?`Speed ${e.speed} of ${e.speeds}`:'On'):'Off';
  return `<li class="dev-item tile fan-tile">
    <div class="fan-top"><span class="ico sm ${on?'on':off?'off':''}">${IMG(KIND[loadOf(e)?.kind]?.icon||KIND.fan.icon)}</span>
      <span class="dev-row-text"><b title="${esc(loadName(e))}">${esc(loadName(e))}</b><small><span class="${on?'hot':''}">${esc(state)}</span> · ${esc((isPurifier(e)&&airText(e))||d.label)}</small></span>
      ${switchBtn(e,d)}</div>
    ${isPurifier(e)?modeBtns(e,d):''}${speedBtns(e,d)}</li>`;
}
/** a remote's fans: listed in their own rooms (a fan's room is its load's, else the remote's), not under the remote */
const fanTiles=()=>[...live.devices.values()].flatMap(d=>entitiesOf(d.id).filter(e=>e.component==='fan'&&e.command)
  .map(e=>({fan:true,e,d,r:loadRoom(e,d)||roomOfDevice(d),label:loadName(e)})));
function fanMatches(f,words){
  const text=[f.label,f.d.label,f.r?.name,f.r&&LVNAME[f.r.lv],'fan'].filter(Boolean).join(' ').toLowerCase();
  return words.every(w=>text.includes(w));
}
function devicesHtml(){
  if(edit.id&&!live.devices.has(edit.id)&&!edit.busy)edit.id=null; // renamed in Zigbee2MQTT, or gone
  if(devView.open&&!live.devices.has(devView.open))devView.open=null;
  const words=devWords(), all=[...live.devices.values()];
  // items: a device, or (switches & remotes) a remote's fan, which is listed in its own room
  const lists=Object.fromEntries(Object.keys(DEV_TABS).map(t=>[t,[
    ...all.filter(d=>isControl(d)===(t==='controls')&&devMatches(d,words)).map(d=>({d,r:roomOfDevice(d),label:d.label})),
    ...(t==='controls'?fanTiles().filter(f=>fanMatches(f,words)):[])]]));
  const list=lists[devView.tab], other=devView.tab==='sensors'?'controls':'sensors', grid=devView.tab==='controls';
  // a search down to one device opens it
  const openId=edit.id||(words.length&&list.length===1&&!list[0].fan?list[0].d.id:devView.open);
  // fans first in a room (they're wide), then by name
  const order=(a,b)=>(b.fan?1:0)-(a.fan?1:0)||a.label.localeCompare(b.label);
  // devices placed nowhere come first, so a freshly paired one is easy to find; then the rooms in house order
  const groups=[{r:null,its:list.filter(i=>!i.r)},...ROOMS.map(r=>({r,its:list.filter(i=>i.r===r)}))]
    .filter(g=>g.its.length);
  const groupHtml=({r,its})=>{
    const ds=[...new Set(its.map(i=>i.d))], n=its.length;
    return `<section class="dev-group${r?'':' lost'}" aria-label="${esc(r?r.name:'Not placed')}">
    <header class="grp-head"><span class="ico sm">${r?roomIcon(r):IMG('other')}</span>
      <div><b>${esc(r?r.name:'Not placed')}</b><span>${r?`${LVNAME[r.lv]} · `:'Give each a room, door or window · '}${n} ${grid?(n===1?'control':'controls'):(n===1?'device':'devices')}</span></div>
      ${statusHtml(ds)}</header>
    <ul class="${grid?'dev-grid':'dev-list'}">${its.sort(order).map(i=>i.fan?fanTileHtml(i):devRowHtml(i.d,i.d.id===openId,grid)).join('')}</ul></section>`;};
  /* Switches & remotes: a grid of room cards; a card opens across the row to that room's switches, fans and remotes.
     A search opens every room it matches, so what it finds is in view. */
  const roomCardHtml=({r,its})=>{
    const key=r?r.id:'_lost', open=!!words.length||devView.room===key;
    const ds=[...new Set(its.map(i=>i.d))], n=its.length, up=ds.filter(d=>d.available!==false).length;
    // what's on: fans count once, as themselves (not again under their remote)
    const on=its.filter(i=>i.d.available!==false&&(i.fan?i.e.value===true:switchesOf(i.d.id).some(e=>e.component!=='fan'&&e.value===true))).length;
    const st=up===ds.length?'up':'down';
    return `<li class="ctl-room${open?' open':''}${r?'':' lost'}">
    <button class="ctl-room-btn" data-roomcard="${esc(key)}" aria-expanded="${open}">
      <span class="ico sm${on?' on':''}">${r?roomIcon(r):IMG('other')}</span>
      <span class="dev-row-text"><b>${esc(r?r.name:'Not placed')}</b>
        <small>${open&&r?`${LVNAME[r.lv]} · `:''}${n} ${n===1?'control':'controls'}${on?` · <span class="hot">${on} on</span>`:''}</small></span>
      <span class="pip ${st}" title="${up===ds.length?'All online':`${up} of ${ds.length} online`}"></span>${open?'<span class="chev" aria-hidden="true"></span>':''}
    </button>
    ${open?`<ul class="dev-grid">${its.sort(order).map(i=>i.fan?fanTileHtml(i):devRowHtml(i.d,i.d.id===openId,true)).join('')}</ul>`:''}</li>`;};
  const tabs=`<div class="tabs" role="group" aria-label="Kind of device">${Object.entries(DEV_TABS).map(([t,name])=>
    `<button data-tab="${t}" aria-pressed="${t===devView.tab}">${name}<span class="count">${lists[t].length}</span></button>`).join('')}</div>`;
  let body;
  if(!all.length)body=`<p class="empty">${live.everConnected?'No devices yet.':'Connecting…'}</p>`;
  else if(!list.length)body=`<p class="empty">${words.length?`Nothing in ${DEV_TABS[devView.tab]} matches “${esc(devView.q.trim())}”.`:`No ${DEV_TABS[devView.tab].toLowerCase()} yet.`}
    ${lists[other].length&&words.length?` <button class="btn ghost inline" data-tab="${other}">${lists[other].length} in ${DEV_TABS[other]}</button>`:''}</p>`;
  else body=grid?`<ul class="ctl-rooms">${groups.map(roomCardHtml).join('')}</ul>`:groups.map(groupHtml).join('');
  return `${headHtml('Devices',`${all.length} found through MQTT discovery`)}
    <div class="dev-tools">
      <input class="field" type="search" id="dev-q" value="${esc(devView.q)}" placeholder="Search by name, room, door or window" aria-label="Search devices" autocomplete="off" spellcheck="false">
      ${tabs}</div>
    ${body}`;
}
/** an ESPHome board's settings (an air purifier's display, child lock, auto mode); its mode is with its speeds when it's a purifier */
function deviceSettingsHtml(d){
  const es=entitiesOf(d.id).filter(e=>e.setting&&!(objOf(e)==='mode'&&entitiesOf(d.id).some(isPurifier)));
  return es.length?`<dt class="facts-group">Settings</dt>${es.map(e=>e.options
    ?`<dt>${esc(e.name)}</dt><dd></dd><dd class="sw-speeds">${settingCtl(e,d)}</dd>`
    :`<dt>${esc(e.name)}</dt><dd class="sw-fact"><span></span>${settingCtl(e,d)}</dd>`).join('')}${sw.error?`<dd class="sw-speeds"><p class="note err-note" role="alert">${esc(sw.error)}</p></dd>`:''}`:'';
}
/** what a device row opens to: its Zigbee/ESPHome name, the edit form, every reading and switch, and the edit button */
function devDetailHtml(d){
  const room=ROOM_BY_ID[d.room],op=OPEN_BY_ID[d.opening],editing=edit.id===d.id;
  return `<span class="label dev-id" title="${esc(d.id)}">${esc(d.id)}</span>
      ${editing?editHtml(d):''}
      <dl class="facts">
        <dt>${op?'On':'Room'}</dt><dd>${op?esc(op.name):room?`${esc(room.name)}, ${LVNAME[room.lv].toLowerCase()}`:'Not placed yet'}</dd>
        ${[false,true].map(diag=>{const es=entitiesOf(d.id).filter(e=>!e.setting&&!!e.diagnostic===diag);
          return (diag&&es.length?'<dt class="facts-group">Diagnostics</dt>':'')+es.map(e=>e.command
            ?`<dt>${esc(switchName(e))} switch</dt><dd class="sw-fact"><span>${loadOf(e)?`${esc(KIND[loadOf(e).kind]?.name||loadOf(e).kind)}${loadOf(e).label?` · ${esc(loadOf(e).label)}`:''}${ROOM_BY_ID[loadOf(e).room]&&loadOf(e).room!==d.room?` · ${esc(ROOM_BY_ID[loadOf(e).room].name)}`:''}`:'Not assigned'}</span>${switchBtn(e,d)}</dd>${e.speeds?`<dd class="sw-speeds">${speedBtns(e,d)}</dd>`:''}`
            :`<dt>${esc(e.name)}</dt><dd>${esc(formatValue(e))}${e.at?`, ${ago(e.at)}`:''}</dd>`).join('');}).join('')}
        ${deviceSettingsHtml(d)}
        <dt>IP</dt><dd>${esc(d.ip||'—')}</dd>
        <dt>Board</dt><dd>${esc([d.model,d.firmware&&'ESPHome '+d.firmware].filter(Boolean).join(' · ')||'—')}</dd>
        <dt>${d.available===false?'Offline':'Online'} since</dt><dd>${d.availableAt?`${clockTime(d.availableAt)}, ${ago(d.availableAt)}`:'—'}</dd>
      </dl>
      ${editing?'':`<div class="actions"><button class="btn ${isPlaced(d)?'':'primary'}" data-act="edit" data-dev="${esc(d.id)}" aria-label="${isPlaced(d)?'Edit':'Place'} ${esc(d.label)}">${isPlaced(d)?(switchesOf(d.id).length?'Edit label, place or appliances':'Edit label or place'):'Place this device'}</button></div>`}`;
}
/* ---------- alarm page ---------- */
// status comes live over SSE; the schedule and the alarms are fetched (on opening the page, after each change, and as alarms come in)
const alarm={status:null,periods:[],away:[],devices:[],items:[],more:false,today:0,loaded:false,error:null,busy:false};
const PAGE=50;
const startOfToday=()=>{const d=new Date();d.setHours(0,0,0,0);return d.getTime();};
async function api(path,opts={}){
  const r=await fetch('api/alarm'+path,{...opts,headers:opts.body?{'content-type':'application/json'}:{}});
  if(r.status===204)return null;
  const j=await r.json().catch(()=>null);
  if(!r.ok)throw new Error(j?.error||j?.message||`HTTP ${r.status}`);
  return j;
}
async function loadAlarm(){
  try{
    // keep as many as are already shown, so a refresh doesn't fold back pages the viewer loaded
    const n=Math.min(200,Math.max(PAGE,alarm.items.length));
    const [a,list]=await Promise.all([api(''),api(`/alarms?limit=${n}&since=${startOfToday()}`)]);
    const {periods,away,devices,...status}=a;
    Object.assign(alarm,{status,periods,away,devices:devices||[],items:list.items,more:list.items.length===n,today:list.since,loaded:true,error:null});
  }catch(err){alarm.error=err.message;}
  render();
}
let logTimer=null;
const refreshLogSoon=()=>{if(page!=='alarm'||!alarm.status?.armed||logTimer)return;logTimer=setTimeout(()=>{logTimer=null;loadAlarm();},2000);};
async function moreAlarms(){
  const last=alarm.items.at(-1); if(!last||alarm.busy)return;
  alarm.busy=true; render();
  try{const list=await api(`/alarms?limit=${PAGE}&beforeAt=${last.at}&beforeId=${last.id}`);alarm.items.push(...list.items);alarm.more=list.items.length===PAGE;}
  catch(err){alarm.error=err.message;}
  alarm.busy=false; render();
}
async function alarmDo(fn){
  if(alarm.busy)return; alarm.busy=true; alarm.error=null; render();
  try{await fn();}catch(err){alarm.error=err.message;}
  alarm.busy=false; await loadAlarm();
}
const shortDate=d=>new Date(d+'T00:00').toLocaleDateString(undefined,{weekday:'short',day:'numeric',month:'short'});
const todayStr=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
function alarmNote(s){
  const away=alarm.away.find(a=>a.from<=todayStr()&&todayStr()<=a.to);
  if(s.reason==='away')return `You're away until ${shortDate(away?.to||todayStr())}`;
  if(s.reason==='schedule'){const p=periodNow();
    return p?`Armed period ${p.start}–${p.end}, ${daysLabel(p.days).toLowerCase()}`:'Armed by the schedule';}
  if(s.reason==='manual')return 'Armed by hand, until the schedule next changes';
  if(s.override)return 'Disarmed by hand, until the schedule next changes';
  const next=alarm.periods.length&&nextStart();
  return next?`Next armed at ${next}`:'No armed periods set';
}
/* periods start on days of the week ('sun'..'sat', as Date.getDay()); one past midnight belongs to the day it starts */
const DAY_KEYS=['sun','mon','tue','wed','thu','fri','sat'], WEEK=[1,2,3,4,5,6,0];
const DAY_NAME={sun:'Sun',mon:'Mon',tue:'Tue',wed:'Wed',thu:'Thu',fri:'Fri',sat:'Sat'};
const PRESETS={weekdays:['mon','tue','wed','thu','fri'],weekend:['sat','sun'],every:WEEK.map(i=>DAY_KEYS[i])};
const sameDays=(a,b)=>a.length===b.length&&b.every(d=>a.includes(d));
/** Every day, Weekdays, Weekends, Mon–Thu, or Mon, Wed, Fri */
function daysLabel(days){
  if(days.length===7)return 'Every day';
  if(sameDays(days,PRESETS.weekdays))return 'Weekdays';
  if(sameDays(days,PRESETS.weekend))return 'Weekends';
  const idx=WEEK.map(i=>DAY_KEYS[i]).map((d,i)=>days.includes(d)?i:-1).filter(i=>i>=0);
  const run=idx.length>2&&idx.at(-1)-idx[0]===idx.length-1;
  const name=i=>DAY_NAME[DAY_KEYS[WEEK[i]]];
  return run?`${name(idx[0])}–${name(idx.at(-1))}`:idx.map(name).join(', ');
}
const nowMin=()=>{const d=new Date();return d.getHours()*60+d.getMinutes();};
/** the period arming the alarm now, if any */
function periodNow(){
  const m=nowMin(), today=DAY_KEYS[new Date().getDay()], yday=DAY_KEYS[(new Date().getDay()+6)%7];
  return alarm.periods.find(p=>{const a=toMin(p.start),b=toMin(p.end);
    return a<b?p.days.includes(today)&&a<=m&&m<b:(p.days.includes(today)&&m>=a)||(p.days.includes(yday)&&m<b);});
}
/** when the schedule next arms: "23:00", "23:00 tomorrow" or "Sat 08:00" */
function nextStart(){
  const m=nowMin(), dow=new Date().getDay();
  for(let k=0;k<=7;k++){
    const day=DAY_KEYS[(dow+k)%7];
    const t=alarm.periods.filter(p=>p.days.includes(day)&&(k>0||toMin(p.start)>m)).map(p=>p.start).sort()[0];
    if(t)return k===0?t:k===1?`${t} tomorrow`:`${DAY_NAME[day]} ${t}`;
  }
  return null;
}
/** what an alarm was, in words, with an icon */
function alarmLine(e){
  const dev=live.devices.get(e.device), where=ROOM_BY_ID[e.room]?.name||OPEN_BY_ID[e.opening]?.name||dev?.label||e.device;
  if(e.kind==='availability')return {where,what:'Sensor went offline',icon:'power'};
  const dc=live.entities.get(e.entity)?.deviceClass||'';
  if(OCC.includes(dc))return {where,what:'Someone detected',icon:'motion'};
  if(dc==='vibration')return {where,what:'Vibration',icon:'security'};
  if(['door','garage_door'].includes(dc)||OPEN_BY_ID[e.opening]?.kind==='door')return {where,what:'Door opened',icon:'door-open'};
  if(['window','opening'].includes(dc)||e.opening)return {where,what:'Window opened',icon:'window-open'};
  return {where,what:`${e.name||'Sensor'} on`,icon:'alarm'};
}
function dayLabel(t){
  const d=new Date(t),today=new Date();today.setHours(0,0,0,0);
  const diff=Math.round((today-new Date(d).setHours(0,0,0,0))/864e5);
  return diff===0?'Today':diff===1?'Yesterday':d.toLocaleDateString(undefined,{weekday:'long',day:'numeric',month:'short',year:d.getFullYear()===today.getFullYear()?undefined:'numeric'});
}
/* pickers: their state lives here, not in the DOM, so live redraws keep it */
const pad2=n=>String(n).padStart(2,'0');
const picker={start:'23:00',end:'07:00',days:[...PRESETS.every],open:null,from:null,to:null,month:todayStr().slice(0,7),note:''};
const toMin=t=>+t.slice(0,2)*60+ +t.slice(3);
const dayCount=(a,b)=>Math.round((new Date(b+'T00:00')-new Date(a+'T00:00'))/864e5)+1;
/** the week, Monday first, a 24-hour bar a day: armed periods filled (past midnight they carry into the next day's bar),
 *  the one being added dashed, now as a line on today's */
function weekBarHtml(){
  // the parts of a period that fall on `day`: its own evening/whole span, and the morning of one started the day before
  const segsOn=(p,day)=>{const a=toMin(p.start),b=toMin(p.end),prev=DAY_KEYS[(DAY_KEYS.indexOf(day)+6)%7];
    if(a<b)return p.days.includes(day)?[[a,b]]:[];
    return [...(p.days.includes(day)?[[a,1440]]:[]),...(p.days.includes(prev)?[[0,b]]:[])];};
  const seg=([a,b],cls)=>`<span class="db-seg ${cls}" style="left:${a/14.4}%;width:${(b-a)/14.4}%"></span>`;
  const today=DAY_KEYS[new Date().getDay()], m=nowMin();
  const draft=picker.start!==picker.end&&picker.days.length?{start:picker.start,end:picker.end,days:picker.days}:null;
  const rows=WEEK.map(i=>{const day=DAY_KEYS[i];
    return `<span class="wb-day${day===today?' today':''}">${DAY_NAME[day]}</span>
      <div class="db-track">${alarm.periods.flatMap(p=>segsOn(p,day)).map(x=>seg(x,'on')).join('')}${draft?segsOn(draft,day).map(x=>seg(x,'draft')).join(''):''}${day===today?`<span class="db-now" style="left:${m/14.4}%"></span>`:''}</div>`;}).join('');
  const label=alarm.periods.map(p=>`${daysLabel(p.days)} ${p.start} to ${p.end}`).join(', ')||'none';
  return `<div class="weekbar" role="img" aria-label="Armed hours: ${esc(label)}">${rows}
    <span></span><div class="db-ticks mono"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div></div>`;
}
function dayChipsHtml(dis){
  const chip=d=>`<button class="day-chip" data-act="day" data-v="${d}" aria-pressed="${picker.days.includes(d)}"${dis}>${DAY_NAME[d]}</button>`;
  const preset=(k,l)=>`<button class="btn ghost day-preset" data-act="days" data-v="${k}" aria-pressed="${sameDays(picker.days,PRESETS[k])}"${dis}>${l}</button>`;
  return `<div class="day-pick" role="group" aria-label="Days it starts on">
    <div class="day-chips">${WEEK.map(i=>chip(DAY_KEYS[i])).join('')}</div>
    <div class="day-presets">${preset('weekdays','Weekdays')}${preset('weekend','Weekend')}${preset('every','Every day')}</div></div>`;
}
function timeFieldHtml(which,label){
  return `<button class="tp-field${picker.open===which?' open':''}" data-act="tp-open" data-v="${which}" aria-expanded="${picker.open===which}">
    <span class="label">${label}</span><strong class="mono">${picker[which]}</strong></button>`;
}
function timePickerHtml(which){
  const [h,mm]=picker[which].split(':');
  const hours=Array.from({length:24},(_,i)=>pad2(i)), mins=Array.from({length:12},(_,i)=>pad2(i*5));
  const cell=(v,on,act)=>`<button class="tp-cell${on?' sel':''}" data-act="${act}" data-v="${v}" aria-pressed="${on}">${v}</button>`;
  const fresh=picker.fresh; picker.fresh=false; // animate only as it opens, not on every tap inside it
  return `<div class="tp-pop${fresh?' fresh':''}" role="group" aria-label="${which==='start'?'From':'To'} time">
    <div class="tp-col"><span class="label">Hour</span><div class="tp-grid h">${hours.map(v=>cell(v,v===h,'tp-h')).join('')}</div></div>
    <div class="tp-col"><span class="label">Minute</span><div class="tp-grid m">${mins.map(v=>cell(v,v===mm,'tp-m')).join('')}</div></div>
    <button class="btn ghost tp-done" data-act="tp-close">Done</button></div>`;
}
function calendarHtml(){
  const [y,m]=picker.month.split('-').map(Number), first=new Date(y,m-1,1), days=new Date(y,m,0).getDate();
  const lead=(first.getDay()+6)%7, today=todayStr(), thisMonth=today.slice(0,7);
  const ds=d=>`${y}-${pad2(m)}-${pad2(d)}`;
  const isAway=d=>alarm.away.some(a=>a.from<=d&&d<=a.to);
  const lo=picker.from, hi=picker.to||picker.from;
  const cells=[...Array(lead).fill('<span></span>'),...Array.from({length:days},(_,i)=>{
    const d=ds(i+1), past=d<today, inR=lo&&d>=lo&&d<=hi;
    const cls=['cal-day',past&&'past',isAway(d)&&'away',d===today&&'today',inR&&'in',d===lo&&'lo',d===hi&&'hi'].filter(Boolean).join(' ');
    return `<button class="${cls}" data-act="cal-day" data-v="${d}"${past?' disabled':''} aria-pressed="${!!inR}" aria-label="${shortDate(d)}${isAway(d)?', already away':''}"><span>${i+1}</span></button>`;
  })];
  const label=first.toLocaleDateString(undefined,{month:'long',year:'numeric'});
  const wk=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
  return `<div class="cal">
    <div class="cal-head"><button class="tool cal-nav" data-act="cal-prev" aria-label="Previous month"${picker.month<=thisMonth?' disabled':''}>‹</button>
      <strong>${label}</strong><button class="tool cal-nav" data-act="cal-next" aria-label="Next month">›</button></div>
    <div class="cal-grid wk mono">${wk.map(w=>`<span>${w}</span>`).join('')}</div>
    <div class="cal-grid">${cells.join('')}</div></div>`;
}
function alarmHtml(){
  const s=alarm.status;
  if(!s)return `${headHtml('Alarm','What happened while armed')}<p class="empty">${alarm.error?esc(alarm.error):'Loading…'}</p>`;
  const sess=s.session, dis=alarm.busy?' disabled':'';
  const last=alarm.items[0];
  let day=null;
  const rows=alarm.items.map(e=>{const l=alarmLine(e),d=dayLabel(e.at),h=d!==day?`${day!==null?'</ul>':''}<h3 class="day">${esc(d)}</h3><ul class="rows alarms">`:'';day=d;
    return `${h}<li class="row alarm-row"><span class="ico on">${IMG(l.icon)}</span>
      <span><span class="name">${esc(l.what)}</span><span class="read">${esc(l.where)}</span></span>
      <span class="time mono">${clockTime(e.at)}</span></li>`;}).join('')+(alarm.items.length?'</ul>':'');
  return `${headHtml('Alarm','What happened while armed')}
    <article class="panel-card">
      <div class="card-head ${s.armed?'on':'off'}"><span class="ico ${s.armed?'on':''}">${IMG(s.armed?'alarm':'security')}</span>
        <div><span class="label">Right now</span><strong class="big">${s.armed?(s.ringing?'Siren sounding':'Armed'):'Disarmed'}</strong><p class="note">${esc(s.ringing?'Clear the siren to stop it and stay armed. The next alarm sounds it again.':alarmNote(s))}</p></div></div>
      <div class="stats">
        <div class="stat"><span class="label">Today</span><strong>${alarm.today??'—'}</strong></div>
        <div class="stat"><span class="label">Last alarm</span><strong>${last?ago(last.at).replace(' ago',''):'—'}</strong></div>
        <div class="stat"><span class="label">Armed for</span><strong>${sess?ago(sess.armedAt).replace(' ago','').replace('just now','now'):'—'}</strong></div>
      </div>
      <div class="actions">
        ${s.ringing?`<button class="btn primary" data-act="clear-siren"${dis}>Clear siren</button>`:''}
        <button class="btn ${s.armed?'':'primary'}" data-act="${s.armed?'disarm':'arm'}"${dis}>${s.armed?'Disarm now':'Arm now'}</button>
        ${s.override?`<button class="btn ghost" data-act="follow"${dis}>Follow the schedule</button>`:''}
        <button class="btn ghost" data-act="go-settings">Schedule</button>
      </div>
      ${alarm.error?`<p class="note err-note" role="alert">${esc(alarm.error)}</p>`:''}
    </article>

    <h2 class="section">Alarms</h2>
    ${rows||'<p class="empty">No alarms yet. Someone detected, a door or window opening, or a sensor going offline while the alarm is armed shows up here.</p>'}
    ${alarm.more?`<button class="btn ghost more" data-act="more"${dis}>Show older</button>`:''}`;
}
function periodNote(){
  if(!picker.days.length)return 'Pick the days it starts on.';
  if(picker.start===picker.end)return 'Start and end must differ.';
  const days=daysLabel(picker.days);
  if(picker.end<picker.start)return `${days}, ${picker.start} to ${picker.end} the next morning.`;
  return `${days}, ${picker.start} to ${picker.end}.`;
}
/** the alarm's sensors: which ones it watches. Sensors with on/off readings (doors, windows, presence, rain) first;
   the rest (switches, plugs, the bridge) only ever alarm by going offline. */
function sensorsHtml(dis){
  const watch=new Map(alarm.devices.map(r=>[r.device,r.armed]));
  const rows=[...live.devices.values()].filter(d=>watch.has(d.id)).map(d=>{
    const es=entitiesOf(d.id),sensor=es.some(e=>e.component==='binary_sensor'&&!e.diagnostic);
    return {d,sensor,place:ROOM_BY_ID[d.room]?.name||OPEN_BY_ID[d.opening]?.name||'',on:watch.get(d.id)};
  }).sort((a,b)=>(a.place||'~').localeCompare(b.place||'~')||a.d.label.localeCompare(b.d.label));
  const row=({d,place,on})=>`<li class="mini arm-dev"><span><b class="arm-name">${esc(d.label)}</b>${place?`<small>${esc(place)}</small>`:''}</span>
      <button class="sw${on?' on':''}" data-act="dev-arm" data-id="${esc(d.id)}" aria-pressed="${on}" aria-label="Alarm watches ${esc(d.label)}"${dis}>
      <span class="knob"></span><span class="sw-word">${on?'Armed':'Off'}</span></button></li>`;
  const group=(title,note,list)=>list.length?`<article class="panel-card"><span class="label">${title}</span><p class="note">${note}</p><ul class="minis">${list.map(row).join('')}</ul></article>`:'';
  const sensors=rows.filter(r=>r.sensor),others=rows.filter(r=>!r.sensor);
  return `<h2 class="section">Sensors</h2>
    ${group('Sensors','While armed, one turning on (a door opening, someone detected) or going offline is an alarm. A sensor that’s off is ignored: nothing is logged.',sensors)}
    ${group('Other devices','Switches, plugs and the rest: these alarm only by going offline.',others)}`;
}
function settingsHtml(){
  if(!alarm.status)return `${headHtml('Settings','When the alarm arms, and what it watches')}<p class="empty">${alarm.error?esc(alarm.error):'Loading…'}</p>`;
  const dis=alarm.busy?' disabled':'';
  const periods=alarm.periods.map((p,i)=>`<li class="mini"><span><b class="period-days">${daysLabel(p.days)}</b> <span class="mono">${p.start} – ${p.end}</span>${p.end<p.start?' <small class="label" style="display:inline">next day</small>':''}</span>
      <button class="btn ghost" data-act="del-period" data-i="${i}" aria-label="Remove ${daysLabel(p.days)} ${p.start} to ${p.end}"${dis}>Remove</button></li>`).join('');
  const today=todayStr();
  const aways=alarm.away.map(a=>`<li class="mini"><span>${shortDate(a.from)}${a.to!==a.from?` – ${shortDate(a.to)}`:''}${a.note?` · ${esc(a.note)}`:''}${a.from<=today&&today<=a.to?' <b class="on">now</b>':a.to<today?' <b>past</b>':''}</span>
      <button class="btn ghost" data-act="del-away" data-id="${a.id}" aria-label="Remove away ${a.from} to ${a.to}"${dis}>Remove</button></li>`).join('');
  return `${headHtml('Settings','When the alarm arms, and what it watches')}
    ${alarm.error?`<p class="note err-note" role="alert">${esc(alarm.error)}</p>`:''}
    <h2 class="section">Armed periods</h2>
    <article class="panel-card">
      ${weekBarHtml()}
      ${periods?`<ul class="minis">${periods}</ul>`:'<p class="note">No periods yet. The alarm only arms on away days or by hand.</p>'}
      ${dayChipsHtml(dis)}
      <div class="tp-fields">
        ${timeFieldHtml('start','From')}
        <span class="tp-arrow" aria-hidden="true">→</span>
        ${timeFieldHtml('end','To')}
        <button class="btn primary" data-act="add-period"${dis||(picker.start===picker.end||!picker.days.length?' disabled':'')}>Add</button>
      </div>
      ${picker.open?timePickerHtml(picker.open):''}
      <p class="note">${periodNote()} Times are the box's clock.</p>
    </article>

    <h2 class="section">Away from home</h2>
    <article class="panel-card">
      ${aways?`<ul class="minis">${aways}</ul>`:'<p class="note">No away days. On these days the alarm stays armed all day.</p>'}
      ${calendarHtml()}
      <div class="cal-foot">
        <p class="cal-sum">${picker.from?`<b>${shortDate(picker.from)}${picker.to&&picker.to!==picker.from?` – ${shortDate(picker.to)}`:''}</b> · ${dayCount(picker.from,picker.to||picker.from)} ${dayCount(picker.from,picker.to||picker.from)===1?'day':'days'}`:'Tap the first day you’re away, then the last.'}</p>
        <input class="field" type="text" id="away-note" maxlength="200" placeholder="Note, e.g. trip" value="${esc(picker.note)}" aria-label="Note">
        <button class="btn primary" data-act="add-away"${dis||(picker.from?'':' disabled')}>Add away days</button>
      </div>
    </article>
    ${sensorsHtml(dis)}`;
}
function bindAlarm(){
  panel.querySelectorAll('[data-act]').forEach(b=>b.onclick=()=>{
    const a=b.dataset.act;
    if(a==='arm'||a==='disarm')alarmDo(()=>api('',{method:'POST',body:JSON.stringify({armed:a==='arm'})}));
    else if(a==='clear-siren')alarmDo(()=>api('/siren',{method:'DELETE'}));
    else if(a==='follow')alarmDo(()=>api('/override',{method:'DELETE'}));
    else if(a==='del-period'){const list=alarm.periods.filter((_,i)=>i!==+b.dataset.i).map(({start,end,days})=>({start,end,days}));
      alarmDo(()=>api('/periods',{method:'PUT',body:JSON.stringify(list)}));}
    else if(a==='del-away')alarmDo(()=>api(`/away/${b.dataset.id}`,{method:'DELETE'}));
    else if(a==='dev-arm'){const armed=b.getAttribute('aria-pressed')!=='true';
      alarmDo(()=>api(`/devices/${encodeURIComponent(b.dataset.id)}`,{method:'PUT',body:JSON.stringify({armed})}));}
    else if(a==='day'){const d=b.dataset.v;picker.days=picker.days.includes(d)?picker.days.filter(x=>x!==d):[...picker.days,d];render();}
    else if(a==='days'){picker.days=[...PRESETS[b.dataset.v]];render();}
    else if(a==='tp-open'){picker.open=picker.open===b.dataset.v?null:b.dataset.v;picker.fresh=true;render();}
    else if(a==='tp-close'){picker.open=null;render();}
    else if(a==='tp-h'){picker[picker.open]=`${b.dataset.v}:${picker[picker.open].slice(3)}`;render();}
    else if(a==='tp-m'){picker[picker.open]=`${picker[picker.open].slice(0,2)}:${b.dataset.v}`;picker.open=picker.open==='start'?'end':null;render();}
    else if(a==='add-period'){if(picker.start===picker.end)return;
      if(!picker.days.length)return;
      const list=[...alarm.periods.map(({start,end,days})=>({start,end,days})),{start:picker.start,end:picker.end,days:picker.days}];picker.open=null;
      alarmDo(()=>api('/periods',{method:'PUT',body:JSON.stringify(list)}));}
    else if(a==='cal-prev'||a==='cal-next'){const [y,m]=picker.month.split('-').map(Number),d=new Date(y,m-1+(a==='cal-next'?1:-1),1);
      picker.month=`${d.getFullYear()}-${pad2(d.getMonth()+1)}`;render();}
    else if(a==='cal-day'){const d=b.dataset.v;
      if(!picker.from||picker.to||d<picker.from){picker.from=d;picker.to=null;}else picker.to=d;render();}
    else if(a==='add-away'){if(!picker.from)return;const body={from:picker.from,to:picker.to||picker.from,...(picker.note.trim()?{note:picker.note.trim()}:{})};
      picker.from=picker.to=null;picker.note='';alarmDo(()=>api('/away',{method:'POST',body:JSON.stringify(body)}));}
    else if(a==='more')moreAlarms();
    else if(a==='go-settings')goPage('settings');
  });
  const note=panel.querySelector('#away-note');
  if(note)note.oninput=()=>{picker.note=note.value;};
}
/* ---------- Automations tab: the scripts (src/automations.ts), an editor for one, and its log ----------
   The editor is CodeMirror, loaded from esm.sh the first time a script is opened; if that fails, a plain text box.
   Its host is marked data-keep so the live redraws (morph) never touch it. */
const auto={list:null,error:null,busy:false,open:null,saved:null,draft:null,dirty:false,codeErr:null,msg:null,
  logs:[],logsMore:false,logsLoading:false,refOpen:false,editor:null,editorFor:null,editorState:'none'};
const LOG_PAGE=200;
async function autoApi(path,opts={}){
  const r=await fetch('api/automations'+path,{...opts,headers:opts.body?{'content-type':'application/json'}:{}});
  if(r.status===204)return null;
  const j=await r.json().catch(()=>null);
  if(!r.ok)throw new Error(j?.error||j?.message||`HTTP ${r.status}`);
  return j;
}
async function loadAutomations(){
  try{auto.list=await autoApi('');auto.error=null;}catch(err){auto.error=`Couldn't load the automations: ${err.message}`;}
  render();
}
const autoById=id=>auto.list?.find(a=>a.id===id)||null;
const STARTER=`// Runs once when saved: set up triggers here. The reference is below the log.
// at("19:00", () => turnOn("Porch light"));
`;
function openAutomation(id){
  if(id===auto.open)return;
  if(!leaveEditor())return;
  const a=id==='new'?null:autoById(id);
  auto.open=id; auto.saved=a?{name:a.name,code:a.code}:{name:'',code:STARTER}; auto.draft={...auto.saved,name:a?a.name:'New automation'};
  auto.dirty=!a; auto.codeErr=null; auto.msg=null; auto.logs=[]; auto.logsMore=false;
  if(a)loadLogs();
  panel.scrollTop=0; render();
}
/** close the editor; false when there are unsaved changes and the user wants to keep them */
function leaveEditor(){
  if(auto.open===null)return true;
  if(auto.dirty&&!confirm(`Discard the unsaved changes to "${auto.draft.name}"?`))return false;
  auto.editor?.destroy(); auto.editor=null; auto.editorFor=null; auto.editorState='none';
  auto.open=null; auto.dirty=false; auto.codeErr=null; auto.msg=null;
  return true;
}
addEventListener('beforeunload',e=>{if(auto.dirty)e.preventDefault();});
async function loadLogs(older=false){
  const id=auto.open; if(typeof id!=='number'||auto.logsLoading)return;
  auto.logsLoading=true; render();
  try{
    const before=older&&auto.logs.length?`&before=${auto.logs.at(-1).id}`:'';
    const items=await autoApi(`/${id}/logs?limit=${LOG_PAGE}${before}`);
    if(auto.open!==id)return;
    auto.logs=older?[...auto.logs,...items]:items; auto.logsMore=items.length===LOG_PAGE;
  }catch(err){auto.msg={err:true,text:`Couldn't load the log: ${err.message}`};}
  finally{auto.logsLoading=false;render();}
}
function setDraft(patch){
  Object.assign(auto.draft,patch);
  auto.dirty=auto.open==='new'||auto.draft.name!==auto.saved.name||auto.draft.code!==auto.saved.code;
  if(patch.code!==undefined)auto.codeErr=null;
  render();
}
async function autoDo(fn){
  if(auto.busy)return; auto.busy=true; auto.msg=null; render();
  try{await fn();}catch(err){auto.msg={err:true,text:err.message};}
  auto.busy=false; render();
}
const upsert=a=>{if(!auto.list)return;const i=auto.list.findIndex(x=>x.id===a.id);if(i<0)auto.list.push(a);else auto.list[i]=a;auto.list.sort((x,y)=>x.name.localeCompare(y.name,undefined,{sensitivity:'base'})||x.id-y.id);};
function saveAutomation(){
  const name=auto.draft.name.trim();
  if(!name){auto.msg={err:true,text:'Give it a name.'};render();return;}
  autoDo(async()=>{
    const isNew=auto.open==='new', code=auto.draft.code;
    const body=isNew?{name,code}:{...(name!==auto.saved.name?{name}:{}),...(code!==auto.saved.code?{code}:{})};
    if(!isNew&&!Object.keys(body).length){auto.dirty=false;return;}
    let a;
    try{a=await autoApi(isNew?'':`/${auto.open}`,{method:isNew?'POST':'PATCH',body:JSON.stringify(body)});}
    catch(err){if(/^line \d+/.test(err.message)){auto.codeErr=err.message;markLine(+err.message.match(/^line (\d+)/)[1]);return;}throw err;}
    upsert(a);
    if(isNew){auto.open=a.id;auto.editorFor=a.id;}
    auto.saved={name:a.name,code:a.code}; auto.draft={...auto.saved}; auto.dirty=false; auto.codeErr=null;
    auto.msg={text:body.code!==undefined||isNew?(a.enabled?'Saved and restarted.':'Saved. It is turned off, so it isn’t running.'):'Saved.'};
    if(isNew)loadLogs();
  });
}
function markLine(n){
  const v=auto.editor; if(!v||!v.state)return;
  const line=v.state.doc.line(Math.min(Math.max(1,n),v.state.doc.lines));
  v.dispatch({selection:{anchor:line.from,head:line.to},scrollIntoView:true}); v.focus();
}

/* the editor */
const CM_DEPS='deps=@codemirror/state@6.7.6,@codemirror/view@6.44.2,@codemirror/language@6.13.1,@codemirror/autocomplete@6.20.4,@codemirror/commands@6.11.2';
let cmLib=null;
const loadCM=()=>cmLib??=Promise.all([
  import(`https://esm.sh/codemirror@6.0.2?${CM_DEPS}`),
  import(`https://esm.sh/@codemirror/lang-javascript@6.2.5?${CM_DEPS}`),
]).then(([cm,js])=>({...cm,...js}));
function mountEditor(){
  const host=panel.querySelector('#cm-host');
  if(!host||auto.open===null)return;
  if(auto.editorFor===auto.open&&host.firstChild)return;
  auto.editor?.destroy(); auto.editor=null; host.textContent='';
  const id=auto.open; auto.editorFor=id;
  // ⌘S / Ctrl+S saves, from CodeMirror or the plain box; caught on the host so neither has to know
  host.onkeydown=e=>{if((e.metaKey||e.ctrlKey)&&!e.altKey&&e.key.toLowerCase()==='s'){e.preventDefault();if(auto.dirty&&!auto.busy)saveAutomation();}};
  if(auto.editorState==='failed'){plainEditor(host);return;}
  auto.editorState='loading'; host.innerHTML='<p class="note cm-wait">Loading the editor…</p>';
  loadCM().then(({EditorView,basicSetup,javascript,javascriptLanguage})=>{
    if(auto.open!==id||!host.isConnected)return;
    host.textContent='';
    auto.editor=new EditorView({parent:host,doc:auto.draft.code,extensions:[
      basicSetup,javascript(),javascriptLanguage.data.of({autocomplete:scriptCompletions}),
      EditorView.updateListener.of(u=>{if(u.docChanged)setDraft({code:u.state.doc.toString()});}),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({'aria-label':'Script'}),
    ]});
    auto.editorState='ready'; render();
  }).catch(err=>{
    console.warn('code editor:',err); auto.editorState='failed'; cmLib=null;
    if(auto.open===id&&host.isConnected)plainEditor(host);
    render();
  });
}
function plainEditor(host){
  host.textContent='';
  const t=document.createElement('textarea');
  t.className='field mono cm-plain'; t.spellcheck=false; t.value=auto.draft.code; t.setAttribute('aria-label','Script');
  t.oninput=()=>setDraft({code:t.value});
  host.appendChild(t);
  auto.editor={destroy(){},focus(){t.focus();},state:null};
}

/* what the editor suggests: device names inside the quotes of a call that takes one, the script API elsewhere */
const NAME_CALL=/\b(on|state|entity|online|turnOn|turnOff|toggle|setSpeed|setMode|setSetting|onOffline|onOnline)\(\s*\[?(?:\s*["'`][^"'`]*["'`]\s*,)*\s*["'`][^"'`]*$/;
function nameOptions(device){
  const out=new Map();
  for(const d of live.devices.values()){
    if(device){out.set(d.label,{label:d.label,detail:d.id,type:'variable'});continue;}
    for(const e of entitiesOf(d.id)){
      if(e.diagnostic||objOf(e)==='switch_siren_on')continue;
      const l=loadOf(e);
      if(l?.label)out.set(l.label,{label:l.label,detail:`${KIND[l.kind]?.name||l.kind} · ${ROOM_BY_ID[l.room||d.room]?.name||d.label}`,type:'variable',boost:2});
      const full=`${d.label}/${e.name}`, v=e.value===null||e.value===undefined?'no reading':`${e.value}${e.unit?' '+e.unit:''}`;
      out.set(full,{label:full,detail:v,type:'text'});
    }
  }
  return [...out.values()];
}
function scriptCompletions(ctx){
  const line=ctx.state.doc.lineAt(ctx.pos), before=line.text.slice(0,ctx.pos-line.from);
  const m=before.match(NAME_CALL);
  if(m){const q=before.search(/["'`][^"'`]*$/);
    return {from:line.from+q+1,options:nameOptions(m[1]==='onOffline'||m[1]==='onOnline'),validFor:/^[^"'`]*$/};}
  if(/["'`][^"'`]*$/.test(before))return null;
  const w=ctx.matchBefore(/[\w.]+/);
  if(!w||(w.from===w.to&&!ctx.explicit))return null;
  return {from:w.from,options:SCRIPT_API.flatMap(([,items])=>items).map(([sig,gets,what])=>({label:sig.match(/^[\w.]+/)[0],detail:sig.slice(sig.match(/^[\w.]+/)[0].length),info:gets?`${what} Callback gets ${gets}.`:what,type:'function'})),validFor:/^[\w.]*$/};
}

/* the quick reference under the log; AUTOMATIONS.md has the whole of it */
const SCRIPT_API=[
  ['Triggers',[
    ['on(name, callback)','(value, previous, change)','Every change of its value.'],
    ['on(name, match, callback)','(value, previous, change)','When it becomes match: a value like true or "Auto", or a test like v => v > 1000.'],
    ['on(name, match, { for: "10m" }, callback)','(value, previous, change)','Once it has matched for that long.'],
    ['at("HH:MM", [days], callback)','(now)','At a time. Days: "weekdays", "weekends", "mon,fri" or ["sat","sun"].'],
    ['every("5m", callback)','(now)','Again and again, at least 1 s apart.'],
    ['onAlarm(callback)','(armed, status)','The alarm armed or disarmed.'],
    ['onOffline([device], callback)','(device)','A device went offline; leave out the device for any.'],
    ['onOnline([device], callback)','(device)','A device came back.'],
  ]],
  ['Reading',[
    ['state(name)','','Its value now: true/false, a number or text; null before it reports.'],
    ['entity(name)','','Everything about it: label, room, unit, value, online…'],
    ['online(name)','','Whether its device is online.'],
    ['lights(...rooms)','','The lights in those rooms (all with none). Also fans(), purifiers(), appliances().'],
    ['cameras()','','Each camera’s Person sensor.'],
  ]],
  ['Actions',[
    ['turnOn(names)','','Switch on one name or a list. Also turnOff(), toggle().'],
    ['setSpeed(names, speed)','','A fan’s speed, from 1; turns it on.'],
    ['setMode(names, mode)','','The air purifier’s mode: Manual, Sleep, Auto or Pet.'],
    ['setSetting(name, value)','','A board setting: true/false or an option.'],
    ['notify(title, [message], [{ priority }])','','A push notification; priority 1 to 5.'],
    ['alarm.arm()','','Or alarm.disarm(). Read alarm.armed, alarm.away, alarm.ringing.'],
  ]],
  ['Helpers',[
    ['wait("5m")','','await it to pause this callback.'],
    ['between("22:00", "06:00")','','Whether the clock is in that span.'],
    ['isDay("weekdays")','','Whether today is one of those days.'],
    ['log(...values)','','A line in the log.'],
    ['store.set(key, value)','','Kept across restarts; store.get(key) reads it back.'],
  ]],
];
function referenceHtml(){
  return `<article class="panel-card auto-ref">
    <p class="note">Name things as on the Devices tab: an appliance (<code>"Porch light"</code>) or <code>"Device/Reading"</code> (<code>"Living room board/CO2"</code>). The editor suggests them inside the quotes.</p>
    ${SCRIPT_API.map(([group,items])=>`<h3 class="ref-group">${group}</h3><dl class="ref">${items.map(([sig,gets,what])=>
      `<dt><code>${esc(sig)}</code></dt><dd>${esc(what)}${gets?` Callback gets <code>${esc(gets)}</code>.`:''}</dd>`).join('')}</dl>`).join('')}
    <p class="note"><code>change</code> has the entity’s <code>label</code>, <code>deviceLabel</code>, <code>room</code>, <code>unit</code>, <code>previous</code> and <code>at</code>. <a href="api/automations/reference" target="_blank" rel="noopener">The full reference</a> has every field, the limits and examples.</p>
  </article>`;
}

/* the page */
const AUTO_WORD={running:'Running',stopped:'Off',error:'Stopped'};
function autoStatus(a){return `<span class="status${a.state==='running'?' up':a.state==='error'?' down':''}">${AUTO_WORD[a.state]}</span>`;}
function autoSummary(list){
  if(!list.length)return 'Scripts that work the house';
  const run=list.filter(a=>a.state==='running').length, bad=list.filter(a=>a.state==='error').length;
  return [`${run} of ${list.length} running`,bad?`${bad} stopped by an error`:''].filter(Boolean).join(' · ');
}
function automationsHtml(){
  if(auto.open!==null)return autoEditorHtml();
  const list=auto.list;
  if(!list)return `${headHtml('Automations','Scripts that work the house')}${auto.error
    ?`<div class="empty" role="alert">${esc(auto.error)} <button class="btn ghost inline" data-act="auto-reload">Try again</button></div>`
    :'<p class="empty">Loading…</p>'}`;
  const rows=list.map(a=>`<li><button class="row auto-row${a.state==='error'?' bad':''}" data-act="auto-open" data-id="${a.id}">
      <span class="ico${a.state==='running'?'':' off'}">${IMG('automation')}</span>
      <span><span class="name">${esc(a.name)}</span><span class="read">${a.state==='error'?esc(a.error||'Stopped by an error'):a.state==='stopped'?'Turned off':`Saved ${ago(a.updatedAt)}`}</span></span>
      ${autoStatus(a)}</button></li>`).join('');
  return `${headHtml('Automations',autoSummary(list))}
    <div class="actions"><button class="btn primary" data-act="auto-new">New automation</button></div>
    ${auto.error?`<p class="note err-note" role="alert">${esc(auto.error)}</p>`:''}
    ${rows?`<ul class="rows">${rows}</ul>`:'<p class="empty">No automations yet. A script can switch lights and fans at set times, when a sensor changes, or when the alarm arms.</p>'}`;
}
function autoEditorHtml(){
  const a=typeof auto.open==='number'?autoById(auto.open):null, isNew=auto.open==='new', dis=auto.busy?' disabled':'';
  if(!isNew&&!a)return `${headHtml('Automations','')}<p class="empty">This automation was deleted. <button class="btn ghost inline" data-act="auto-back">Back to the list</button></p>`;
  const state=isNew?'<span class="status">Not saved yet</span>':autoStatus(a);
  const why=a?.state==='error'?`<p class="note err-note" role="alert">${esc(a.error)}. Fix it and save, or restart it.</p>`
    :a?.state==='stopped'?'<p class="note">Turned off: its triggers don’t run.</p>':'';
  const logs=auto.logs.map(l=>{const d=new Date(l.at),today=new Date().toDateString()===d.toDateString();
    return `<li class="log-line ${l.level}"><time class="mono" datetime="${d.toISOString()}">${today?'':d.toLocaleDateString(undefined,{day:'numeric',month:'short'})+' '}${d.toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit',second:'2-digit'})}</time><span>${esc(l.message)}</span></li>`;}).join('');
  return `<div class="auto-top">
      <button class="btn ghost back" data-act="auto-back">‹ Automations</button>
      <div class="auto-title"><h1>${esc(auto.draft.name||'Untitled')}${auto.dirty?' <span class="dirty" title="Unsaved changes">·</span>':''}</h1>${state}</div>
    </div>
    <article class="panel-card auto-edit">
      <label class="auto-name"><span class="label">Name</span><input class="field" id="auto-name" maxlength="80" value="${esc(auto.draft.name)}"></label>
      <div class="auto-why">${why}</div>
      <div class="cm-host" id="cm-host" data-keep></div>
      <div class="auto-msg" aria-live="polite">${auto.codeErr?`<p class="note err-note" role="alert">Not saved: ${esc(auto.codeErr)}</p>`
        :auto.msg?`<p class="note${auto.msg.err?' err-note':''}">${esc(auto.msg.text)}</p>`:''}</div>
      <div class="actions">
        <button class="btn primary" data-act="auto-save"${auto.dirty?dis:' disabled'}>${isNew?'Save and run':'Save'}</button>
        ${auto.dirty&&!isNew?`<button class="btn ghost" data-act="auto-revert"${dis}>Discard changes</button>`:''}
        ${a?`<button class="btn" data-act="auto-toggle"${dis}>${a.enabled?'Turn off':'Turn on'}</button>`:''}
        ${a?.enabled?`<button class="btn ghost" data-act="auto-restart"${dis}>Restart</button>`:''}
        ${a?`<button class="btn ghost danger" data-act="auto-delete"${dis}>Delete</button>`:''}
      </div>
      <p class="note">${navigator.platform?.startsWith('Mac')?'⌘':'Ctrl+'}S saves. Saving the code restarts the script.</p>
    </article>
    <h2 class="section">Log</h2>
    ${isNew?'<p class="empty">Its log starts when it’s saved: what it logs, every action, and any error with its line.</p>'
      :logs?`<ol class="auto-log" role="log" aria-label="Log, newest first">${logs}</ol>${auto.logsMore?`<button class="btn ghost more" data-act="auto-more"${auto.logsLoading?' disabled':''}>Show older</button>`:''}`
      :`<p class="empty">${auto.logsLoading?'Loading…':'Nothing logged yet.'}</p>`}
    <h2 class="section">Script reference</h2>
    <button class="btn ghost ref-toggle" data-act="auto-ref" aria-expanded="${auto.refOpen}">${auto.refOpen?'Hide the reference':'Show triggers, callbacks and actions'}</button>
    ${auto.refOpen?referenceHtml():''}`;
}
function bindAutomations(){
  panel.querySelectorAll('[data-act]').forEach(b=>b.onclick=()=>{
    const act=b.dataset.act, id=auto.open;
    if(act==='auto-open')openAutomation(+b.dataset.id);
    else if(act==='auto-new')openAutomation('new');
    else if(act==='auto-back'){if(leaveEditor()){loadAutomations();render();}}
    else if(act==='auto-reload')loadAutomations();
    else if(act==='auto-save')saveAutomation();
    else if(act==='auto-revert'){auto.draft={...auto.saved};auto.dirty=false;auto.codeErr=null;auto.editor?.destroy();auto.editor=null;auto.editorFor=null;render();}
    else if(act==='auto-toggle')autoDo(async()=>{const a=autoById(id);const r=await autoApi(`/${id}`,{method:'PATCH',body:JSON.stringify({enabled:!a.enabled})});upsert(r);});
    else if(act==='auto-restart')autoDo(async()=>{upsert(await autoApi(`/${id}/restart`,{method:'POST'}));auto.msg={text:'Restarted.'};});
    else if(act==='auto-delete'){const a=autoById(id);
      if(a&&confirm(`Delete "${a.name}"? Its log and stored values go with it.`))autoDo(async()=>{await autoApi(`/${id}`,{method:'DELETE'});
        auto.list=auto.list.filter(x=>x.id!==id);auto.dirty=false;leaveEditor();});}
    else if(act==='auto-more')loadLogs(true);
    else if(act==='auto-ref'){auto.refOpen=!auto.refOpen;render();}
  });
  const name=panel.querySelector('#auto-name');
  if(name)name.oninput=()=>setDraft({name:name.value});
  mountEditor();
}
/** live: a script's state, a script gone, a log line */
function applyAutomation(msg){
  if(msg.type==='automation')upsert(msg.automation);
  else if(msg.type==='automation-removed'){if(auto.list)auto.list=auto.list.filter(a=>a.id!==msg.id);}
  else if(msg.type==='automation-log'&&msg.log.automationId===auto.open&&!auto.logs.some(l=>l.id===msg.log.id)){
    auto.logs.unshift(msg.log); if(auto.logs.length>1000)auto.logs.length=1000;}
}

/* The panel is patched in place, not replaced: replacing it (innerHTML) under a scrolling list jumps the scroll back,
   and swaps buttons out from under a click. Elements are matched by position, so an unchanged page touches nothing. */
function morph(el,html){
  const t=document.createElement('template'); t.innerHTML=html;
  patchKids(el,t.content);
}
function patchKids(a,b){
  const an=[...a.childNodes], bn=[...b.childNodes];
  bn.forEach((n,i)=>{if(i<an.length)patchNode(an[i],n);else a.appendChild(n);});
  for(let i=bn.length;i<an.length;i++)an[i].remove();
}
function patchNode(a,b){
  if(a.nodeType!==b.nodeType||a.nodeName!==b.nodeName){a.replaceWith(b);return;}
  if(a.nodeType===1&&a.hasAttribute('data-keep')&&b.hasAttribute('data-keep'))return; // owned by its own code (the script editor)
  if(a.nodeType!==1){if(a.nodeValue!==b.nodeValue)a.nodeValue=b.nodeValue;return;}
  for(const {name} of [...a.attributes])if(!b.hasAttribute(name))a.removeAttribute(name);
  for(const {name,value} of [...b.attributes])if(a.getAttribute(name)!==value)a.setAttribute(name,value);
  // a field's live value isn't its attribute: set it, except under the caret
  if((a.tagName==='INPUT'||a.tagName==='SELECT'||a.tagName==='TEXTAREA')&&a!==document.activeElement){
    if(a.type==='checkbox'||a.type==='radio')a.checked=b.checked; else if(a.value!==b.value)a.value=b.value;
  }
  patchKids(a,b);
}
function renderPanel(){
  // keep keyboard focus across live re-renders
  const f=document.activeElement, fid=f&&panel.contains(f)?(f.dataset?.id||f.dataset?.room||f.dataset?.sw||f.dataset?.tab||(f.classList.contains('dev-row')?f.dataset.dev:null)||f.dataset?.roomcard):null;
  // the device search: typing redraws the list under it, so put the caret back where it was
  const caret=f&&f.id==='dev-q'&&panel.contains(f)?[f.selectionStart,f.selectionEnd]:null;
  panel.classList.toggle('wide',page==='automations');
  if(page==='automations'){
    const html=automationsHtml();
    if(panel._html!==html){panel._html=html; morph(panel,html);}
    bindAutomations();
    if(f?.dataset?.act&&!panel.contains(f)){const q=[['act',f.dataset.act],['id',f.dataset.id]].filter(([,v])=>v).map(([k,v])=>`[data-${k}="${CSS.escape(v)}"]`).join('');
      panel.querySelector(q)?.focus();}
    return;
  }
  if(page==='alarm'||page==='settings'){
    // a form being filled in survives live updates; the page redraws only when its content changes
    const typing=f&&panel.contains(f)&&f.matches('input');
    if(typing)return; // the note field: don't redraw under the caret (its text is kept in pick.note)
    const html=page==='alarm'?alarmHtml():settingsHtml();
    if(panel._html===html)return;
    panel._html=html; morph(panel,html);
    bindAlarm();
    if(f?.dataset?.act){const q=[['act',f.dataset.act],['id',f.dataset.id],['v',f.dataset.v]].filter(([,v])=>v).map(([k,v])=>`[data-${k}="${CSS.escape(v)}"]`).join('');
      panel.querySelector(q)?.focus();}
    return;
  }
  // the device form: don't redraw under the caret or an open dropdown (its values are kept in `edit`)
  if(page==='devices'&&edit.id&&!edit.busy&&f&&panel.contains(f)&&f.closest('.dev-edit')&&f.matches('input,select'))return;
  const html=page==='devices'?devicesHtml():page==='climate'?climateHtml():page==='solar'?solarHtml():page==='printer'?printerHtml():overviewHtml();
  if(panel._html===html)return;
  panel._html=html; morph(panel,html);
  if(page==='devices')bindDevices();
  panel.querySelectorAll('.row').forEach(b=>b.onclick=()=>{const r=ROOM_BY_ID[b.dataset.id];select(r===sel?null:r);});
  panel.querySelectorAll('.mini[data-room]').forEach(b=>b.onclick=()=>select(ROOM_BY_ID[b.dataset.room]));
  if(caret){const i=panel.querySelector('#dev-q');if(i){i.focus();i.setSelectionRange(...caret);}}
  else if(fid)panel.querySelector(`[data-id="${CSS.escape(fid)}"],[data-room="${CSS.escape(fid)}"],[data-sw="${CSS.escape(fid)}"],.tabs [data-tab="${CSS.escape(fid)}"],.dev-row[data-dev="${CSS.escape(fid)}"],[data-roomcard="${CSS.escape(fid)}"]`)?.focus();
}

/* ---------- the selected room card ---------- */
const card=document.getElementById('room-card');
function renderCard(){
  if(!sel){card.hidden=true;delete card.dataset.room;return;}
  const r=sel,ds=devicesIn(r),s=roomState(r);
  const cells=ds.flatMap(d=>{
    const off=d.available===false;
    return cardEntitiesOf(d.id).filter(e=>!e.command&&!e.setting).map(e=>{
      // distance only updates while someone is in range, so once the room is clear its last value is stale
      const stale=e===distanceOf(d.id)&&occupancyOf(d.id)?.value===false;
      const isOcc=OCC.includes(e.deviceClass||'');
      const v=stale?'—':e===distanceOf(d.id)&&typeof e.value==='number'?metres(e.value):formatValue(e);
      const cls=off||stale||e.value===null?'dim':isOcc&&e.value===true?'on':'';
      return `<div class="cell"><span class="label">${isOcc?'Presence':esc(e.name)}</span><strong class="${cls}">${esc(v)}</strong></div>`;
    });
  }).join('');
  const changed=s.at||Math.max(0,...ds.flatMap(d=>cardEntitiesOf(d.id).filter(e=>!e.command).map(e=>e.at||0)))||null;
  const ops=OPENINGS.filter(o=>o.room===r.id);
  // the header (with the close button) is rebuilt only when the room changes: live readings
  // arrive several times a second, and replacing the button mid-click would swallow the click
  if(card.dataset.room!==r.id){
    card.dataset.room=r.id;
    card.innerHTML=`<div class="rc-head"><span class="ico"></span>
      <div><strong>${esc(r.name)}</strong><small>${LVNAME[r.lv]} · ${r.area.toFixed(1)} m²</small></div>
      <button class="close" aria-label="Close ${esc(r.name)}">${ICON.close}</button></div><div class="rc-body"></div><div class="rc-sw"></div>`;
    card.querySelector('.ico').innerHTML=roomIcon(r);
    card.querySelector('.close').onclick=()=>select(null);
  }
  card.querySelector('.ico').className=`ico ${s.st==='on'?'on':s.st==='offline'?'off':''}`;
  const body=card.querySelector('.rc-body');
  const html=`${ds.length?`<div class="cells">${cells||'<p class="note">No readings yet.</p>'}</div>
      ${s.st==='offline'?'<p class="note">An offline board’s last reading isn’t counted as someone being there.</p>':''}
      <div class="rc-foot">${statusHtml(ds)}<span>${changed?ago(changed):''}</span></div>`
    :`<p class="note">No presence sensor here. To add one, set <code>"room": "${r.id}"</code> for it in <code>layout.json</code>.</p>`}
    ${ops.length?`<div class="ops"><span class="label">Doors and windows</span><ul class="minis">${ops.map(o=>{const st=openingState(o).st;
      return `<li class="mini" title="${o.id}"><span>${esc(o.name)}</span><b class="${isAlert(st)?'on':st==='closed'?'ok':''}">${OWORD[st]}</b></li>`;}).join('')}</ul></div>`:''}`;
  if(body._html!==html){body._html=html;body.innerHTML=html;}
  // lights and fans in their own box: the readings above change every second, these only when switched
  const list=appliances(r), swEl=card.querySelector('.rc-sw');
  const swHtml=list.length?`<div class="ops"><span class="label">Lights, fans and air</span><ul class="appls">${list.map(a=>applianceRow(a,false)).join('')}</ul>
    ${sw.error?`<p class="note err-note" role="alert">${esc(sw.error)}</p>`:''}</div>`:'';
  if(swEl._html!==swHtml){
    const fk=card.contains(document.activeElement)?document.activeElement.dataset?.sw:null;
    swEl._html=swHtml;swEl.innerHTML=swHtml;
    if(fk)swEl.querySelector(`[data-sw="${CSS.escape(fk)}"]`)?.focus();
  }
  card.hidden=false;
}

/* ---------- tags over the 3D view ---------- */
const tagsEl=document.getElementById('tags'); let tags=[];
// tags are kept by key and only their contents change: readings arrive several times a second,
// and swapping the button out mid-click would swallow the click
const tagEls=new Map(); let tagSeen=new Set();
function addTag(key,r,v,cls,label,html){
  let el=tagEls.get(key);
  if(!el){el=document.createElement('button');tagEls.set(key,el);}
  el.onclick=()=>select(r===sel?null:r);
  const c='tag'+cls+(r===sel?' sel':'');
  if(el.className!==c)el.className=c;
  if(el.getAttribute('aria-label')!==label)el.setAttribute('aria-label',label);
  if(el._html!==html){el._html=html;el.innerHTML=html;}
  if(el.parentNode!==tagsEl)tagsEl.appendChild(el); // moving a node mid-click loses the click too
  tags.push({r,el,v}); tagSeen.add(key);
}
function buildTags(){
  tags=[]; tagSeen=new Set();
  // only what isn't in its normal state gets a bubble: an occupied room, or a sensor that's offline (from the whole-house
  // view too). The selected room keeps its name, so a click still says where you are.
  ROOMS.filter(r=>{const st=roomState(r).st;return (st==='on'||st==='offline')&&(r.lv===view||view==='out')||r===sel;}).forEach(r=>{
    const s=roomState(r),sensor=s.st!=='none';
    const y=(r.y!==undefined?r.y+40:r.lv==='u'?UB+(sensor?160:40):r.lv==='g'?(sensor?150:30):40)/100;
    addTag('room:'+r.id,r,new THREE.Vector3(r.c[0]/100,y,r.c[1]/100),sensor?(s.st==='on'?' on':s.st==='clear'?'':' off'):' quiet',`${r.name}: ${WORD[s.st]}`,
      sensor?`<span class="bubble">${roomIcon(r)}<span><b>${WORD[s.st]}${s.st==='on'&&typeof s.dist==='number'?' · '+metres(s.dist):''}</b><small>${esc(r.name)}</small></span></span><span class="pin"></span>`
        :`<span class="bubble">${roomIcon(r)}<span>${esc(r.name)}</span></span>`);
  });
  // a door or window only while it's open, shaking (vibration) or its sensor is offline, on its floor and from the whole-house view
  OPENINGS.filter(o=>{const st=openingState(o).st;return (o.lv===view||view==='out')&&(isAlert(st)||st==='offline');}).forEach(o=>{
    const st=openingState(o).st;
    addTag('op:'+o.id,ROOM_BY_ID[o.room],o.tagAt,isAlert(st)?' on':st==='closed'?' shut':' off',`${o.name}: ${OWORD[st]}`,
      `<span class="bubble">${openingIcon(o,st)}<span><b>${OWORD[st]}</b><small>${esc(o.name)}</small></span></span><span class="pin"></span>`);
  });
  tagEls.forEach((el,k)=>{if(!tagSeen.has(k)){el.remove();tagEls.delete(k);}});
}
const tmp=new THREE.Vector3();
function placeTags(w,h){
  tags.forEach(t=>{tmp.copy(t.v).project(camera);
    const vis=tmp.z<1&&tmp.x>-1.1&&tmp.x<1.1&&tmp.y>-1.1&&tmp.y<1.1;
    t.el.style.display=vis?'flex':'none';
    if(vis){t.el.style.left=((tmp.x+1)/2*w)+'px';t.el.style.top=((1-tmp.y)/2*h)+'px';}
  });
}

/* ---------- connection status ---------- */
let lastReading=null;
function renderLink(){
  const el=document.getElementById('link'), up=live.connected&&live.brokerUp;
  el.className='link'+(up?' up':live.everConnected?' down':'');
  const t=(!live.connected?(live.everConnected?'Reconnecting':'Connecting'):live.brokerUp?'Connected':'Broker down')+(lastReading?` · last reading ${ago(lastReading)}`:'');
  el.title=t; document.getElementById('link-text').textContent=t;
}

// coalesce bursts of updates (distance arrives up to once a second per board) into one redraw
let pending=false;
function render(){
  if(pending)return; pending=true;
  requestAnimationFrame(()=>{pending=false;readWeather();paint();renderPanel();renderCard();buildTags();renderLink();});
}

/* ---------- weather: rain and clouds over the house, from the sensors ----------
   - rain: the rain sensor's flag (Zigbee2MQTT `rain`); how hard, from its `rain_intensity` (mV: ~10 dry, ~1300 to
     ~3200 wet), as the share of streaks drawn
   - clouds: in daylight (the solar inverter producing), how far the rain sensor's light cell's 20-minute average is
     below today's maximum: 90% of it or more is clear, 40% or less overcast. Rain makes it at least mostly cloudy.
     At night, without daylight to compare, only rain brings clouds.
   Shown in the whole-house view only (rain would fall through the cut-away floors). Clouds dim the sun and sky and grey
   the background; in a partly cloudy sky the sun now and then dims as a cloud passes in front of it.
   - day and night: the solar inverter's status (producing or starting: day; standby: night). While it's offline or
     shut down, the light cell's 20-minute average (over 1500 lx: day), and without that either, the clock (07:00–19:00).
     Night darkens the sky to a deep blue, turns the sun into a dim, cool moonlight and, in the whole-house view, shows
     stars where the clouds don't cover them, so the lit rooms' lamps stand out. In every view: the floors get darker
     too, but not so dark they can't be read. */
const weather={rain:0,cloud:0,night:0,shown:{rain:0,cloud:0,night:0}};
const entityEnding=suffix=>[...live.entities.values()].find(e=>e.id.endsWith(suffix)&&live.devices.get(e.device)?.available!==false);
function readWeather(){
  const flag=entityEnding('/rain'),mv=entityEnding('/rain_intensity')?.value;
  const raining=flag?.value===true;
  weather.rain=raining?Math.min(1,Math.max(.3,(typeof mv==='number'?mv:1500)/3000)):0;
  const status=live.entities.get('solar/status')?.value;
  const avg=entityEnding('/illuminance_average_20min')?.value,max=entityEnding('/illuminance_maximum_today')?.value;
  const solarUp=live.devices.get('solar')?.available!==false;
  const h=new Date().getHours();
  const daylight=solarUp&&typeof status==='string'&&/^(Producing|Starting)/.test(status)?true
    :solarUp&&typeof status==='string'&&status.startsWith('Standby')?false
    :typeof avg==='number'?avg>1500:h>=7&&h<19;
  weather.night=daylight?0:1;
  let cloud=0;
  if(daylight&&typeof avg==='number'&&typeof max==='number'&&max>0)cloud=Math.min(1,Math.max(0,(.9-avg/max)/.5));
  weather.cloud=raining?Math.max(cloud,.75):cloud;
  // a preview without waiting for the weather: ?wx_rain=0..1&wx_cloud=0..1 overrides the sensors
  const q=new URLSearchParams(location.search);
  if(q.has('wx_rain'))weather.rain=Math.min(1,Math.max(0,+q.get('wx_rain')||0));
  if(q.has('wx_cloud'))weather.cloud=Math.min(1,Math.max(0,+q.get('wx_cloud')||0));
  if(q.has('wx_night'))weather.night=Math.min(1,Math.max(0,+q.get('wx_night')||0));
}
const WX=G.wx=new THREE.Group(); scene.add(WX); // in metres, like the camera
// rain: short streaks falling in a box around the house and garden
const DROPS=2400,RAIN={x0:-12,x1:22,z0:-16,z1:28,top:18};
const dropPos=new Float32Array(DROPS*6),dropY=new Float32Array(DROPS);
for(let i=0;i<DROPS;i++){const x=RAIN.x0+Math.random()*(RAIN.x1-RAIN.x0),z=RAIN.z0+Math.random()*(RAIN.z1-RAIN.z0);
  dropY[i]=Math.random()*RAIN.top;dropPos.set([x,0,z,x-.04,0,z-.02],i*6);}
const rainGeo=new THREE.BufferGeometry();rainGeo.setAttribute('position',new THREE.BufferAttribute(dropPos,3));
const rainLines=new THREE.LineSegments(rainGeo,new THREE.LineBasicMaterial({color:0x8fa6bd,transparent:true,opacity:.55,depthWrite:false}));
rainLines.frustumCulled=false; WX.add(rainLines);
// clouds: soft puffs of a radial-gradient sprite, drifting slowly round the house
const puffTex=(()=>{const c=document.createElement('canvas');c.width=c.height=128;const q=c.getContext('2d');
  const g=q.createRadialGradient(64,64,4,64,64,62);g.addColorStop(0,'rgba(255,255,255,1)');g.addColorStop(.55,'rgba(255,255,255,.75)');g.addColorStop(1,'rgba(255,255,255,0)');
  q.fillStyle=g;q.fillRect(0,0,128,128);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace||undefined;return t;})();
const CLOUDS=[];
for(let i=0;i<10;i++){
  const cl=new THREE.Group(),mat=new THREE.SpriteMaterial({map:puffTex,transparent:true,opacity:0,depthWrite:false,color:0xffffff});
  const n=5+Math.floor(Math.random()*4);
  for(let k=0;k<n;k++){const sp=new THREE.Sprite(mat),r=3+Math.random()*3.5;sp.scale.set(r*1.6,r,1);
    sp.position.set((k-n/2)*2.2+Math.random(),Math.random()*1.4,Math.random()*3-1.5);cl.add(sp);}
  // a ring around the house (centre ~(4,7) m), 26..44 m out and 4..9 m up: on the horizon whichever way the camera turns
  const a=i/10*Math.PI*2+Math.random()*.4,d=26+Math.random()*18;
  cl.position.set(4+Math.cos(a)*d,4+Math.random()*5,7+Math.sin(a)*d);
  cl.userData={mat,rank:(i*7%10)/10+Math.random()*.08,angle:a,dist:d,speed:(.006+Math.random()*.008)};CLOUDS.push(cl);WX.add(cl);
}
// stars: points on a dome far round the house, a fixed pixel size whatever the zoom
const starGeo=new THREE.BufferGeometry(),STARS=500,starPos=new Float32Array(STARS*3);
for(let i=0;i<STARS;i++){const a=Math.random()*Math.PI*2,el=Math.asin(.08+Math.random()*.92),R=150;
  starPos.set([4+Math.cos(a)*Math.cos(el)*R,Math.sin(el)*R,7+Math.sin(a)*Math.cos(el)*R],i*3);}
starGeo.setAttribute('position',new THREE.BufferAttribute(starPos,3));
const stars=new THREE.Points(starGeo,new THREE.PointsMaterial({color:0xdfe7ff,size:1.6,sizeAttenuation:false,transparent:true,opacity:0,depthWrite:false}));
stars.frustumCulled=false; scene.add(stars);
// passing clouds: in a partly cloudy sky the sun now and then goes behind one, dimming the light for a few seconds
// (three r128 can't soften real shadows, and the dashboard mostly looks down on the house, where little sky shows)
let wxClock=0;
let bgRef=scene.background,sceneBase=bgRef.clone(); // the theme's colour (readTheme swaps in a new one)
const SUN0=sun.intensity,SKY0=sky.intensity,grey=new THREE.Color(0x8d969e),white=new THREE.Color(0xffffff);
// night: moonlight from the sun's side, a blue sky light, a deep blue background (greyer under cloud)
const SUNC=sun.color.clone(),SKYC=sky.color.clone(),GROUNDC=sky.groundColor.clone();
const MOONC=new THREE.Color(0xa9bde0),NSKYC=new THREE.Color(0x6f84b0),NGROUNDC=new THREE.Color(0x3a4050);
const MOON0=.2,NSKY0=.5,NIGHT_BG=new THREE.Color(0x0e1626),NIGHT_CLOUD_BG=new THREE.Color(0x272c35),nightGrey=new THREE.Color(0x3c434e);
const nightBg=new THREE.Color();
function stepWeather(dt){
  WX.visible=view==='out';
  // ease towards the sensors' state, so a change fades in over a few seconds
  const k=Math.min(1,dt*.6);
  weather.shown.rain+=(weather.rain-weather.shown.rain)*k; weather.shown.cloud+=(weather.cloud-weather.shown.cloud)*k;
  // dusk and dawn take longer, ~10 s
  weather.shown.night+=(weather.night-weather.shown.night)*Math.min(1,dt*.3);
  const r=weather.shown.rain,c=weather.shown.cloud,nt=weather.shown.night;
  if(!noMotion.matches)wxClock+=dt;
  // two slow waves; their peaks are the clouds crossing the sun, more often and deeper the cloudier it is (not overcast)
  const crossing=Math.max(0,Math.sin(wxClock*.21)*Math.sin(wxClock*.077+1)-(1-c)*.6)/(.4+c*.6);
  const behind=c<.75?Math.min(1,crossing*1.6)*c:0;
  const day=1-nt;
  sun.intensity=SUN0*(1-.65*c)*(1-.55*behind)*day+MOON0*(1-.8*c)*nt; sun.color.copy(SUNC).lerp(MOONC,nt);
  sky.intensity=SKY0*(1-.25*c)*day+NSKY0*(1-.2*c)*nt; sky.color.copy(SKYC).lerp(NSKYC,nt); sky.groundColor.copy(GROUNDC).lerp(NGROUNDC,nt);
  if(scene.background!==bgRef){bgRef=scene.background;sceneBase=bgRef.clone();}
  nightBg.copy(NIGHT_BG).lerp(NIGHT_CLOUD_BG,c);
  scene.background.copy(sceneBase).lerp(grey,.45*c).lerp(nightBg,nt);
  stars.visible=view==='out'&&nt>.01; stars.material.opacity=.9*nt*Math.max(0,1-c*1.3);
  for(const cl of CLOUDS){const u=cl.userData,on=Math.min(1,Math.max(0,(c-u.rank*.85)*4));
    u.mat.opacity=.85*on; u.mat.color.copy(white).lerp(grey,Math.min(1,r*1.5+c*.35)).lerp(nightGrey,nt*.85); cl.visible=on>0;
    if(!noMotion.matches){u.angle+=u.speed*dt*(1+c); cl.position.x=4+Math.cos(u.angle)*u.dist; cl.position.z=7+Math.sin(u.angle)*u.dist;}}
  const n=Math.round(DROPS*r); rainGeo.setDrawRange(0,n*2); rainLines.visible=n>0;
  if(n>0){
    const fall=noMotion.matches?0:dt*(10+6*r);
    for(let i=0;i<n;i++){let y=dropY[i]-fall; if(y<0)y+=RAIN.top; dropY[i]=y; dropPos[i*6+1]=y+.42; dropPos[i*6+4]=y;}
    rainGeo.attributes.position.needsUpdate=true;
  }
}

/* ---------- picking and controls ---------- */
const ray=new THREE.Raycaster(),ptr=new THREE.Vector2(); let down=null;
function pick(e){
  const b=renderer.domElement.getBoundingClientRect();
  ptr.set(((e.clientX-b.left)/b.width)*2-1,-((e.clientY-b.top)/b.height)*2+1);
  ray.setFromCamera(ptr,camera);
  const hit=ray.intersectObjects(ROOMS.filter(r=>r.mesh.visible).map(r=>r.mesh))[0];
  return hit?hit.object.userData.room:null;
}
renderer.domElement.addEventListener('pointerdown',e=>{down=[e.clientX,e.clientY];});
renderer.domElement.addEventListener('pointermove',e=>{
  if(e.pointerType!=='mouse')return;
  const r=pick(e); if(r!==hover){hover=r;paint();renderer.domElement.style.cursor=r?'pointer':'';}
});
renderer.domElement.addEventListener('pointerup',e=>{
  if(!down)return; const moved=Math.hypot(e.clientX-down[0],e.clientY-down[1]); down=null;
  if(moved>6)return;
  const r=pick(e);
  if(r)select(r===sel?null:r);
  else if(view==='out'&&ray.intersectObjects([G.roof,G.g,G.u],true).length){setView('g');}
});
addEventListener('keydown',e=>{if(e.key==='Escape'&&sel)select(null);});
document.querySelectorAll('.seg button').forEach(b=>b.onclick=()=>{sel=null;setView(b.dataset.view);});
function zoom(f){
  const off=camera.position.clone().sub(controls.target).multiplyScalar(f);
  off.setLength(Math.min(controls.maxDistance,Math.max(controls.minDistance,off.length())));
  flyTo(controls.target.clone().add(off).toArray(),controls.target.toArray(),300);
}
document.getElementById('zoom-in').onclick=()=>zoom(.75);
document.getElementById('zoom-out').onclick=()=>zoom(1/.75);
document.getElementById('reset').onclick=()=>{sel=null;const p=PRESET[view];flyTo(p.pos,p.tgt);render();};
function goPage(p){
  if(page==='automations'&&p!=='automations'&&!leaveEditor())return;
  page=p;
  if(p==='automations')loadAutomations();
  if(p==='alarm'||p==='settings')loadAlarm();
  if(p==='climate')loadClimate();
  if(p==='solar')loadSolar();
  if(p==='printer'){loadPrinter();loadPrinterPower();}
  document.querySelectorAll('button.rail-btn').forEach(x=>x.dataset.page===p?x.setAttribute('aria-current','page'):x.removeAttribute('aria-current'));
  panel.scrollTop=0; render();
  if(panel.getBoundingClientRect().top<0)panel.scrollIntoView(); // on a phone the whole page scrolls: start the new page at its top
}
document.querySelectorAll('button.rail-btn').forEach(b=>b.onclick=()=>goPage(b.dataset.page));

/* ---------- live connection ---------- */
function apply(msg){
  const seen=t=>{if(t)lastReading=Math.max(lastReading||0,t);};
  if(msg.type==='snapshot'){
    live.brokerUp=msg.connected;
    live.devices=new Map(msg.devices.map(d=>[d.id,d]));
    live.entities=new Map(msg.entities.map(e=>[e.id,asReading(e)]));
    msg.entities.forEach(e=>seen(e.at)); msg.devices.forEach(d=>seen(d.availableAt));
    if(msg.alarm){alarm.status=msg.alarm;if(page==='alarm'||page==='settings')loadAlarm();}
  } else if(msg.type==='device'){live.devices.set(msg.device.id,msg.device);seen(msg.device.availableAt);refreshLogSoon();}
  else if(msg.type==='device-removed'){live.devices.delete(msg.id);refreshLogSoon();}
  else if(msg.type==='entity'){
    const was=live.entities.get(msg.entity.id);
    if(sw.busy.has(msg.entity.id)&&(was?.value!==msg.entity.value||was?.speed!==msg.entity.speed))sw.busy.delete(msg.entity.id);
    // a fan's mode and speed change together: a mode, or a speed it already had in another mode, is answered by its mode select
    if(msg.entity.options&&was?.value!==msg.entity.value)for(const e of entitiesOf(msg.entity.device))if(modeOf(e)?.id===msg.entity.id)sw.busy.delete(e.id);
    live.entities.set(msg.entity.id,asReading(msg.entity));seen(msg.entity.at);refreshLogSoon();}
  else if(msg.type==='alarm'){alarm.status=msg.alarm;if(page==='alarm'||page==='settings')loadAlarm();}
  else if(msg.type==='broker')live.brokerUp=msg.connected;
  else if(msg.type.startsWith('automation'))applyAutomation(msg);
  render();
}
function connect(){
  const es=new EventSource('api/events');
  es.onopen=()=>{live.connected=live.everConnected=true;render();};
  es.onmessage=ev=>apply(JSON.parse(ev.data));
  es.onerror=()=>{live.connected=false;render();}; // EventSource retries by itself
}
setInterval(render,30_000); // keeps the clock and every "… ago" current

/* ---------- loop ---------- */
// On wide screens the panels cover the left of the stage, so the house is drawn centred in the free part.
const LEFT_COVER=16+72+16+392;
function resize(){
  const w=stage.clientWidth,h=stage.clientHeight; if(!w||!h)return;
  renderer.setSize(w,h,false); camera.aspect=w/h;
  if(w>820)camera.setViewOffset(w,h,-Math.round(Math.min(LEFT_COVER,w*.45)/2),0,w,h); else camera.clearViewOffset();
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage); resize();
const compass=document.getElementById('compass');
const ease=t=>t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2;
let lastFrame=null;
function loop(now){
  if(tween){
    const k=Math.min(1,(now-tween.t0)/tween.ms),e=ease(k);
    camera.position.lerpVectors(tween.p0,tween.p1,e); controls.target.lerpVectors(tween.q0,tween.q1,e);
    if(k>=1)tween=null;
  }
  const dt=Math.min(.1,(now-(lastFrame??now))/1000); lastFrame=now;
  stepLamps(); stepFans(dt); stepSwings(); stepShakes(now); stepWeather(dt); controls.update(); renderer.render(scene,camera);
  placeTags(stage.clientWidth,stage.clientHeight);
  // the plan's north is -z: on screen it sits at the camera's azimuth, clockwise from up
  compass.style.transform=`rotate(${controls.getAzimuthalAngle()}rad)`;
  requestAnimationFrame(loop);
}
camera.position.set(...PRESET.out.pos); controls.target.set(...PRESET.out.tgt);
applyVisibility(); markView(); render();
bindSwitches(panel); bindSwitches(card);
connect();
requestAnimationFrame(loop);
})();
