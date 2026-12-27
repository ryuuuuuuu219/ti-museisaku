import { add, magnitude, multiply, power10, type Magnitude } from './numeric';
export function level(n: number): number { if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('Level must be a nonnegative safe integer'); return n; }
export function tier(n: number): number { if (!Number.isInteger(n) || n < 1 || n > 6) throw new RangeError('MVP tier is 1..6'); return n; }
export function health(l: number): Magnitude { level(l); return add(magnitude(1+l), l === 0 ? magnitude(0) : power10(1.3*Math.log10(l/10)+l/100)); }
export const baseDamage = health;
export const recovery = health;
export function range(l: number): number { return Math.min(2000,500*(1+level(l)*.01)); }
/** 2026-12-25: whole formula x10. Lv0 = 1,300 U/s, cap 10^9. */
export function bulletSpeed(l: number): number { return Math.min(1e9,10*(120+10**(1+level(l)*.01))); }
export function criticalChance(l: number): number { return Math.min(1,level(l)*.0002); }
export function criticalMultiplier(l: number): number { return Math.min(1000,1.2+.02*level(l)**2); }
export function shotsPerSecond(a: number,b: number): number { level(a);level(b);if(a>400||b>500)throw new RangeError('Shot level cap');return 3+(a/20)**(1+b*.001); }
export function additionalCount(a: number,b: number): number { level(a);level(b);if(a>400||b>500)throw new RangeError('Add count level cap');return Math.min(8,(a/100)**(1+b*.004)); }
/** A01 count rounding only. Probability formula integration deliberately absent. */
export function roundAdditionalCount(value: number, draw: number): number {
  if (!Number.isFinite(value)||value<0||value>8||draw<0||draw>=1||!Number.isFinite(draw)) throw new RangeError('Invalid count/draw');
  const integer=Math.floor(value); return integer+(draw<value-integer?1:0);
}
export function enemyBase(t: number,w: number): Magnitude { tier(t);level(w);return multiply(magnitude(1+t**2.3*100**(t-1)),power10(w/50)); }
/** Reaction damage reference R (2026-12-26 owner decision): the wave's
 *  enemy base HP without any category multiplier,
 *  R = (1 + tier^2.3 * 100^(tier-1)) * 10^(wave/50).
 *  Reaction power formulas use R (single-element R/5) and convert each
 *  accumulated amount x to R*(x/H), where H is the source capacity limit.
 *  The capacity limit itself stays on the source's own HP. */
export function reactionDamageReference(t: number,w: number): Magnitude { return enemyBase(t,w); }
/** Boss part HP multipliers (2026-12-27 owner design): part HP is a
 *  multiple of the reference HP R = enemyBase(tier, spawn wave), with
 *  no category multiplier. The old allocation (total HP / body nodes,
 *  shared pool = total / 3) is abolished. A shared group's pool maximum
 *  is the role value itself (core pool = R x20 for the whole group,
 *  not per core node); non-shared nodes each hold their role value.
 *  Capacity limit H stays on the part's own HP (pool maximum for a
 *  shared group). */
export const bossPartHpMultipliers = {
  core: 20, canister: 1.5, actuator: 15, turret: 1,
} as const;
export type BossPartRole = keyof typeof bossPartHpMultipliers;
export function upgradeCost(l: number): Magnitude { return power10(2+level(l)/100); }
/** Category table. Since 2026-12-27 the core row's HP x20 is no longer
 *  a boss total to allocate: boss part HP uses bossPartHpMultipliers
 *  against R. The core damage x4, reward increment +0.5 and reward 150
 *  are kept as-is. Au20 keeps its gold row (HP x10 shared pool). */
export const categories = {
  shape: [1,1,.01,1], special:[2,2,.015,1], elemental:[4,1,.02,1], core:[20,4,.5,150], projectile:[1,2,.001,0], gold:[10,0,0,200],
} as const;
export function categoryValues(t: number,w: number,id: keyof typeof categories) {
  const [hp,damage,increment,reward]=categories[id]; const base=enemyBase(t,w);
  return {hp:multiply(base,magnitude(hp)),damage:multiply(base,magnitude(damage)),increment:magnitude(increment*10**t),reward:magnitude(reward)};
}
export function points(t:number,w:number):number {tier(t);level(w);return 10+10*(t+(w/50)**(2/3));}
export function distribute(draws: readonly number[]):readonly number[] {
  if(draws.length!==4||draws.some(x=>!Number.isFinite(x)||x<0||x>=1))throw new RangeError('Four uniform draws required');
  const total=draws.reduce((a,b)=>a+b,0);if(total===0)throw new Error('All-zero draws must be redrawn');
  const shares=draws.map(x=>x/total);const low=Math.min(...shares);
  return shares.map(s=>low<.05?1+.95*(s-1)/(1-low):s);
}
export function performanceValue(p:number,s:number) { if(!Number.isFinite(p)||p<0||!Number.isFinite(s)||s<0)throw new RangeError('Invalid allocation');const x=Math.max(1,p*s);const d=x**(2/3);return {x,d,r:d*d/10}; }

/** User chose percent interpretation A; legacy expected-count interpretation is retired. */
export function additionalChance(a:number,b:number):number {
 level(a);level(b);if(a>500||b>500)throw new RangeError('Additional chance level cap');
 return Math.min(1,(1+(a/50)**(.9+b*.0038))/100);
}
/** Adopted 2026-12-23 source-text amendment, degrees, not the superseded .027 formula. */
export function spreadDegrees(a:number,b:number):number {
 level(a);level(b);if(a>500||b>500)throw new RangeError('Spread level cap');
 return Math.max(0,Math.min(90,90-(1+a/50)**(1+(b*.0027)*.5)));
}
export function additionalBurst(count:number,chance:number,draw:()=>number):number {
 if(!Number.isFinite(count)||count<0||count>8||!Number.isFinite(chance)||chance<0||chance>1)throw new RangeError('Invalid burst inputs');
 if(count===0)return 0;
 if(draw()>=chance)return 0;
 return roundAdditionalCount(count,draw());
}
export function speedMultiplier(t:number,w:number):number {tier(t);level(w);return Math.min(5,1+t*(1+w/100)*.1);}
export function spawnLimit(t:number,w:number):number {tier(t);level(w);return Math.min(80,15+t*(4+w/100));}
export function armyMultiplier(t:number,w:number):number {return Math.min(3,speedMultiplier(t,w));}
export function reactionCoefficient(l:number):number {return Math.min(100,1+level(l)**1.5*.001);}
export function reactionMultiplier(a:number,b:number):number {level(a);level(b);return Math.min(1e8,1+10**(1+10**(a/1000)*10**(b/1000)));}
export function interferenceMultiplier(a:number,b:number):number {level(a);level(b);return 1-Math.min(.999,.0001*a**(1+.001*b));}
export function enchantChance(a:number,b:number):number {level(a);level(b);return Math.min(.02,(.001+10**(-5+a/Math.max(1,100-b/50)))/100);}
export function timeMultiplier(a:number,b:number):number {return Math.min(10,1+level(a)*level(b)*1e-5);}
/** Tesseract barrier: radius from 08_数値の土台; per-hit shrink percent
 *  changed 2026-12-26 (owner decision) from 7.5/10^(1+(t-1)/10) to
 *  200/10^(1+(t-1)/5) — T1 20%/hit (~13 hits), T6 2%/hit (~140 hits). */
export function barrierRadius(t:number):number {tier(t);return 300+1.02**t*10**(1+(t-1)/10);}
export function barrierResistancePercent(t:number):number {tier(t);return 200/10**(1+(t-1)/5);}

/** U10: probability at least one spawn this wave is replaced by Au20. */
export function au20ReplacementChance(a:number,b:number,finalSpawnCount:number):number {
  level(finalSpawnCount);
  return 1-(1-enchantChance(a,b))**finalSpawnCount;
}
