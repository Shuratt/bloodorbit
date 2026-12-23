import { coordKey, getTile } from '../board';
import type {
  FlagState,
  GridCoord,
  TeamId,
  TileData,
  UnitInstance,
} from '../types/game';

/** Sorgente casuale iniettabile per rendere deterministici i test delle regole. */
export type RngFn = () => number;

/** Barriera olografica temporanea generata da Tectonic Holo-Block. */
export interface TemporaryBarrier {
  coord: GridCoord;
  ownerTeam: TeamId;
  remainingTurns: number;
}

export function getEnemyTeam(team: TeamId): TeamId {
  return team === 'PLAYER' ? 'AI' : 'PLAYER';
}

export function isUnitActive(unit: UnitInstance): boolean {
  return unit.koTimer === 0 && !unit.isKnockedDown && unit.stats.hp > 0;
}

export function isUnitOnField(unit: UnitInstance): boolean {
  return unit.koTimer === 0 && unit.stats.hp > 0;
}

export function chebyshevDistance(a: GridCoord, b: GridCoord): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
}

export function sameCoord(a: GridCoord, b: GridCoord): boolean {
  return a.x === b.x && a.z === b.z;
}

export function areAdjacent(a: GridCoord, b: GridCoord): boolean {
  return chebyshevDistance(a, b) === 1;
}

export function getUnitById(
  units: ReadonlyArray<UnitInstance>,
  unitId: string,
): UnitInstance | null {
  return units.find((u) => u.id === unitId) ?? null;
}

export function getUnitAt(
  units: ReadonlyArray<UnitInstance>,
  coord: GridCoord,
): UnitInstance | null {
  return (
    units.find(
      (u) => isUnitOnField(u) && u.position.x === coord.x && u.position.z === coord.z,
    ) ?? null
  );
}

export function buildOccupiedCoordsSet(
  units: ReadonlyArray<UnitInstance>,
  excludeUnitId?: string,
): Set<string> {
  const occupied = new Set<string>();
  for (const unit of units) {
    if (!isUnitOnField(unit)) continue;
    if (excludeUnitId && unit.id === excludeUnitId) continue;
    occupied.add(coordKey(unit.position));
  }
  return occupied;
}

export function syncUnitElevationFromBoard(
  board: TileData[][],
  unit: UnitInstance,
): void {
  const tile = getTile(board, unit.position);
  if (tile) {
    unit.elevation = tile.elevation;
  }
}

export function cloneFlagState(flag: FlagState): FlagState {
  return {
    ...flag,
    homePosition: { ...flag.homePosition },
    position: { ...flag.position },
  };
}

export function rollPercent(chancePercent: number, rng: RngFn = Math.random): {
  success: boolean;
  roll: number;
} {
  const clamped = Math.max(0, Math.min(100, chancePercent));
  const roll = Math.floor(rng() * 100) + 1; // 1..100
  return {
    success: roll <= clamped,
    roll,
  };
}
