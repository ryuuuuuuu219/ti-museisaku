import type { BattleState, Point } from '../sim/battle';
import { range } from '../sim/formulas';
import { COMBAT_RULES } from '../sim/catalog';
import { ENEMY_RADIUS } from '../sim/definitions';
const colors={water:'#60a5fa',fire:'#fb7185',lightning:'#facc15'};
export function createBattleRenderer(canvas:HTMLCanvasElement){
 const context=canvas.getContext('2d');if(!context)throw new Error('Canvas unavailable');const c=context;
 let scale=1,width=1,height=1;
 function draw(state:BattleState|null){
  const rect=canvas.getBoundingClientRect(),ratio=window.devicePixelRatio||1;width=rect.width;height=rect.height;
  const w=Math.round(width*ratio),h=Math.round(height*ratio);if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
  const radius=state?range(state.config.rangeLevel):500;
  // Camera margin is presentation only; it changes neither range nor hit radius.
  scale=Math.min(width,height)/(radius*2.5);
  c.setTransform(ratio,0,0,ratio,0,0);c.fillStyle='#101a23';c.fillRect(0,0,width,height);
  c.save();c.translate(width/2,height/2);c.scale(scale,-scale);
  c.strokeStyle='#2a414c';c.lineWidth=1/scale;c.beginPath();c.arc(0,0,radius,0,Math.PI*2);c.stroke();
  c.fillStyle='#b5ded8';c.beginPath();c.arc(0,0,COMBAT_RULES.towerRadius,0,Math.PI*2);c.fill();
  c.fillStyle='#101a23';c.fillRect(-10,-10,20,20);
  if(state){
   for(const enemy of state.enemies){
    c.save();c.translate(enemy.position.x,enemy.position.y);c.scale(1,-1);
    c.strokeStyle=state.priority===enemy.id?'#facc15':'#4b6973';c.lineWidth=1/scale;c.beginPath();c.arc(0,0,ENEMY_RADIUS,0,Math.PI*2);c.stroke();
    c.fillStyle='#e3edf0';c.textAlign='center';c.textBaseline='middle';c.font='30px sans-serif';c.fillText(enemy.glyph,0,0);c.restore();
   }
   for(const b of state.bullets){c.fillStyle=colors[b.element];c.beginPath();c.arc(b.position.x,b.position.y,4/scale,0,Math.PI*2);c.fill();}
  }
  c.restore();canvas.dataset.rendered='true';canvas.dataset.tick=String(state?.tick??0);canvas.dataset.status=state?.status??'prepare';
 }
 return {draw,project:(x:number,y:number):Point=>({x:(x-width/2)/scale,y:(height/2-y)/scale})};
}
