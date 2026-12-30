import { getTile } from '../board/mapGenerator';
import type { PathStep } from '../board/pathfinding';
import { coordKey } from '../board/specialZoneLogic';
import type { GridCoord, MirageDecoy, TeamId, TileData, UnitInstance } from '../types/game';
import {
  type RngFn,
  areAdjacent,
  getEnemyTeam,
  hasPassive,
  isUnitActive,
  rollPercent,
} from './helpers';

export interface DodgeEvaluation {
  required: boolean;
  chancePercent: number;
  leavingMarkersCount: number;
  enteringMarkersCount: number;
  hasLockdownPenalty: boolean;
  hasSlipstreamBonus: boolean;
  ignoredByMirage: boolean;
  breakdown: string[];
}

export interface DodgeCheckResult extends DodgeEvaluation {
  triggered: boolean;
  success: boolean;
  roll: number | null;
  knockedDown: boolean;
}

/**
 * Restituisce i nemici attivi allo stesso livello di elevazione adiacenti a `coord`
 * (che esercitano quindi una Tackle Zone su quella casella).
 */
export function getThreateningEnemies(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  coord: GridCoord,
  movingTeam: TeamId,
): UnitInstance[] {
  const tile = getTile(board, coord);
  if (!tile || tile.hasPillar) {
    return [];
  }

  const enemyTeam = getEnemyTeam(movingTeam);
  return units.filter(
    (unit) =>
      unit.team === enemyTeam &&
      isUnitActive(unit) &&
      unit.elevation === tile.elevation &&
      areAdjacent(unit.position, coord),
  );
}

/** Restituisce eventuali esche olografiche nemiche allo stesso livello che proiettano Tackle Zone. */
export function getThreateningDecoys(
  board: TileData[][],
  decoys: ReadonlyArray<MirageDecoy>,
  coord: GridCoord,
  movingTeam: TeamId,
): MirageDecoy[] {
  if (decoys.length === 0) return [];
  const tile = getTile(board, coord);
  if (!tile || tile.hasPillar) return [];

  const enemyTeam = getEnemyTeam(movingTeam);
  return decoys.filter(
    (decoy) =>
      decoy.remainingTurns > 0 &&
      decoy.ownerTeam === enemyTeam &&
      decoy.elevation === tile.elevation &&
      areAdjacent(decoy.coord, coord),
  );
}

export function isTileInTackleZone(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  coord: GridCoord,
  movingTeam: TeamId,
  decoys: ReadonlyArray<MirageDecoy> = [],
): boolean {
  return (
    getThreateningEnemies(board, units, coord, movingTeam).length > 0 ||
    getThreateningDecoys(board, decoys, coord, movingTeam).length > 0
  );
}

/**
 * Restituisce tutte le caselle minacciate dalle unità attive ed esche di `threateningTeam`
 * al proprio stesso livello di elevazione.
 */
export function getTackleZoneTiles(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  threateningTeam: TeamId,
  decoys: ReadonlyArray<MirageDecoy> = [],
): GridCoord[] {
  const seen = new Set<string>();
  const coords: GridCoord[] = [];

  const addAdjacentSameElevation = (origin: GridCoord, elev: TileData['elevation']) => {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dz === 0) continue;
        const candidate: GridCoord = {
          x: origin.x + dx,
          z: origin.z + dz,
        };
        const tile = getTile(board, candidate);
        if (!tile || tile.hasPillar) continue;
        if (tile.elevation !== elev) continue;

        const key = coordKey(candidate);
        if (!seen.has(key)) {
          seen.add(key);
          coords.push(candidate);
        }
      }
    }
  };

  for (const unit of units) {
    if (unit.team !== threateningTeam || !isUnitActive(unit)) continue;
    addAdjacentSameElevation(unit.position, unit.elevation);
  }

  for (const decoy of decoys) {
    if (decoy.remainingTurns <= 0 || decoy.ownerTeam !== threateningTeam) continue;
    addAdjacentSameElevation(decoy.coord, decoy.elevation);
  }

  return coords;
}

/**
 * Calcola la probabilità % di Schivata (`Dodge %`) quando `unit` lascia `fromCoord`
 * per spostarsi su `toCoord`.
 */
export function calculateDodgeChance(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  unit: UnitInstance,
  fromCoord: GridCoord,
  toCoord: GridCoord,
  decoys: ReadonlyArray<MirageDecoy> = [],
): DodgeEvaluation {
  if (unit.ignoreTackleZones) {
    return {
      required: false,
      chancePercent: 100,
      leavingMarkersCount: 0,
      enteringMarkersCount: 0,
      hasLockdownPenalty: false,
      hasSlipstreamBonus: false,
      ignoredByMirage: true,
      breakdown: ['Mirage Decoy: invisibile alle Tackle Zones'],
    };
  }

  const leavingMarkers = getThreateningEnemies(board, units, fromCoord, unit.team);
  const leavingDecoys = getThreateningDecoys(board, decoys, fromCoord, unit.team);
  const leavingCount = leavingMarkers.length + leavingDecoys.length;

  if (leavingCount === 0) {
    return {
      required: false,
      chancePercent: 100,
      leavingMarkersCount: 0,
      enteringMarkersCount: 0,
      hasLockdownPenalty: false,
      hasSlipstreamBonus: false,
      ignoredByMirage: false,
      breakdown: [],
    };
  }

  const enteringMarkers = getThreateningEnemies(board, units, toCoord, unit.team);
  const enteringDecoys = getThreateningDecoys(board, decoys, toCoord, unit.team);
  const enteringCount = enteringMarkers.length + enteringDecoys.length;
  const breakdown: string[] = [];

  const baseChance = 45 + unit.stats.agi * 8;
  breakdown.push(`Base AGI (${unit.stats.agi}): ${baseChance}%`);

  let total = baseChance;

  // Marcature multiple in uscita (-10% oltre la prima)
  if (leavingCount > 1) {
    const multiPenalty = (leavingCount - 1) * 10;
    total -= multiPenalty;
    breakdown.push(`Marcature multiple (${leavingCount}): -${multiPenalty}%`);
  }

  // Entrata in Tackle Zone nemiche (-10% per marcatore a destinazione)
  if (enteringCount > 0) {
    const enterPenalty = enteringCount * 10;
    total -= enterPenalty;
    breakdown.push(`Ingresso in Tackle Zone (${enteringCount}): -${enterPenalty}%`);
  }

  // Bram "Anvil" Thorek: Passiva Lockdown Zone (-25% per unità con lockdown_zone adiacente)
  const wardens = leavingMarkers.filter((e) => hasPassive(e, 'lockdown_zone'));
  const hasLockdownPenalty = wardens.length > 0;
  if (hasLockdownPenalty) {
    const lockdownPenalty = wardens.length * 25;
    total -= lockdownPenalty;
    breakdown.push(`Lockdown Zone: -${lockdownPenalty}%`);
  }

  // Kaelen "Volt" Syr: Passiva Slipstream (+12% e immune al malus bandiera)
  const hasSlipstreamBonus = hasPassive(unit, 'slipstream');
  if (hasSlipstreamBonus) {
    total += 12;
    breakdown.push('Slipstream: +12%');
  } else if (unit.hasFlag) {
    total -= 10;
    breakdown.push('Trasporto Bandiera: -10%');
  }

  const chancePercent = Math.max(10, Math.min(95, total));
  return {
    required: true,
    chancePercent,
    leavingMarkersCount: leavingCount,
    enteringMarkersCount: enteringCount,
    hasLockdownPenalty,
    hasSlipstreamBonus,
    ignoredByMirage: false,
    breakdown,
  };
}

/**
 * Esegue il tiro di Schivata sull'uscita da una casella minacciata.
 */
export function resolveDodgeCheck(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  unit: UnitInstance,
  fromCoord: GridCoord,
  toCoord: GridCoord,
  rng: RngFn = Math.random,
  decoys: ReadonlyArray<MirageDecoy> = [],
): DodgeCheckResult {
  const evaluation = calculateDodgeChance(board, units, unit, fromCoord, toCoord, decoys);
  if (!evaluation.required) {
    return {
      ...evaluation,
      triggered: false,
      success: true,
      roll: null,
      knockedDown: false,
    };
  }

  const { success, roll } = rollPercent(evaluation.chancePercent, rng);
  return {
    ...evaluation,
    triggered: true,
    success,
    roll,
    knockedDown: !success,
  };
}

/**
 * Stima la probabilità combinata di completare senza cadute un intero percorso `PathStep[]`
 * (usato da UI e IA per anteprime tattiche).
 */
export function evaluatePathDodgeProfile(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  unit: UnitInstance,
  origin: GridCoord,
  steps: ReadonlyArray<PathStep>,
  decoys: ReadonlyArray<MirageDecoy> = [],
): {
  dodgeChecks: number;
  combinedSuccessPercent: number;
  lowestStepPercent: number;
} {
  let prev = origin;
  let combined = 1;
  let dodgeChecks = 0;
  let lowest = 100;

  for (const step of steps) {
    // Jump Pad e Warp Conduit saltano/teletrasportano evitando lo sganciamento classico a terra
    if (step.moveKind === 'JUMP_PAD' || step.moveKind === 'WARP_CONDUIT') {
      prev = step.coord;
      continue;
    }

    const evalStep = calculateDodgeChance(board, units, unit, prev, step.coord, decoys);
    if (evalStep.required) {
      dodgeChecks += 1;
      combined *= evalStep.chancePercent / 100;
      lowest = Math.min(lowest, evalStep.chancePercent);
    }
    prev = step.coord;
  }

  return {
    dodgeChecks,
    combinedSuccessPercent: dodgeChecks === 0 ? 100 : Math.round(combined * 100),
    lowestStepPercent: lowest,
  };
}
