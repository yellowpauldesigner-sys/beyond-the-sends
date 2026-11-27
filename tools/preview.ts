import { buildLayout } from '../src/layout';
import { sampleCamera, SUN_AZ, SUN_EL } from '../src/camera';
const sharp = require('sharp');
const courses = +(process.argv[2] || 40);
const L = buildLayout(courses);
console.log('courses', courses, 'count', L.count, 'coreComplete', L.coreComplete, 'module', L.module);
let mx = 0, mn = 9; for (let i = 0; i < L.count; i++) { const r = L.size[i*4+3] / L.size[i*4]; mx = Math.max(mx, r); mn = Math.min(mn, r); }
console.log('width ratio C/A range', mn.toFixed(3), mx.toFixed(3));
const sun = [-Math.cos(SUN_EL)*Math.sin(SUN_AZ), Math.sin(SUN_EL), Math.cos(SUN_EL)*Math.cos(SUN_AZ)];
const rot = (q:number[], v:number[]) => { const [x,y,z,w]=q; const [vx,vy,vz]=v;
  const tx=2*(y*vz-z*vy), ty=2*(z*vx-x*vz), tz=2*(x*vy-y*vx);
  return [vx+w*tx+(y*tz-z*ty), vy+w*ty+(z*tx-x*tz), vz+w*tz+(x*ty-y*tx)]; };
async function render(name:string, state:'A'|'F'|'C', p:number, over?:{pos:number[],tgt:number[],fov:number}) {
  const W=1280,H=720; const cam = over || sampleCamera(p,{pos:[0,0,0],tgt:[0,0,0],fov:0});
  const f=[cam.tgt[0]-cam.pos[0],cam.tgt[1]-cam.pos[1],cam.tgt[2]-cam.pos[2]]; const fl=Math.hypot(...f); f.forEach((_,i)=>f[i]/=fl);
  const r=[ -f[2],0,f[0] ]; const rl=Math.hypot(...r); r.forEach((_,i)=>r[i]/=rl); // right = f x up
  const rr=[f[1]*0-f[2]*1, f[2]*0-f[0]*0, f[0]*1-f[1]*0]; const rrl=Math.hypot(...rr); const R=rr.map(v=>v/rrl);
  const U=[R[1]*f[2]-R[2]*f[1], R[2]*f[0]-R[0]*f[2], R[0]*f[1]-R[1]*f[0]];
  const fl2 = (H/2)/Math.tan(cam.fov*Math.PI/360);
  const proj=(v:number[])=>{ const d=[v[0]-cam.pos[0],v[1]-cam.pos[1],v[2]-cam.pos[2]]; const z=d[0]*f[0]+d[1]*f[1]+d[2]*f[2]; if(z<0.5) return null; return [W/2+ (d[0]*R[0]+d[1]*R[1]+d[2]*R[2])*fl2/z, H/2-(d[0]*U[0]+d[1]*U[1]+d[2]*U[2])*fl2/z, z]; };
  const polys:{z:number,s:string}[]=[];
  const faces=[[[1,0,0],[0,1,0],[0,0,1]],[[-1,0,0],[0,1,0],[0,0,1]],[[0,1,0],[1,0,0],[0,0,1]],[[0,-1,0],[1,0,0],[0,0,1]],[[0,0,1],[1,0,0],[0,1,0]],[[0,0,-1],[1,0,0],[0,1,0]]];
  for(let i=0;i<L.count;i++){
    const pos = state==='A'?L.posA.subarray(i*3,i*3+3): state==='F'?L.posF.subarray(i*3,i*3+3):L.posC.subarray(i*3,i*3+3);
    const q = Array.from(state==='C'?L.quatC.subarray(i*4,i*4+4):L.quatA.subarray(i*4,i*4+4));
    const sz=[state==='C'?L.size[i*4+3]:L.size[i*4], L.size[i*4+1], L.size[i*4+2]];
    faces.forEach((F,fi)=>{ const n=rot(q,F[0]); const c=[pos[0]+rot(q,[F[0][0]*sz[0]/2,F[0][1]*sz[1]/2,F[0][2]*sz[2]/2])[0],0,0];
      const cc=rot(q,[F[0][0]*sz[0]/2,F[0][1]*sz[1]/2,F[0][2]*sz[2]/2]); const C=[pos[0]+cc[0],pos[1]+cc[1],pos[2]+cc[2]];
      const vd=[C[0]-cam.pos[0],C[1]-cam.pos[1],C[2]-cam.pos[2]]; if(vd[0]*n[0]+vd[1]*n[1]+vd[2]*n[2]>=0) return;
      const pts:number[][]=[]; for(const [a,b] of [[-1,-1],[1,-1],[1,1],[-1,1]]){ const loc=[0,0,0]; for(let k=0;k<3;k++) loc[k]=(F[0][k]+a*F[1][k]+b*F[2][k])*sz[k]/2; const w=rot(q,loc); const pr=proj([pos[0]+w[0],pos[1]+w[1],pos[2]+w[2]]); if(!pr) return; pts.push(pr);} 
      const lam=Math.max(0,n[0]*sun[0]+n[1]*sun[1]+n[2]*sun[2]); const tint=0.9+0.2*L.misc[i*4+1]; let v=(0.32+0.75*lam)*tint; if(fi===5&&L.misc[i*4+2]>0.5) v*=0.8;
      const col=`rgb(${Math.min(255,v*225|0)},${Math.min(255,v*195|0)},${Math.min(255,v*150|0)})`;
      polys.push({z:(pts[0][2]+pts[1][2]+pts[2][2]+pts[3][2])/4, s:`<polygon points="${pts.map(p=>p[0].toFixed(1)+','+p[1].toFixed(1)).join(' ')}" fill="${col}" stroke="#3a2c20" stroke-width="0.3"/>`}); });
  }
  polys.sort((a,b)=>b.z-a.z);
  const hz = H/2 + (cam.pos[1]-0)*0 ; const hp = proj([cam.pos[0]+f[0]*5000, 0, cam.pos[2]+f[2]*5000]);
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#9db0c0"/><rect y="${hp?hp[1]:H/2}" width="100%" height="${H}" fill="#c49a6c"/>${polys.map(p=>p.s).join('')}</svg>`;
  await sharp(Buffer.from(svg)).png().toFile(`out/${name}.png`);
}
(async()=>{
  await render('A_hero','A',0);
  await render('F_mid','F',0.42);
  await render('C_legacy','C',0.8);
  await render('C_inside','C',1.0);
  await render('C_aerial','C',0,{pos:[-70,60,40],tgt:[0,8,-66],fov:40});
  await render('C_pass','C',0.93);
})();
