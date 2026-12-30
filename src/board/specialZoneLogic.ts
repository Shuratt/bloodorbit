import type { GridCoord, SpecialZoneType, TileData } from '../types/game';
import { ARENA_COLORS, BOARD_HEIGHT, BOARD_WIDTH } from './constants';
import { getTile } from './mapGenerator';

export interface SpecialZoneSpec {
  type: SpecialZoneType;
  label: string;
  shortTag: string;
  description: string;
  colorHex: number;
  movBonus?: number;
  maxTriggersPerTurn?: number;
  jumpRange?: number;
  maxJumpElevationDelta?: number;
  directDamage?: number;
  healHp?: number;
  cooldownReduction?: number;
}

export const SPECIAL_ZONE_SPECS: Record<SpecialZoneType, SpecialZoneSpec> = {
  ROLLER_BOOST: {
    type: 'ROLLER_BOOST',
    label: 'Roller-Boost Pad',
    shortTag: '+2 MOV',
    description: 'Pedana direzionale neon: conferisce +2 MOV alla prima attivazione sul pad nel turno.',
    colorHex: ARENA_COLORS.playerNeon,
    movBonus: 2,
    maxTriggersPerTurn: 1,
  },
  WARP_CONDUIT: {
    type: 'WARP_CONDUIT',
    label: 'Warp Conduit',
    shortTag: 'WARP',
    description: 'Coppia di portali collegati: teletrasporto istantaneo sulla casella gemella.',
    colorHex: ARENA_COLORS.arcaneViolet,
  },
  JUMP_PAD: {
    type: 'JUMP_PAD',
    label: 'Jump Pad Gravitazionale',
    shortTag: 'BALZO 3',
    description: 'Catapulta gravitazionale: balzo fino a 3 caselle ignorando ostacoli bassi e dislivelli fino a +2.',
    colorHex: ARENA_COLORS.emeraldNeon,
    jumpRange: 3,
    maxJumpElevationDelta: 2,
  },
  PLASMA_HAZARD: {
    type: 'PLASMA_HAZARD',
    label: 'Plasma Hazard',
    shortTag: '-3 HP',
    description: 'Griglia instabile al plasma: infligge 3 danni diretti a chi vi entra o vi viene spinto.',
    colorHex: ARENA_COLORS.plasmaOrange,
    directDamage: 3,
  },
  ARCANE_NODE: {
    type: 'ARCANE_NODE',
    label: 'Arcane Nano-Node',
    shortTag: '+2 HP / -1 CD',
    description: 'Nodo runico rigenerativo: cura +2 HP e riduce di 1 turno i cooldown a fine turno.',
    colorHex: 0x38f9d7,
    healHp: 2,
    cooldownReduction: 1,
  },
};

export function coordKey(coord: GridCoord): string {
  return `${coord.x},${coord.z}`;
}

export function parseCoordKey(key: string): GridCoord {
  const [rawX, rawZ] = key.split(',');
  return {
    x: Number(rawX),
    z: Number(rawZ),
  };
}

/** Restituisce la casella gemella collegata a un `WARP_CONDUIT`. */
export function findWarpTwin(board: TileData[][], coord: GridCoord): TileData | null {
  const source = getTile(board, coord);
  if (!source || source.specialZone !== 'WARP_CONDUIT' || !source.warpPairId) {
    return null;
  }

  for (const row of board) {
    for (const candidate of row) {
      if (
        candidate.specialZone === 'WARP_CONDUIT' &&
        candidate.warpPairId === source.warpPairId &&
        (candidate.coord.x !== coord.x || candidate.coord.z !== coord.z)
      ) {
        return candidate;
      }
    }
  }
  return null;
}

/**
 * Verifica se il segmento 2D tra `from` e `to` interseca un pilastro intermedio
 * (che blocca anche una traiettoria di salto alta).
 */
function hasIntermediatePillarOnArc(
  board: TileData[][],
  from: GridCoord,
  to: GridCoord,
): boolean {
  const steps = Math.max(Math.abs(to.x - from.x), Math.abs(to.z - from.z)) * 3;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const sampleX = Math.floor(from.x + 0.5 + (to.x - from.x) * t);
    const sampleZ = Math.floor(from.z + 0.5 + (to.z - from.z) * t);
    if (
      (sampleX === from.x && sampleZ === from.z) ||
      (sampleX === to.x && sampleZ === to.z)
    ) {
      continue;
    }
    const tile = getTile(board, { x: sampleX, z: sampleZ });
    if (tile?.hasPillar) {
      return true;
    }
  }
  return false;
}

/**
 * Calcola le caselle di atterraggio valide da un `JUMP_PAD`:
 * raggio fino a 3 caselle, ignorando ostacoli bassi e unità lungo l'arco,
 * con salita massima `+2` (qualsiasi discesa ammessa).
 */
export function getJumpPadTargets(
  board: TileData[][],
  padCoord: GridCoord,
  occupiedCoords?: ReadonlySet<string>,
): GridCoord[] {
  const padTile = getTile(board, padCoord);
  if (!padTile || padTile.specialZone !== 'JUMP_PAD' || padTile.hasPillar) {
    return [];
  }

  const maxRange = SPECIAL_ZONE_SPECS.JUMP_PAD.jumpRange ?? 3;
  const maxClimb = SPECIAL_ZONE_SPECS.JUMP_PAD.maxJumpElevationDelta ?? 2;
  const maxEuclideanSq = maxRange * maxRange + 1.05; // include (dx=3, dz=1)
  const targets: GridCoord[] = [];

  for (let dz = -maxRange; dz <= maxRange; dz++) {
    for (let dx = -maxRange; dx <= maxRange; dx++) {
      if (dx === 0 && dz === 0) continue;
      if (dx * dx + dz * dz > maxEuclideanSq) continue;

      const nx = padCoord.x + dx;
      const nz = padCoord.z + dz;
      if (nx < 0 || nx >= BOARD_WIDTH || nz < 0 || nz >= BOARD_HEIGHT) continue;

      const targetCoord: GridCoord = { x: nx, z: nz };
      const targetTile = getTile(board, targetCoord);
      if (!targetTile || targetTile.hasPillar) continue;
      if (targetTile.elevation - padTile.elevation > maxClimb) continue;
      if (occupiedCoords?.has(coordKey(targetCoord))) continue;
      if (hasIntermediatePillarOnArc(board, padCoord, targetCoord)) continue;

      targets.push(targetCoord);
    }
  }

  return targets;
}
