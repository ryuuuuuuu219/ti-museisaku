import type { Element } from './input';
import { FIXED_STEP_SECONDS as DT } from './step';
import { createSeededRandom } from './random';
import { ENEMY_RADIUS } from './definitions';
import { COMBAT_RULES, upgradeCatalog, type CombatLevels } from './catalog';
import { additionalBurst, additionalChance, additionalCount, baseDamage, bulletSpeed, criticalChance, criticalMultiplier, health, level, range, recovery, shotsPerSecond, spreadDegrees, tier } from './formulas';
import { add, compare, magnitude, minimum, multiply, subtract, type Magnitude } from './numeric';

export interface Point { readonly x:number; readonly y:number }
export interface BattleConfig extends CombatLevels {
  readonly mode:'test'; readonly seed:number; readonly tier:number; readonly element:Element;
}
export interface Enemy {
  readonly id:number; readonly position:Point; readonly hp:Magnitude; readonly damage:Magnitude;
  readonly speed:number; readonly glyph:string; readonly baseShotMultiplier:number;
}
export interface Bullet {
  readonly id:number; readonly position:Point; readonly velocity:Point; readonly remaining:number;
  readonly damage:Magnitude; readonly element:Element; readonly shotId:number; readonly branchId:number; readonly critical:boolean;
}
export type Command = {readonly type:'element';readonly element:Element}
  | {readonly type:'select';readonly point:Point} | {readonly type:'withdraw'} | {readonly type:'spawn-test';readonly enemy:Enemy};
export interface BattleState {
  readonly config:BattleConfig; readonly tick:number; readonly status:'battle'|'failed'|'withdrawn';
  readonly hp:Magnitude; readonly element:Element; readonly priority:number|null;
  readonly enemies:readonly Enemy[]; readonly bullets:readonly Bullet[]; readonly nextShot:number;
  readonly shots:number; readonly additionalShots:number; readonly projectiles:number;
  readonly hits:number; readonly contacts:number; readonly kills:number; readonly rng:number;
}
export function freeze<T>(value:T):T {
  if(value&&typeof value==='object'){Object.freeze(value);for(const child of Object.values(value))freeze(child);}
  return value;
}
function point(p:Point):boolean { return Number.isFinite(p.x)&&Number.isFinite(p.y); }
export function createBattle(config:BattleConfig):BattleState {
  tier(config.tier);createSeededRandom(config.seed);
  if(config.mode!=='test'||!['water','fire','lightning'].includes(config.element))throw new Error('Explicit Phase01 test host configuration required');
  for(const [key,,cap] of upgradeCatalog){level(config[key]);if(cap!==null&&config[key]>cap)throw new RangeError(`${key}: adopted level cap exceeded`);}
  return freeze({config:{...config},tick:0,status:'battle',hp:health(config.healthLevel),element:config.element,
    priority:null,enemies:[],bullets:[],nextShot:COMBAT_RULES.initialShotDelay,shots:0,additionalShots:0,projectiles:0,hits:0,contacts:0,kills:0,rng:config.seed});
}
function distance(p:Point):number { return Math.hypot(p.x,p.y); }
export function selectTarget(enemies:readonly Enemy[],priority:number|null,radius:number):Enemy|undefined {
  const candidates=enemies.filter(e=>distance(e.position)<=radius&&e.hp.m>0);
  return candidates.find(e=>e.id===priority)??[...candidates].sort((a,b)=>distance(a.position)-distance(b.position)||a.id-b.id)[0];
}
/** Earliest point-segment / circle intersection; inclusive boundary. */
export function intersect(start:Point,end:Point,center:Point,radius:number):number|null {
  const x=start.x-center.x,y=start.y-center.y,dx=end.x-start.x,dy=end.y-start.y;
  const c=x*x+y*y-radius*radius;if(c<=0)return 0;
  const a=dx*dx+dy*dy;if(a===0)return null;
  const b=2*(x*dx+y*dy),d=b*b-4*a*c;if(d<0)return null;
  const t=(-b-Math.sqrt(d))/(2*a);return t>=0&&t<=1?t:null;
}
export function advanceBattle(previous:BattleState,commands:readonly Command[]):BattleState {
  if(previous.status!=='battle')return previous;
  if(!Number.isSafeInteger(previous.tick+1))throw new RangeError('Simulation tick exceeds implementation capacity');
  let state={...previous,enemies:previous.enemies.map(e=>({...e,position:{...e.position}})),bullets:previous.bullets.map(b=>({...b,position:{...b.position},velocity:{...b.velocity}}))};
  for(const cmd of commands){
    if(cmd.type==='withdraw')return freeze({...state,status:'withdrawn' as const});
    if(cmd.type==='element'){
      if(!['water','fire','lightning'].includes(cmd.element))throw new Error('Invalid element');
      state.element=cmd.element;
    }
    if(cmd.type==='select'){
      if(!point(cmd.point))throw new Error('Invalid selection');
      const clickDistance=(e:Enemy)=>Math.hypot(e.position.x-cmd.point.x,e.position.y-cmd.point.y);
      state.priority=[...state.enemies].filter(e=>clickDistance(e)<=ENEMY_RADIUS).sort((a,b)=>clickDistance(a)-clickDistance(b)||a.id-b.id)[0]?.id??null;
    }
    if(cmd.type==='spawn-test'){
      const e=cmd.enemy;
      if(!Number.isSafeInteger(e.id)||e.id<0||state.enemies.some(x=>x.id===e.id)||!point(e.position)||!Number.isFinite(e.speed)||e.speed<0||!Number.isFinite(e.baseShotMultiplier)||e.baseShotMultiplier<=0||e.hp.m<=0)throw new Error('Invalid test enemy');
      state.enemies.push({...e,position:{...e.position}});
    }
  }
  const cfg=state.config,time=state.tick*DT,shotRange=range(cfg.rangeLevel),speed=bulletSpeed(cfg.speedLevel);
  const target=selectTarget(state.enemies,state.priority,shotRange);
  if(!target)state.nextShot=Math.max(state.nextShot,time);
  const draw=()=>{const value=createSeededRandom(state.rng)();state.rng=value*0x1_0000_0000;return value;};
  while(target&&time>=state.nextShot){
    const direction=Math.atan2(target.position.y,target.position.x);
    const emit=(branchId:number,angle:number)=>{
      const critical=draw()<criticalChance(cfg.criticalLevel);
      const damage=multiply(baseDamage(cfg.damageLevel),magnitude(critical?criticalMultiplier(cfg.criticalPowerLevel):1));
      state.bullets.push({id:state.projectiles++,shotId:state.shots,branchId,critical,position:{x:0,y:0},
        velocity:{x:Math.cos(angle)*speed,y:Math.sin(angle)*speed},remaining:shotRange,damage,element:state.element});
    };
    emit(0,direction);
    const count=additionalBurst(additionalCount(cfg.countA,cfg.countB),additionalChance(cfg.chanceA,cfg.chanceB),draw);
    const angle=spreadDegrees(cfg.spreadA,cfg.spreadB)*Math.PI/180;
    for(let id=1;id<=count;id++)emit(id,direction+(id%2===1?angle:-angle));
    state.additionalShots+=count;state.shots++;state.nextShot+=1/shotsPerSecond(cfg.shotA,cfg.shotB);
  }
  const oldPositions=new Map(state.enemies.map(e=>[e.id,e.position]));
  state.enemies=state.enemies.map(e=>{
    const n=distance(e.position),travel=Math.min(n,e.speed*DT);
    return {...e,position:n===0?e.position:{x:e.position.x*(1-travel/n),y:e.position.y*(1-travel/n)}};
  });
  const survivors:typeof state.bullets=[];
  for(const bullet of state.bullets){
    const bulletSpeedValue=Math.hypot(bullet.velocity.x,bullet.velocity.y);
    const travel=Math.min(bullet.remaining,bulletSpeedValue*DT),fraction=bulletSpeedValue===0?0:travel/(bulletSpeedValue*DT);
    const end={x:bullet.position.x+bullet.velocity.x*DT*fraction,y:bullet.position.y+bullet.velocity.y*DT*fraction};
    const collisions=state.enemies.filter(e=>e.hp.m>0).map(e=>{
      const old=oldPositions.get(e.id)!;
      const enemyEnd={x:old.x+(e.position.x-old.x)*fraction,y:old.y+(e.position.y-old.y)*fraction};
      return {enemy:e,t:intersect({x:bullet.position.x-old.x,y:bullet.position.y-old.y},{x:end.x-enemyEnd.x,y:end.y-enemyEnd.y},{x:0,y:0},ENEMY_RADIUS)};
    }).filter((x):x is {enemy:typeof state.enemies[number];t:number}=>x.t!==null).sort((a,b)=>a.t-b.t||a.enemy.id-b.enemy.id);
    const hit=collisions[0];
    if(hit){
      state.hits++;
      state.enemies=state.enemies.map(e=>e.id===hit.enemy.id?{...e,hp:subtract(e.hp,multiply(bullet.damage,magnitude(e.baseShotMultiplier)))}:e);
    }else if(bullet.remaining>travel)survivors.push({...bullet,position:end,remaining:bullet.remaining-travel});
  }
  state.bullets=survivors;
  // Adopted order: hit/death -> contact -> recovery. Dead enemies cannot contact.
  state.kills+=state.enemies.filter(e=>e.hp.m===0).length;
  state.enemies=state.enemies.filter(e=>e.hp.m>0);
  const contacting=state.enemies.filter(e=>distance(e.position)<=COMBAT_RULES.towerRadius+ENEMY_RADIUS).sort((a,b)=>a.id-b.id);
  for(const e of contacting){state.hp=subtract(state.hp,e.damage);state.contacts++;state.enemies=state.enemies.filter(x=>x.id!==e.id);}
  if(state.priority!==null&&!state.enemies.some(e=>e.id===state.priority))state.priority=null;
  if(compare(state.hp,magnitude(0))<=0)return freeze({...state,tick:state.tick+1,status:'failed' as const});
  state.hp=minimum(health(cfg.healthLevel),add(state.hp,multiply(recovery(cfg.recoveryLevel),magnitude(DT/COMBAT_RULES.recoveryPeriodSeconds))));
  return freeze({...state,tick:state.tick+1});
}
