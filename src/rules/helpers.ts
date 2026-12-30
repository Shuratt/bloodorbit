import { getTile } from '../board/mapGenerator';
import { SPECIAL_ZONE_SPECS, coordKey } from '../board/specialZoneLogic';
import { getUnitActiveAbility, getUnitPassive } from '../entities/rosterPool';
import type {
  FlagState,
  GridCoord,
  MirageDecoy,
  TeamId,
  TileData,
  UnitInstance,
} from '../types/game';

/** Turno nello stesso round a partire dal quale si attiva l'evento anti-stallo Arena Overdrive. */
export const OVERDRIVE_TURN_THRESHOLD = 10;

/** Restituisce il danno effettivo di `PLASMA_HAZARD` (+1 durante Arena Overdrive). */
export function getEffectivePlasmaDamage(isOverdrive = false): number {
  return (SPECIAL_ZONE_SPECS.PLASMA_HAZARD.directDamage ?? 3) + (isOverdrive ? 1 : 0);
}

/** Sorgente casuale iniettabile per rendere deterministici i test delle regole. */
export type RngFn = () => number;

/** Barriera olografica temporanea generata da Tectonic Holo-Block. */
export interface TemporaryBarrier {
  coord: GridCoord;
  ownerTeam: TeamId;
  remainingTurns: number;
}

export function getUnitAbilityId(unit: Pick<UnitInstance, 'abilityId' | 'templateId' | 'classId'>): string {
  return unit.abilityId || getUnitActiveAbility(unit).id;
}

export function getUnitPassiveId(unit: Pick<UnitInstance, 'passiveId' | 'templateId' | 'classId'>): string {
  return unit.passiveId || getUnitPassive(unit).id;
}

export function hasPassive(
  unit: Pick<UnitInstance, 'passiveId' | 'templateId' | 'classId'>,
  passiveId: string,
): boolean {
  return getUnitPassiveId(unit) === passiveId;
}

export function getEffectiveArm(unit: UnitInstance, isOverdrive = false): number {
  return Math.max(0, unit.stats.arm + (unit.armBonus ?? 0) - (isOverdrive ? 1 : 0));
}

export function getEffectiveFor(
  unit: UnitInstance,
  flags?: Record<TeamId, FlagState>,
): number {
  let eff = unit.stats.for;
  if (flags && hasPassive(unit, 'reactive_plating')) {
    if (
      chebyshevDistance(unit.position, flags.PLAYER.position) <= 3 ||
      chebyshevDistance(unit.position, flags.AI.position) <= 3
    ) {
      eff += 1;
    }
  }
  return eff;
}

export function hasTailwindAuraSource(
  units: ReadonlyArray<UnitInstance>,
  unit: UnitInstance,
): boolean {
  return units.some(
    (ally) =>
      ally.id !== unit.id &&
      ally.team === unit.team &&
      isUnitActive(ally) &&
      hasPassive(ally, 'tailwind_aura') &&
      chebyshevDistance(ally.position, unit.position) <= 2,
  );
}

export function computeUnitTurnMovBudget(
  units: ReadonlyArray<UnitInstance>,
  unit: UnitInstance,
  latchedTailwindBonus = 0,
  isOverdrive = false,
): number {
  const dynamicTailwind =
    !unit.hasMoved && !unit.hasActed && hasTailwindAuraSource(units, unit) ? 1 : 0;
  const tailwind = Math.max(latchedTailwindBonus, dynamicTailwind);
  const overdriveCarrierBonus = isOverdrive && unit.hasFlag ? 1 : 0;
  return Math.max(0, unit.stats.mov + tailwind + overdriveCarrierBonus - (unit.movPenalty ?? 0));
}

export function syncCarriedFlagPosition(
  unit: UnitInstance,
  flags: Record<TeamId, FlagState>,
): void {
  if (!unit.hasFlag) return;
  const enemyTeam = getEnemyTeam(unit.team);
  const enemyFlag = flags[enemyTeam];
  if (enemyFlag.carrierUnitId === unit.id || enemyFlag.status === 'CARRIED') {
    enemyFlag.position = { ...unit.position };
  }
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

export function isStraightLine(from: GridCoord, to: GridCoord): boolean {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  return dx === 0 || dz === 0 || Math.abs(dx) === Math.abs(dz);
}

export function hasClearStraightPath(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  from: GridCoord,
  to: GridCoord,
  decoys: ReadonlyArray<MirageDecoy> = [],
): boolean {
  const dx = Math.sign(to.x - from.x);
  const dz = Math.sign(to.z - from.z);
  const steps = chebyshevDistance(from, to);

  for (let i = 1; i < steps; i++) {
    const mid: GridCoord = { x: from.x + dx * i, z: from.z + dz * i };
    const tile = getTile(board, mid);
    if (!tile || tile.hasPillar) return false;
    if (getUnitAt(units, mid)) return false;
    if (getDecoyAt(decoys, mid)) return false;
  }
  return true;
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

export function getDecoyAt(
  decoys: ReadonlyArray<MirageDecoy>,
  coord: GridCoord,
): MirageDecoy | null {
  return (
    decoys.find(
      (d) => d.remainingTurns > 0 && d.coord.x === coord.x && d.coord.z === coord.z,
    ) ?? null
  );
}

export function buildOccupiedCoordsSet(
  units: ReadonlyArray<UnitInstance>,
  excludeUnitId?: string,
  decoys: ReadonlyArray<MirageDecoy> = [],
): Set<string> {
  const occupied = new Set<string>();
  for (const unit of units) {
    if (!isUnitOnField(unit)) continue;
    if (excludeUnitId && unit.id === excludeUnitId) continue;
    occupied.add(coordKey(unit.position));
  }
  for (const decoy of decoys) {
    if (decoy.remainingTurns <= 0) continue;
    occupied.add(coordKey(decoy.coord));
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
