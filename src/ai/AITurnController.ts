import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  SPECIAL_ZONE_SPECS,
  coordKey,
  evaluateVerticalStep,
  findWarpTwin,
  getFallImpactDamage,
  getGoalTiles,
  getJumpPadTargets,
  getReachableTiles,
  getTile,
  hasLineOfSight,
} from '../board';
import type { ReachableTileInfo } from '../board';
import {
  type AbilityExecutionOptions,
  MAX_MAG_CANNON_PASS_RANGE,
  buildOccupiedCoordsSet,
  chebyshevDistance,
  evaluateFlagPass,
  evaluatePathDodgeProfile,
  getThreateningEnemies,
  getUnitAt,
  isUnitActive,
  isUnitOnField,
  previewBlock,
  sameCoord,
} from '../rules';
import type {
  GridCoord,
  MatchState,
  TileData,
  UnitInstance,
} from '../types/game';

export const DEFAULT_AI_STEP_DELAY_MS = 500;

export interface AIUnitRuntimeInfo {
  rollerBoostUsed: boolean;
}

/**
 * Interfaccia esposta da `MatchManager` per eseguire il turno IA
 * rispettando regole, animazioni 3D e log tattico condivisi.
 */
export interface AITurnDriver {
  getState(): Readonly<MatchState>;
  selectUnit(unitId: string | null): void;
  moveUnit(unitId: string, targetCoord: GridCoord): boolean;
  blockUnit(attackerId: string, defenderId: string): boolean;
  useAbility(casterId: string, options?: AbilityExecutionOptions): boolean;
  passFlag(passerId: string, receiverId: string): boolean;
  sprintUnit(unitId: string): boolean;
  standUp(unitId: string): boolean;
  getUnitAvailableMov(unitId: string): number;
  getUnitRuntime(unitId: string): AIUnitRuntimeInfo;
  canUnitMove(unitId: string): boolean;
  canUnitAct(unitId: string): boolean;
  endActiveTurn(): void;
}

export interface AITurnControllerOptions {
  /** Pausa leggibile tra un'azione IA e la successiva (default ~500ms). */
  stepDelayMs?: number;
  /** Attesa opzionale per il completamento delle animazioni 3D in corso. */
  waitForIdle?: () => Promise<void>;
}

type AtomicAIStep =
  | { type: 'STAND_UP'; description: string }
  | { type: 'SPRINT'; description: string }
  | { type: 'MOVE'; to: GridCoord; description: string }
  | { type: 'BLOCK'; targetId: string; description: string }
  | { type: 'ABILITY'; options: AbilityExecutionOptions; description: string }
  | { type: 'PASS'; receiverId: string; description: string };

interface UnitActivationPlan {
  unitId: string;
  firstStep: AtomicAIStep | null;
  score: number;
}

interface MatchSituation {
  state: Readonly<MatchState>;
  aiUnits: UnitInstance[];
  playerUnits: UnitInstance[];
  activePlayerUnits: UnitInstance[];
  aiGoalTiles: TileData[];
  playerGoalTiles: TileData[];
  aiCarrier: UnitInstance | null;
  playerCarrier: UnitInstance | null;
  ownFlagReturnedNeeded: boolean;
  ownFlagAtBase: boolean;
  distToAiGoal: Map<string, number>;
  distToPlayerGoal: Map<string, number>;
  distToEnemyFlag: Map<string, number>;
  distToOwnDroppedFlag: Map<string, number>;
  distToPlayerCarrier: Map<string, number>;
  carrierDangerMultiplier: number;
}

interface PushAnalysis {
  pushBlocked: boolean;
  stepsCompleted: number;
  finalCoord: GridCoord;
  finalElevation: TileData['elevation'];
  crushDamage: number;
  fallDamage: number;
  plasmaDamage: number;
  causedFallKnockdown: boolean;
}

function isStraightLine(from: GridCoord, to: GridCoord): boolean {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  return dx === 0 || dz === 0 || Math.abs(dx) === Math.abs(dz);
}

function hasClearStraightPath(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  from: GridCoord,
  to: GridCoord,
): boolean {
  const dx = Math.sign(to.x - from.x);
  const dz = Math.sign(to.z - from.z);
  const steps = chebyshevDistance(from, to);
  for (let i = 1; i < steps; i++) {
    const mid: GridCoord = { x: from.x + dx * i, z: from.z + dz * i };
    const tile = getTile(board, mid);
    if (!tile || tile.hasPillar) return false;
    if (getUnitAt(units, mid)) return false;
  }
  return true;
}

function isValidDiagonalStep(
  board: TileData[][],
  fromTile: TileData,
  dx: number,
  dz: number,
): boolean {
  if (dx === 0 || dz === 0) return true;
  const flankA = getTile(board, { x: fromTile.coord.x + dx, z: fromTile.coord.z });
  const flankB = getTile(board, { x: fromTile.coord.x, z: fromTile.coord.z + dz });
  if (!flankA || !flankB) return false;
  const aBlocked = flankA.hasPillar || flankA.elevation - fromTile.elevation > 1;
  const bBlocked = flankB.hasPillar || flankB.elevation - fromTile.elevation > 1;
  return !(aBlocked && bBlocked);
}

/**
 * Calcola in un'unica passata (~0.2ms) la distanza 3D minima da ogni casella della mappa
 * verso un insieme di destinazioni obiettivo, tenendo conto di quote (+1 max climb),
 * pilastri, Warp Conduit, Jump Pad e penalità di caduta/plasma.
 */
function computeReverseDistanceMap(
  board: TileData[][],
  goalCoords: ReadonlyArray<GridCoord>,
): Map<string, number> {
  const distMap = new Map<string, number>();
  if (goalCoords.length === 0) return distMap;

  const warpTwins = new Map<string, TileData>();
  const jumpIncoming = new Map<string, GridCoord[]>();

  for (const row of board) {
    for (const tile of row) {
      if (tile.hasPillar) continue;
      if (tile.specialZone === 'WARP_CONDUIT') {
        const twin = findWarpTwin(board, tile.coord);
        if (twin && !twin.hasPillar) {
          warpTwins.set(coordKey(tile.coord), twin);
        }
      } else if (tile.specialZone === 'JUMP_PAD') {
        const targets = getJumpPadTargets(board, tile.coord);
        for (const t of targets) {
          const tk = coordKey(t);
          let arr = jumpIncoming.get(tk);
          if (!arr) {
            arr = [];
            jumpIncoming.set(tk, arr);
          }
          arr.push(tile.coord);
        }
      }
    }
  }

  const queue: Array<{ coord: GridCoord; dist: number }> = [];
  for (const g of goalCoords) {
    const tile = getTile(board, g);
    if (!tile || tile.hasPillar) continue;
    const key = coordKey(g);
    if (!distMap.has(key)) {
      distMap.set(key, 0);
      queue.push({ coord: { ...g }, dist: 0 });
    }
  }

  while (queue.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i]!.dist < queue[bestIdx]!.dist) bestIdx = i;
    }
    const curr = queue.splice(bestIdx, 1)[0]!;
    const currKey = coordKey(curr.coord);
    const recorded = distMap.get(currKey);
    if (recorded !== undefined && curr.dist > recorded) continue;

    const currTile = getTile(board, curr.coord);
    if (!currTile) continue;

    // 1. Passi inversi da caselle adiacenti -> currTile
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dz === 0) continue;
        const px = curr.coord.x + dx;
        const pz = curr.coord.z + dz;
        if (px < 0 || px >= BOARD_WIDTH || pz < 0 || pz >= BOARD_HEIGHT) continue;
        const prevTile = getTile(board, { x: px, z: pz });
        if (!prevTile || prevTile.hasPillar) continue;

        if (!isValidDiagonalStep(board, prevTile, -dx, -dz)) continue;

        const step = evaluateVerticalStep(prevTile, currTile, { allowDrops: true });
        if (!step.allowed) continue;

        const hazardCost =
          (step.triggersFallRisk ? 8 : 0) +
          (currTile.specialZone === 'PLASMA_HAZARD' ? 8 : 0);
        const nextDist = curr.dist + step.stepCost + hazardCost;
        const prevKey = coordKey(prevTile.coord);
        const prevBest = distMap.get(prevKey);
        if (prevBest === undefined || nextDist < prevBest) {
          distMap.set(prevKey, nextDist);
          queue.push({ coord: prevTile.coord, dist: nextDist });
        }
      }
    }

    // 2. Arrivo da Warp Conduit gemello -> currTile
    const twin = warpTwins.get(currKey);
    if (twin) {
      const twinKey = coordKey(twin.coord);
      const twinBest = distMap.get(twinKey);
      if (twinBest === undefined || curr.dist < twinBest) {
        distMap.set(twinKey, curr.dist);
        queue.push({ coord: twin.coord, dist: curr.dist });
      }
    }

    // 3. Arrivo da Jump Pad -> currTile
    const jumpPads = jumpIncoming.get(currKey);
    if (jumpPads) {
      const landPenalty = currTile.specialZone === 'PLASMA_HAZARD' ? 8 : 0;
      const nextDist = curr.dist + 1 + landPenalty;
      for (const padCoord of jumpPads) {
        const padKey = coordKey(padCoord);
        const padBest = distMap.get(padKey);
        if (padBest === undefined || nextDist < padBest) {
          distMap.set(padKey, nextDist);
          queue.push({ coord: padCoord, dist: nextDist });
        }
      }
    }
  }

  return distMap;
}

function getMapDistance(
  distMap: Map<string, number>,
  from: GridCoord,
  fallbackTargets: ReadonlyArray<GridCoord>,
): number {
  const exact = distMap.get(coordKey(from));
  if (exact !== undefined) return exact;
  let best = 30;
  for (const t of fallbackTargets) {
    best = Math.min(best, chebyshevDistance(from, t) * 1.4);
  }
  return best;
}

function assessMatchSituation(state: Readonly<MatchState>): MatchSituation {
  const aiUnits = state.units.filter((u) => u.team === 'AI' && isUnitOnField(u));
  const playerUnits = state.units.filter((u) => u.team === 'PLAYER' && isUnitOnField(u));
  const activePlayerUnits = playerUnits.filter((u) => isUnitActive(u));
  const aiGoalTiles = getGoalTiles(state.board, 'AI').filter((t) => !t.hasPillar);
  const playerGoalTiles = getGoalTiles(state.board, 'PLAYER').filter((t) => !t.hasPillar);

  const aiCarrier = aiUnits.find((u) => u.hasFlag) ?? null;
  const playerCarrier = playerUnits.find((u) => u.hasFlag) ?? null;
  const ownFlag = state.flags.AI;
  const enemyFlag = state.flags.PLAYER;

  const distToAiGoal = computeReverseDistanceMap(
    state.board,
    aiGoalTiles.map((t) => t.coord),
  );
  const distToPlayerGoal = computeReverseDistanceMap(
    state.board,
    playerGoalTiles.map((t) => t.coord),
  );
  const distToEnemyFlag =
    enemyFlag.status !== 'CARRIED'
      ? computeReverseDistanceMap(state.board, [enemyFlag.position])
      : new Map<string, number>();
  const distToOwnDroppedFlag =
    ownFlag.status === 'DROPPED'
      ? computeReverseDistanceMap(state.board, [ownFlag.position])
      : new Map<string, number>();
  const distToPlayerCarrier = playerCarrier
    ? computeReverseDistanceMap(state.board, [playerCarrier.position])
    : new Map<string, number>();

  let carrierDangerMultiplier = 1.0;
  if (playerCarrier) {
    const carrierDistToGoal = getMapDistance(
      distToPlayerGoal,
      playerCarrier.position,
      playerGoalTiles.map((t) => t.coord),
    );
    carrierDangerMultiplier =
      carrierDistToGoal <= playerCarrier.stats.mov + 2 ? 2.2 : 1.5;
  }

  return {
    state,
    aiUnits,
    playerUnits,
    activePlayerUnits,
    aiGoalTiles,
    playerGoalTiles,
    aiCarrier,
    playerCarrier,
    ownFlagReturnedNeeded: ownFlag.status !== 'AT_BASE',
    ownFlagAtBase: ownFlag.status === 'AT_BASE',
    distToAiGoal,
    distToPlayerGoal,
    distToEnemyFlag,
    distToOwnDroppedFlag,
    distToPlayerCarrier,
    carrierDangerMultiplier,
  };
}

function getPushCandidates(current: GridCoord, dx: number, dz: number): GridCoord[] {
  const primary: GridCoord = { x: current.x + dx, z: current.z + dz };
  const candidates: GridCoord[] = [primary];

  if (dx !== 0 && dz !== 0) {
    candidates.push({ x: current.x + dx, z: current.z });
    candidates.push({ x: current.x, z: current.z + dz });
  } else if (dx !== 0) {
    candidates.push({ x: current.x + dx, z: current.z - 1 });
    candidates.push({ x: current.x + dx, z: current.z + 1 });
  } else if (dz !== 0) {
    candidates.push({ x: current.x - 1, z: current.z + dz });
    candidates.push({ x: current.x + 1, z: current.z + dz });
  }
  return candidates;
}

/**
 * Simula la traiettoria esatta della spinta (1 casella per Block, 2 per Hydraulic Slam)
 * per individuare cadute da dislivelli >= 2 e impatti su PLASMA_HAZARD.
 */
function simulatePushOutcome(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  sourceCoord: GridCoord,
  defender: UnitInstance,
  stepsCount: number,
  attackerEffectiveFor: number,
): PushAnalysis {
  if (
    defender.classId === 'CYBER_ORC_ENFORCER' &&
    attackerEffectiveFor < defender.stats.for
  ) {
    return {
      pushBlocked: true,
      stepsCompleted: 0,
      finalCoord: { ...defender.position },
      finalElevation: defender.elevation,
      crushDamage: 0,
      fallDamage: 0,
      plasmaDamage: 0,
      causedFallKnockdown: false,
    };
  }

  const dx = Math.sign(defender.position.x - sourceCoord.x);
  const dz = Math.sign(defender.position.z - sourceCoord.z);
  let curPos = { ...defender.position };
  let curElev = defender.elevation;
  let stepsCompleted = 0;
  let crushDamage = 0;
  let fallDamage = 0;
  let plasmaDamage = 0;
  let causedFallKnockdown = false;

  for (let i = 0; i < stepsCount; i++) {
    const curTile = getTile(board, curPos);
    if (!curTile) break;

    const candidates = getPushCandidates(curPos, dx, dz);
    let chosen: TileData | null = null;

    for (const c of candidates) {
      const tile = getTile(board, c);
      if (!tile || tile.hasPillar) continue;
      const occupant = getUnitAt(units, c);
      if (occupant && occupant.id !== defender.id) continue;
      if (tile.elevation - curTile.elevation > 1) continue;
      chosen = tile;
      break;
    }

    if (!chosen) {
      crushDamage += 1;
      break;
    }

    curPos = { ...chosen.coord };
    const dropLevels = curElev - chosen.elevation;
    curElev = chosen.elevation;
    stepsCompleted += 1;

    if (dropLevels >= 2) {
      fallDamage += getFallImpactDamage(dropLevels);
      causedFallKnockdown = true;
    }
    if (chosen.specialZone === 'PLASMA_HAZARD') {
      plasmaDamage += SPECIAL_ZONE_SPECS.PLASMA_HAZARD.directDamage ?? 3;
    }
  }

  return {
    pushBlocked: false,
    stepsCompleted,
    finalCoord: curPos,
    finalElevation: curElev,
    crushDamage,
    fallDamage,
    plasmaDamage,
    causedFallKnockdown,
  };
}

function createVirtualUnitSnapshot(
  units: ReadonlyArray<UnitInstance>,
  unit: UnitInstance,
  overrideCoord: GridCoord,
  overrideElevation: TileData['elevation'],
  overrides: Partial<UnitInstance> = {},
): { virtualUnit: UnitInstance; virtualUnits: UnitInstance[] } {
  const virtualUnit: UnitInstance = {
    ...unit,
    position: { ...overrideCoord },
    elevation: overrideElevation,
    stats: { ...unit.stats },
    cooldowns: { ...unit.cooldowns },
    ...overrides,
  };
  const virtualUnits = units.map((u) => (u.id === unit.id ? virtualUnit : u));
  return { virtualUnit, virtualUnits };
}

function isAiGoalTile(tile: TileData): boolean {
  return tile.goalTeam === 'AI' && !tile.hasPillar;
}

function scoreTileSafety(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  unit: UnitInstance,
  coord: GridCoord,
  elev: TileData['elevation'],
  sit: MatchSituation,
): number {
  let score = 0;

  // Threat da nemici attivi sul campo
  const immediateMarkers = getThreateningEnemies(board, units, coord, 'AI');
  for (const enemy of immediateMarkers) {
    const wardenPenalty = enemy.classId === 'CHROME_DWARF_WARDEN' ? 12 : 0;
    const enforcerPenalty = enemy.classId === 'CYBER_ORC_ENFORCER' ? 6 : 0;
    score -= (unit.hasFlag ? 24 : 7) + wardenPenalty + enforcerPenalty;
  }

  // Rischio intercetto da nemici vicini (soprattutto se portatore bandiera)
  if (unit.hasFlag) {
    for (const enemy of sit.activePlayerUnits) {
      const dist = chebyshevDistance(coord, enemy.position);
      if (enemy.classId === 'VALKYRIE_JET_BLITZER' && dist <= enemy.stats.mov + 3) {
        score -= dist <= 3 ? 28 : 12;
      } else if (dist <= enemy.stats.mov + 1) {
        score -= 8;
      }
      if (enemy.classId === 'CHROME_DWARF_WARDEN' && dist <= 4) {
        score -= 6;
      }
    }

    // Protezione vicino ai propri difensori/supporti
    for (const ally of sit.aiUnits) {
      if (ally.id === unit.id || !isUnitActive(ally)) continue;
      const d = chebyshevDistance(coord, ally.position);
      if (d <= 2 && (ally.role === 'WARDEN' || ally.role === 'ENFORCER')) {
        score += 7;
      }
      if (d <= 2 && ally.classId === 'TECHNOMANCER_WEAVER') {
        score += 4;
      }
    }
  }

  // Pericolo di essere spinti da un nemico adiacente in un dirupo o Plasma
  for (const enemy of immediateMarkers) {
    const pushTest = simulatePushOutcome(
      board,
      units,
      enemy.position,
      { ...unit, position: coord, elevation: elev },
      enemy.classId === 'CYBER_ORC_ENFORCER' ? 2 : 1,
      enemy.stats.for,
    );
    if (pushTest.fallDamage > 0) score -= 18;
    if (pushTest.plasmaDamage > 0) score -= 16;
  }

  return score;
}

function scorePositionState(
  sit: MatchSituation,
  unit: UnitInstance,
  coord: GridCoord,
  fromPath?: ReachableTileInfo,
): number {
  const { board, units } = sit.state;
  const tile = getTile(board, coord);
  if (!tile || tile.hasPillar) return -9999;

  let score = 0;

  // 1. Verifica eventi immediati sulla casella (Segnatura, Recupero Bandiera, Raccolta Bandiera)
  const ownFlag = sit.state.flags.AI;
  const enemyFlag = sit.state.flags.PLAYER;
  const hasFlagAfterStep =
    unit.hasFlag ||
    (enemyFlag.status !== 'CARRIED' && sameCoord(enemyFlag.position, coord));

  const willReturnOwnFlag =
    ownFlag.status === 'DROPPED' && sameCoord(ownFlag.position, coord);
  const ownFlagSafeAfterStep = sit.ownFlagAtBase || willReturnOwnFlag;

  if (hasFlagAfterStep && isAiGoalTile(tile) && ownFlagSafeAfterStep) {
    score += 1200; // Segnatura immediata!
  }

  if (willReturnOwnFlag) {
    score += sit.aiCarrier ? 520 : 340;
  }

  if (!unit.hasFlag && enemyFlag.status !== 'CARRIED' && sameCoord(enemyFlag.position, coord)) {
    score += enemyFlag.status === 'DROPPED' ? 290 : 260;
    if (unit.classId === 'SYNTH_GOBLIN_QB' && enemyFlag.status === 'DROPPED') {
      score += 20; // Scavenger 0 MOV
    }
  }

  // 2. Valutazione Dodge / Plasma / Caduta lungo il percorso
  if (fromPath) {
    const dodge = evaluatePathDodgeProfile(board, units, unit, unit.position, fromPath.path);
    if (dodge.dodgeChecks > 0) {
      if (unit.hasFlag) {
        if (dodge.combinedSuccessPercent < 70) {
          score -= 130 + (70 - dodge.combinedSuccessPercent) * 1.5;
        } else {
          score -= (100 - dodge.combinedSuccessPercent) * 1.6;
        }
      } else if (dodge.combinedSuccessPercent < 62) {
        // Evita schivate a bassa probabilità non necessarie
        score -= 85 + (62 - dodge.combinedSuccessPercent) * 1.4 + dodge.dodgeChecks * 14;
      } else {
        score -= (100 - dodge.combinedSuccessPercent) * 0.45;
      }
    }

    if (fromPath.hasFallRisk) {
      const lethalFall = unit.stats.hp <= fromPath.totalImpactDamage;
      score -= unit.hasFlag || lethalFall ? 420 : 120;
    }

    if (fromPath.totalPlasmaDamage > 0) {
      const lethalPlasma = unit.stats.hp <= fromPath.totalPlasmaDamage;
      score -= lethalPlasma ? 520 : 42 * (fromPath.totalPlasmaDamage / 3);
    }

    if (fromPath.usedRollerBoost) score += 10;
    if (fromPath.viaJumpPad) score += 8;
    if (fromPath.viaWarpConduit) score += 6;
  }

  // Penalità diretta se la casella di arrivo è PLASMA_HAZARD
  if (tile.specialZone === 'PLASMA_HAZARD') {
    score -= unit.stats.hp <= 3 ? 500 : 45;
  }

  // 3. Obiettivi Strategici CTF in base al possesso della bandiera
  if (hasFlagAfterStep) {
    const goalDist = getMapDistance(
      sit.distToAiGoal,
      coord,
      sit.aiGoalTiles.map((t) => t.coord),
    );
    const startGoalDist = getMapDistance(
      sit.distToAiGoal,
      unit.position,
      sit.aiGoalTiles.map((t) => t.coord),
    );

    if (ownFlagSafeAfterStep) {
      score += (startGoalDist - goalDist) * 16 + Math.max(0, 20 - goalDist) * 3.5;
    } else {
      // Propria bandiera fuori base: avvicinati alla meta mantenendo massima sicurezza
      score += (startGoalDist - goalDist) * 8 + Math.max(0, 18 - goalDist) * 2;
    }
    score += scoreTileSafety(board, units, unit, coord, tile.elevation, sit);
  } else if (sit.playerCarrier) {
    // Priorità difensiva: intercettare il portatore del Player e chiudere la strada verso la Goal Zone Player
    const carrierDist = getMapDistance(sit.distToPlayerCarrier, coord, [
      sit.playerCarrier.position,
    ]);
    const startCarrierDist = getMapDistance(sit.distToPlayerCarrier, unit.position, [
      sit.playerCarrier.position,
    ]);
    const isBlitzerOrBruiser =
      unit.role === 'BLITZER' || unit.role === 'ENFORCER' || unit.role === 'WARDEN';
    const interceptWeight = (isBlitzerOrBruiser ? 14 : 10) * sit.carrierDangerMultiplier;

    score += (startCarrierDist - carrierDist) * interceptWeight;

    // Adiacenza al portatore (Tackle Zone + Assist per Block)
    const chebToCarrier = chebyshevDistance(coord, sit.playerCarrier.position);
    if (chebToCarrier === 1 && tile.elevation === sit.playerCarrier.elevation) {
      score += 48 * sit.carrierDangerMultiplier;
      if (unit.classId === 'CHROME_DWARF_WARDEN') score += 28; // Lockdown Zone -25% Dodge
    } else if (chebToCarrier <= 3 && unit.classId === 'VALKYRIE_JET_BLITZER') {
      score += 24 * sit.carrierDangerMultiplier;
    }

    // Copertura traiettoria tra portatore e Goal Player
    const carrierGoalDist = getMapDistance(
      sit.distToPlayerGoal,
      sit.playerCarrier.position,
      sit.playerGoalTiles.map((t) => t.coord),
    );
    const tileGoalDist = getMapDistance(
      sit.distToPlayerGoal,
      coord,
      sit.playerGoalTiles.map((t) => t.coord),
    );
    if (tileGoalDist < carrierGoalDist && chebToCarrier <= 4) {
      score += 18 * sit.carrierDangerMultiplier;
    }

    score += scoreTileSafety(board, units, unit, coord, tile.elevation, sit) * 0.4;
  } else if (sit.ownFlagReturnedNeeded) {
    // Bandiera IA a terra: corsa per recuperarla
    const dropDist = getMapDistance(sit.distToOwnDroppedFlag, coord, [ownFlag.position]);
    const startDropDist = getMapDistance(sit.distToOwnDroppedFlag, unit.position, [
      ownFlag.position,
    ]);
    score += (startDropDist - dropDist) * 16;
  } else if (!sit.aiCarrier && enemyFlag.status !== 'CARRIED') {
    // Corsa verso bandiera avversaria (Runner / QB / Blitzer spingono; Warden copre base)
    const flagDist = getMapDistance(sit.distToEnemyFlag, coord, [enemyFlag.position]);
    const startFlagDist = getMapDistance(sit.distToEnemyFlag, unit.position, [
      enemyFlag.position,
    ]);

    if (unit.role === 'STRIKER' || unit.role === 'QUARTERBACK') {
      score += (startFlagDist - flagDist) * 13;
    } else if (unit.role === 'BLITZER') {
      score += (startFlagDist - flagDist) * 9;
    } else if (unit.role === 'ENFORCER') {
      score += (startFlagDist - flagDist) * 7;
      // Enforcer cerca il centro arena (x = 5..10)
      score += Math.max(0, 5 - Math.abs(coord.x - 7.5)) * 2.5;
    } else if (unit.role === 'WARDEN') {
      // Warden protegge il proprio piedistallo senza allontanarsi troppo
      const distHome = chebyshevDistance(coord, ownFlag.homePosition);
      score += Math.max(0, 5 - Math.abs(distHome - 2.5)) * 5;
      if (coord.x <= ownFlag.homePosition.x) score += 6;
    } else if (unit.role === 'SUPPORT') {
      // Technomancer rimane a supporto (entro 2 caselle dagli alleati o vicino al centro-destra)
      score += Math.max(0, 4 - Math.abs(coord.x - 9.5)) * 2.5;
    }
  } else if (sit.aiCarrier) {
    // Supporto offensivo al proprio portatore (aprire corsie, scorta o posizione da ricevitore avanzato)
    const carrierDist = chebyshevDistance(coord, sit.aiCarrier.position);
    if (unit.role === 'STRIKER' || unit.role === 'QUARTERBACK') {
      const myGoalDist = getMapDistance(
        sit.distToAiGoal,
        coord,
        sit.aiGoalTiles.map((t) => t.coord),
      );
      const carrierGoalDist = getMapDistance(
        sit.distToAiGoal,
        sit.aiCarrier.position,
        sit.aiGoalTiles.map((t) => t.coord),
      );
      if (myGoalDist < carrierGoalDist && carrierDist <= 6) {
        score += 22; // Smarcamento in avanti per ricevere passaggio!
      }
    } else if (carrierDist <= 3) {
      score += 12; // Scorta ravvicinata
    }
  }

  // 4. Verticalità / High Ground & Controllo Zone Speciali
  score += tile.elevation * (unit.classId === 'VALKYRIE_JET_BLITZER' ? 5.5 : 3.4);

  // Vantaggio High Ground sopra nemici vicini
  for (const enemy of sit.activePlayerUnits) {
    const d = chebyshevDistance(coord, enemy.position);
    if (d <= 2 && tile.elevation > enemy.elevation) {
      score += 6;
    }
  }

  // Arcane Nano-Node se ferito o abilità in cooldown
  if (tile.specialZone === 'ARCANE_NODE') {
    const hasCooldown = Object.values(unit.cooldowns).some((cd) => cd > 0);
    if (unit.stats.hp < unit.stats.maxHp) score += 16;
    if (hasCooldown) score += 12;
  }

  // Data-Link support del Technomancer vicino al portatore o QB
  if (unit.classId === 'TECHNOMANCER_WEAVER') {
    for (const ally of sit.aiUnits) {
      if (ally.id === unit.id) continue;
      if (
        (ally.hasFlag || ally.classId === 'SYNTH_GOBLIN_QB') &&
        chebyshevDistance(coord, ally.position) <= 2
      ) {
        score += 12;
      }
    }
  }

  return score;
}

function scoreBlockAction(
  sit: MatchSituation,
  attacker: UnitInstance,
  attackerCoord: GridCoord,
  attackerElev: TileData['elevation'],
  enemy: UnitInstance,
): number {
  const { board } = sit.state;
  const { virtualUnit, virtualUnits } = createVirtualUnitSnapshot(
    sit.state.units,
    attacker,
    attackerCoord,
    attackerElev,
  );

  const preview = previewBlock(virtualUnits, virtualUnit, enemy);
  if (!preview.valid) return -9999;

  // Un portatore di bandiera non dovrebbe fermarsi a placcare inutilmente
  if (virtualUnit.hasFlag) {
    if (!enemy.hasFlag && preview.expectedDamage < enemy.stats.hp) {
      return -40;
    }
  }

  let score =
    preview.expectedDamage * 9 +
    (preview.knockdownChancePercent / 100) * 28 +
    preview.highGroundBonus * 6 +
    preview.aerialSuperiorityBonus * 5 +
    preview.attackerSupport * 6;

  if (enemy.stats.hp <= preview.expectedDamage) {
    score += 48; // KO probabile!
  }

  if (enemy.hasFlag) {
    score += (70 + preview.knockdownChancePercent * 0.9) * sit.carrierDangerMultiplier;
  }

  // Simulazione spinta (dislivello >= 2 o PLASMA_HAZARD)
  if (preview.pushChancePercent > 0 && !preview.heavyChassisBlocksPush) {
    const push = simulatePushOutcome(
      board,
      virtualUnits,
      attackerCoord,
      enemy,
      1,
      preview.attackerEffectiveFor,
    );
    const pushProb = preview.pushChancePercent / 100;
    if (push.fallDamage > 0) {
      score += (42 + push.fallDamage * 9 + (enemy.hasFlag ? 90 : 0)) * pushProb;
    }
    if (push.plasmaDamage > 0) {
      const lethal = enemy.stats.hp <= preview.expectedDamage + push.plasmaDamage;
      score += (38 + (lethal ? 30 : 0)) * pushProb;
    }
    if (push.crushDamage > 0) {
      score += 12 * pushProb;
    }

    // Attenzione: non spingere il portatore nemico più vicino alla Goal Zone del Player senza atterrarlo
    if (enemy.hasFlag && !push.causedFallKnockdown) {
      const beforeD = getMapDistance(
        sit.distToPlayerGoal,
        enemy.position,
        sit.playerGoalTiles.map((t) => t.coord),
      );
      const afterD = getMapDistance(
        sit.distToPlayerGoal,
        push.finalCoord,
        sit.playerGoalTiles.map((t) => t.coord),
      );
      if (afterD < beforeD) {
        score -= 30 * pushProb;
      } else if (afterD > beforeD) {
        score += 18 * pushProb;
      }
    }
  }

  // Penalizza blocchi disperati in netto svantaggio su target non portatori
  if (preview.attackerEffectiveFor + 1 < preview.defenderEffectiveFor && !enemy.hasFlag) {
    score -= 18;
  }

  return score;
}

function scorePassAction(
  sit: MatchSituation,
  passer: UnitInstance,
  passerCoord: GridCoord,
  passerElev: TileData['elevation'],
  receiver: UnitInstance,
  useMagCannon: boolean,
): { valid: boolean; score: number } {
  const { board, units } = sit.state;
  const { virtualUnit, virtualUnits } = createVirtualUnitSnapshot(
    units,
    passer,
    passerCoord,
    passerElev,
    { hasFlag: true },
  );

  const evalRes = evaluateFlagPass(board, virtualUnits, virtualUnit, receiver, {
    ignoreDistancePenalty: useMagCannon,
    maxRange: useMagCannon ? MAX_MAG_CANNON_PASS_RANGE : undefined,
  });

  if (!evalRes.valid) return { valid: false, score: -9999 };

  const receiverTile = getTile(board, receiver.position);
  if (!receiverTile) return { valid: false, score: -9999 };

  const receiverGoalDist = getMapDistance(
    sit.distToAiGoal,
    receiver.position,
    sit.aiGoalTiles.map((t) => t.coord),
  );
  const passerGoalDist = getMapDistance(
    sit.distToAiGoal,
    passerCoord,
    sit.aiGoalTiles.map((t) => t.coord),
  );

  // Se il ricevitore è già in Goal Zone e la nostra bandiera è sicura -> segnatura diretta!
  if (isAiGoalTile(receiverTile) && sit.ownFlagAtBase) {
    const score = 1100 * (evalRes.chancePercent / 100);
    return { valid: true, score };
  }

  const receiverThreat = getThreateningEnemies(
    board,
    virtualUnits,
    receiver.position,
    'AI',
  ).length;
  const passerThreat = getThreateningEnemies(
    board,
    virtualUnits,
    passerCoord,
    'AI',
  ).length;

  // Non lanciare passaggi rischiosi verso compagni marcati o più lontani dalla meta
  if (!evalRes.isHandoff && evalRes.chancePercent < 62 && passerThreat < 2) {
    return { valid: true, score: -40 };
  }
  if (receiverThreat > 0 && receiverGoalDist >= passerGoalDist) {
    return { valid: true, score: -35 };
  }

  let score = 0;
  const progressGain = passerGoalDist - receiverGoalDist;
  if (progressGain >= 2) {
    score += progressGain * 14;
  } else if (passerThreat >= 1 && receiverThreat === 0) {
    score += 38; // Scarico sicuro da marcatura pesante
  } else if (receiver.role === 'STRIKER' && passer.role !== 'STRIKER' && progressGain >= 0) {
    score += 24;
  } else {
    return { valid: true, score: -25 };
  }

  if (evalRes.isHandoff) {
    score += 25;
  } else {
    score += (evalRes.chancePercent - 65) * 0.8;
  }
  if (receiverThreat > 0) score -= receiverThreat * 28;
  if (!receiver.hasMoved) score += 16; // Il ricevitore può ancora correre in questo turno!

  return { valid: true, score };
}

function selectBestDiveLanding(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  casterCoord: GridCoord,
  casterElev: TileData['elevation'],
  target: UnitInstance,
  sit: MatchSituation,
): TileData | null {
  let best: TileData | null = null;
  let bestScore = -Infinity;

  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dz === 0) continue;
      const coord: GridCoord = { x: target.position.x + dx, z: target.position.z + dz };
      const tile = getTile(board, coord);
      if (!tile || tile.hasPillar) continue;
      const occ = getUnitAt(units, coord);
      if (occ && !(coord.x === casterCoord.x && coord.z === casterCoord.z)) continue;

      let s = tile.elevation * 4;
      if (tile.elevation > target.elevation || casterElev > target.elevation) {
        s += 12; // Aerial Superiority (+2 danno)
      }
      if (tile.specialZone === 'PLASMA_HAZARD') s -= 80;
      const goalDist = getMapDistance(
        sit.distToAiGoal,
        coord,
        sit.aiGoalTiles.map((t) => t.coord),
      );
      s -= goalDist * 0.3;
      if (s > bestScore) {
        bestScore = s;
        best = tile;
      }
    }
  }
  return best;
}

interface BestAbilityOption {
  options: AbilityExecutionOptions;
  score: number;
  description: string;
  resultingCoord?: GridCoord;
  resultingElev?: TileData['elevation'];
}

function evaluateClassAbilitiesAt(
  sit: MatchSituation,
  caster: UnitInstance,
  casterCoord: GridCoord,
  casterElev: TileData['elevation'],
  fromPath?: ReachableTileInfo,
): BestAbilityOption[] {
  const { board, units } = sit.state;
  const results: BestAbilityOption[] = [];

  const checkCooldown = (abilityId: string) => (caster.cooldowns[abilityId] ?? 0) === 0;
  const hasFlagNow =
    caster.hasFlag ||
    (sit.state.flags.PLAYER.status !== 'CARRIED' &&
      (sameCoord(sit.state.flags.PLAYER.position, casterCoord) ||
        Boolean(
          fromPath?.path.some((s) => sameCoord(s.coord, sit.state.flags.PLAYER.position)),
        )));

  switch (caster.classId) {
    case 'CYBER_ORC_ENFORCER': {
      if (!checkCooldown('hydraulic_slam')) break;
      const { virtualUnit, virtualUnits } = createVirtualUnitSnapshot(
        units,
        caster,
        casterCoord,
        casterElev,
      );

      for (const enemy of sit.playerUnits) {
        if (chebyshevDistance(casterCoord, enemy.position) !== 1) continue;
        if (Math.abs(casterElev - enemy.elevation) > 1) continue;

        const slamDmg = Math.max(
          2,
          3 + Math.floor(caster.stats.for / 2) - Math.floor(enemy.stats.arm / 2),
        );
        const push = simulatePushOutcome(
          board,
          virtualUnits,
          casterCoord,
          enemy,
          2,
          caster.stats.for + 2,
        );

        let score = slamDmg * 9 + 34; // Knockdown garantito
        if (enemy.stats.hp <= slamDmg + push.fallDamage + push.plasmaDamage + push.crushDamage) {
          score += 55;
        }
        if (enemy.hasFlag) {
          score += 135 * sit.carrierDangerMultiplier;
        }
        if (push.fallDamage > 0) {
          score += 50 + push.fallDamage * 10 + (enemy.hasFlag ? 95 : 0);
        }
        if (push.plasmaDamage > 0) {
          score += 45 * (push.plasmaDamage / 3);
        }
        if (push.crushDamage > 0) score += 14;
        if (virtualUnit.hasFlag && !enemy.hasFlag) score -= 25;

        results.push({
          options: { targetUnit: enemy, targetCoord: { ...enemy.position } },
          score,
          description: `Hydraulic Slam su ${enemy.name}`,
        });
      }
      break;
    }

    case 'NEON_ELF_STRIKER': {
      if (!checkCooldown('blink_skate')) break;
      const isCurrentlyMarked =
        getThreateningEnemies(board, units, casterCoord, 'AI').length > 0;

      for (const row of board) {
        for (const tile of row) {
          if (tile.hasPillar) continue;
          if (sameCoord(tile.coord, casterCoord)) continue;
          if (chebyshevDistance(casterCoord, tile.coord) > 3) continue;
          if (tile.elevation - casterElev > 2) continue;
          const occ = getUnitAt(units, tile.coord);
          if (occ && occ.id !== caster.id) continue;

          // Valuta posizione di arrivo ignorando le Tackle Zones!
          let s = scorePositionState(sit, { ...caster, hasFlag: hasFlagNow }, tile.coord);
          if (tile.specialZone === 'PLASMA_HAZARD') {
            s -= caster.stats.hp <= 3 ? 500 : 48;
          }
          if (isCurrentlyMarked) {
            s += 28; // Blink-Skate evita la Schivata!
          }
          const deltaElev = tile.elevation - casterElev;
          if (deltaElev >= 2) s += 10; // Salita verticale gratis senza costiextra

          // Filtra solo destinazioni realmente migliorative
          const baseStandScore = scorePositionState(
            sit,
            { ...caster, hasFlag: hasFlagNow },
            casterCoord,
          );
          if (s > baseStandScore + 12 || s >= 1000) {
            results.push({
              options: { targetCoord: { ...tile.coord } },
              score: s - baseStandScore + 14,
              description: `Blink-Skate su (${tile.coord.x}, ${tile.coord.z})`,
              resultingCoord: { ...tile.coord },
              resultingElev: tile.elevation,
            });
          }
        }
      }
      results.sort((a, b) => b.score - a.score);
      results.splice(4);
      break;
    }

    case 'VALKYRIE_JET_BLITZER': {
      if (!checkCooldown('sky_dive_tackle')) break;
      for (const enemy of sit.playerUnits) {
        if (chebyshevDistance(casterCoord, enemy.position) > 3) continue;
        const landing = selectBestDiveLanding(
          board,
          units,
          casterCoord,
          casterElev,
          enemy,
          sit,
        );
        if (!landing) continue;

        const aerialBonus =
          casterElev > enemy.elevation || landing.elevation > enemy.elevation ? 2 : 0;
        const dmg = Math.max(1, 3 + aerialBonus - Math.floor(enemy.stats.arm / 2));

        let score = dmg * 9 + 40; // Knockdown garantito
        if (aerialBonus > 0) score += 16;
        if (enemy.stats.hp <= dmg) score += 48;
        if (enemy.hasFlag) {
          score += 180 * sit.carrierDangerMultiplier;
        }
        if (landing.specialZone === 'PLASMA_HAZARD') score -= 70;
        if (hasFlagNow) score -= 40; // Portatrice evita di tuffarsi su nemici inutilmente

        results.push({
          options: {
            targetUnit: enemy,
            targetCoord: { ...enemy.position },
            landingCoord: { ...landing.coord },
          },
          score,
          description: `Sky-Dive Tackle su ${enemy.name}`,
          resultingCoord: { ...landing.coord },
          resultingElev: landing.elevation,
        });
      }
      break;
    }

    case 'CHROME_DWARF_WARDEN': {
      if (!checkCooldown('gravity_grapple')) break;
      const { virtualUnits } = createVirtualUnitSnapshot(
        units,
        caster,
        casterCoord,
        casterElev,
      );

      for (const enemy of sit.playerUnits) {
        const dist = chebyshevDistance(casterCoord, enemy.position);
        if (dist < 2 || dist > 4) continue;
        if (!isStraightLine(casterCoord, enemy.position)) continue;
        if (!hasClearStraightPath(board, virtualUnits, casterCoord, enemy.position)) continue;
        if (!hasLineOfSight(board, casterCoord, enemy.position)) continue;

        // Cyber-Orc con FOR superiore resiste grazie a Heavy Chassis
        if (
          enemy.classId === 'CYBER_ORC_ENFORCER' &&
          caster.stats.for < enemy.stats.for
        ) {
          continue;
        }

        const dx = Math.sign(enemy.position.x - casterCoord.x);
        const dz = Math.sign(enemy.position.z - casterCoord.z);
        const pullDest: GridCoord = { x: casterCoord.x + dx, z: casterCoord.z + dz };
        const destTile = getTile(board, pullDest);
        if (!destTile || destTile.hasPillar) continue;
        const occ = getUnitAt(virtualUnits, pullDest);
        if (occ) continue;

        let score = 26; // Trascina in Lockdown Zone (-25% Dodge!)
        const drop = enemy.elevation - destTile.elevation;
        if (drop >= 2) {
          const fallDmg = drop === 2 ? 2 : 4;
          score += 36 + fallDmg * 8;
        }
        if (destTile.specialZone === 'PLASMA_HAZARD') {
          score += 42;
        }
        if (enemy.hasFlag) {
          const beforeGoal = getMapDistance(
            sit.distToPlayerGoal,
            enemy.position,
            sit.playerGoalTiles.map((t) => t.coord),
          );
          const afterGoal = getMapDistance(
            sit.distToPlayerGoal,
            pullDest,
            sit.playerGoalTiles.map((t) => t.coord),
          );
          score += 110 * sit.carrierDangerMultiplier;
          if (afterGoal > beforeGoal) {
            score += (afterGoal - beforeGoal) * 28;
          } else if (afterGoal < beforeGoal) {
            score -= 60; // Non tirare il portatore più vicino alla sua meta!
          }
        }

        results.push({
          options: { targetUnit: enemy, targetCoord: { ...enemy.position } },
          score,
          description: `Gravity Grapple su ${enemy.name}`,
        });
      }
      break;
    }

    case 'SYNTH_GOBLIN_QB': {
      if (!checkCooldown('mag_cannon_pass')) break;
      if (hasFlagNow) {
        for (const ally of sit.aiUnits) {
          if (ally.id === caster.id || !isUnitActive(ally) || ally.hasFlag) continue;
          const evalPass = scorePassAction(
            sit,
            caster,
            casterCoord,
            casterElev,
            ally,
            true,
          );
          if (evalPass.valid && evalPass.score > 10) {
            results.push({
              options: {
                targetUnit: ally,
                targetCoord: { ...ally.position },
                magCannonMode: 'LONG_PASS',
              },
              score: evalPass.score + 12,
              description: `Mag-Cannon Pass a ${ally.name}`,
            });
          }
        }
      } else {
        // Scambio posizione tattico entro 3 caselle: utile per teletrasportare il portatore verso la meta o fuori dai guai
        for (const ally of sit.aiUnits) {
          if (ally.id === caster.id || !isUnitActive(ally)) continue;
          if (chebyshevDistance(casterCoord, ally.position) > 3) continue;

          if (ally.hasFlag) {
            const qbGoalDist = getMapDistance(
              sit.distToAiGoal,
              casterCoord,
              sit.aiGoalTiles.map((t) => t.coord),
            );
            const allyGoalDist = getMapDistance(
              sit.distToAiGoal,
              ally.position,
              sit.aiGoalTiles.map((t) => t.coord),
            );
            const qbTile = getTile(board, casterCoord);
            if (qbTile && isAiGoalTile(qbTile) && sit.ownFlagAtBase) {
              results.push({
                options: {
                  targetUnit: ally,
                  targetCoord: { ...ally.position },
                  magCannonMode: 'POSITION_SWAP',
                },
                score: 1120,
                description: `Mag-Cannon Swap in meta con ${ally.name}`,
                resultingCoord: { ...ally.position },
                resultingElev: ally.elevation,
              });
            } else if (qbGoalDist + 2 <= allyGoalDist) {
              const qbThreat = getThreateningEnemies(board, units, casterCoord, 'AI').length;
              const allyThreat = getThreateningEnemies(
                board,
                units,
                ally.position,
                'AI',
              ).length;
              const gain = (allyGoalDist - qbGoalDist) * 16 + (allyThreat - qbThreat) * 18;
              if (gain > 20) {
                results.push({
                  options: {
                    targetUnit: ally,
                    targetCoord: { ...ally.position },
                    magCannonMode: 'POSITION_SWAP',
                  },
                  score: gain,
                  description: `Mag-Cannon Swap tattico con ${ally.name}`,
                  resultingCoord: { ...ally.position },
                  resultingElev: ally.elevation,
                });
              }
            }
          }
        }
      }
      break;
    }

    case 'TECHNOMANCER_WEAVER': {
      if (!checkCooldown('tectonic_holo_block')) break;
      const ownDropped = sit.state.flags.AI.status === 'DROPPED' ? sit.state.flags.AI.position : null;
      const enemyDropped =
        sit.state.flags.PLAYER.status === 'DROPPED' ? sit.state.flags.PLAYER.position : null;

      for (const row of board) {
        for (const tile of row) {
          if (tile.hasPillar || tile.flagBaseTeam || tile.goalTeam) continue;
          if (chebyshevDistance(casterCoord, tile.coord) > 3) continue;
          if (getUnitAt(units, tile.coord)) continue;

          // 1. BARRIER per sbarrare la strada al portatore nemico o ai runner avanzati
          const hasDroppedFlag =
            (ownDropped && sameCoord(ownDropped, tile.coord)) ||
            (enemyDropped && sameCoord(enemyDropped, tile.coord));

          if (!hasDroppedFlag && !tile.specialZone) {
            let barrierScore = 0;
            if (sit.playerCarrier) {
              const dToCarrier = chebyshevDistance(tile.coord, sit.playerCarrier.position);
              const carrierGoalDist = getMapDistance(
                sit.distToPlayerGoal,
                sit.playerCarrier.position,
                sit.playerGoalTiles.map((t) => t.coord),
              );
              const tileGoalDist = getMapDistance(
                sit.distToPlayerGoal,
                tile.coord,
                sit.playerGoalTiles.map((t) => t.coord),
              );
              if (dToCarrier <= 2 && tileGoalDist < carrierGoalDist) {
                barrierScore = 62 * sit.carrierDangerMultiplier;
              }
            } else {
              // Chiude corsie centrali davanti ai nemici più avanzati
              for (const enemy of sit.activePlayerUnits) {
                if (
                  chebyshevDistance(tile.coord, enemy.position) === 1 &&
                  tile.coord.x > enemy.position.x &&
                  enemy.position.x >= 5
                ) {
                  barrierScore = Math.max(barrierScore, 28);
                }
              }
            }

            // Evita di murare davanti al proprio portatore
            if (sit.aiCarrier && chebyshevDistance(tile.coord, sit.aiCarrier.position) <= 2) {
              barrierScore = 0;
            }

            if (barrierScore > 20) {
              results.push({
                options: { targetCoord: { ...tile.coord }, tectonicMode: 'BARRIER' },
                score: barrierScore,
                description: `Tectonic Barriera in (${tile.coord.x}, ${tile.coord.z})`,
              });
            }
          }

          // 2. RAISE per creare High Ground al proprio portatore / alleato / sé stesso
          if (tile.elevation < 3) {
            let raiseScore = 0;
            if (chebyshevDistance(tile.coord, casterCoord) === 1 && tile.elevation === casterElev) {
              raiseScore += 18;
            }
            for (const ally of sit.aiUnits) {
              if (
                ally.id !== caster.id &&
                chebyshevDistance(tile.coord, ally.position) === 1 &&
                (ally.classId === 'VALKYRIE_JET_BLITZER' || ally.hasFlag)
              ) {
                raiseScore += 22;
              }
            }
            if (raiseScore > 18) {
              results.push({
                options: { targetCoord: { ...tile.coord }, tectonicMode: 'RAISE' },
                score: raiseScore,
                description: `Tectonic Alza (${tile.coord.x}, ${tile.coord.z})`,
              });
            }
          }

          // 3. LOWER per abbassare un rialzo di fronte a un nemico o vicino a un dirupo
          if (tile.elevation >= 2) {
            let lowerScore = 0;
            for (const enemy of sit.activePlayerUnits) {
              if (chebyshevDistance(tile.coord, enemy.position) === 1 && enemy.elevation >= 2) {
                lowerScore += 24;
              }
            }
            if (lowerScore > 20) {
              results.push({
                options: { targetCoord: { ...tile.coord }, tectonicMode: 'LOWER' },
                score: lowerScore,
                description: `Tectonic Abbassa (${tile.coord.x}, ${tile.coord.z})`,
              });
            }
          }
        }
      }
      results.sort((a, b) => b.score - a.score);
      results.splice(3);
      break;
    }
  }

  return results;
}

function evaluateStandardActionsAt(
  sit: MatchSituation,
  unit: UnitInstance,
  coord: GridCoord,
  elev: TileData['elevation'],
  fromPath?: ReachableTileInfo,
): BestAbilityOption[] {
  const actions: BestAbilityOption[] = [];

  // 1. Placcaggio standard (Block)
  for (const enemy of sit.playerUnits) {
    if (chebyshevDistance(coord, enemy.position) !== 1) continue;
    const blockScore = scoreBlockAction(sit, unit, coord, elev, enemy);
    if (blockScore > 8) {
      actions.push({
        options: { targetUnit: enemy, targetCoord: { ...enemy.position } },
        score: blockScore,
        description: `BLOCK:${enemy.id}`,
      });
    }
  }

  // 2. Passaggio / Handoff standard (se porta la bandiera)
  const willCarry =
    unit.hasFlag ||
    (sit.state.flags.PLAYER.status !== 'CARRIED' &&
      (sameCoord(sit.state.flags.PLAYER.position, coord) ||
        Boolean(fromPath?.path.some((s) => sameCoord(s.coord, sit.state.flags.PLAYER.position)))));

  if (willCarry) {
    for (const ally of sit.aiUnits) {
      if (ally.id === unit.id || !isUnitActive(ally) || ally.hasFlag) continue;
      const passEval = scorePassAction(sit, unit, coord, elev, ally, false);
      if (passEval.valid && passEval.score > 12) {
        actions.push({
          options: { targetUnit: ally },
          score: passEval.score,
          description: `PASS:${ally.id}`,
        });
      }
    }
  }

  return actions;
}

function toAtomicStepFromEval(item: BestAbilityOption): AtomicAIStep {
  if (item.description.startsWith('BLOCK:') && item.options.targetUnit) {
    return {
      type: 'BLOCK',
      targetId: item.options.targetUnit.id,
      description: `Placca ${item.options.targetUnit.name}`,
    };
  }
  if (item.description.startsWith('PASS:') && item.options.targetUnit) {
    return {
      type: 'PASS',
      receiverId: item.options.targetUnit.id,
      description: `Passa bandiera a ${item.options.targetUnit.name}`,
    };
  }
  return {
    type: 'ABILITY',
    options: item.options,
    description: item.description,
  };
}

/**
 * Pianifica la migliore sequenza di attivazione per una singola unità IA
 * combinando `StandUp`, `Move`, `Block`, `Ability`, `Pass` e `Sprint` in qualsiasi ordine valido.
 */
function planBestActivationForUnit(
  driver: AITurnDriver,
  unit: UnitInstance,
  sit: MatchSituation,
): UnitActivationPlan {
  const { units } = sit.state;

  // Se a terra (Knockdown): calcola il piano considerando il costo di rialzo (-2 MOV)
  if (unit.isKnockedDown) {
    if (unit.hasMoved) {
      return { unitId: unit.id, firstStep: null, score: -1 };
    }
    const postStandMov = Math.max(0, unit.stats.mov - 2);
    const { virtualUnit, virtualUnits } = createVirtualUnitSnapshot(
      units,
      unit,
      unit.position,
      unit.elevation,
      { isKnockedDown: false, hasMoved: postStandMov === 0 },
    );
    const standPlan = planStandingUnit(
      { ...sit, state: { ...sit.state, units: virtualUnits } },
      virtualUnit,
      postStandMov > 0,
      !virtualUnit.hasActed,
      postStandMov,
      driver.getUnitRuntime(unit.id).rollerBoostUsed,
    );

    if (!standPlan.firstStep) {
      // Almeno rialzati se è sicuro o siamo minacciati a terra
      return {
        unitId: unit.id,
        firstStep: { type: 'STAND_UP', description: `${unit.name} si rialza` },
        score: 12,
      };
    }

    return {
      unitId: unit.id,
      firstStep: { type: 'STAND_UP', description: `${unit.name} si rialza` },
      score: standPlan.score + 8,
    };
  }

  return planStandingUnit(
    sit,
    unit,
    driver.canUnitMove(unit.id),
    driver.canUnitAct(unit.id),
    driver.getUnitAvailableMov(unit.id),
    driver.getUnitRuntime(unit.id).rollerBoostUsed,
  );
}

function planStandingUnit(
  sit: MatchSituation,
  unit: UnitInstance,
  canMove: boolean,
  canAct: boolean,
  availMov: number,
  rollerBoostUsed: boolean,
): UnitActivationPlan {
  const { board, units } = sit.state;
  const baselineScore = scorePositionState(sit, unit, unit.position);
  let bestPlan: UnitActivationPlan = {
    unitId: unit.id,
    firstStep: null,
    score: baselineScore,
  };

  const consider = (step: AtomicAIStep | null, totalScore: number) => {
    if (totalScore > bestPlan.score) {
      bestPlan = { unitId: unit.id, firstStep: step, score: totalScore };
    }
  };

  const occupied = buildOccupiedCoordsSet(units, unit.id);
  const reachable =
    canMove && availMov > 0
      ? getReachableTiles(board, unit.position, availMov, {
          occupiedCoords: occupied,
          rollerBoostUsed,
          preferSafePath: true,
        })
      : new Map<string, ReachableTileInfo>();

  // A. Solo Movimento (Move Only)
  for (const info of reachable.values()) {
    const posScore = scorePositionState(sit, unit, info.coord, info);
    if (posScore > baselineScore + 1.5) {
      consider(
        {
          type: 'MOVE',
          to: { ...info.coord },
          description: `Muove verso (${info.coord.x}, ${info.coord.z})`,
        },
        posScore,
      );
    }
  }

  // B. Azione dalla posizione attuale (Action Only) & (Action -> Move)
  if (canAct) {
    const immediateStd = evaluateStandardActionsAt(sit, unit, unit.position, unit.elevation);
    const immediateAbil = evaluateClassAbilitiesAt(sit, unit, unit.position, unit.elevation);
    const allImmediate = [...immediateStd, ...immediateAbil];

    for (const act of allImmediate) {
      const actionStep = toAtomicStepFromEval(act);

      // Action Only
      consider(actionStep, baselineScore + act.score);

      // Action -> Move (es. Blink-Skate via dalle Tackle Zones poi corsa, oppure Block/Slam poi avanzata)
      if (canMove && availMov > 0) {
        const nextPos = act.resultingCoord ?? unit.position;
        const nextElev = act.resultingElev ?? unit.elevation;
        const afterActionHasFlag =
          actionStep.type === 'PASS' ||
          (actionStep.type === 'ABILITY' &&
            act.options.magCannonMode === 'LONG_PASS')
            ? false
            : unit.hasFlag;

        // Se è Blink-Skate o Swap, cerca movimenti dal punto d'arrivo
        if (act.resultingCoord || actionStep.type === 'PASS') {
          const { virtualUnit, virtualUnits } = createVirtualUnitSnapshot(
            units,
            unit,
            nextPos,
            nextElev,
            { hasFlag: afterActionHasFlag, hasActed: true },
          );
          const nextOcc = buildOccupiedCoordsSet(virtualUnits, virtualUnit.id);
          const postReachable = getReachableTiles(board, nextPos, availMov, {
            occupiedCoords: nextOcc,
            rollerBoostUsed,
            preferSafePath: true,
          });
          let bestFollowScore = scorePositionState(sit, virtualUnit, nextPos);
          for (const follow of postReachable.values()) {
            const fs = scorePositionState(sit, virtualUnit, follow.coord, follow);
            if (fs > bestFollowScore) bestFollowScore = fs;
          }
          consider(actionStep, bestFollowScore + act.score * 0.9);
        }
      }
    }
  }

  // C. Move -> Action (es. Move + Sky-Dive / Hydraulic Slam / Gravity Grapple / Block / Pass / Blink-Skate)
  if (canMove && canAct && reachable.size > 0) {
    // Ordina le caselle raggiungibili per rilevanza per non esplodere con Blink-Skate/Tectonic
    const rankedReachable = Array.from(reachable.values()).sort(
      (a, b) =>
        scorePositionState(sit, unit, b.coord, b) -
        scorePositionState(sit, unit, a.coord, a),
    );

    for (let idx = 0; idx < rankedReachable.length; idx++) {
      const info = rankedReachable[idx]!;
      const tile = getTile(board, info.coord);
      if (!tile) continue;

      const movePosScore = scorePositionState(sit, unit, info.coord, info);
      // Evita di pianificare combo se il movimento stesso comporta un enorme suicidio/fallimento Dodge
      if (movePosScore <= -180) continue;

      const stdActs = evaluateStandardActionsAt(
        sit,
        unit,
        info.coord,
        tile.elevation,
        info,
      );

      // Per abilità a lungo raggio costose (Blink-Skate, Tectonic), valuta solo le top 8 mosse
      const allowExpensiveAbilitySearch =
        (unit.classId !== 'NEON_ELF_STRIKER' && unit.classId !== 'TECHNOMANCER_WEAVER') ||
        idx < 8;
      const abilActs = allowExpensiveAbilitySearch
        ? evaluateClassAbilitiesAt(sit, unit, info.coord, tile.elevation, info)
        : [];

      const bestFollowUp = [...stdActs, ...abilActs].sort((a, b) => b.score - a.score)[0];
      if (bestFollowUp && bestFollowUp.score > 10) {
        const comboScore = movePosScore + bestFollowUp.score;
        consider(
          {
            type: 'MOVE',
            to: { ...info.coord },
            description: `Avanza in (${info.coord.x}, ${info.coord.z}) per ${bestFollowUp.description}`,
          },
          comboScore,
        );
      }
    }
  }

  // D. Sprint + Move (Scatto +2 per segnatura, recupero bandiera o intercetto critico)
  if (canAct) {
    const sprintBudget = canMove ? availMov + 2 : 2;
    const sprintReachable = getReachableTiles(board, unit.position, sprintBudget, {
      occupiedCoords: occupied,
      rollerBoostUsed,
      preferSafePath: true,
    });
    for (const info of sprintReachable.values()) {
      const key = coordKey(info.coord);
      if (canMove && reachable.has(key)) continue; // Già raggiungibile senza sprecare l'azione
      const sprintScore = scorePositionState(sit, unit, info.coord, info) - 10;
      if (sprintScore > bestPlan.score + 8) {
        consider(
          {
            type: 'SPRINT',
            description: `Scatto Extra (+2 MOV) verso (${info.coord.x}, ${info.coord.z})`,
          },
          sprintScore,
        );
      }
    }
  }

  return bestPlan;
}

/**
 * Controller tattico della Fase 5 (`src/ai/AITurnController.ts`) basato su Utility Scoring.
 * Attiva dinamicamente tutte le unità IA con animazioni leggibili, evidenziando l'unità attiva
 * e attendendo una pausa di `~500ms` tra un'azione e la successiva.
 */
export class AITurnController {
  private readonly stepDelayMs: number;
  private readonly waitForIdle?: () => Promise<void>;
  private cancelled = false;

  constructor(optionsOrDelay: number | AITurnControllerOptions = DEFAULT_AI_STEP_DELAY_MS) {
    if (typeof optionsOrDelay === 'number') {
      this.stepDelayMs = Math.max(0, optionsOrDelay);
    } else {
      this.stepDelayMs = Math.max(0, optionsOrDelay.stepDelayMs ?? DEFAULT_AI_STEP_DELAY_MS);
      this.waitForIdle = optionsOrDelay.waitForIdle;
    }
  }

  public cancel(): void {
    this.cancelled = true;
  }

  public async executeTurn(driver: AITurnDriver): Promise<void> {
    this.cancelled = false;
    if (driver.getState().phase !== 'AI_TURN') return;

    const activatedIds = new Set<string>();

    // Seleziona dinamicamente la prossima unità IA con l'impatto tattico più alto
    while (!this.cancelled && driver.getState().phase === 'AI_TURN') {
      const state = driver.getState();
      const sit = assessMatchSituation(state);

      const candidates = sit.aiUnits.filter(
        (u) =>
          !activatedIds.has(u.id) &&
          (driver.canUnitMove(u.id) || driver.canUnitAct(u.id)),
      );
      if (candidates.length === 0) break;

      let chosenPlan: UnitActivationPlan | null = null;
      for (const unit of candidates) {
        const plan = planBestActivationForUnit(driver, unit, sit);
        if (!chosenPlan || plan.score > chosenPlan.score) {
          chosenPlan = plan;
        }
      }

      if (!chosenPlan) break;
      activatedIds.add(chosenPlan.unitId);

      // Se l'unità migliore non ha alcuna azione utile (es. resta ferma a presidio), segna e continua
      if (!chosenPlan.firstStep) {
        continue;
      }

      await this.activateSingleUnit(driver, chosenPlan.unitId, chosenPlan.firstStep);
    }

    if (this.cancelled) return;
    if (driver.getState().phase === 'AI_TURN') {
      driver.selectUnit(null);
      await this.pauseBetweenActions();
      if (!this.cancelled && driver.getState().phase === 'AI_TURN') {
        driver.endActiveTurn();
      }
    }
  }

  private async activateSingleUnit(
    driver: AITurnDriver,
    unitId: string,
    initialStep: AtomicAIStep,
  ): Promise<void> {
    if (this.cancelled || driver.getState().phase !== 'AI_TURN') return;

    // Evidenzia chiaramente l'unità IA attiva prima che agisca
    driver.selectUnit(unitId);
    await this.pauseBetweenActions();
    if (this.cancelled || driver.getState().phase !== 'AI_TURN') return;

    let stepToRun: AtomicAIStep | null = initialStep;

    // Fino a 4 step per attivazione (es. StandUp -> Move -> Sprint -> Move oppure Move -> Block/Ability)
    for (let stepIdx = 0; stepIdx < 4 && stepToRun; stepIdx++) {
      const ok = this.executeAtomicStep(driver, unitId, stepToRun);
      await this.pauseBetweenActions();

      if (this.cancelled || driver.getState().phase !== 'AI_TURN') return;
      if (!ok) break;

      const updatedState = driver.getState();
      const unit = updatedState.units.find((u) => u.id === unitId);
      if (!unit || !isUnitOnField(unit) || unit.isKnockedDown) break;
      if (!driver.canUnitMove(unit.id) && !driver.canUnitAct(unit.id)) break;

      const updatedSit = assessMatchSituation(updatedState);
      const nextPlan = planStandingUnit(
        updatedSit,
        unit,
        driver.canUnitMove(unit.id),
        driver.canUnitAct(unit.id),
        driver.getUnitAvailableMov(unit.id),
        driver.getUnitRuntime(unit.id).rollerBoostUsed,
      );
      stepToRun = nextPlan.firstStep;
    }
  }

  private executeAtomicStep(
    driver: AITurnDriver,
    unitId: string,
    step: AtomicAIStep,
  ): boolean {
    switch (step.type) {
      case 'STAND_UP':
        return driver.standUp(unitId);
      case 'SPRINT':
        return driver.sprintUnit(unitId);
      case 'MOVE':
        return driver.moveUnit(unitId, step.to);
      case 'BLOCK':
        return driver.blockUnit(unitId, step.targetId);
      case 'ABILITY':
        return driver.useAbility(unitId, step.options);
      case 'PASS':
        return driver.passFlag(unitId, step.receiverId);
    }
  }

  private async pauseBetweenActions(): Promise<void> {
    if (this.waitForIdle) {
      await this.waitForIdle();
    }
    if (this.cancelled || this.stepDelayMs <= 0) return;
    await this.delay(this.stepDelayMs);
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
      globalThis.setTimeout(resolve, ms);
    });
  }
}

/** Alias di compatibilità con la Fase 4. */
export const AIController = AITurnController;
