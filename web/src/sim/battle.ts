import type { Element } from './input';
import { FIXED_STEP_SECONDS as DT } from './step';
import { createSeededRandom } from './random';
import { ENEMY_RADIUS } from './definitions';
import { au20NodePositions, COMBAT_RULES, goldEnemy, normalEnemy, upgradeCatalog, type Au20Node, type CombatLevels } from './catalog';
import { additionalBurst, additionalChance, additionalCount, barrierResistancePercent, baseDamage, bulletSpeed, criticalChance, criticalMultiplier, enchantChance, health, level, range, reactionCoefficient, reactionMultiplier, recovery, shotsPerSecond, spreadDegrees, tier } from './formulas';
import { add, compare, magnitude, minimum, multiply, power10, subtract, ZERO, type Magnitude } from './numeric';
import { categories } from './formulas';
import {
  drawWeaponInstance, PROVISIONAL_WEAPON_READINGS, SLOT_COUNT, validateEquipment,
  weaponEntry, weaponPerformance, type WeaponEntryId, type WeaponInstance,
} from './weapons';
import { canSpawn, planWave, WAVE_TICKS, type PlannedSpawn, type SpawnClass } from './spawn';

export interface Point { readonly x:number; readonly y:number }
export type ReactionKind = 'water'|'fire'|'lightning'|'water>fire'|'fire>water'|'fire>lightning'|'lightning>fire'|'lightning>water'|'water>lightning';
export interface BattleConfig extends CombatLevels {
  readonly mode:'test'|'normal'; readonly seed:number; readonly tier:number; readonly element:Element;
  /** Reaction coefficient level and per-reaction multiplier levels (a,b). Default 0. */
  readonly reactionCoefficientLevel?:number;
  readonly reactionLevels?:Readonly<Partial<Record<ReactionKind,readonly [number,number]>>>;
  readonly enchantA?:number; readonly enchantB?:number;
  /** Equipped superweapons, up to 5 slots (null = empty). */
  readonly weapons?:readonly (WeaponInstance|null)[];
}
export type RewardCategory = keyof typeof categories | 'none';
export interface WeaponSlotState {
  readonly instance:WeaponInstance|null;
  readonly cooldownRemaining:number;
}
export interface MissileState {
  readonly id:number; readonly slot:number; readonly element:Element;
  readonly targetId:number; readonly position:Point;
  readonly control1:Point; readonly control2:Point; readonly lastKnown:Point;
  readonly elapsedTicks:number; readonly damage:Magnitude; readonly blastRadius:number;
}
/** Missile flight time is fixed at 0.8s (48 ticks at 60Hz). */
export const MISSILE_FLIGHT_TICKS = 48;
export interface Settlement {
  readonly transactionId:string; readonly reason:'failed'|'withdrawn';
  readonly reachedWave:number; readonly rewardMultiplier:Magnitude;
  readonly currency:Magnitude; readonly weapon:WeaponInstance;
}
export interface Capacity { readonly water:Magnitude; readonly fire:Magnitude; readonly lightning:Magnitude }
export interface Enemy {
  readonly id:number; readonly position:Point; readonly hp:Magnitude; readonly damage:Magnitude;
  readonly speed:number; readonly glyph:string; readonly baseShotMultiplier:number;
  readonly kind?:string; readonly maxHp?:Magnitude; readonly spawnClass?:SpawnClass;
  readonly capacity?:Capacity; readonly vulnerableTo?:Element;
  readonly barrierRadius?:number; readonly adaptedTo?:Element|null; readonly generation?:number;
  readonly rewardCategory?:RewardCategory;
  /** Au20 only: 20 shared-HP cores; hit circles are the projected nodes. */
  readonly au20Nodes?:readonly Au20Node[];
}
export interface Bullet {
  readonly id:number; readonly position:Point; readonly velocity:Point; readonly remaining:number;
  readonly damage:Magnitude; readonly element:Element; readonly shotId:number; readonly branchId:number; readonly critical:boolean;
}
export type Command = {readonly type:'element';readonly element:Element}
  | {readonly type:'select';readonly point:Point} | {readonly type:'withdraw'} | {readonly type:'spawn-test';readonly enemy:Enemy}
  | {readonly type:'weapon';readonly slot:number}
  | {readonly type:'equip';readonly slot:number;readonly instance:WeaponInstance|null};

/** One determined attack inside a reaction generation. */
export interface Attack {
  readonly sourceId:number; readonly effect:number; readonly targetId:number;
  readonly element:Element|null; readonly kind:'base'|'aoe'|'single';
  readonly amount:Magnitude; readonly position:Point; readonly critical?:boolean;
  /** Quench: damage = this fraction of current HP instead of amount. */
  readonly currentHpFraction?:number;
  /** Set for superweapon attacks: direct-hit popup applies, base-shot
   *  multipliers do not (AoE multipliers still apply to kind 'aoe'). */
  readonly weaponSlot?:number;
}
interface PendingEffect { readonly tick:number; readonly attacks:readonly Attack[] }

/**
 * Facts that happened during one tick, for presentation only. Effects and
 * popups read these; they never feed back into the simulation or its RNG.
 * Direct-hit events are base shots only: capacity reactions, death
 * reactions and chain reactions produce no direct-hit event.
 */
export type BattleEvent =
  | { readonly type:'direct-hit'; readonly position:Point; readonly amount:Magnitude; readonly critical:boolean; readonly element:Element }
  | { readonly type:'enemy-hit'; readonly enemyId:number; readonly position:Point }
  | { readonly type:'enemy-death'; readonly position:Point; readonly glyph:string }
  | { readonly type:'reaction'; readonly kind:ReactionKind; readonly origin:Point; readonly targets:readonly Point[] }
  | { readonly type:'conduction'; readonly from:Point; readonly targets:readonly Point[] }
  | { readonly type:'explosion'; readonly position:Point; readonly element:Element; readonly radius:number }
  | { readonly type:'spawn'; readonly position:Point; readonly spawnClass:SpawnClass }
  | { readonly type:'tower-hit'; readonly amount:Magnitude }
  | { readonly type:'element-change'; readonly element:Element }
  | { readonly type:'weapon-fire'; readonly slot:number; readonly entryId:WeaponEntryId; readonly element:Element; readonly from:Point; readonly to:Point }
  | { readonly type:'weapon-warning'; readonly slot:number; readonly reason:string }
  | { readonly type:'settlement'; readonly reason:'failed'|'withdrawn' }
  | { readonly type:'enemy-escape'; readonly position:Point };

export interface BattleState {
  readonly config:BattleConfig; readonly tick:number; readonly status:'battle'|'failed'|'withdrawn';
  readonly hp:Magnitude; readonly element:Element; readonly priority:number|null;
  readonly enemies:readonly Enemy[]; readonly bullets:readonly Bullet[]; readonly nextShot:number;
  readonly shots:number; readonly additionalShots:number; readonly projectiles:number;
  readonly hits:number; readonly contacts:number; readonly kills:number; readonly rng:number;
  readonly wave:number; readonly waveTick:number; readonly presetId:string|null;
  readonly pendingSpawns:readonly PlannedSpawn[]; readonly nextEnemyId:number;
  readonly reactions:number; readonly pendingEffects:readonly PendingEffect[];
  readonly pendingAttacks:readonly Attack[];
  /** Events of the most recent tick only; empty before the first advance. */
  readonly events:readonly BattleEvent[];
  /** Final spawn count planned for the current wave (Au20 probability display). */
  readonly waveSpawnCount:number;
  readonly weaponSlots:readonly WeaponSlotState[];
  readonly missiles:readonly MissileState[];
  readonly aimingSlot:number|null;
  /** Reward multiplier starts at 0 each run; currency is this run's total. */
  readonly rewardMultiplier:Magnitude; readonly currency:Magnitude;
  /** Set exactly once when the run ends (failure or withdrawal). */
  readonly settlement:Settlement|null;
}
export function freeze<T>(value:T):T {
  if(value&&typeof value==='object'){Object.freeze(value);for(const child of Object.values(value))freeze(child);}
  return value;
}
function point(p:Point):boolean { return Number.isFinite(p.x)&&Number.isFinite(p.y); }
export function createBattle(config:BattleConfig):BattleState {
  tier(config.tier);createSeededRandom(config.seed);
  if((config.mode!=='test'&&config.mode!=='normal')||!['water','fire','lightning'].includes(config.element))throw new Error('Explicit battle configuration required');
  for(const [key,,cap] of upgradeCatalog){level(config[key]);if(cap!==null&&config[key]>cap)throw new RangeError(`${key}: adopted level cap exceeded`);}
  level(config.reactionCoefficientLevel??0);level(config.enchantA??0);level(config.enchantB??0);
  for(const pair of Object.values(config.reactionLevels??{})){level(pair[0]);level(pair[1]);}
  const equipped:readonly (WeaponInstance|null)[]=
    Array.from({length:SLOT_COUNT},(_,i)=>config.weapons?.[i]??null);
  const equipmentErrors=validateEquipment(equipped);
  if(equipmentErrors.length)throw new Error(`Invalid equipment: ${equipmentErrors.join('; ')}`);
  const base:BattleState={config:{...config},tick:0,status:'battle',hp:health(config.healthLevel),element:config.element,
    priority:null,enemies:[],bullets:[],nextShot:COMBAT_RULES.initialShotDelay,shots:0,additionalShots:0,projectiles:0,hits:0,contacts:0,kills:0,rng:config.seed,
    wave:1,waveTick:0,presetId:null,pendingSpawns:[],nextEnemyId:1,reactions:0,pendingEffects:[],pendingAttacks:[],events:[],waveSpawnCount:0,
    weaponSlots:equipped.map(instance=>({instance,cooldownRemaining:0})),
    missiles:[],aimingSlot:null,rewardMultiplier:ZERO,currency:ZERO,settlement:null};
  if(config.mode!=='normal')return freeze(base);
  let rng=config.seed;
  const draw=()=>{const value=createSeededRandom(rng)();rng=value*0x1_0000_0000;return value;};
  const plan=planWave(config.tier,1,0,draw);
  return freeze({...base,rng,presetId:plan.presetId,pendingSpawns:plan.spawns,waveSpawnCount:plan.spawns.length});
}
function distance(p:Point):number { return Math.hypot(p.x,p.y); }
/** Distance to an enemy body: Au20 uses its nearest projected node circle. */
export function enemyDistance(enemy:Enemy,from:Point,timeSeconds:number):number {
  if(enemy.au20Nodes)return Math.min(...au20NodePositions(enemy.position,timeSeconds)
    .map(node=>Math.hypot(node.x-from.x,node.y-from.y)));
  return Math.hypot(enemy.position.x-from.x,enemy.position.y-from.y);
}
export function selectTarget(enemies:readonly Enemy[],priority:number|null,radius:number,timeSeconds=0):Enemy|undefined {
  const candidates=enemies.filter(e=>enemyDistance(e,{x:0,y:0},timeSeconds)<=radius&&e.hp.m>0);
  return candidates.find(e=>e.id===priority)
    ??[...candidates].sort((a,b)=>enemyDistance(a,{x:0,y:0},timeSeconds)-enemyDistance(b,{x:0,y:0},timeSeconds)||a.id-b.id)[0];
}
/** Earliest point-segment / circle intersection; inclusive boundary. */
export function intersect(start:Point,end:Point,center:Point,radius:number):number|null {
  const x=start.x-center.x,y=start.y-center.y,dx=end.x-start.x,dy=end.y-start.y;
  const c=x*x+y*y-radius*radius;if(c<=0)return 0;
  const a=dx*dx+dy*dy;if(a===0)return null;
  const b=2*(x*dx+y*dy),d=b*b-4*a*c;if(d<0)return null;
  const t=(-b-Math.sqrt(d))/(2*a);return t>=0&&t<=1?t:null;
}
const ELEMENTS:readonly Element[]=['water','fire','lightning'];
const zeroCapacity=():Capacity=>({water:ZERO,fire:ZERO,lightning:ZERO});
const capacityTotal=(c:Capacity):Magnitude=>add(add(c.water,c.fire),c.lightning);

export function advanceBattle(previous:BattleState,commands:readonly Command[]):BattleState {
  if(previous.status!=='battle')return previous;
  if(!Number.isSafeInteger(previous.tick+1))throw new RangeError('Simulation tick exceeds implementation capacity');
  type MutableEnemy={-readonly [K in keyof Enemy]:Enemy[K]}&{capacity:Capacity;maxHp:Magnitude};
  let state={...previous,
    enemies:previous.enemies.map(e=>({...e,position:{...e.position},capacity:e.capacity?{...e.capacity}:zeroCapacity(),maxHp:e.maxHp??e.hp})) as MutableEnemy[],
    bullets:previous.bullets.map(b=>({...b,position:{...b.position},velocity:{...b.velocity}})),
    weaponSlots:previous.weaponSlots.map(w=>({...w})),
    missiles:previous.missiles.map(m=>({...m,position:{...m.position},control1:{...m.control1},control2:{...m.control2},lastKnown:{...m.lastKnown}})),
    pendingSpawns:[...previous.pendingSpawns] as PlannedSpawn[],pendingEffects:[...previous.pendingEffects],pendingAttacks:[...previous.pendingAttacks]};
  const cfg=state.config;
  const events:BattleEvent[]=[];
  const draw=()=>{const value=createSeededRandom(state.rng)();state.rng=value*0x1_0000_0000;return value;};
  const time=state.tick*DT,shotRange=range(cfg.rangeLevel),speed=bulletSpeed(cfg.speedLevel);
  for(const slotState of state.weaponSlots)slotState.cooldownRemaining=Math.max(0,slotState.cooldownRemaining-DT);
  // Attacks determined before the generation loop (weapon fire, missile impacts).
  const weaponAttacks:Attack[]=[];
  let pendingEnd:'withdrawn'|null=null;
  let nextMissileId=state.missiles.reduce((max,m)=>Math.max(max,m.id+1),0);

  const warn=(slot:number,reason:string)=>events.push({type:'weapon-warning',slot,reason});
  const aliveEnemies=()=>state.enemies.filter(e=>e.hp.m>0);
  const priorityOrNearest=():MutableEnemy|undefined=>{
    const alive=aliveEnemies();
    return alive.find(e=>e.id===state.priority)
      ??[...alive].sort((a,b)=>distance(a.position)-distance(b.position)||a.id-b.id)[0];
  };

  // One activation = one link judgment. Linked weapons whose origin slot just
  // fired each roll once; visited slots keep cycles finite (a cycle with no
  // origin never starts, so it never fires - see linkWarnings).
  const activate=(slot:number,origin:'manual'|'linked'|'coordinate',_pointArg:Point|null,visited:ReadonlySet<number>):boolean=>{
    const slotState=state.weaponSlots[slot];
    const instance=slotState?.instance;
    if(!slotState||!instance){warn(slot,'empty-slot');return false;}
    const entry=weaponEntry(instance.entryId);
    if(origin==='manual'&&entry.activation!=='button'){warn(slot,entry.activation==='linked'?'linked-only':entry.activation==='passive'?'passive':'coordinate-aiming');return false;}
    if(origin==='linked'&&entry.activation!=='linked')return false;
    if(origin==='coordinate'&&entry.activation!=='coordinate')return false;
    if(origin!=='linked'&&slotState.cooldownRemaining>0){warn(slot,'cooldown');return false;}
    if(!entry.implemented){warn(slot,'not-implemented');return false;}
    const perf=weaponPerformance(instance);
    // Damage via log10 so huge P cannot overflow float64 before Magnitude.
    const amount=multiply(baseDamage(cfg.damageLevel),power10(perf.damageLog10!));
    let fired=false;
    if(entry.kind==='railgun'){
      const target=priorityOrNearest();
      if(!target||distance(target.position)>PROVISIONAL_WEAPON_READINGS.railgunRange){warn(slot,'no-target');return false;}
      const dir={x:target.position.x/distance(target.position),y:target.position.y/distance(target.position)};
      const halfWidth=perf.scale!;
      const hits=aliveEnemies().map(e=>{
        const projection=e.position.x*dir.x+e.position.y*dir.y;
        const cross=e.position.x*dir.y-e.position.y*dir.x;
        const perpendicular=cross<0?-cross:cross;
        return {enemy:e,projection,perpendicular};
      }).filter(h=>h.projection>=0&&h.projection<=PROVISIONAL_WEAPON_READINGS.railgunRange&&h.perpendicular<=halfWidth+ENEMY_RADIUS)
        .sort((a,b)=>a.projection-b.projection||a.enemy.id-b.enemy.id)
        .slice(0,1+perf.pierce!);
      hits.forEach((hit,i)=>weaponAttacks.push({sourceId:1_000_000_000+slot*1000,effect:i,targetId:hit.enemy.id,
        element:instance.element,kind:'single',amount,position:{...hit.enemy.position},weaponSlot:slot}));
      events.push({type:'weapon-fire',slot,entryId:entry.id,element:instance.element,from:{x:0,y:0},
        to:{x:dir.x*PROVISIONAL_WEAPON_READINGS.railgunRange,y:dir.y*PROVISIONAL_WEAPON_READINGS.railgunRange}});
      fired=hits.length>0;
    }else if(entry.kind==='missile'||entry.kind==='missile-linked'){
      const alive=aliveEnemies();
      if(alive.length===0){warn(slot,'no-target');return false;}
      const ordered=[...alive].sort((a,b)=>{
        if(a.id===state.priority)return -1;
        if(b.id===state.priority)return 1;
        return distance(a.position)-distance(b.position)||a.id-b.id;
      });
      const count=perf.count!;
      for(let i=0;i<count;i++){
        const target=ordered[i%ordered.length]!;
        const dist=Math.max(1,distance(target.position));
        const dir={x:target.position.x/dist,y:target.position.y/dist};
        const offset=(draw()*2-1)*dist*PROVISIONAL_WEAPON_READINGS.missileBezierOffsetRatio;
        const perp={x:-dir.y*offset,y:dir.x*offset};
        state.missiles.push({id:nextMissileId++,slot,element:instance.element,targetId:target.id,
          position:{x:0,y:0},
          control1:{x:dir.x*dist/3+perp.x,y:dir.y*dist/3+perp.y},
          control2:{x:target.position.x-dir.x*dist/3+perp.x,y:target.position.y-dir.y*dist/3+perp.y},
          lastKnown:{...target.position},elapsedTicks:0,damage:amount,blastRadius:perf.blastRadius!});
      }
      events.push({type:'weapon-fire',slot,entryId:entry.id,element:instance.element,from:{x:0,y:0},to:{...ordered[0]!.position}});
      fired=true;
    }else if(entry.kind==='zanpa'){
      const target=priorityOrNearest();
      if(!target){warn(slot,'no-target');return false;}
      const baseAngle=Math.atan2(target.position.y,target.position.x);
      const length=Math.min(perf.slashLength!,perf.rangeRatio!*shotRange);
      const count=perf.count!;
      const hitIds=new Set<number>();
      for(let i=0;i<count;i++){
        const angle=baseAngle+(i-(count-1)/2)*PROVISIONAL_WEAPON_READINGS.zanpaFanDegrees*Math.PI/180;
        const end={x:Math.cos(angle)*length,y:Math.sin(angle)*length};
        for(const enemy of aliveEnemies()){
          if(hitIds.has(enemy.id))continue;
          const t=Math.max(0,Math.min(1,(enemy.position.x*end.x+enemy.position.y*end.y)/(length*length)));
          const closest={x:end.x*t,y:end.y*t};
          if(Math.hypot(enemy.position.x-closest.x,enemy.position.y-closest.y)<=PROVISIONAL_WEAPON_READINGS.zanpaHalfWidth+ENEMY_RADIUS){
            hitIds.add(enemy.id);
            weaponAttacks.push({sourceId:1_000_000_000+slot*1000,effect:hitIds.size,targetId:enemy.id,
              element:instance.element,kind:'aoe',amount,position:{...enemy.position},weaponSlot:slot});
          }
        }
        events.push({type:'weapon-fire',slot,entryId:entry.id,element:instance.element,from:{x:0,y:0},to:end});
      }
      fired=true;
    }
    if(!fired)return false;
    if(origin!=='linked'&&perf.cooldown!==undefined)slotState.cooldownRemaining=perf.cooldown;
    const nextVisited=new Set(visited);nextVisited.add(slot);
    state.weaponSlots.forEach((other,otherSlot)=>{
      if(!other.instance||other.instance.linkedSlot!==slot+1||nextVisited.has(otherSlot))return;
      const otherEntry=weaponEntry(other.instance.entryId);
      if(otherEntry.activation!=='linked')return;
      const probability=Math.min(PROVISIONAL_WEAPON_READINGS.linkProbabilityCap,
        weaponPerformance(other.instance).linkProbability??0);
      if(draw()<probability)activate(otherSlot,'linked',null,nextVisited);
    });
    return true;
  };

  for(const cmd of commands){
    if(cmd.type==='withdraw')pendingEnd='withdrawn';
    if(cmd.type==='element'){
      if(!ELEMENTS.includes(cmd.element))throw new Error('Invalid element');
      if(state.element!==cmd.element)events.push({type:'element-change',element:cmd.element});
      state.element=cmd.element;
    }
    if(cmd.type==='select'){
      if(!point(cmd.point))throw new Error('Invalid selection');
      if(state.aimingSlot!==null){
        const slot=state.aimingSlot;state.aimingSlot=null;
        activate(slot,'coordinate',cmd.point,new Set());
      }else{
        const clickDistance=(e:Enemy)=>enemyDistance(e,cmd.point,time);
        state.priority=[...state.enemies].filter(e=>clickDistance(e)<=ENEMY_RADIUS).sort((a,b)=>clickDistance(a)-clickDistance(b)||a.id-b.id)[0]?.id??null;
      }
    }
    if(cmd.type==='weapon'){
      if(!Number.isInteger(cmd.slot)||cmd.slot<0||cmd.slot>=SLOT_COUNT)throw new Error('Invalid weapon slot');
      const instance=state.weaponSlots[cmd.slot]!.instance;
      if(state.aimingSlot===cmd.slot)state.aimingSlot=null;
      else if(instance&&weaponEntry(instance.entryId).activation==='coordinate'){
        if(state.weaponSlots[cmd.slot]!.cooldownRemaining>0)warn(cmd.slot,'cooldown');
        else state.aimingSlot=cmd.slot;
      }else activate(cmd.slot,'manual',null,new Set());
    }
    if(cmd.type==='equip'){
      if(!Number.isInteger(cmd.slot)||cmd.slot<0||cmd.slot>=SLOT_COUNT)throw new Error('Invalid weapon slot');
      const next=state.weaponSlots.map((w,i)=>i===cmd.slot?cmd.instance:w.instance);
      const errors=validateEquipment(next);
      if(errors.length)warn(cmd.slot,`equip-rejected: ${errors.join('; ')}`);
      else{
        state.weaponSlots[cmd.slot]={instance:cmd.instance,cooldownRemaining:0};
        if(state.aimingSlot===cmd.slot)state.aimingSlot=null;
      }
    }
    if(cmd.type==='spawn-test'){
      const e=cmd.enemy;
      if(!Number.isSafeInteger(e.id)||e.id<0||state.enemies.some(x=>x.id===e.id)||!point(e.position)||!Number.isFinite(e.speed)||(e.speed<0&&e.kind!=='gold')||!Number.isFinite(e.baseShotMultiplier)||e.baseShotMultiplier<=0||e.hp.m<=0)throw new Error('Invalid test enemy');
      state.enemies.push({...e,position:{...e.position},capacity:e.capacity?{...e.capacity}:zeroCapacity(),maxHp:e.maxHp??e.hp} as MutableEnemy);
      state.nextEnemyId=Math.max(state.nextEnemyId,e.id+1);
      events.push({type:'spawn',position:{...e.position},spawnClass:e.spawnClass??1});
    }
  }
  const target=selectTarget(state.enemies,state.priority,shotRange,time);
  if(!target)state.nextShot=Math.max(state.nextShot,time);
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
    const n=distance(e.position);
    // Negative speed (Au20) flees outward; others approach and stop at center.
    const travel=e.speed<0?e.speed*DT:Math.min(n,e.speed*DT);
    return {...e,position:n===0?e.position:{x:e.position.x*(1-travel/n),y:e.position.y*(1-travel/n)}};
  });
  // Au20 escape completes only when every node's hit circle is outside the
  // display area (N16). Provisional reading: the display radius is the
  // renderer's visible half-height, shotRange * 1.25.
  {
    const viewRadius=shotRange*1.25;
    const escaped=state.enemies.filter(e=>e.au20Nodes
      &&au20NodePositions(e.position,time).every(node=>Math.hypot(node.x,node.y)-ENEMY_RADIUS>viewRadius));
    for(const e of escaped)events.push({type:'enemy-escape',position:{...e.position}});
    if(escaped.length>0){
      const escapedIds=new Set(escaped.map(e=>e.id));
      state.enemies=state.enemies.filter(e=>!escapedIds.has(e.id));
    }
  }
  // Bullet hits become the first determined attacks of this tick (class 4: never counted).
  let attacks:Attack[]=[...state.pendingAttacks,...weaponAttacks];state.pendingAttacks=[];
  // Missiles: cubic Bezier, fixed 0.8s flight, end point tracks the target
  // (guaranteed hit). A target lost in flight leaves the last known position.
  {
    const remainingMissiles:MissileState[]=[];
    for(const missile of state.missiles){
      const target=state.enemies.find(e=>e.id===missile.targetId&&e.hp.m>0);
      const end=target?{...target.position}:missile.lastKnown;
      const elapsed=missile.elapsedTicks+1;
      const t=Math.min(1,elapsed/MISSILE_FLIGHT_TICKS);
      const u=1-t;
      const position={
        x:u*u*u*0+3*u*u*t*missile.control1.x+3*u*t*t*missile.control2.x+t*t*t*end.x,
        y:u*u*u*0+3*u*u*t*missile.control1.y+3*u*t*t*missile.control2.y+t*t*t*end.y,
      };
      if(elapsed>=MISSILE_FLIGHT_TICKS){
        events.push({type:'explosion',position:{...end},element:missile.element,radius:missile.blastRadius});
        state.enemies.filter(e=>e.hp.m>0&&enemyDistance(e,end,time)<=missile.blastRadius)
          .forEach((e,i)=>attacks.push({sourceId:1_000_000_000+missile.slot*1000,effect:100+i,targetId:e.id,
            element:missile.element,kind:'aoe',amount:missile.damage,position:{...end},weaponSlot:missile.slot}));
      }else{
        remainingMissiles.push({...missile,position,lastKnown:end,elapsedTicks:elapsed});
      }
    }
    state.missiles=remainingMissiles;
  }
  for(const effect of state.pendingEffects.filter(e=>e.tick<=state.tick))attacks.push(...effect.attacks);
  state.pendingEffects=state.pendingEffects.filter(e=>e.tick>state.tick);
  const survivors:typeof state.bullets=[];
  for(const bullet of state.bullets){
    const bulletSpeedValue=Math.hypot(bullet.velocity.x,bullet.velocity.y);
    const travel=Math.min(bullet.remaining,bulletSpeedValue*DT),fraction=bulletSpeedValue===0?0:travel/(bulletSpeedValue*DT);
    const end={x:bullet.position.x+bullet.velocity.x*DT*fraction,y:bullet.position.y+bullet.velocity.y*DT*fraction};
    const collisions=state.enemies.filter(e=>e.hp.m>0).flatMap(e=>{
      const old=oldPositions.get(e.id)!;
      const enemyEnd={x:old.x+(e.position.x-old.x)*fraction,y:old.y+(e.position.y-old.y)*fraction};
      // Au20: each projected node is a radius-20 hit circle (shared HP).
      const circles=e.au20Nodes?au20NodePositions(e.position,time):[e.position];
      return circles.map(circle=>{
        const offset={x:circle.x-e.position.x,y:circle.y-e.position.y};
        return {enemy:e,t:intersect(
          {x:bullet.position.x-(old.x+offset.x),y:bullet.position.y-(old.y+offset.y)},
          {x:end.x-(enemyEnd.x+offset.x),y:end.y-(enemyEnd.y+offset.y)},{x:0,y:0},ENEMY_RADIUS)};
      });
    }).filter((x):x is {enemy:typeof state.enemies[number];t:number}=>x.t!==null).sort((a,b)=>a.t-b.t||a.enemy.id-b.enemy.id);
    const hit=collisions[0];
    if(hit){
      state.hits++;
      const at={x:bullet.position.x+(end.x-bullet.position.x)*hit.t,y:bullet.position.y+(end.y-bullet.position.y)*hit.t};
      attacks.push({sourceId:bullet.shotId,effect:bullet.branchId,targetId:hit.enemy.id,element:bullet.element,kind:'base',amount:bullet.damage,position:at,critical:bullet.critical});
    }else if(bullet.remaining>travel)survivors.push({...bullet,position:end,remaining:bullet.remaining-travel});
  }
  state.bullets=survivors;

  const multiplierFor=(kind:ReactionKind):number=>{
    const pair=cfg.reactionLevels?.[kind]??[0,0];return reactionMultiplier(pair[0],pair[1]);
  };
  const aoe=(source:Enemy,effect:number,origin:Point,radius:number,element:Element,amount:Magnitude):Attack[]=>
    state.enemies.filter(e=>enemyDistance(e,origin,time)<=radius)
      .map(e=>({sourceId:source.id,effect,targetId:e.id,element,kind:'aoe' as const,amount,position:{...origin}}));
  const chainFrames=(source:Enemy):Enemy[]=>{
    const frames:Enemy[]=[];let previousId:number|null=null;
    for(let frame=0;frame<5;frame++){
      const candidates=state.enemies.filter(e=>e.hp.m>0&&e.id!==previousId&&(frame>0||e.id!==source.id));
      if(candidates.length===0)break;
      const picked=candidates[Math.floor(draw()*candidates.length)]!;
      frames.push(picked);previousId=picked.id;
    }
    return frames;
  };

  // Reaction generations. Each generation: all attacks are determined first, then HP is
  // reduced in sourceId -> effect -> targetId order, accumulating only actual HP loss.
  // The first attack that fills a capacity fixes that reaction's origin. New fills and
  // death effects form the next generation.
  for(let generation=0;attacks.length>0;generation++){
    if(generation>=100){state.pendingAttacks=attacks;break;}
    const ordered=[...attacks].sort((a,b)=>a.sourceId-b.sourceId||a.effect-b.effect||a.targetId-b.targetId);
    attacks=[];
    interface Trigger{enemy:Enemy;capacity:Capacity;origin:Point}
    const triggers=new Map<number,Trigger>();
    const coefficient=reactionCoefficient(cfg.reactionCoefficientLevel??0);
    for(const attack of ordered){
      const enemy=state.enemies.find(e=>e.id===attack.targetId);
      if(!enemy||enemy.hp.m===0)continue;
      if(enemy.barrierRadius!==undefined&&enemy.barrierRadius>ENEMY_RADIUS){
        const shrunk=enemy.barrierRadius*(1-barrierResistancePercent(cfg.tier)/100);
        enemy.barrierRadius=shrunk;
        if(attack.element&&enemy.kind==='adapter')enemy.adaptedTo=attack.element;
        events.push({type:'enemy-hit',enemyId:enemy.id,position:{...enemy.position}});
        continue; // barrier absorbs the hit; no HP loss, no accumulation
      }
      let factor=1;
      if(attack.kind==='base')factor*=enemy.baseShotMultiplier;
      if(attack.kind==='aoe'&&enemy.kind==='square')factor*=0.5;
      if(attack.kind==='aoe'&&enemy.kind==='triangle')factor*=3;
      if(attack.element&&enemy.vulnerableTo===attack.element)factor*=3;
      if(attack.element&&enemy.kind==='adapter'&&enemy.adaptedTo===attack.element)factor*=0.2;
      const raw=attack.currentHpFraction!==undefined
        ? multiply(enemy.hp,magnitude(attack.currentHpFraction))
        : multiply(attack.amount,magnitude(factor));
      const before=enemy.hp;
      enemy.hp=subtract(enemy.hp,raw);
      const lost=subtract(before,enemy.hp);
      if(lost.m>0){
        events.push({type:'enemy-hit',enemyId:enemy.id,position:{...enemy.position}});
        if(attack.element&&(attack.kind==='base'||attack.weaponSlot!==undefined))events.push({type:'direct-hit',position:{...attack.position},amount:raw,critical:attack.critical??false,element:attack.element});
      }
      if(attack.element&&enemy.kind==='adapter')enemy.adaptedTo=attack.element;
      if(!attack.element||lost.m===0||triggers.has(enemy.id))continue;
      const capacity=enemy.capacity??zeroCapacity();
      const room=subtract(enemy.maxHp??before,capacityTotal(capacity));
      if(room.m===0)continue;
      const gain=minimum(room,multiply(lost,magnitude(coefficient)));
      const next:Capacity={...capacity,[attack.element]:add(capacity[attack.element],gain)};
      enemy.capacity=next;
      if(compare(capacityTotal(next),enemy.maxHp??before)>=0){
        triggers.set(enemy.id,{enemy,capacity:next,origin:{...attack.position}});
      }
    }
    // Deaths: kill once, queue death effects for the next generation.
    const dead=state.enemies.filter(e=>e.hp.m===0);
    if(dead.length>0){
      state.kills+=dead.length;
      const deadIds=new Set(dead.map(e=>e.id));
      const aliveAfter=state.enemies.filter(e=>!deadIds.has(e.id));
      for(const enemy of dead){
        events.push({type:'enemy-death',position:{...enemy.position},glyph:enemy.glyph});
        // Category reward: multiplier grows by base increment x 10^tier, then
        // this kill pays reward base x the post-increment multiplier (U09).
        const category=enemy.rewardCategory??'shape';
        if(category!=='none'){
          const [, , baseIncrement, rewardBase]=categories[category];
          state.rewardMultiplier=add(state.rewardMultiplier,multiply(magnitude(baseIncrement),power10(cfg.tier)));
          state.currency=add(state.currency,multiply(magnitude(rewardBase),state.rewardMultiplier));
        }
        if(enemy.kind==='caloric'||enemy.kind==='water'){
          events.push({type:'explosion',position:{...enemy.position},element:enemy.kind==='caloric'?'fire':'water',radius:120});
          const element:Element=enemy.kind==='caloric'?'fire':'water';
          const amount=multiply(baseDamage(cfg.damageLevel),magnitude(multiplierFor(element)));
          attacks.push(...aliveAfter
            .filter(e=>enemyDistance(e,enemy.position,time)<=120)
            .map(e=>({sourceId:enemy.id,effect:0,targetId:e.id,element,kind:'aoe' as const,amount,position:{...enemy.position}})));
        }else if(enemy.kind==='lightning'){
          const amount=multiply(baseDamage(cfg.damageLevel),magnitude(multiplierFor('lightning')));
          const frames=chainFrames(enemy).filter(e=>!deadIds.has(e.id));
          const chainAttacks=frames.map((e,i)=>({sourceId:enemy.id,effect:i,targetId:e.id,element:'lightning' as Element,kind:'single' as const,amount,position:{...e.position}}));
          if(frames.length>0)events.push({type:'conduction',from:{...enemy.position},targets:frames.map(e=>({...e.position}))});
          // A chain triggered by another lightning death is delayed 0.2s (12 ticks).
          if(generation>0)state.pendingEffects.push({tick:state.tick+12,attacks:chainAttacks});
          else attacks.push(...chainAttacks);
        }else if(enemy.kind==='fire'&&(enemy.generation??1)<2){
          const parentMax=enemy.maxHp??enemy.hp;
          const n=distance(enemy.position);
          const tangent=n===0?{x:1,y:0}:{x:-enemy.position.y/n,y:enemy.position.x/n};
          for(const side of [1,-1]){
            if(!canSpawn(2,state.enemies.filter(e=>e.hp.m>0).length))break;
            const childMax=multiply(parentMax,magnitude(0.4));
            const initial=multiply(childMax,magnitude(0.25+0.5*draw()));
            state.enemies.push({id:state.nextEnemyId++,kind:'fire',generation:2,glyph:enemy.glyph,
              position:{x:enemy.position.x+tangent.x*40*side,y:enemy.position.y+tangent.y*40*side},
              hp:childMax,maxHp:childMax,damage:enemy.damage,speed:300,baseShotMultiplier:1,
              spawnClass:2,vulnerableTo:'fire',rewardCategory:'elemental',capacity:{water:ZERO,fire:initial,lightning:ZERO}});
            events.push({type:'spawn',position:{x:enemy.position.x+tangent.x*40*side,y:enemy.position.y+tangent.y*40*side},spawnClass:2});
          }
        }
      }
      state.enemies=state.enemies.filter(e=>e.hp.m>0);
    }
    // Capacity reactions fire as the next generation; capacity is fully consumed.
    for(const trigger of triggers.values()){
      const {enemy,capacity:x,origin}=trigger;
      const ranked=[...ELEMENTS].sort((a,b)=>{
        const byValue=compare(x[b],x[a]);if(byValue!==0)return byValue;
        return draw()<0.5?-1:1; // tied ranks are random
      });
      const primary=ranked[0]!,secondary=ranked[1]!;
      const kind:ReactionKind=x[secondary].m===0?primary:`${primary}>${secondary}` as ReactionKind;
      const m=multiplierFor(kind);
      const H=enemy.maxHp??enemy.hp;
      const live=state.enemies.find(e=>e.id===enemy.id);
      if(live)live.capacity=zeroCapacity();
      state.reactions++;
      events.push({type:'reaction',kind,origin:{...origin},
        targets:kind==='fire>water'||kind==='lightning>water'?[{...enemy.position}]
          :state.enemies.filter(e=>enemyDistance(e,origin,time)<=100).map(e=>({...e.position}))});
      const fifth=(value:Magnitude,divisor:number)=>multiply(value,magnitude(m/divisor));
      if(kind==='water'||kind==='fire'||kind==='lightning'){
        attacks.push(...aoe(enemy,0,origin,100,kind,fifth(H,5)));
      }else if(kind==='water>fire'){
        attacks.push(...aoe(enemy,0,origin,100,'water',fifth(x.water,10)));
      }else if(kind==='fire>water'){
        if(live)attacks.push({sourceId:enemy.id,effect:0,targetId:enemy.id,element:null,kind:'single',amount:ZERO,currentHpFraction:0.8,position:{...origin}});
      }else if(kind==='fire>lightning'){
        attacks.push(...aoe(enemy,0,origin,100,'fire',fifth(x.fire,10)));
        attacks.push(...aoe(enemy,1,origin,100,'lightning',fifth(x.fire,10)));
      }else if(kind==='lightning>fire'){
        attacks.push(...aoe(enemy,0,origin,100,'fire',fifth(x.lightning,10)));
        attacks.push(...aoe(enemy,1,origin,100,'lightning',fifth(x.lightning,10)));
      }else if(kind==='lightning>water'){
        const frames=chainFrames(enemy);
        if(frames.length>0)events.push({type:'conduction',from:{...origin},targets:frames.map(e=>({...e.position}))});
        frames.forEach((e,i)=>attacks.push({sourceId:enemy.id,effect:i,targetId:e.id,element:'lightning',kind:'single',amount:fifth(x.lightning,5),position:{...e.position}}));
      }else if(kind==='water>lightning'){
        ELEMENTS.forEach((element,i)=>attacks.push(...aoe(enemy,i,origin,100,element,fifth(x.water,15))));
      }
    }
  }

  // Wave spawns (class 1) run after actuator spawns (class 2): simultaneous
  // requests resolve larger class first, so splits already took their slots.
  if(cfg.mode==='normal'){
    const due=state.pendingSpawns.filter(s=>s.tickOffset===state.waveTick);
    state.pendingSpawns=state.pendingSpawns.filter(s=>s.tickOffset!==state.waveTick);
    for(const spawn of due){
      if(!canSpawn(1,state.enemies.length))continue;
      // U10: after the spawn is determined, roll Au20 replacement at the S01
      // integrated rate. Provisional reading: replacement is rolled first and
      // a replaced spawn gets no attribute-enchant roll.
      if(draw()<enchantChance(cfg.enchantA??0,cfg.enchantB??0)){
        const inner=shotRange*0.9;
        const gold=goldEnemy(state.nextEnemyId++,cfg.tier,state.wave,
          {x:Math.cos(spawn.angle)*inner,y:Math.sin(spawn.angle)*inner});
        state.enemies.push({...gold,capacity:zeroCapacity(),maxHp:gold.maxHp!} as MutableEnemy);
        events.push({type:'spawn',position:{...gold.position},spawnClass:1});
        continue;
      }
      const radius=shotRange*1.8;
      const enemy={...normalEnemy(state.nextEnemyId++,spawn.kind,cfg.tier,state.wave,
        {x:Math.cos(spawn.angle)*radius,y:Math.sin(spawn.angle)*radius})};
      if(draw()<enchantChance(cfg.enchantA??0,cfg.enchantB??0)){
        const element=ELEMENTS[Math.floor(draw()*3)]!;
        const initial=multiply(enemy.maxHp!,magnitude(0.25+0.5*draw()));
        enemy.capacity={...zeroCapacity(),[element]:initial};
      }
      state.enemies.push(enemy as MutableEnemy);
      events.push({type:'spawn',position:{...enemy.position},spawnClass:1});
    }
    state.waveTick++;
    if(state.waveTick>=WAVE_TICKS){
      state.wave++;state.waveTick=0;
      const plan=planWave(cfg.tier,state.wave,state.enemies.length,draw);
      state.presetId=plan.presetId;state.pendingSpawns=[...plan.spawns];state.waveSpawnCount=plan.spawns.length;
    }
  }

  // Adopted order: hit/death -> contact -> recovery. Dead enemies cannot contact.
  const contacting=state.enemies.filter(e=>!e.au20Nodes&&distance(e.position)<=COMBAT_RULES.towerRadius+ENEMY_RADIUS).sort((a,b)=>a.id-b.id);
  for(const e of contacting){state.hp=subtract(state.hp,e.damage);state.contacts++;events.push({type:'tower-hit',amount:e.damage});state.enemies=state.enemies.filter(x=>x.id!==e.id);}
  if(state.priority!==null&&!state.enemies.some(e=>e.id===state.priority))state.priority=null;
  // Run end: failure and withdrawal share one settlement path, executed once.
  // Kills determined in this tick (same reaction generation) are counted;
  // next-generation reservations are discarded. Boss kills never end the run.
  const settle=(reason:'failed'|'withdrawn'):BattleState=>{
    if(!state.settlement){
      const weapon=drawWeaponInstance(cfg.tier,state.wave,draw,state.tick);
      state.settlement={transactionId:`run-${cfg.seed}-${cfg.tier}-${state.tick}`,reason,
        reachedWave:state.wave,rewardMultiplier:state.rewardMultiplier,currency:state.currency,weapon};
      events.push({type:'settlement',reason});
    }
    return freeze({...state,events,tick:state.tick+1,status:reason,pendingAttacks:[],pendingEffects:[],aimingSlot:null});
  };
  if(compare(state.hp,magnitude(0))<=0)return settle('failed');
  state.hp=minimum(health(cfg.healthLevel),add(state.hp,multiply(recovery(cfg.recoveryLevel),magnitude(DT/COMBAT_RULES.recoveryPeriodSeconds))));
  if(pendingEnd)return settle(pendingEnd);
  return freeze({...state,events,tick:state.tick+1});
}
