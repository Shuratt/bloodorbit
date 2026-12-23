import { coordKey, getTile } from '../board';
import type { PathStep } from '../board';
import type { GridCoord, TeamId, TileData, UnitInstance } from '../types/game';
import {
  type RngFn,
  areAdjacent,
  getEnemyTeam,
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

export function isTileInTackleZone(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  coord: GridCoord,
  movingTeam: TeamId,
): boolean {
  return getThreateningEnemies(board, units, coord, movingTeam).length > 0;
}

/**
 * Restituisce tutte le caselle minacciate dalle unità attive di `threateningTeam`
 * al proprio stesso livello di elevazione.
 */
export function getTackleZoneTiles(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  threateningTeam: TeamId,
): GridCoord[] {
  const seen = new Set<string>();
  const coords: GridCoord[] = [];

  for (const unit of units) {
    if (unit.team !== threateningTeam || !isUnitActive(unit)) continue;

    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dz === 0) continue;
        const candidate: GridCoord = {
          x: unit.position.x + dx,
          z: unit.position.z + dz,
        };
        const tile = getTile(board, candidate);
        if (!tile || tile.hasPillar) continue;
        if (tile.elevation !== unit.elevation) continue;

        const key = coordKey(candidate);
        if (!seen.has(key)) {
          seen.add(key);
          coords.push(candidate);
        }
      }
    }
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
): DodgeEvaluation {
  const leavingMarkers = getThreateningEnemies(board, units, fromCoord, unit.team);
  if (leavingMarkers.length === 0) {
    return {
      required: false,
      chancePercent: 100,
      leavingMarkersCount: 0,
      enteringMarkersCount: 0,
      hasLockdownPenalty: false,
      hasSlipstreamBonus: false,
      breakdown: [],
    };
  }

  const enteringMarkers = getThreateningEnemies(board, units, toCoord, unit.team);
  const breakdown: string[] = [];

  const baseChance = 45 + unit.stats.agi * 8;
  breakdown.push(`Base AGI (${unit.stats.agi}): ${baseChance}%`);

  let total = baseChance;

  // Marcature multiple in uscita (-10% oltre la prima)
  if (leavingMarkers.length > 1) {
    const multiPenalty = (leavingMarkers.length - 1) * 10;
    total -= multiPenalty;
    breakdown.push(`Marcature multiple (${leavingMarkers.length}): -${multiPenalty}%`);
  }

  // Entrata in Tackle Zone nemiche (-10% per marcatore a destinazione)
  if (enteringMarkers.length > 0) {
    const enterPenalty = enteringMarkers.length * 10;
    total -= enterPenalty;
    breakdown.push(`Ingresso in Tackle Zone (${enteringMarkers.length}): -${enterPenalty}%`);
  }

  // Chrome-Dwarf Warden: Passiva Lockdown Zone (-25% per Warden adiacente)
  const wardens = leavingMarkers.filter((e) => e.classId === 'CHROME_DWARF_WARDEN');
  const hasLockdownPenalty = wardens.length > 0;
  if (hasLockdownPenalty) {
    const lockdownPenalty = wardens.length * 25;
    total -= lockdownPenalty;
    breakdown.push(`Lockdown Zone (Warden): -${lockdownPenalty}%`);
  }

  // Neon-Elf Striker: Passiva Slipstream (+12% e immune al malus bandiera)
  const hasSlipstreamBonus = unit.classId === 'NEON_ELF_STRIKER';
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
    leavingMarkersCount: leavingMarkers.length,
    enteringMarkersCount: enteringMarkers.length,
    hasLockdownPenalty,
    hasSlipstreamBonus,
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
): DodgeCheckResult {
  const evaluation = calculateDodgeChance(board, units, unit, fromCoord, toCoord);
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

    const evalStep = calculateDodgeChance(board, units, unit, prev, step.coord);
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
