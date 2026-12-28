import { ZERO_LEVELS } from '../src/sim/catalog';
import { describe,it,expect } from 'vitest';
import { advanceBattle,createBattle,intersect,selectTarget,type BattleConfig,type BattleState,type Command,type Enemy } from '../src/sim/battle';
import { add,compare,decodeMagnitude,encodeMagnitude,formatMagnitude,magnitude,multiply,power10,subtract } from '../src/sim/numeric';
import { additionalCount,bulletSpeed,categoryValues,criticalChance,criticalMultiplier,distribute,enemyBase,health,performanceValue,points,range,roundAdditionalCount,shotsPerSecond,upgradeCost } from '../src/sim/formulas';
import { replayBattle } from '../src/sim/replay';
import { ENEMY_RADIUS,glyphs,phase01Definitions,validateDefinitions,validateRequiredFields } from '../src/sim/definitions';
const config:BattleConfig={...ZERO_LEVELS,mode:'test',seed:42,tier:1,element:'water',healthLevel:0,recoveryLevel:0,damageLevel:0,rangeLevel:0,speedLevel:0,criticalLevel:0,criticalPowerLevel:0,shotA:0,shotB:0};
const enemy=(id:number,x=300,y=0):Enemy=>({id,position:{x,y},hp:magnitude(100),damage:magnitude(.25),speed:0,glyph:'□',baseShotMultiplier:10});
function advance(state:BattleState,ticks:number){for(let i=0;i<ticks;i++)state=advanceBattle(state,[]);return state;}
const scalar=(n:{m:number;e:number})=>n.m*10**n.e;
describe('K01 source formulas and definition validation',()=>{
 it.each([1,2,3,4,5,6])('T%i HP/damage, W scaling and reward categories',(t)=>{
  const base=enemyBase(t,0);expect(scalar(base)).toBeCloseTo(1+t**2.3*100**(t-1),2);
  expect(scalar(enemyBase(t,50))/scalar(base)).toBeCloseTo(10,12);
  const c=categoryValues(t,50,'projectile');expect(scalar(c.damage)/scalar(c.hp)).toBeCloseTo(2);expect(c.reward.m).toBe(0);
  expect(scalar(categoryValues(t,0,'shape').increment)).toBeCloseTo(.01*10**t);
 });
 it('uses memo examples and caps without adding unbounded-level caps',()=>{
  expect(scalar(health(0))).toBe(1);expect(scalar(health(10))).toBeCloseTo(12.258925,5);
  expect(health(100000).e).toBeGreaterThan(1000);expect(upgradeCost(100000)).toEqual(magnitude(1,1002));
  expect(range(300)).toBe(2000);expect(range(301)).toBe(2000);expect(bulletSpeed(0)).toBe(1300);expect(bulletSpeed(100000)).toBe(1e9);
  expect(criticalChance(5000)).toBe(1);expect(criticalMultiplier(224)).toBe(1000);expect(shotsPerSecond(0,0)).toBe(3);
  expect(additionalCount(400,500)).toBe(8);expect(()=>shotsPerSecond(401,0)).toThrow();
  expect(()=>enemyBase(0,1)).toThrow();expect(()=>health(-1)).toThrow();
 });
 it('rounds 2.4 at its fractional threshold, without selecting a probability formula',()=>{
  expect(roundAdditionalCount(2.4,.399)).toBe(3);expect(roundAdditionalCount(2.4,.4)).toBe(2);
  expect(Array.from({length:1000},(_,i)=>roundAdditionalCount(2.4,i/1000)).filter(x=>x===3)).toHaveLength(400);
 });
 it('preserves allocation minimum without renormalizing',()=>{
  expect(points(1,50)).toBe(30);expect(points(6,50)).toBe(80);
  const s=distribute([.02,.28,.30,.40]);expect(s[0]).toBeCloseTo(.05);expect(s.reduce((a,b)=>a+b,0)).toBeGreaterThan(1);
  expect(performanceValue(1,.01)).toEqual({x:1,d:1,r:.1});expect(()=>distribute([0,0,0,0])).toThrow(/redrawn/);
 });
 it('detects duplicates, missing data and unresolved definitions',()=>{
  expect(ENEMY_RADIUS).toBe(20);expect(glyphs.caloric).toBe('F');
  expect(validateDefinitions(phase01Definitions)).toHaveLength(1);
  expect(validateDefinitions([phase01Definitions[0]!,phase01Definitions[0]!])).toHaveLength(1);
  expect(validateDefinitions([{id:'missing',source:'',kind:'weapon-type',status:'confirmed',data:null,missing:['speed']}])).toHaveLength(2);
 });
});
describe('N61 numeric infrastructure (finite mantissa precision, not unlimited economy acceptance)',()=>{
 it('round-trips the internal mantissa without display rounding',()=>{
  const n=magnitude(1.234567890123456,10000);expect(decodeMagnitude(JSON.parse(JSON.stringify(encodeMagnitude(n))))).toEqual(n);
  expect(formatMagnitude(n)).toBe(`012.346${'Q'.repeat(333)}G`);expect(n.m).toBe(1.234567890123456);
  expect(formatMagnitude(magnitude(9.9999,3))).toBe('010.000k');expect(()=>decodeMagnitude({mantissa:'Infinity',exponent:0})).toThrow();
 });
 it('compares without a purchase epsilon and refuses unsupported exponents',()=>{
  const cost=upgradeCost(100);expect(compare(magnitude(999.999999),cost)).toBe(-1);expect(compare(magnitude(1000),cost)).toBe(0);
  expect(subtract(cost,cost).m).toBe(0);expect(compare(add(cost,cost),multiply(cost,magnitude(2)))).toBe(0);
  expect(power10(10000).e).toBe(10000);expect(()=>power10(Infinity)).toThrow();expect(()=>magnitude(1,Number.MAX_SAFE_INTEGER+1)).toThrow();
 });
});
describe('K02 deterministic battle',()=>{
 it('includes range boundary; nearest then ID; priority persists outside range',()=>{
  const a=enemy(2,500),b=enemy(1,-500),c=enemy(3,501);
  expect(selectTarget([a,b,c],null,500)?.id).toBe(1);expect(selectTarget([a,b,c],2,500)?.id).toBe(2);
  let s=createBattle(config);s=advanceBattle(s,[{type:'spawn-test',enemy:c},{type:'select',point:c.position}]);
  expect(s.priority).toBe(3);expect(s.shots).toBe(0);s=advanceBattle(s,[{type:'select',point:{x:1000,y:1000}}]);expect(s.priority).toBeNull();
 });
 it('hits a 20U circle with a 1e8 U/s bullet and consumes it once',()=>{
  const initial=createBattle({...config,speedLevel:1000});
  const s=advanceBattle(initial,[{type:'spawn-test',enemy:{...enemy(1),hp:magnitude(1)}}]);
  expect(s.hits).toBe(1);expect(s.kills).toBe(1);expect(s.bullets).toHaveLength(0);expect(initial.tick).toBe(0);
 });
 it('resolves moving-target relative segments and earliest hit before farther ID',()=>{
  expect(intersect({x:0,y:0},{x:1000,y:0},{x:500,y:20},20)).toBe(.5);
  expect(intersect({x:0,y:0},{x:1000,y:0},{x:500,y:21},20)).toBeNull();
  let s=createBattle({...config,speedLevel:1000});s=advanceBattle(s,[{type:'spawn-test',enemy:enemy(1,400)},{type:'spawn-test',enemy:enemy(2,200)}]);
  expect(s.enemies.find(e=>e.id===2)?.hp).toEqual(magnitude(90));expect(s.enemies.find(e=>e.id===1)?.hp).toEqual(magnitude(100));
 });
 it('clips bullet lifetime at range and never hits a target beyond its endpoint',()=>{
  let s=createBattle({...config,speedLevel:1000});
  s={...s,bullets:[{id:0,shotId:0,branchId:0,critical:false,position:{x:0,y:0},velocity:{x:1e8,y:0},remaining:500,damage:magnitude(1),element:'water'}],nextShot:100};
  s=advanceBattle(s,[{type:'spawn-test',enemy:enemy(1,521)}]);expect(s.hits).toBe(0);expect(s.bullets).toHaveLength(0);
 });
 it('switches only new bullets and does not reset cooldown',()=>{
  let s=advanceBattle(createBattle(config),[{type:'spawn-test',enemy:enemy(1,500)}]);const next=s.nextShot;
  s=advanceBattle(s,[{type:'element',element:'fire'}]);expect(s.nextShot).toBe(next);expect(s.shots).toBe(1);expect(s.bullets[0]?.element).toBe('water');
  s=advance(s,25);expect(s.bullets.some(b=>b.element==='fire')).toBe(true);
 });
 it('can emit more than 60 shots/sec without changing fixed timestep',()=>{
  let s=advanceBattle(createBattle({...config,shotA:400,shotB:500}),[{type:'spawn-test',enemy:{...enemy(1,500),hp:magnitude(1,100)}}]);
  s=advance(s,59);expect(s.shots).toBeGreaterThan(60);expect(s.tick).toBe(60);
 });
 it('does not burst an idle shooting backlog when a target arrives',()=>{
  let s=advance(createBattle(config),600);s=advanceBattle(s,[{type:'spawn-test',enemy:enemy(1)}]);expect(s.shots).toBe(1);
 });
 it('contacts once, heals per second, clamps and fails before recovery',()=>{
  let s=advanceBattle(createBattle(config),[{type:'spawn-test',enemy:enemy(1,70)}]);
  expect(s.contacts).toBe(1);expect(s.enemies).toHaveLength(0);expect(scalar(s.hp)).toBeCloseTo(.75+1/60);
  s=advance(s,60);expect(s.hp).toEqual(magnitude(1));expect(s.contacts).toBe(1);
  s=advanceBattle(s,[{type:'spawn-test',enemy:{...enemy(2,60),damage:magnitude(2)}}]);expect(s.status).toBe('failed');expect(s.hp.m).toBe(0);expect(advanceBattle(s,[])).toBe(s);
  expect(createBattle(config).status).toBe('battle');
 });
 it('withdraws once and replays exact seed/config/command frames',()=>{
  const commands:readonly Command[]=[{type:'spawn-test',enemy:enemy(1)},{type:'element',element:'lightning'}];
  const replay=()=>advance(advanceBattle(createBattle({...config,criticalLevel:2500}),JSON.parse(JSON.stringify(commands))),240);
  expect(replay()).toEqual(replay());const s=advanceBattle(replay(),[{type:'withdraw'}]);expect(s.status).toBe('withdrawn');expect(advanceBattle(s,commands)).toBe(s);
  expect(Object.isFrozen(s.enemies)).toBe(true);
 });
});

it('round-trips an active and a terminal developer replay',()=>{
 const frames=[{tick:0,commands:[{type:'spawn-test' as const,enemy:enemy(1)}]}];
 const active=advance(advanceBattle(createBattle(config),frames[0]!.commands),59);
 expect(replayBattle({version:19,config,frames,finalTick:60})).toEqual(active);
 expect(replayBattle({version:19,config,frames:[...frames,{tick:60,commands:[{type:'withdraw'}]}],finalTick:61}).status).toBe('withdrawn');
 expect(()=>replayBattle({version:19,config,frames:[frames[0]!,frames[0]!],finalTick:60})).toThrow();
 expect(magnitude(Number.MIN_VALUE).m).toBe(5);
});

it('reports required performance holes rather than inserting zero',()=>{
 expect(validateRequiredFields({power:1,speed:null},['power','speed','interval'])).toEqual(['missing/invalid: speed','missing/invalid: interval']);
});

it.each([
 [0,0,'000.000'], [1,0,'001.000'],
 [1.2345,4,'012.345k'], [1.23456,8,'123.456M'],
 [1.2,-1,'120.000m'], [1,-3,'001.000m'],
 [9.999994,2,'999.999'], [9.999996,2,'001.000k'],
 [9.999996,-1,'001.000'], [1,10000,`010.000${'Q'.repeat(333)}G`],
])('formats %s × 10^%s as %s without mutating stored data',(m,e,expected)=>{
 const value=magnitude(m,e);const saved=encodeMagnitude(value);
 expect(formatMagnitude(value)).toBe(expected);expect(encodeMagnitude(value)).toEqual(saved);
});

// SI prefixes (2026-12-28 owner request): exponent part only, mantissa
// rounding unchanged. Beyond Q/q the letter repeats with a remainder
// prefix. Reading awaiting confirmation.
it.each([
 [1,3,'001.000k'], [1,27,'001.000R'], [1,30,'001.000Q'],
 [1,39,'001.000QG'], [1,60,'001.000QQ'], [1,84,'001.000QQY'],
 [1,90,'001.000QQQ'],
 [1,-3,'001.000m'], [1,-6,'001.000μ'], [1,-27,'001.000r'],
 [1,-30,'001.000q'], [1,-39,'001.000qn'], [1,-60,'001.000qq'],
 // Display carry crossing a prefix boundary: R -> Q and μ -> m.
 [9.999996,29,'001.000Q'], [9.999996,-4,'001.000m'],
])('formats %s × 10^%s with SI prefix as %s',(m,e,expected)=>{
 expect(formatMagnitude(magnitude(m,e))).toBe(expected);
});
