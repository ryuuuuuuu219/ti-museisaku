import type { Element } from './input';
import { FIXED_STEP_SECONDS as DT } from './step';
import { createSeededRandom } from './random';
import { ENEMY_RADIUS } from './definitions';
import { baseDamage, bulletSpeed, criticalChance, criticalMultiplier, health, range, recovery, shotsPerSecond, tier } from './formulas';
import { add, compare, magnitude, minimum, multiply, subtract, type Magnitude } from './numeric';
export interface Point {readonly x:number;readonly y:number}
export interface BattleConfig {
 readonly mode:'test';readonly seed:number;readonly tier:number;readonly element:Element;
 readonly towerRadius:number;readonly recoveryPeriodSeconds:number;readonly firstShotDelaySeconds:number;
 readonly healthLevel:number;readonly recoveryLevel:number;readonly damageLevel:number;readonly rangeLevel:number;readonly speedLevel:number;
 readonly criticalLevel:number;readonly criticalPowerLevel:number;readonly shotA:number;readonly shotB:number;
}
export interface Enemy {readonly id:number;readonly position:Point;readonly hp:Magnitude;readonly damage:Magnitude;readonly speed:number;readonly glyph:string;readonly baseShotMultiplier:number}
export interface Bullet {readonly id:number;readonly position:Point;readonly velocity:Point;readonly remaining:number;readonly damage:Magnitude;readonly element:Element}
export type Command = {readonly type:'element';readonly element:Element}|{readonly type:'select';readonly point:Point}|{readonly type:'withdraw'}|{readonly type:'spawn-test';readonly enemy:Enemy};
export interface BattleState {readonly config:BattleConfig;readonly tick:number;readonly status:'battle'|'failed'|'withdrawn';readonly hp:Magnitude;readonly element:Element;readonly priority:number|null;readonly enemies:readonly Enemy[];readonly bullets:readonly Bullet[];readonly nextShot:number;readonly shots:number;readonly hits:number;readonly contacts:number;readonly kills:number;readonly rng:number}
export function freeze<T>(value:T):T {if(value&&typeof value==='object'){Object.freeze(value);for(const child of Object.values(value))freeze(child);}return value;}
function point(p:Point):boolean{return Number.isFinite(p.x)&&Number.isFinite(p.y);}
export function createBattle(config:BattleConfig):BattleState {
 tier(config.tier);createSeededRandom(config.seed);
 if(config.mode!=='test'||!['water','fire','lightning'].includes(config.element))throw new Error('Explicit test configuration required');
 for(const v of [config.towerRadius,config.firstShotDelaySeconds])if(!Number.isFinite(v)||v<0)throw new RangeError('Missing radius or initial shot timing');
 if(!Number.isFinite(config.recoveryPeriodSeconds)||config.recoveryPeriodSeconds<=0)throw new RangeError('Recovery time unit required');
 health(config.healthLevel);recovery(config.recoveryLevel);baseDamage(config.damageLevel);range(config.rangeLevel);bulletSpeed(config.speedLevel);criticalChance(config.criticalLevel);criticalMultiplier(config.criticalPowerLevel);shotsPerSecond(config.shotA,config.shotB);
 return freeze({config:{...config},tick:0,status:'battle',hp:health(config.healthLevel),element:config.element,priority:null,enemies:[],bullets:[],nextShot:config.firstShotDelaySeconds,shots:0,hits:0,contacts:0,kills:0,rng:config.seed});
}
function distance(p:Point):number{return Math.hypot(p.x,p.y);}
export function selectTarget(enemies:readonly Enemy[],priority:number|null,radius:number):Enemy|undefined {
 const candidates=enemies.filter(e=>distance(e.position)<=radius&&e.hp.m>0);
 return candidates.find(e=>e.id===priority)??[...candidates].sort((a,b)=>distance(a.position)-distance(b.position)||a.id-b.id)[0];
}
/** Earliest segment-circle intersection, inclusive boundaries. Point projectile. */
export function intersect(start:Point,end:Point,center:Point,radius:number):number|null {
 const x=start.x-center.x,y=start.y-center.y,dx=end.x-start.x,dy=end.y-start.y;
 const c=x*x+y*y-radius*radius;if(c<=0)return 0;
 const a=dx*dx+dy*dy;if(a===0)return null;
 const b=2*(x*dx+y*dy),d=b*b-4*a*c;if(d<0)return null;
 const t=(-b-Math.sqrt(d))/(2*a);return t>=0&&t<=1?t:null;
}
export function advanceBattle(previous:BattleState,commands:readonly Command[]):BattleState {
 if(previous.status!=='battle')return previous;
 let state={...previous,enemies:previous.enemies.map(e=>({...e,position:{...e.position}})),bullets:previous.bullets.map(b=>({...b,position:{...b.position},velocity:{...b.velocity}}))};
 for(const cmd of commands){
 if(cmd.type==='withdraw')return freeze({...state,status:'withdrawn' as const});
 if(cmd.type==='element')state.element=cmd.element;
 if(cmd.type==='select'){
  if(!point(cmd.point))throw new Error('Invalid selection');
  state.priority=[...state.enemies].filter(e=>Math.hypot(e.position.x-cmd.point.x,e.position.y-cmd.point.y)<=ENEMY_RADIUS).sort((a,b)=>Math.hypot(a.position.x-cmd.point.x,a.position.y-cmd.point.y)-Math.hypot(b.position.x-cmd.point.x,b.position.y-cmd.point.y)||a.id-b.id)[0]?.id??null;
 }
 if(cmd.type==='spawn-test'){
  const e=cmd.enemy;if(!Number.isSafeInteger(e.id)||state.enemies.some(x=>x.id===e.id)||!point(e.position)||!Number.isFinite(e.speed)||e.speed<0||!Number.isFinite(e.baseShotMultiplier)||e.baseShotMultiplier<=0||e.hp.m<=0)throw new Error('Invalid test enemy');
  state.enemies.push({...e,position:{...e.position}});
 }
 }
 const cfg=state.config,time=state.tick*DT,shotRange=range(cfg.rangeLevel),speed=bulletSpeed(cfg.speedLevel);
 const target=selectTarget(state.enemies,state.priority,shotRange);
 if(!target)state.nextShot=Math.max(state.nextShot,time);
 while(target&&time>=state.nextShot){
  const n=distance(target.position);const rng=createSeededRandom(state.rng),draw=rng();state.rng=draw*0x1_0000_0000;
  const damage=multiply(baseDamage(cfg.damageLevel),magnitude(draw<criticalChance(cfg.criticalLevel)?criticalMultiplier(cfg.criticalPowerLevel):1));
  state.bullets.push({id:state.shots,position:{x:0,y:0},velocity:n===0?{x:speed,y:0}:{x:target.position.x/n*speed,y:target.position.y/n*speed},remaining:shotRange,damage,element:state.element});
  state.shots++;state.nextShot+=1/shotsPerSecond(cfg.shotA,cfg.shotB);
 }
 const oldPositions=new Map(state.enemies.map(e=>[e.id,e.position]));
 state.enemies=state.enemies.map(e=>{const n=distance(e.position),travel=Math.min(n,e.speed*DT);return {...e,position:n===0?e.position:{x:e.position.x*(1-travel/n),y:e.position.y*(1-travel/n)}};});
 const survivors:typeof state.bullets=[];
 for(const b of state.bullets){
  const travel=Math.min(b.remaining,speed*DT),fraction=travel/(speed*DT);
  const end={x:b.position.x+b.velocity.x*DT*fraction,y:b.position.y+b.velocity.y*DT*fraction};
  const collisions=state.enemies.filter(e=>e.hp.m>0).map(e=>{const old=oldPositions.get(e.id)!;
   const enemyEnd={x:old.x+(e.position.x-old.x)*fraction,y:old.y+(e.position.y-old.y)*fraction};
   return {enemy:e,t:intersect({x:b.position.x-old.x,y:b.position.y-old.y},{x:end.x-enemyEnd.x,y:end.y-enemyEnd.y},{x:0,y:0},ENEMY_RADIUS)};
  }).filter((x):x is {enemy:typeof state.enemies[number];t:number}=>x.t!==null).sort((a,b)=>a.t-b.t||a.enemy.id-b.enemy.id);
  const hit=collisions[0];if(hit){state.hits++;state.enemies=state.enemies.map(e=>e.id===hit.enemy.id?{...e,hp:subtract(e.hp,multiply(b.damage,magnitude(e.baseShotMultiplier)))}:e);}
  else if(b.remaining>travel)survivors.push({...b,position:end,remaining:b.remaining-travel});
 }
 state.bullets=survivors;
 state.kills+=state.enemies.filter(e=>e.hp.m===0).length;state.enemies=state.enemies.filter(e=>e.hp.m>0);
 // Contact is consumed once; lethal contact precedes recovery in this test harness.
 for(const e of state.enemies.filter(e=>distance(e.position)<=cfg.towerRadius+ENEMY_RADIUS).sort((a,b)=>a.id-b.id)){
  state.hp=subtract(state.hp,e.damage);state.contacts++;state.enemies=state.enemies.filter(x=>x.id!==e.id);
 }
 if(state.priority!==null&&!state.enemies.some(e=>e.id===state.priority))state.priority=null;
 if(compare(state.hp,magnitude(0))<=0)return freeze({...state,tick:state.tick+1,status:'failed' as const});
 state.hp=minimum(health(cfg.healthLevel),add(state.hp,multiply(recovery(cfg.recoveryLevel),magnitude(DT/cfg.recoveryPeriodSeconds))));
 return freeze({...state,tick:state.tick+1});
}
