import type { Element } from './input';

/**
 * Molecular graph bosses (phase06 / K12, K13).
 * Definitions are data: nodes, bonds, roles and HP-shared groups.
 * Sources: めも/02_ボス設計/01_分子グラフとノード.txt,
 * 03_出現と静止とペナルティ.txt, 05_メチルオレンジ.txt, 07_ヘム.txt,
 * 12_ボスコアの数値.txt, 04_エリート一覧.txt, 02_出現間隔.txt.
 * Atom ID / bond tables are still 残件 in the memo; the coordinates below are
 * a schematic layout at the decided 95U node spacing, kept verifiable by
 * formula and role counts in tests. They are not a decided configuration
 * table.
 */
export type NodeRole = 'core' | 'turret' | 'canister' | 'actuator';
export type GraphKind = 'methyl-orange' | 'heme' | 'test-graph'
  | 'polyethylene' | 'rna' | 'dna' | 'unknown'
  | 'fullerene-c60' | 'fullerene-c59n' | 'fullerene-c59n2'
  | 'fullerene-c70' | 'fullerene-c69n' | 'fullerene-c69n2';
/** Chain-scroll bosses (K14) and projected cage bosses (K15). */
export const CHAIN_KINDS: readonly GraphKind[] = ['polyethylene', 'rna', 'dna', 'unknown'];
/** Helix big bosses (K16): chain scroll plus helix displacement. */
export const HELIX_KINDS: readonly GraphKind[] = ['dna', 'unknown'];
export const isHelixKind = (kind: GraphKind): boolean => HELIX_KINDS.includes(kind);
export const FULLERENE_KINDS: readonly GraphKind[] = [
  'fullerene-c60', 'fullerene-c59n', 'fullerene-c59n2',
  'fullerene-c70', 'fullerene-c69n', 'fullerene-c69n2',
];
export const isChainKind = (kind: GraphKind): boolean => CHAIN_KINDS.includes(kind);
export const isFullereneKind = (kind: GraphKind): boolean => FULLERENE_KINDS.includes(kind);

export interface GraphNodeDefinition {
  /** Fixed ID inside the graph (scan order). */
  readonly id: number;
  readonly symbol: string;
  readonly role: NodeRole;
  /** Part name for the hover panel (役割→追加情報→部位名→化学式). */
  readonly part: string;
  readonly formula: string;
  /** Local position; x is the long axis (tangent when stationary). */
  readonly local: { readonly x: number; readonly y: number };
  /** HP-shared group key inside the graph, or null for individual HP. */
  readonly sharedGroup: string | null;
  /** Canister element-draw group (heme C/CH/CH2 non-duplication), if any. */
  readonly canisterGroup: string | null;
  /** Independent node outside the body (methyl orbiting H). */
  readonly independent: boolean;
  /** Fullerene only: initial 3D coordinate before Euler rotation/projection. */
  readonly local3d?: { readonly x: number; readonly y: number; readonly z: number };
  /** Dimer monomer label (I/II, N55); null outside dimers. */
  readonly monomer?: 'I' | 'II' | null;
  /** Hover additional info fixed at definition time (initial lat/lon). */
  readonly additionalInfo?: string;
  /** Nucleic-acid bosses: chain / unit / part for fixed IDs and helix phase
   *  (N25/N26: chain ID -> unit 0-9 -> part -> part-internal ID). */
  readonly chainId?: number;
  readonly unitId?: number;
  readonly partKind?: 'phosphate' | 'ribose' | 'base';
  /** Chain bosses: loop group ID (2026-12-27 owner design). Polyethylene
   *  group = one H-C-H; RNA/DNA/Unknown group = one unit index across all
   *  chains (ribose + phosphate + base). The group count is the chain
   *  length, and the loop moves whole groups. */
  readonly groupId?: number;
}

export interface GraphDefinition {
  readonly kind: GraphKind;
  readonly name: string;
  readonly formula: string;
  /** Body node count. Independent nodes are excluded. (No longer an
   *  HP denominator: part HP is role-based since 2026-12-27.) */
  readonly bodyNodeCount: number;
  readonly nodes: readonly GraphNodeDefinition[];
  readonly edges: readonly (readonly [number, number])[];
}

/**
 * Readings / provisional values fixed for implementation, awaiting the
 * user's confirmation. Decided values live in the memo and are not here.
 */
export const PROVISIONAL_GRAPH_READINGS = Object.freeze({
  /** Node spacing 95U is decided (ボスノード長); coordinates are schematic. */
  nodeSpacing: 95,
  /** Turret common preset (N19): numeric table is 残件. */
  turretIntervalSeconds: 5,
  turretProjectileSpeed: 200,
  /**
   * Penalty charge recovery: the formula "2%/s^1.3" is Q11-held and must not
   * be fixed by interpretation. Provisional: core pool recovers 2% of its
   * max HP per second while charging.
   */
  chargeRecoveryPercentPerSecond: 2,
  /** Non-core node reward category: assignment table is 残件 (N18). */
  nonCoreReward: 'none' as const,
  /** Collapse removes remaining nodes without individual rewards; canisters
   *  among them still explode once. */
  collapseCanistersExplode: true,
  /** Methyl body attribute state = vulnerability x3 to the current state
   *  element (attribute-enemy rule); the memo does not state the effect. */
  methylStateVulnerability: true,
  /** Graph nodes are not pulled individually by blackholes (N42 table 残件). */
  blackholePullsGraphNodes: false,
  /** Heme teleport targets exclude graph nodes, Au20 and projectiles. */
  teleportExcludesGraphAndProjectiles: true,
  /** Unimplemented elite kinds are drawn honestly and do not spawn. */
  unimplementedEliteSpawns: false,
  /** Attached methyl H mount offset from the azo node, tangent direction. */
  methylMountOffset: 40,
  /**
   * Phase07 readings. Decided: chain approach from range x2.8, tangent
   * scroll, wave bobbing cos(t*2pi/15)*15, RNA tangent 100 U/s,
   * HP/damage retained across the loop.
   * Loop rule changed twice on 2026-12-27 by the owner (N21 specification
   * change): first to per-node wrap, then to the screen-derived chain
   * length with group-unit loop implemented in chainLayout below.
   * Undecided: polyethylene scroll speed. Reading: polyethylene also
   * scrolls at 100 U/s. Direction reading: the scroll runs toward
   * -tangent so a group's local X decreases to the owner's loop
   * threshold (-diagonal/2) and then moves to +crossingLength/2.
   */
  chainScrollSpeed: 100,
  /**
   * Polyethylene H projectile (U16 decided: every 0.8s, HP x0.5,
   * damage x1, speed 150, diamond). The category table has no x0.5 HP
   * row, so HP is the projectile category HP x0.5 and damage is the
   * projectile category damage / 2 (= base x1). Each H phase is staggered
   * by node ID (phase is undecided in the memo).
   */
  polyethyleneProjectileHpRatio: 0.5,
  polyethyleneProjectileDamageRatio: 0.5,
  polyethyleneProjectileSpeed: 150,
  /**
   * Polyethylene normal-enemy summon (N23 decided: one enemy per shared
   * 3s cycle, chosen by the existing normal draw, discarded at the 150
   * limit). Origin position is a 残件: reading is the summon-actuator
   * coordinate (first surviving H) offset tangent +/-40 with weight 1:1,
   * mirroring the recorded N23 user note for summon positions.
   */
  polyethyleneSummonOffset: 40,
  /**
   * RNA base shapes (U17 decided: 9 shapes assigned 2 each to A/U/G/C
   * without duplication, F is caloric). Which shape maps to which normal
   * enemy kind beyond F is undecided; the reading maps the listed order
   * onto the 9 normal kinds in catalog order.
   */
  rnaShapeKinds: ['square', 'triangle', 'cross', 'tesseract', 'adapter',
    'caloric', 'fire', 'water', 'lightning'] as const,
  /**
   * RNA schematic layout: unit tangent spacing 95U (decided 95*id), the
   * 4 nodes of each part are spread inside the unit and parts are offset
   * radially (phosphate outward, base inward). Part-internal coordinates
   * and bonds are 残件 (N25); this is not a decided configuration table.
   */
  rnaPartRadialOffset: 95,
  /**
   * Fullerene cage radius and C70 elongation are undecided (the HTML
   * schematic values are not game spec). Reading: cage radius 3 node
   * spacings (285U), C70 elongated x1.3 along local x. The fixed atom ID
   * table (N28) is a 残件: reading fixes N at monomer ID 0 and the dimer
   * bond between the two N atoms, monomer centers offset so the N-N
   * midpoint is the origin. Part HP since 2026-12-27: an all-core cage
   * pool is R x20 for the whole group, a substituted N core is R x20,
   * and the shared C actuator wall pool is R x15 (see battle.ts).
   */
  fullereneRadius: 285,
  fullereneC70Elongation: 1.3,
  fullereneNitrogenId: 0,
  /**
   * Fullerene wall (防壁): concrete rule is undecided. Reading: a direct
   * attack (base shot or weapon single/AoE target pick) aimed at a back
   * node (rotated z<0) is taken by the nearest surviving front node
   * (z>=0) of the same graph instead; area effects that include the back
   * node in their radius still apply. Bullet first-hit already shields
   * back nodes along the shot line. Overlapping-node selection (click /
   * hover / priority) prefers the front node (larger z).
   */
  fullereneWallRedirectsDirectHits: true,
  /** Role-abbreviation alpha follows the z<0 node alpha 0.4 (memo proposal,
   *  not yet adopted; implemented as a reading). */
  fullereneAbbreviationAlphaFollowsNode: true,
  /**
   * Phase08 readings. DNA 2 chains x chainLength units x 6 nodes and
   * Unknown 4 x chainLength x 3 (each part 4*chainLength, total
   * 12*chainLength; chain length is screen-derived since 2026-12-27,
   * replacing the fixed 10 units / 120 nodes of N25), fixed IDs chain ->
   * unit -> part -> part-internal (N26), phosphate = shared core, ribose =
   * canister, base = actuator summoning 2 every 2.3s at tangent +/-40U
   * (N27), basedeg uniform in [0,360) at spawn, theta = basedeg + chain
   * offset (DNA 0/180, Unknown 0/90/180/270) + 15*unit + 16*t degrees,
   * displacement R*(radial*cos + tangent*sin*0.3) with R=230 for
   * phosphate/ribose and R=135 for base, tangent scroll 100 U/s, damage
   * retained across the loop. Undecided: base-letter / attribute-set /
   * summon-shape correspondence tables, part-internal coordinates and
   * bonds, the draw-depth formula. Readings: base letters are drawn per
   * chain-unit independently from A/U/G/C (no complement relation, N26)
   * and share the RNA glyph assignment; part-internal nodes spread along
   * the tangent inside the unit like RNA; the chain is centered on the
   * graph origin; draw depth = sin(theta), larger in front, ties by node
   * ID, opacity constant (N29: draw order only).
   */
  helixDrawDepthIsSinTheta: true,
  nucleicBaseLettersSharedWithRna: true,
});

const ELEMENTS: readonly Element[] = ['water', 'fire', 'lightning'];

/**
 * Screen-derived chain length and group loop (2026-12-27 owner design,
 * replacing the fixed chain lengths and the per-node wrap of the same
 * day; N21/N25 specification change).
 *
 * Groups: polyethylene H-C-H is one group; RNA/DNA/Unknown one unit
 * index across all chains (ribose + phosphate + base) is one group.
 * The group count is the chain length. Group composition keeps the
 * current implementation as its base: polyethylene 3 nodes/group
 * (C core + H2 actuators), RNA 12 nodes/group (4 per part), DNA
 * 6 nodes per chain-unit (2 per part x 2 chains = 12/group), Unknown
 * 3 nodes per chain-unit (1 per part x 4 chains = 12/group). So body
 * nodes are 3*chainLength (polyethylene) or 12*chainLength (nucleic),
 * each nucleic part is 4*chainLength. Part HP is role-based since
 * 2026-12-27 (core pool R x20, canister R x1.5, actuator R x15,
 * turret R x1), so chain length no longer dilutes part HP.
 *
 * Screen size is the visible world rectangle: the renderer scales by
 * min(canvasWidth, canvasHeight) / (range * 2.5), so visible width =
 * range*2.5*max(1, aspect) and visible height =
 * range*2.5*max(1, 1/aspect), in U.
 *
 * Angle definition (implementation reading, owner left it to us):
 * theta is the acute angle between the tangent line and the screen
 * horizontal, theta = acos(|tangent.x|) in [0, pi/2], where the boss
 * tangent vector is (-sin(angle), cos(angle)).
 *
 * Crossing length: with diagonal D = hypot(width, height), if
 * D*cos(theta) > width then crossing = width*tan(theta) + D, else
 * crossing = D. Chain length = ceil(crossing / 95).
 *
 * Loop: threshold = -D/2. The scroll runs toward -tangent, so a
 * group's local X (group center tangent coordinate, helix displacement
 * excluded) decreases; once it is <= threshold the whole group moves
 * to +crossing/2 (period = (D + crossing)/2, overshoot preserved).
 * Logical node IDs, HP, missing nodes and summon timers stay on the
 * same enemies, so node count and summons never duplicate and missing
 * nodes never revive. Chain length is fixed at spawn from the then
 * current range/aspect/angle; a later resize updates only the
 * threshold/destination/period, never adds or removes nodes.
 */
export interface ChainLayout {
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly diagonal: number;
  readonly tangentAngle: number;
  readonly crossingLength: number;
  readonly chainLength: number;
  readonly loopThreshold: number;
  readonly loopDestination: number;
  readonly loopPeriod: number;
}
export function chainLayout(
  shotRange: number,
  viewAspect: number,
  angle: number,
): ChainLayout {
  const screenWidth = shotRange * 2.5 * Math.max(1, viewAspect);
  const screenHeight = shotRange * 2.5 * Math.max(1, 1 / viewAspect);
  const diagonal = Math.hypot(screenWidth, screenHeight);
  // cos(theta) = |sin(angle)| and sin(theta) = |cos(angle)| for the
  // acute tangent angle theta; written with approved deterministic
  // Math members only (architecture check).
  const abs = (n: number) => n < 0 ? -n : n;
  const cosTheta = abs(Math.sin(angle));
  const sinTheta = abs(Math.cos(angle));
  const tangentAngle = Math.atan2(sinTheta, cosTheta);
  const crossingLength = diagonal * cosTheta > screenWidth
    ? screenWidth * (sinTheta / cosTheta) + diagonal
    : diagonal;
  const chainLength = -Math.floor(-crossingLength
    / PROVISIONAL_GRAPH_READINGS.nodeSpacing);
  const loopThreshold = -diagonal / 2;
  const loopDestination = crossingLength / 2;
  return {
    screenWidth, screenHeight, diagonal, tangentAngle, crossingLength,
    chainLength, loopThreshold, loopDestination,
    loopPeriod: loopDestination - loopThreshold,
  };
}

/** Group center local X for a chain group (groups are 95U apart, centered). */
export function chainGroupLocalX(groupId: number, chainLength: number): number {
  return (groupId - (chainLength - 1) / 2)
    * PROVISIONAL_GRAPH_READINGS.nodeSpacing;
}

/** Methyl orange C14H14N3NaO3S: 36 body atoms + 3 independent orbiting H. */
function methylOrange(): GraphDefinition {
  const nodes: GraphNodeDefinition[] = [];
  const edges: [number, number][] = [];
  const add = (symbol: string, role: NodeRole, part: string, formula: string,
    x: number, y: number, sharedGroup: string | null = null, independent = false): number => {
    const id = nodes.length;
    nodes.push({ id, symbol, role, part, formula, local: { x, y }, sharedGroup, canisterGroup: null, independent });
    return id;
  };
  const bond = (a: number, b: number) => { edges.push([a, b]); };
  const S = 95;
  // Azo midpoint at local origin; sulfonic side is -x, dimethylamino side +x.
  const azoSulfonic = add('N', 'actuator', 'アゾ基（スルホン酸側）', 'N=N', -S / 2, 0);
  const azoDimethyl = add('N', 'actuator', 'アゾ基（ジメチルアミノ側）', 'N=N', S / 2, 0);
  bond(azoSulfonic, azoDimethyl);
  const ring = (centerX: number, part: string): number[] => {
    const carbons: number[] = [];
    for (let i = 0; i < 6; i++) {
      const angle = i * Math.PI / 3;
      carbons.push(add('C', 'core', part, 'C6H4',
        centerX + Math.cos(angle) * S, Math.sin(angle) * S, 'ring-carbon'));
    }
    for (let i = 0; i < 6; i++) bond(carbons[i]!, carbons[(i + 1) % 6]!);
    // Hydrogens on the 4 non-para carbons, radially outward.
    for (const i of [1, 2, 4, 5]) {
      const angle = i * Math.PI / 3;
      const h = add('H', 'turret', part, 'C6H4',
        centerX + Math.cos(angle) * S * 2, Math.sin(angle) * S * 2);
      bond(carbons[i]!, h);
    }
    return carbons;
  };
  // Sulfonic-side ring: para carbons at angle 0 (+x, toward azo) and PI.
  const ringA = ring(-S / 2 - S * 2, 'スルホン酸側ベンゼン環');
  bond(ringA[0]!, azoSulfonic);
  const sulfur = add('S', 'canister', 'スルホン酸基', 'SO3Na', -S / 2 - S * 4, 0);
  bond(ringA[3]!, sulfur);
  const oxygenNa = add('O', 'turret', 'スルホン酸基', 'SO3Na', -S / 2 - S * 5, 0);
  bond(sulfur, oxygenNa);
  const sodium = add('Na', 'canister', 'スルホン酸基', 'SO3Na', -S / 2 - S * 6, 0);
  bond(oxygenNa, sodium);
  for (const side of [1, -1]) {
    const oxygen = add('O', 'turret', 'スルホン酸基', 'SO3Na', -S / 2 - S * 4, side * S);
    bond(sulfur, oxygen);
  }
  // Dimethylamino-side ring: para carbon at angle PI (-x) toward azo.
  const ringB = ring(S / 2 + S * 2, 'ジメチルアミノ側ベンゼン環');
  bond(ringB[3]!, azoDimethyl);
  const dimethylN = add('N', 'turret', 'ジメチルアミノ基', 'N(CH3)2', S / 2 + S * 4, 0);
  bond(ringB[0]!, dimethylN);
  for (const side of [1, -1]) {
    const methyl = add('C', 'canister', 'メチル基', 'CH3',
      S / 2 + S * 4 + Math.cos(side * Math.PI / 3) * S, Math.sin(side * Math.PI / 3) * S);
    bond(dimethylN, methyl);
    for (let i = 0; i < 3; i++) {
      const angle = side * Math.PI / 3 + (i - 1) * Math.PI / 3;
      const h = add('H', 'turret', 'メチル基', 'CH3',
        S / 2 + S * 4 + Math.cos(side * Math.PI / 3) * S + Math.cos(angle) * S,
        Math.sin(side * Math.PI / 3) * S + Math.sin(angle) * S);
      bond(methyl, h);
    }
  }
  // Independent orbiting H x3: outside the body (36 body atoms).
  for (let i = 0; i < 3; i++) {
    add('H', 'actuator', '独立周回H', 'H', 0, 0, null, true);
  }
  return {
    kind: 'methyl-orange', name: 'メチルオレンジ', formula: 'C14H14N3NaO3S',
    bodyNodeCount: 36, nodes, edges,
  };
}

/**
 * Heme C34H32O4N4Fe: 75 atoms. Fe core, N4 + alpha-C8 actuators (12),
 * beta-C8 + methine-C4 canisters, side-chain canisters/turrets.
 * H granularity / total node count is undecided in the memo; this is the
 * atom-unit reading, verifiable against the formula.
 */
function heme(): GraphDefinition {
  const nodes: GraphNodeDefinition[] = [];
  const edges: [number, number][] = [];
  const add = (symbol: string, role: NodeRole, part: string, formula: string,
    x: number, y: number, canisterGroup: string | null = null): number => {
    const id = nodes.length;
    nodes.push({ id, symbol, role, part, formula, local: { x, y }, sharedGroup: null, canisterGroup, independent: false });
    return id;
  };
  const bond = (a: number, b: number) => { edges.push([a, b]); };
  const S = 95;
  const polar = (radius: number, degrees: number) => ({
    x: Math.cos(degrees * Math.PI / 180) * radius,
    y: Math.sin(degrees * Math.PI / 180) * radius,
  });
  const iron = add('Fe', 'core', '中心鉄', 'Fe', 0, 0);
  const betaIds: number[] = [];
  // Four pyrrole units at diagonal angles; methine bridges at cardinal angles.
  for (let unit = 0; unit < 4; unit++) {
    const base = 45 + unit * 90;
    const nPos = polar(S, base);
    const nitrogen = add('N', 'actuator', 'ピロール環', 'N', nPos.x, nPos.y);
    bond(iron, nitrogen);
    for (const side of [1, -1]) {
      const alphaPos = polar(S * 1.9, base + side * 22);
      const alpha = add('C', 'actuator', 'ピロール環（α炭素）', 'C', alphaPos.x, alphaPos.y);
      bond(nitrogen, alpha);
      const betaPos = polar(S * 2.8, base + side * 16);
      const beta = add('C', 'canister', 'ピロール環（β炭素）', 'C', betaPos.x, betaPos.y, 'C');
      bond(alpha, beta);
      betaIds.push(beta);
    }
  }
  for (let bridge = 0; bridge < 4; bridge++) {
    const angle = bridge * 90;
    const cPos = polar(S * 2.6, angle);
    const methine = add('C', 'canister', 'メチン橋', 'CH', cPos.x, cPos.y, 'CH');
    const hPos = polar(S * 3.6, angle);
    const hydrogen = add('H', 'turret', 'メチン橋', 'CH', hPos.x, hPos.y);
    bond(methine, hydrogen);
  }
  // Side chains on the 8 beta carbons: methyl x4, vinyl x2, propionate x2.
  const chainKinds = ['methyl', 'vinyl', 'methyl', 'propionate', 'methyl', 'vinyl', 'methyl', 'propionate'] as const;
  betaIds.forEach((beta, index) => {
    const betaNode = nodes[beta]!;
    const angle = Math.atan2(betaNode.local.y, betaNode.local.x);
    const step = (from: { x: number; y: number }, tangentOffset: number) => ({
      x: from.x + Math.cos(angle) * S - Math.sin(angle) * tangentOffset,
      y: from.y + Math.sin(angle) * S + Math.cos(angle) * tangentOffset,
    });
    const kind = chainKinds[index]!;
    if (kind === 'methyl') {
      const cPos = step(betaNode.local, 0);
      const carbon = add('C', 'canister', 'メチル基', 'CH3', cPos.x, cPos.y, 'C');
      bond(beta, carbon);
      for (let i = 0; i < 3; i++) {
        const hPos = step(cPos, (i - 1) * S * 0.8);
        const h = add('H', 'turret', 'メチル基', 'CH3', hPos.x, hPos.y);
        bond(carbon, h);
      }
    } else if (kind === 'vinyl') {
      const chPos = step(betaNode.local, 0);
      const ch = add('C', 'canister', 'ビニル基', 'CH', chPos.x, chPos.y, 'CH');
      bond(beta, ch);
      const chHPos = step(chPos, S * 0.8);
      const chH = add('H', 'turret', 'ビニル基', 'CH', chHPos.x, chHPos.y);
      bond(ch, chH);
      const ch2Pos = step(chPos, 0);
      const ch2 = add('C', 'turret', 'ビニル基', 'CH2', ch2Pos.x, ch2Pos.y);
      bond(ch, ch2);
      for (const side of [1, -1]) {
        const hPos = step(ch2Pos, side * S * 0.8);
        const h = add('H', 'turret', 'ビニル基', 'CH2', hPos.x, hPos.y);
        bond(ch2, h);
      }
    } else {
      // Propionate CH2-CH2-COOH.
      let previous = beta;
      let position = betaNode.local;
      const segments: readonly (readonly [string, NodeRole, string, string | null])[] = [
        ['C', 'canister', 'CH2', 'CH2'],
        ['C', 'turret', 'CH2', null],
        ['C', 'canister', 'COOH', 'C'],
      ];
      for (const [symbol, role, formula, group] of segments) {
        position = step(position, 0);
        const carbon = add(symbol, role, 'プロピオン酸側鎖', formula, position.x, position.y, group);
        bond(previous, carbon);
        const hydrogenCount = formula === 'CH2' ? 2 : 0;
        for (let i = 0; i < hydrogenCount; i++) {
          const hPos = step(position, (i === 0 ? 1 : -1) * S * 0.8);
          const h = add('H', 'turret', 'プロピオン酸側鎖', formula, hPos.x, hPos.y);
          bond(carbon, h);
        }
        previous = carbon;
      }
      for (const side of [1, -1]) {
        const oPos = step(position, side * S * 0.8);
        const oxygen = add('O', 'turret', 'プロピオン酸側鎖', 'COOH', oPos.x, oPos.y);
        bond(previous, oxygen);
        if (side === 1) {
          const hPos = step(oPos, S * 0.8);
          const h = add('H', 'turret', 'プロピオン酸側鎖', 'COOH', hPos.x, hPos.y);
          bond(oxygen, h);
        }
      }
    }
  });
  return {
    kind: 'heme', name: 'ヘム', formula: 'C34H32O4N4Fe',
    bodyNodeCount: nodes.length, nodes, edges,
  };
}

/** Small graph for common-mechanism tests (not a production boss). */
function testGraph(): GraphDefinition {
  const nodes: GraphNodeDefinition[] = [
    { id: 0, symbol: 'C', role: 'core', part: '試験コア', formula: 'C2', local: { x: -47.5, y: 0 }, sharedGroup: 'core', canisterGroup: null, independent: false },
    { id: 1, symbol: 'C', role: 'core', part: '試験コア', formula: 'C2', local: { x: 47.5, y: 0 }, sharedGroup: 'core', canisterGroup: null, independent: false },
    { id: 2, symbol: 'O', role: 'turret', part: '試験タレット', formula: 'O', local: { x: -47.5, y: 95 }, sharedGroup: null, canisterGroup: null, independent: false },
    { id: 3, symbol: 'S', role: 'canister', part: '試験キャニスター', formula: 'S', local: { x: 47.5, y: 95 }, sharedGroup: null, canisterGroup: null, independent: false },
    { id: 4, symbol: 'N', role: 'actuator', part: '試験アクチュエーター', formula: 'N', local: { x: 0, y: -95 }, sharedGroup: null, canisterGroup: null, independent: false },
  ];
  return {
    kind: 'test-graph', name: '試験グラフ', formula: 'C2OSN', bodyNodeCount: 5,
    nodes, edges: [[0, 1], [0, 2], [1, 3], [0, 4], [1, 4]],
  };
}


/**
 * Polyethylene: one H-C-H is one group and the group count is the chain
 * length (2026-12-27 owner design; screen-derived, see chainLayout).
 * Per group: C HP-shared core + H2 projectile actuators = 3 nodes, so
 * body nodes = 3*chainLength. Part HP is role-based since 2026-12-27
 * (core pool R x20, actuator R x15), independent of chain length.
 * Local x is the chain (tangent) axis at the decided 95U group spacing,
 * centered; H nodes sit radially beside their carbon. Schematic layout,
 * not a decided table. (The old fixed form was chain length 20 in
 * -(CH2-CH2)20- notation = 40 H-C-H groups = 120 nodes.)
 */
function polyethylene(chainLength: number): GraphDefinition {
  const nodes: GraphNodeDefinition[] = [];
  const edges: [number, number][] = [];
  const S = PROVISIONAL_GRAPH_READINGS.nodeSpacing;
  const carbonIds: number[] = [];
  for (let i = 0; i < chainLength; i++) {
    const id = nodes.length;
    carbonIds.push(id);
    nodes.push({ id, symbol: 'C', role: 'core', part: '主鎖', formula: `(CH2)${chainLength}`,
      local: { x: chainGroupLocalX(i, chainLength), y: 0 }, sharedGroup: 'core',
      canisterGroup: null, independent: false, groupId: i });
    if (i > 0) edges.push([carbonIds[i - 1]!, id]);
  }
  for (let i = 0; i < chainLength; i++) {
    for (const side of [1, -1]) {
      const id = nodes.length;
      nodes.push({ id, symbol: 'H', role: 'actuator', part: '主鎖', formula: 'CH2',
        local: { x: chainGroupLocalX(i, chainLength), y: side * S },
        sharedGroup: null, canisterGroup: null, independent: false, groupId: i });
      edges.push([carbonIds[i]!, id]);
    }
  }
  return { kind: 'polyethylene', name: 'ポリエチレン',
    formula: `(CH2)${chainLength}（鎖長${chainLength}）`,
    bodyNodeCount: chainLength * 3, nodes, edges };
}

/**
 * RNA: one unit (ribose + phosphate + base) is one group and the group
 * count is the chain length (2026-12-27 owner design; screen-derived,
 * see chainLayout). Per group 12 nodes (phosphate 4 / ribose 4 / base
 * 4, keeping the current composition), so each part is 4*chainLength
 * and body nodes are 12*chainLength. Part HP is role-based since
 * 2026-12-27. Fixed IDs run unit -> part -> part-internal ID (N26). Roles:
 * phosphate = HP-shared core, ribose = canister, base = actuator
 * (summon only; the high-speed dispenser is not implemented, N24
 * held). Base letters are drawn per unit at spawn, so the definition
 * symbol is a placeholder replaced in battle.ts.
 */
function rna(chainLength: number): GraphDefinition {
  const nodes: GraphNodeDefinition[] = [];
  const edges: [number, number][] = [];
  const S = PROVISIONAL_GRAPH_READINGS.nodeSpacing;
  const radial = PROVISIONAL_GRAPH_READINGS.rnaPartRadialOffset;
  const parts = [
    { symbol: 'P', role: 'core' as NodeRole, part: 'リン酸', formula: 'リン酸', y: radial, sharedGroup: 'core', partKind: 'phosphate' as const },
    { symbol: 'R', role: 'canister' as NodeRole, part: 'リボース', formula: 'リボース', y: 0, sharedGroup: null, partKind: 'ribose' as const },
    { symbol: 'B', role: 'actuator' as NodeRole, part: '塩基', formula: '塩基', y: -radial, sharedGroup: null, partKind: 'base' as const },
  ];
  for (let unit = 0; unit < chainLength; unit++) {
    const unitIds: number[][] = [];
    for (const part of parts) {
      const ids: number[] = [];
      for (let i = 0; i < 4; i++) {
        const id = nodes.length;
        ids.push(id);
        nodes.push({ id, symbol: part.symbol, role: part.role, part: part.part, formula: part.formula,
          local: { x: chainGroupLocalX(unit, chainLength) + (i - 1.5) * (S / 4), y: part.y },
          sharedGroup: part.sharedGroup, canisterGroup: null, independent: false,
          chainId: 0, unitId: unit, partKind: part.partKind, groupId: unit });
        if (i > 0) edges.push([ids[i - 1]!, id]);
      }
      unitIds.push(ids);
    }
    // Schematic bonds between parts of the same unit and to the next unit.
    edges.push([unitIds[0]![1]!, unitIds[1]![1]!], [unitIds[1]![2]!, unitIds[2]![2]!]);
    if (unit > 0) edges.push([nodes.length - 12 - 9, nodes.length - 12]);
  }
  return { kind: 'rna', name: 'RNA', formula: `RNA（鎖長${chainLength}）`,
    bodyNodeCount: chainLength * 12, nodes, edges };
}

/**
 * DNA / Unknown (K16): one unit index across all chains (ribose +
 * phosphate + base) is one group and the group count is the chain
 * length (2026-12-27 owner design; screen-derived, see chainLayout).
 * DNA is 2 chains x chainLength units x 6 nodes (phosphate 2 / ribose
 * 2 / base 2 per chain-unit), Unknown is 4 x chainLength x 3 (1 / 1 /
 * 1), keeping the current composition: each part is 4*chainLength and
 * body nodes are 12*chainLength. Part HP is role-based since
 * 2026-12-27. Fixed IDs run chain -> unit -> part -> part-internal ID
 * (N26). Roles match RNA: phosphate = HP-shared core, ribose =
 * canister, base = actuator (N27). The Unknown-only 4-attribute
 * injection field is abolished and is not generated. Local x is the
 * unit tangent position (95U group spacing, centered); the helix
 * displacement is added in battle.ts from chain/unit/part.
 * Part-internal coordinates and bonds are 残件; the layout is
 * schematic and verifiable by part/role counts.
 */
function nucleicAcid(kind: 'dna' | 'unknown', chainLength: number): GraphDefinition {
  const chains = kind === 'dna' ? 2 : 4;
  const perPart = kind === 'dna' ? 2 : 1;
  const nodes: GraphNodeDefinition[] = [];
  const edges: [number, number][] = [];
  const S = PROVISIONAL_GRAPH_READINGS.nodeSpacing;
  const parts = [
    { symbol: 'P', role: 'core' as NodeRole, part: 'リン酸', formula: 'リン酸', partKind: 'phosphate' as const, sharedGroup: 'core' },
    { symbol: 'R', role: 'canister' as NodeRole, part: 'リボース', formula: 'リボース', partKind: 'ribose' as const, sharedGroup: null },
    { symbol: 'B', role: 'actuator' as NodeRole, part: '塩基', formula: '塩基', partKind: 'base' as const, sharedGroup: null },
  ];
  for (let chain = 0; chain < chains; chain++) {
    for (let unit = 0; unit < chainLength; unit++) {
      const unitIds: number[][] = [];
      for (const part of parts) {
        const ids: number[] = [];
        for (let i = 0; i < perPart; i++) {
          const id = nodes.length;
          ids.push(id);
          nodes.push({ id, symbol: part.symbol, role: part.role, part: part.part, formula: part.formula,
            local: { x: chainGroupLocalX(unit, chainLength) + (i - (perPart - 1) / 2) * (S / perPart), y: 0 },
            sharedGroup: part.sharedGroup, canisterGroup: null, independent: false,
            chainId: chain, unitId: unit, partKind: part.partKind, groupId: unit });
          if (i > 0) edges.push([ids[i - 1]!, id]);
        }
        unitIds.push(ids);
      }
      // Schematic bonds between parts of the same unit and along the chain.
      edges.push([unitIds[0]![0]!, unitIds[1]![0]!], [unitIds[1]![0]!, unitIds[2]![0]!]);
      if (unit > 0) {
        const unitSize = perPart * 3;
        edges.push([nodes.length - unitSize * 2, nodes.length - unitSize]);
      }
    }
  }
  return kind === 'dna'
    ? { kind, name: 'DNA', formula: `DNA（2重らせん・鎖長${chainLength}）`,
        bodyNodeCount: chainLength * 12, nodes, edges }
    : { kind, name: 'Unknown', formula: `Unknown（4重らせん・鎖長${chainLength}）`,
        bodyNodeCount: chainLength * 12, nodes, edges };
}

/** Chain phase offsets in degrees: DNA theta1/theta3, Unknown +90 steps. */
const HELIX_CHAIN_OFFSETS: Record<'dna' | 'unknown', readonly number[]> = {
  dna: [0, 180],
  unknown: [0, 90, 180, 270],
};

/**
 * Helix displacement (K16, decided): theta = basedeg + chain offset +
 * 15*unit + 16*elapsed degrees; displacement = R*(radial*cos(theta) +
 * tangent*sin(theta)*0.3), R=230 (phosphate/ribose) or 135 (base).
 * Draw depth is a reading (sin(theta)); it changes draw order only and
 * opacity stays constant (N29).
 */
export function helixDisplacement(
  kind: 'dna' | 'unknown',
  node: GraphNodeDefinition,
  baseDeg: number,
  elapsedSeconds: number,
): { radial: number; tangent: number; depth: number } {
  const offset = HELIX_CHAIN_OFFSETS[kind][node.chainId ?? 0] ?? 0;
  const theta = (baseDeg + offset + 15 * (node.unitId ?? 0) + 16 * elapsedSeconds)
    * Math.PI / 180;
  const radius = node.partKind === 'base' ? 135 : 230;
  return {
    radial: radius * Math.cos(theta),
    tangent: radius * Math.sin(theta) * 0.3,
    depth: Math.sin(theta),
  };
}

interface Vec3 { x: number; y: number; z: number }

/** C60 truncated-icosahedron vertices (standard coordinates), normalized
 *  to the provisional cage radius. Fixed ID order = generation order. */
function c60Vertices(): Vec3[] {
  const phi = (1 + Math.sqrt(5)) / 2;
  const raw: Vec3[] = [];
  const push = (x: number, y: number, z: number) => raw.push({ x, y, z });
  for (const a of [1, -1]) for (const b of [1, -1]) {
    push(0, a, b * 3 * phi);
    push(a, b * (2 + phi), 2 * phi);
    push(a, b * (2 + phi), -2 * phi);
    push(a * phi, 2, b * (2 * phi + 1));
    push(a * phi, -2, b * (2 * phi + 1));
  }
  // The loops above yield 20; add the cyclic permutations for the full 60.
  const base = [...raw];
  for (const v of base) { push(v.y, v.z, v.x); push(v.z, v.x, v.y); }
  const radius = PROVISIONAL_GRAPH_READINGS.fullereneRadius;
  const seen = new Set<string>();
  const vertices: Vec3[] = [];
  for (const v of raw) {
    const key = `${v.x.toFixed(6)},${v.y.toFixed(6)},${v.z.toFixed(6)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const length = Math.hypot(v.x, v.y, v.z);
    vertices.push({ x: v.x / length * radius, y: v.y / length * radius, z: v.z / length * radius });
  }
  return vertices;
}

/** C70 schematic cage: 70 points on an elongated sphere (reading; the real
 *  structure ID table is a 残件). Deterministic Fibonacci layout. */
function c70Vertices(): Vec3[] {
  const radius = PROVISIONAL_GRAPH_READINGS.fullereneRadius;
  const elongation = PROVISIONAL_GRAPH_READINGS.fullereneC70Elongation;
  const vertices: Vec3[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < 70; i++) {
    const y = 1 - (i / 69) * 2;
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i;
    vertices.push({
      x: Math.cos(theta) * ring * radius * elongation,
      y: y * radius,
      z: Math.sin(theta) * ring * radius,
    });
  }
  return vertices;
}

/** Bonds between near neighbors (cage edges); schematic for C70. */
function cageEdges(vertices: readonly Vec3[], offset: number): [number, number][] {
  const edges: [number, number][] = [];
  let min = Infinity;
  for (let i = 0; i < vertices.length; i++) {
    for (let j = i + 1; j < vertices.length; j++) {
      const d = Math.hypot(vertices[i]!.x - vertices[j]!.x,
        vertices[i]!.y - vertices[j]!.y, vertices[i]!.z - vertices[j]!.z);
      if (d < min) min = d;
    }
  }
  for (let i = 0; i < vertices.length; i++) {
    for (let j = i + 1; j < vertices.length; j++) {
      const d = Math.hypot(vertices[i]!.x - vertices[j]!.x,
        vertices[i]!.y - vertices[j]!.y, vertices[i]!.z - vertices[j]!.z);
      if (d <= min * 1.15) edges.push([offset + i, offset + j]);
    }
  }
  return edges;
}

function latLon(v: Vec3): string {
  const lat = Math.atan2(v.y, Math.hypot(v.x, v.z)) * 180 / Math.PI;
  const lon = Math.atan2(v.z, v.x) * 180 / Math.PI;
  const sign = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}`;
  return `初期座標 緯度${sign(lat)}° 経度${lon.toFixed(1)}°`;
}

/**
 * Fullerene 6 kinds (K15). C60/C70 are all HP-shared cores (role
 * abbreviation omitted in rendering). Nitrogen-substituted kinds have the
 * single N as core and HP-shared C actuators as the wall. Dimers join two
 * monomers at the N-N bond; the origin is that bond's midpoint and each
 * monomer collapses independently (U18). N position is fixed by ID
 * (N28), never redrawn.
 */
function fullerene(kind: GraphKind): GraphDefinition {
  const dimer = kind === 'fullerene-c59n2' || kind === 'fullerene-c69n2';
  const substituted = kind !== 'fullerene-c60' && kind !== 'fullerene-c70';
  const vertices = kind.includes('c60') || kind.includes('c59') ? c60Vertices() : c70Vertices();
  const names: Record<string, readonly [string, string]> = {
    'fullerene-c60': ['C60', 'C60'], 'fullerene-c59n': ['C59N', 'C59N'],
    'fullerene-c59n2': ['(C59N)2', '(C59N)2'], 'fullerene-c70': ['C70', 'C70'],
    'fullerene-c69n': ['C69N', 'C69N'], 'fullerene-c69n2': ['(C69N)2', '(C69N)2'],
  };
  const [name, formula] = names[kind]!;
  const nodes: GraphNodeDefinition[] = [];
  const edges: [number, number][] = [];
  const nitrogenId = PROVISIONAL_GRAPH_READINGS.fullereneNitrogenId;
  const radius = PROVISIONAL_GRAPH_READINGS.fullereneRadius;
  const monomerCount = dimer ? 2 : 1;
  for (let monomer = 0; monomer < monomerCount; monomer++) {
    const label: 'I' | 'II' | null = dimer ? (monomer === 0 ? 'I' : 'II') : null;
    // Dimer: monomer centers offset along local x so the N-N midpoint is
    // the origin (spacing is a reading; see PROVISIONAL_GRAPH_READINGS).
    const centerOffset = dimer ? (monomer === 0 ? -1 : 1) * (radius + 47.5) : 0;
    const offset = nodes.length;
    vertices.forEach((vertex, index) => {
      const isNitrogen = substituted && index === nitrogenId;
      const local3d = { x: vertex.x + centerOffset, y: vertex.y, z: vertex.z };
      nodes.push({
        id: offset + index,
        symbol: isNitrogen ? 'N' : 'C',
        role: !substituted || isNitrogen ? 'core' : 'actuator',
        part: dimer ? `籠${label}` : '籠',
        formula,
        local: { x: local3d.x, y: local3d.y },
        local3d,
        monomer: label,
        additionalInfo: latLon(vertex),
        sharedGroup: !substituted ? `core${label ?? ''}`
          : isNitrogen ? null : `actuator${label ?? ''}`,
        canisterGroup: null,
        independent: false,
      });
    });
    edges.push(...cageEdges(vertices, offset));
  }
  if (dimer) edges.push([nitrogenId, vertices.length + nitrogenId]);
  return { kind, name, formula, bodyNodeCount: nodes.length, nodes, edges };
}

/** Euler(-8t, 15t, 19t) degrees, X then Y then Z, projected to z=0 (U18).
 *  Returns projected x/y and the rotated z (z<0 renders at alpha 0.4). */
export function fullereneProject(
  local3d: { readonly x: number; readonly y: number; readonly z: number },
  elapsedSeconds: number,
): { x: number; y: number; z: number } {
  const ax = -8 * elapsedSeconds * Math.PI / 180;
  const ay = 15 * elapsedSeconds * Math.PI / 180;
  const az = 19 * elapsedSeconds * Math.PI / 180;
  const cx = Math.cos(ax), sx = Math.sin(ax);
  const cy = Math.cos(ay), sy = Math.sin(ay);
  const cz = Math.cos(az), sz = Math.sin(az);
  const y1 = local3d.y * cx - local3d.z * sx;
  const z1 = local3d.y * sx + local3d.z * cx;
  const x2 = local3d.x * cy + z1 * sy;
  const z2 = -local3d.x * sy + z1 * cy;
  return { x: x2 * cz - y1 * sz, y: x2 * sz + y1 * cz, z: z2 };
}

const DEFINITIONS: Record<GraphKind, GraphDefinition> = {
  'methyl-orange': methylOrange(),
  'heme': heme(),
  'test-graph': testGraph(),
  // Chain kinds are generated per chain length below; these entries are
  // the legacy reference lengths (polyethylene 40 H-C-H groups, nucleic
  // 10 groups, both 120 nodes) used only when no length is given.
  'polyethylene': polyethylene(40),
  'rna': rna(10),
  'dna': nucleicAcid('dna', 10),
  'unknown': nucleicAcid('unknown', 10),
  'fullerene-c60': fullerene('fullerene-c60'),
  'fullerene-c59n': fullerene('fullerene-c59n'),
  'fullerene-c59n2': fullerene('fullerene-c59n2'),
  'fullerene-c70': fullerene('fullerene-c70'),
  'fullerene-c69n': fullerene('fullerene-c69n'),
  'fullerene-c69n2': fullerene('fullerene-c69n2'),
};
const chainDefinitionCache = new Map<string, GraphDefinition>();
/**
 * Graph definition. Chain kinds take the spawn-time chain length
 * (screen-derived group count, 2026-12-27); without it they return the
 * legacy reference length. Definitions are cached per kind+length and
 * never mutated.
 */
export function graphDefinition(kind: GraphKind, chainLength?: number): GraphDefinition {
  if (chainLength === undefined || !isChainKind(kind)) return DEFINITIONS[kind];
  if (!Number.isInteger(chainLength) || chainLength < 1) {
    throw new RangeError('chainLength must be a positive integer');
  }
  const key = `${kind}:${chainLength}`;
  let definition = chainDefinitionCache.get(key);
  if (!definition) {
    definition = kind === 'polyethylene' ? polyethylene(chainLength)
      : kind === 'rna' ? rna(chainLength)
      : nucleicAcid(kind as 'dna' | 'unknown', chainLength);
    chainDefinitionCache.set(key, definition);
  }
  return definition;
}

/** Role counts, for verification against the memo (検算). */
export function roleCounts(definition: GraphDefinition): Record<NodeRole, number> {
  const counts: Record<NodeRole, number> = { core: 0, turret: 0, canister: 0, actuator: 0 };
  for (const node of definition.nodes) if (!node.independent) counts[node.role]++;
  return counts;
}

/** Symbol counts over body nodes, for formula verification. */
export function symbolCounts(definition: GraphDefinition): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const node of definition.nodes) {
    if (!node.independent) counts[node.symbol] = (counts[node.symbol] ?? 0) + 1;
  }
  return counts;
}

// --- Elite / big-boss schedule (N57, U20) ---

/** Basic elite group: 4 kinds below T7, platinum added from T7. */
export const BASIC_ELITES: readonly string[] = ['methyl-orange', 'polyethylene', 'heme', 'rna'];
export const BASIC_ELITES_T7: readonly string[] = [...BASIC_ELITES, 'platinum'];
/** Fullerene group: 6 kinds, node counts 60/60/120/70/70/140 (memo). */
export const FULLERENE_ELITES: readonly string[] = [...FULLERENE_KINDS];
/** Elite kinds with an entity. Platinum (T7) is phase12 and does not spawn. */
export const IMPLEMENTED_ELITES: readonly GraphKind[] = [
  'methyl-orange', 'polyethylene', 'heme', 'rna', ...FULLERENE_KINDS,
];

export interface EliteDraw {
  readonly group: 'basic' | 'fullerene';
  readonly kind: string;
  readonly implemented: boolean;
}

/** Whole draw: basic 80% / fullerene 20%, uniform inside the group (N57). */
export function drawElite(tierValue: number, draw: () => number): EliteDraw {
  const basic = tierValue >= 7 ? BASIC_ELITES_T7 : BASIC_ELITES;
  if (draw() < 0.8) {
    const kind = basic[Math.min(basic.length - 1, Math.floor(draw() * basic.length))]!;
    return { group: 'basic', kind, implemented: (IMPLEMENTED_ELITES as readonly string[]).includes(kind) };
  }
  const kind = FULLERENE_ELITES[Math.min(FULLERENE_ELITES.length - 1, Math.floor(draw() * FULLERENE_ELITES.length))]!;
  return { group: 'fullerene', kind, implemented: (IMPLEMENTED_ELITES as readonly string[]).includes(kind) };
}

/** Big boss alternation below T7 (U20/K16): W50 DNA, W100 Unknown, ...
 *  The T7 three-boss cycle (DNA -> Unknown -> virus, N47) is phase13. */
export function bigBossKind(wave: number): 'dna' | 'unknown' {
  return Math.floor(wave / 50) % 2 === 0 ? 'unknown' : 'dna';
}

/** Heme teleport interval: max(6, 10 - wave/500) seconds. */
export function hemeTeleportIntervalSeconds(wave: number): number {
  return Math.max(6, 10 - wave / 500);
}

/** Methyl transition weights from the changed state (T7 third attribute). */
export function methylThirdWeightPercent(wave: number): number {
  return Math.min(60, wave / 50 * 3);
}

export { ELEMENTS as GRAPH_ELEMENTS };
