import type {
  GridCoord,
  SpecialZoneType,
  TileData,
} from '../types/game';
import {
  FALL_HAZARD_DROP_THRESHOLD,
  LOS_UNIT_EYE_ELEVATION,
  STANDARD_MAX_CLIMB,
  getFallImpactDamage,
} from './constants';
import { getTile, isValidCoord } from './mapGenerator';
import {
  SPECIAL_ZONE_SPECS,
  coordKey,
  findWarpTwin,
  getJumpPadTargets,
} from './specialZoneLogic';

export type PathStepKind =
  | 'NORMAL'
  | 'CLIMB'
  | 'DROP'
  | 'JUMP_PAD'
  | 'WARP_CONDUIT';

export interface PathStep {
  coord: GridCoord;
  elevation: TileData['elevation'];
  elevationDelta: number;
  moveKind: PathStepKind;
  stepCost: number;
  cumulativeCost: number;
  triggersFallRisk: boolean;
  fallDistance: number;
  impactDamage: number;
  requiresStabilityTest: boolean;
  specialZoneTriggered: SpecialZoneType | null;
  plasmaDamage: number;
}

export interface ReachableTileInfo {
  coord: GridCoord;
  totalCost: number;
  effectiveBudget: number;
  remainingMov: number;
  path: PathStep[];
  hasFallRisk: boolean;
  totalImpactDamage: number;
  totalPlasmaDamage: number;
  requiresStabilityTest: boolean;
  viaJumpPad: boolean;
  viaWarpConduit: boolean;
  usedRollerBoost: boolean;
  specialZonesOnPath: SpecialZoneType[];
}

export interface PathResult extends ReachableTileInfo {
  found: true;
}

export interface PathfindingOptions {
  /** Permette spostamenti in diagonale (default: true). */
  allowDiagonal?: boolean;
  /** Permette discese/cadute >= 2 livelli segnalandole come rischio caduta (default: true). */
  allowDrops?: boolean;
  /** Se true, preferisce percorsi senza danni da caduta/plasma a parità di budget disponibile. */
  preferSafePath?: boolean;
  /** Salita massima per passo standard (default: 1). */
  maxClimbPerStep?: number;
  /** Ignora il costo extra di +1 MOV quando sale di +1 livello di elevazione (Feather-Step). */
  ignoreClimbPenalty?: boolean;
  /** Ignora danni e test di stabilità da caduta (es. unità con jet-pack). */
  ignoreFallDamage?: boolean;
  /** Caselle occupate da altre unità (non attraversabili né occupabili). */
  occupiedCoords?: ReadonlySet<string>;
  /** Costo extra dinamico per passo (es. Tackle Zones in Fase 3). */
  extraCostFn?: (fromTile: TileData, toTile: TileData) => number;
  /** Abilita l'attivazione automatica di Roller-Boost, Warp Conduit e Jump Pad (default: true). */
  useSpecialZones?: boolean;
  /** Indica se il bonus Roller-Boost è già stato consumato nel turno corrente. */
  rollerBoostUsed?: boolean;
  /** Override opzionale del danno diretto per `PLASMA_HAZARD` (es. +1 durante Arena Overdrive). */
  plasmaDamageOverride?: number;
}

export interface LineOfSightOptions {
  /** Altezza occhi/sensore in unità di elevazione sopra la superficie della casella (default: 0.78). */
  eyeElevationOffset?: number;
  /** Eventuali caselle extra che bloccano la LoS (oltre a pilastri e blocchi di quota). */
  blockingCoords?: ReadonlySet<string>;
}

export interface StepTransitionInfo {
  allowed: boolean;
  moveKind: PathStepKind;
  stepCost: number;
  elevationDelta: number;
  triggersFallRisk: boolean;
  fallDistance: number;
  impactDamage: number;
  requiresStabilityTest: boolean;
}

const ORTHO_DIRS: ReadonlyArray<GridCoord> = [
  { x: 1, z: 0 },
  { x: -1, z: 0 },
  { x: 0, z: 1 },
  { x: 0, z: -1 },
];

const ALL_DIRS: ReadonlyArray<GridCoord> = [
  ...ORTHO_DIRS,
  { x: 1, z: 1 },
  { x: 1, z: -1 },
  { x: -1, z: 1 },
  { x: -1, z: -1 },
];

/**
 * Restituisce `true` se `attackerTile` gode di vantaggio d'altezza (`High Ground`)
 * rispetto a `targetTile`.
 */
export function isHighGround(attackerTile: TileData, targetTile: TileData): boolean {
  return attackerTile.elevation > targetTile.elevation;
}

/**
 * Restituisce la differenza di elevazione (`attacker - target`); positiva se in High Ground.
 */
export function getElevationAdvantage(attackerTile: TileData, targetTile: TileData): number {
  return attackerTile.elevation - targetTile.elevation;
}

/**
 * Valuta un singolo passo adiacente secondo le regole verticali di BloodOrbit:
 * - `+1` livello costa `+1 MOV` extra (`2 MOV` totali)
 * - `>= +2` livelli bloccato al movimento standard
 * - `-1` livello costa `1 MOV`
 * - `<= -2` livelli costa `1 MOV` ma segnala caduta con danno da impatto e test di stabilità
 */
export function evaluateVerticalStep(
  fromTile: TileData,
  toTile: TileData,
  options: Pick<
    PathfindingOptions,
    'allowDrops' | 'maxClimbPerStep' | 'ignoreClimbPenalty' | 'ignoreFallDamage' | 'extraCostFn'
  > = {},
): StepTransitionInfo {
  const maxClimb = options.maxClimbPerStep ?? STANDARD_MAX_CLIMB;
  const allowDrops = options.allowDrops ?? true;
  const ignoreClimbPenalty = options.ignoreClimbPenalty ?? false;
  const ignoreFall = options.ignoreFallDamage ?? false;
  const delta = toTile.elevation - fromTile.elevation;

  if (toTile.hasPillar || delta > maxClimb) {
    return {
      allowed: false,
      moveKind: 'NORMAL',
      stepCost: Infinity,
      elevationDelta: delta,
      triggersFallRisk: false,
      fallDistance: 0,
      impactDamage: 0,
      requiresStabilityTest: false,
    };
  }

  const isFall = delta <= -FALL_HAZARD_DROP_THRESHOLD;
  if (isFall && !allowDrops) {
    return {
      allowed: false,
      moveKind: 'DROP',
      stepCost: Infinity,
      elevationDelta: delta,
      triggersFallRisk: true,
      fallDistance: Math.abs(delta),
      impactDamage: 0,
      requiresStabilityTest: true,
    };
  }

  const climbPenalty = !ignoreClimbPenalty && delta > 0 ? delta : 0;
  const extraCost = options.extraCostFn ? Math.max(0, options.extraCostFn(fromTile, toTile)) : 0;
  const stepCost = 1 + climbPenalty + extraCost;

  const fallDistance = isFall ? Math.abs(delta) : 0;
  const triggersFallRisk = isFall && !ignoreFall;
  const impactDamage = triggersFallRisk ? getFallImpactDamage(fallDistance) : 0;
  const requiresStabilityTest = triggersFallRisk;

  let moveKind: PathStepKind = 'NORMAL';
  if (delta > 0) {
    moveKind = 'CLIMB';
  } else if (isFall) {
    moveKind = 'DROP';
  }

  return {
    allowed: true,
    moveKind,
    stepCost,
    elevationDelta: delta,
    triggersFallRisk,
    fallDistance,
    impactDamage,
    requiresStabilityTest,
  };
}

function isTileOpaqueForLoS(
  tile: TileData,
  rayElevation: number,
  blockingCoords?: ReadonlySet<string>,
): boolean {
  if (tile.hasPillar) {
    return true;
  }
  if (blockingCoords?.has(coordKey(tile.coord))) {
    return true;
  }
  return tile.elevation > rayElevation + 1e-4;
}

/**
 * Verifica la Linea di Vista 3D (`hasLineOfSight`) tra due caselle tenendo conto di:
 * - pilastri (`hasPillar`), che bloccano sempre la vista
 * - quote dei blocchi intermedi (`elevation`) rispetto al raggio 3D tra le altezze degli occhi
 */
export function hasLineOfSight(
  board: TileData[][],
  from: GridCoord,
  to: GridCoord,
  options: LineOfSightOptions = {},
): boolean {
  const fromTile = getTile(board, from);
  const toTile = getTile(board, to);
  if (!fromTile || !toTile || fromTile.hasPillar || toTile.hasPillar) {
    return false;
  }

  if (from.x === to.x && from.z === to.z) {
    return true;
  }

  const eyeOffset = options.eyeElevationOffset ?? LOS_UNIT_EYE_ELEVATION;
  const startElev = fromTile.elevation + eyeOffset;
  const endElev = toTile.elevation + eyeOffset;

  const dx = to.x - from.x;
  const dz = to.z - from.z;

  const stepX = Math.sign(dx);
  const stepZ = Math.sign(dz);

  // Traversal DDA 2D (Amanatides-Woo) dai centri (x+0.5, z+0.5)
  const tDeltaX = dx === 0 ? Infinity : Math.abs(1 / dx);
  const tDeltaZ = dz === 0 ? Infinity : Math.abs(1 / dz);

  let tMaxX = dx === 0 ? Infinity : 0.5 * tDeltaX;
  let tMaxZ = dz === 0 ? Infinity : 0.5 * tDeltaZ;

  let curX = from.x;
  let curZ = from.z;
  let tCurrent = 0;

  const maxIterations = Math.abs(dx) + Math.abs(dz) + 4;

  for (let iter = 0; iter < maxIterations; iter++) {
    if (curX === to.x && curZ === to.z) {
      return true;
    }

    const eps = 1e-9;
    if (Math.abs(tMaxX - tMaxZ) <= eps) {
      // Il raggio attraversa esattamente uno spigolo: entrambi i fianchi opachi bloccano il varco
      const tCorner = tMaxX;
      const elevAtCorner = startElev + (endElev - startElev) * tCorner;
      const flankX = getTile(board, { x: curX + stepX, z: curZ });
      const flankZ = getTile(board, { x: curX, z: curZ + stepZ });
      if (
        flankX &&
        flankZ &&
        isTileOpaqueForLoS(flankX, elevAtCorner, options.blockingCoords) &&
        isTileOpaqueForLoS(flankZ, elevAtCorner, options.blockingCoords)
      ) {
        return false;
      }

      curX += stepX;
      curZ += stepZ;
      tCurrent = tCorner;
      tMaxX += tDeltaX;
      tMaxZ += tDeltaZ;
    } else if (tMaxX < tMaxZ) {
      tCurrent = tMaxX;
      curX += stepX;
      tMaxX += tDeltaX;
    } else {
      tCurrent = tMaxZ;
      curZ += stepZ;
      tMaxZ += tDeltaZ;
    }

    if (curX === to.x && curZ === to.z) {
      return true;
    }

    const tile = getTile(board, { x: curX, z: curZ });
    if (!tile) {
      return false;
    }

    const tExit = Math.min(tMaxX, tMaxZ, 1);
    const elevEnter = startElev + (endElev - startElev) * tCurrent;
    const elevExit = startElev + (endElev - startElev) * tExit;
    const minRayElevInCell = Math.min(elevEnter, elevExit);

    if (isTileOpaqueForLoS(tile, minRayElevInCell, options.blockingCoords)) {
      return false;
    }
  }

  return true;
}

interface SearchState {
  coord: GridCoord;
  usedBoost: boolean;
  movSpent: number;
  netCost: number;
  riskScore: number;
  stepsCount: number;
  path: PathStep[];
}

function compareStates(
  a: Pick<SearchState, 'netCost' | 'riskScore' | 'stepsCount'>,
  b: Pick<SearchState, 'netCost' | 'riskScore' | 'stepsCount'>,
  preferSafePath: boolean,
): number {
  if (preferSafePath) {
    if (a.riskScore !== b.riskScore) return a.riskScore - b.riskScore;
    if (a.netCost !== b.netCost) return a.netCost - b.netCost;
    return a.stepsCount - b.stepsCount;
  }
  if (a.netCost !== b.netCost) return a.netCost - b.netCost;
  if (a.riskScore !== b.riskScore) return a.riskScore - b.riskScore;
  return a.stepsCount - b.stepsCount;
}

function buildReachableInfo(
  state: SearchState,
  baseBudget: number,
  initialBoostUsed: boolean,
): ReachableTileInfo {
  const bonus = !initialBoostUsed && state.usedBoost ? (SPECIAL_ZONE_SPECS.ROLLER_BOOST.movBonus ?? 2) : 0;
  const effectiveBudget = baseBudget + bonus;
  const remainingMov = Number.isFinite(effectiveBudget)
    ? Math.max(0, effectiveBudget - state.movSpent)
    : Infinity;

  let hasFallRisk = false;
  let totalImpactDamage = 0;
  let totalPlasmaDamage = 0;
  let requiresStabilityTest = false;
  let viaJumpPad = false;
  let viaWarpConduit = false;
  const specialSet = new Set<SpecialZoneType>();

  for (const step of state.path) {
    if (step.triggersFallRisk) hasFallRisk = true;
    totalImpactDamage += step.impactDamage;
    totalPlasmaDamage += step.plasmaDamage;
    if (step.requiresStabilityTest) requiresStabilityTest = true;
    if (step.moveKind === 'JUMP_PAD') viaJumpPad = true;
    if (step.moveKind === 'WARP_CONDUIT') viaWarpConduit = true;
    if (step.specialZoneTriggered) specialSet.add(step.specialZoneTriggered);
  }

  return {
    coord: { ...state.coord },
    totalCost: state.movSpent,
    effectiveBudget,
    remainingMov,
    path: state.path,
    hasFallRisk,
    totalImpactDamage,
    totalPlasmaDamage,
    requiresStabilityTest,
    viaJumpPad,
    viaWarpConduit,
    usedRollerBoost: bonus > 0,
    specialZonesOnPath: Array.from(specialSet),
  };
}

function canMoveDiagonally(
  board: TileData[][],
  fromTile: TileData,
  dx: number,
  dz: number,
  options: PathfindingOptions,
): boolean {
  if (dx === 0 || dz === 0) return true;
  const flankA = getTile(board, { x: fromTile.coord.x + dx, z: fromTile.coord.z });
  const flankB = getTile(board, { x: fromTile.coord.x, z: fromTile.coord.z + dz });
  if (!flankA || !flankB) return false;

  const occupied = options.occupiedCoords;
  const aBlocked =
    flankA.hasPillar ||
    Boolean(occupied?.has(coordKey(flankA.coord))) ||
    flankA.elevation - fromTile.elevation > (options.maxClimbPerStep ?? STANDARD_MAX_CLIMB);
  const bBlocked =
    flankB.hasPillar ||
    Boolean(occupied?.has(coordKey(flankB.coord))) ||
    flankB.elevation - fromTile.elevation > (options.maxClimbPerStep ?? STANDARD_MAX_CLIMB);

  // Evita di incastrarsi diagonalmente tra due ostacoli o scarpate verticali adiacenti
  return !(aBlocked && bBlocked);
}

function expandNeighbors(
  board: TileData[][],
  current: SearchState,
  movBudget: number,
  options: PathfindingOptions,
  initialBoostUsed: boolean,
): SearchState[] {
  const curTile = getTile(board, current.coord);
  if (!curTile) return [];

  const allowDiagonal = options.allowDiagonal ?? true;
  const useSpecialZones = options.useSpecialZones ?? true;
  const occupied = options.occupiedCoords;
  const boostBonus = SPECIAL_ZONE_SPECS.ROLLER_BOOST.movBonus ?? 2;
  const plasmaDamageSpec =
    options.plasmaDamageOverride ?? SPECIAL_ZONE_SPECS.PLASMA_HAZARD.directDamage ?? 3;
  const currentBudget =
    movBudget + (!initialBoostUsed && current.usedBoost ? boostBonus : 0);

  const nextStates: SearchState[] = [];
  const dirs = allowDiagonal ? ALL_DIRS : ORTHO_DIRS;

  for (const dir of dirs) {
    const nextCoord: GridCoord = {
      x: current.coord.x + dir.x,
      z: current.coord.z + dir.z,
    };
    if (!isValidCoord(nextCoord)) continue;

    const nextTile = getTile(board, nextCoord);
    if (!nextTile || nextTile.hasPillar) continue;
    if (occupied?.has(coordKey(nextCoord))) continue;
    if (!canMoveDiagonally(board, curTile, dir.x, dir.z, options)) continue;

    const transition = evaluateVerticalStep(curTile, nextTile, options);
    if (!transition.allowed) continue;

    const nextMovSpent = current.movSpent + transition.stepCost;
    if (nextMovSpent > currentBudget) continue;

    const triggersPlasma = nextTile.specialZone === 'PLASMA_HAZARD';
    const plasmaDmg = triggersPlasma ? plasmaDamageSpec : 0;
    const triggersBoost =
      useSpecialZones &&
      nextTile.specialZone === 'ROLLER_BOOST' &&
      !current.usedBoost;
    const nextUsedBoost = current.usedBoost || triggersBoost;
    const bonusEarnedTotal = !initialBoostUsed && nextUsedBoost ? boostBonus : 0;

    const stepRisk =
      (transition.triggersFallRisk ? 100 + transition.impactDamage * 10 : 0) +
      (triggersPlasma ? 80 : 0);

    const step: PathStep = {
      coord: { ...nextCoord },
      elevation: nextTile.elevation,
      elevationDelta: transition.elevationDelta,
      moveKind: transition.moveKind,
      stepCost: transition.stepCost,
      cumulativeCost: nextMovSpent,
      triggersFallRisk: transition.triggersFallRisk,
      fallDistance: transition.fallDistance,
      impactDamage: transition.impactDamage,
      requiresStabilityTest: transition.requiresStabilityTest,
      specialZoneTriggered: nextTile.specialZone,
      plasmaDamage: plasmaDmg,
    };

    // Warp Conduit: teletrasporto istantaneo sul portale gemello se libero
    if (useSpecialZones && nextTile.specialZone === 'WARP_CONDUIT') {
      const twin = findWarpTwin(board, nextCoord);
      if (twin && !twin.hasPillar && !occupied?.has(coordKey(twin.coord))) {
        const warpStep: PathStep = {
          coord: { ...twin.coord },
          elevation: twin.elevation,
          elevationDelta: twin.elevation - nextTile.elevation,
          moveKind: 'WARP_CONDUIT',
          stepCost: 0,
          cumulativeCost: nextMovSpent,
          triggersFallRisk: false,
          fallDistance: 0,
          impactDamage: 0,
          requiresStabilityTest: false,
          specialZoneTriggered: 'WARP_CONDUIT',
          plasmaDamage: 0,
        };
        nextStates.push({
          coord: { ...twin.coord },
          usedBoost: nextUsedBoost,
          movSpent: nextMovSpent,
          netCost: nextMovSpent - bonusEarnedTotal,
          riskScore: current.riskScore + stepRisk,
          stepsCount: current.stepsCount + 2,
          path: [...current.path, step, warpStep],
        });
        continue;
      }
    }

    nextStates.push({
      coord: nextCoord,
      usedBoost: nextUsedBoost,
      movSpent: nextMovSpent,
      netCost: nextMovSpent - bonusEarnedTotal,
      riskScore: current.riskScore + stepRisk,
      stepsCount: current.stepsCount + 1,
      path: [...current.path, step],
    });
  }

  // Jump Pad: da una casella JUMP_PAD permette balzo di 3 caselle con 1 MOV
  if (useSpecialZones && curTile.specialZone === 'JUMP_PAD') {
    const nextMovSpent = current.movSpent + 1;
    if (nextMovSpent <= currentBudget) {
      const jumpTargets = getJumpPadTargets(board, current.coord, occupied);
      const bonusEarnedTotal = !initialBoostUsed && current.usedBoost ? boostBonus : 0;

      for (const targetCoord of jumpTargets) {
        const targetTile = getTile(board, targetCoord);
        if (!targetTile) continue;

        const triggersPlasma = targetTile.specialZone === 'PLASMA_HAZARD';
        const plasmaDmg = triggersPlasma ? plasmaDamageSpec : 0;
        const triggersBoost =
          targetTile.specialZone === 'ROLLER_BOOST' && !current.usedBoost;
        const nextUsedBoost = current.usedBoost || triggersBoost;
        const nextBonusTotal = !initialBoostUsed && nextUsedBoost ? boostBonus : bonusEarnedTotal;
        const jumpRisk = triggersPlasma ? 80 : 0;

        const jumpStep: PathStep = {
          coord: { ...targetCoord },
          elevation: targetTile.elevation,
          elevationDelta: targetTile.elevation - curTile.elevation,
          moveKind: 'JUMP_PAD',
          stepCost: 1,
          cumulativeCost: nextMovSpent,
          triggersFallRisk: false,
          fallDistance: 0,
          impactDamage: 0,
          requiresStabilityTest: false,
          specialZoneTriggered: targetTile.specialZone,
          plasmaDamage: plasmaDmg,
        };

        nextStates.push({
          coord: { ...targetCoord },
          usedBoost: nextUsedBoost,
          movSpent: nextMovSpent,
          netCost: nextMovSpent - nextBonusTotal,
          riskScore: current.riskScore + jumpRisk,
          stepsCount: current.stepsCount + 1,
          path: [...current.path, jumpStep],
        });
      }
    }
  }

  return nextStates;
}

function runBoardSearch(
  board: TileData[][],
  from: GridCoord,
  movBudget: number,
  options: PathfindingOptions = {},
  targetGoal?: GridCoord,
): Map<string, ReachableTileInfo> {
  const results = new Map<string, ReachableTileInfo>();
  const startTile = getTile(board, from);
  if (!startTile || startTile.hasPillar || movBudget < 0) {
    return results;
  }

  const preferSafe = options.preferSafePath ?? false;
  const initialBoostUsed = options.rollerBoostUsed ?? false;
  const useSpecialZones = options.useSpecialZones ?? true;
  const useHeuristic = Boolean(targetGoal && !useSpecialZones);

  const startState: SearchState = {
    coord: { ...from },
    usedBoost: initialBoostUsed,
    movSpent: 0,
    netCost: 0,
    riskScore: 0,
    stepsCount: 0,
    path: [],
  };

  const bestLayerState = new Map<string, SearchState>();
  const layerKey = (coord: GridCoord, usedBoost: boolean): string =>
    `${coord.x},${coord.z}:${usedBoost ? 1 : 0}`;

  const queue: Array<{ state: SearchState; priority: number }> = [
    { state: startState, priority: 0 },
  ];
  bestLayerState.set(layerKey(from, initialBoostUsed), startState);

  const bestFinalStateByTile = new Map<string, SearchState>();

  while (queue.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      const candidate = queue[i]!;
      const currentBest = queue[bestIdx]!;
      if (useHeuristic) {
        if (candidate.priority < currentBest.priority) {
          bestIdx = i;
        }
      } else if (compareStates(candidate.state, currentBest.state, preferSafe) < 0) {
        bestIdx = i;
      }
    }

    const popped = queue.splice(bestIdx, 1)[0]!;
    const current = popped.state;
    const currentLayerKey = layerKey(current.coord, current.usedBoost);
    const recorded = bestLayerState.get(currentLayerKey);
    if (recorded && recorded !== current && compareStates(recorded, current, preferSafe) < 0) {
      continue;
    }

    if (targetGoal && current.coord.x === targetGoal.x && current.coord.z === targetGoal.z) {
      const goalKey = coordKey(targetGoal);
      const prevGoal = bestFinalStateByTile.get(goalKey);
      if (!prevGoal || compareStates(current, prevGoal, preferSafe) < 0) {
        bestFinalStateByTile.set(goalKey, current);
      }
      // Quando cerchiamo una singola destinazione senza zone speciali o preferenza sicura, fermata anticipata
      if (!preferSafe && !useSpecialZones) {
        break;
      }
    }

    const neighbors = expandNeighbors(
      board,
      current,
      movBudget,
      options,
      initialBoostUsed,
    );

    for (const next of neighbors) {
      const key = layerKey(next.coord, next.usedBoost);
      const prev = bestLayerState.get(key);
      if (!prev || compareStates(next, prev, preferSafe) < 0) {
        bestLayerState.set(key, next);

        const tileKey = coordKey(next.coord);
        const prevTileBest = bestFinalStateByTile.get(tileKey);
        if (!prevTileBest || compareStates(next, prevTileBest, preferSafe) < 0) {
          bestFinalStateByTile.set(tileKey, next);
        }

        const h =
          useHeuristic && targetGoal
            ? Math.max(
                Math.abs(targetGoal.x - next.coord.x),
                Math.abs(targetGoal.z - next.coord.z),
              )
            : 0;
        const priority = next.netCost + h + (preferSafe ? next.riskScore * 0.001 : 0);
        queue.push({ state: next, priority });
      }
    }
  }

  for (const [tileKey, state] of bestFinalStateByTile.entries()) {
    if (state.coord.x === from.x && state.coord.z === from.z && state.stepsCount === 0) {
      continue;
    }
    results.set(tileKey, buildReachableInfo(state, movBudget, initialBoostUsed));
  }

  return results;
}

/**
 * Calcola tutte le caselle raggiungibili a partire da `from` dato un budget `movBudget`.
 * Include regole di salita/caduta, zone speciali e costi personalizzati.
 */
export function getReachableTiles(
  board: TileData[][],
  from: GridCoord,
  movBudget: number,
  options: PathfindingOptions = {},
): Map<string, ReachableTileInfo> {
  return runBoardSearch(board, from, movBudget, options);
}

/**
 * Calcola il percorso ottimo 3D A* tra `from` e `to` entro `movBudget`
 * (passare `Infinity` per pianificazione tattica a lungo raggio dell'IA).
 */
export function findPath(
  board: TileData[][],
  from: GridCoord,
  to: GridCoord,
  movBudget: number = Infinity,
  options: PathfindingOptions = {},
): PathResult | null {
  const startTile = getTile(board, from);
  const goalTile = getTile(board, to);
  if (!startTile || !goalTile || startTile.hasPillar || goalTile.hasPillar) {
    return null;
  }

  if (from.x === to.x && from.z === to.z) {
    return {
      found: true,
      coord: { ...from },
      totalCost: 0,
      effectiveBudget: movBudget,
      remainingMov: movBudget,
      path: [],
      hasFallRisk: false,
      totalImpactDamage: 0,
      totalPlasmaDamage: 0,
      requiresStabilityTest: false,
      viaJumpPad: false,
      viaWarpConduit: false,
      usedRollerBoost: false,
      specialZonesOnPath: [],
    };
  }

  const map = runBoardSearch(board, from, movBudget, options, to);
  const found = map.get(coordKey(to));
  if (!found) {
    return null;
  }

  return {
    found: true,
    ...found,
  };
}
