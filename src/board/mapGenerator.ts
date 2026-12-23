import * as THREE from 'three';
import type {
  ElevationLevel,
  GridCoord,
  SpecialZoneType,
  TeamId,
  TileData,
} from '../types/game';
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  ELEVATION_STEP_HEIGHT,
  TILE_SIZE,
} from './constants';

interface HalfMapTileBlueprint {
  elevation: ElevationLevel;
  hasPillar?: boolean;
  specialZone?: SpecialZoneType | null;
  warpPairId?: string;
}

const PLAYER_FLAG_BASE: GridCoord = { x: 1, z: 4 };
const AI_FLAG_BASE: GridCoord = { x: 14, z: 5 };
const CONDUIT_ALPHA_ID = 'conduit-alpha';

/**
 * Definisce le righe superiori z = 0..4 dell'arena 16x10.
 * Le righe z = 5..9 sono generate tramite simmetria rotazionale a 180°
 * rispetto al centro (7.5, 4.5) per garantire equità assoluta tra PLAYER e AI.
 */
function buildUpperHalfBlueprint(): HalfMapTileBlueprint[][] {
  const rows: HalfMapTileBlueprint[][] = Array.from({ length: 5 }, () =>
    Array.from({ length: BOARD_WIDTH }, () => ({ elevation: 0 as ElevationLevel })),
  );

  const set = (
    x: number,
    z: number,
    patch: Partial<HalfMapTileBlueprint>,
  ): void => {
    const row = rows[z];
    if (!row) return;
    const current = row[x];
    if (!current) return;
    row[x] = { ...current, ...patch };
  };

  // --- Corsia veloce Nord (z = 0..1) con Roller-Boost laterali e Conduit ---
  set(5, 0, { elevation: 0, specialZone: 'ROLLER_BOOST' });
  set(10, 0, { elevation: 0, specialZone: 'ROLLER_BOOST' });

  set(3, 1, { elevation: 1 });
  set(4, 1, { elevation: 1 });
  set(6, 1, { elevation: 1 });
  set(9, 1, { elevation: 1, specialZone: 'WARP_CONDUIT', warpPairId: CONDUIT_ALPHA_ID });
  set(11, 1, { elevation: 1 });
  set(12, 1, { elevation: 1 });

  // --- Terrazze alte laterali, nodo runico e pilastri di controllo (z = 2) ---
  set(1, 2, { elevation: 1 });
  set(2, 2, { elevation: 1 });
  set(3, 2, { elevation: 2, specialZone: 'ARCANE_NODE' });
  set(4, 2, { elevation: 1 });
  set(6, 2, { elevation: 1, hasPillar: true });
  set(7, 2, { elevation: 1 });
  set(8, 2, { elevation: 1 });
  set(9, 2, { elevation: 1 });
  set(10, 2, { elevation: 1 });
  set(12, 2, { elevation: 1 });
  set(13, 2, { elevation: 1 });

  // --- Strettoie mediane, griglie al plasma e rampe centrali (z = 3) ---
  set(2, 3, { elevation: 1 });
  set(3, 3, { elevation: 1, hasPillar: true });
  set(4, 3, { elevation: 1 });
  set(5, 3, { elevation: 1 });
  set(6, 3, { elevation: 1, specialZone: 'PLASMA_HAZARD' });
  set(7, 3, { elevation: 2 });
  set(8, 3, { elevation: 1, specialZone: 'PLASMA_HAZARD' });
  set(9, 3, { elevation: 1 });
  set(10, 3, { elevation: 1 });
  set(11, 3, { elevation: 1 });

  // --- Asse centrale conteso, Jump Pad e Piedistallo Bandiera PLAYER (z = 4) ---
  set(1, 4, { elevation: 1 });
  set(3, 4, { elevation: 1 });
  set(4, 4, { elevation: 1, specialZone: 'JUMP_PAD' });
  set(5, 4, { elevation: 1 });
  set(6, 4, { elevation: 2 });
  set(7, 4, { elevation: 3 });
  set(8, 4, { elevation: 2 });
  set(9, 4, { elevation: 2 });
  set(10, 4, { elevation: 1, hasPillar: true });
  set(11, 4, { elevation: 1 });
  set(12, 4, { elevation: 1 });
  set(13, 4, { elevation: 1 });

  return rows;
}

function isNearFlagBase(coord: GridCoord, base: GridCoord): boolean {
  return Math.max(Math.abs(coord.x - base.x), Math.abs(coord.z - base.z)) <= 1;
}

function resolveDeploymentTeam(
  coord: GridCoord,
  blueprint: HalfMapTileBlueprint,
): TeamId | null {
  if (blueprint.hasPillar || blueprint.specialZone) {
    return null;
  }
  if (coord.x <= 5 && !isNearFlagBase(coord, PLAYER_FLAG_BASE)) {
    return 'PLAYER';
  }
  if (coord.x >= 10 && !isNearFlagBase(coord, AI_FLAG_BASE)) {
    return 'AI';
  }
  return null;
}

function resolveFlagBaseTeam(coord: GridCoord): TeamId | null {
  if (coord.x === PLAYER_FLAG_BASE.x && coord.z === PLAYER_FLAG_BASE.z) {
    return 'PLAYER';
  }
  if (coord.x === AI_FLAG_BASE.x && coord.z === AI_FLAG_BASE.z) {
    return 'AI';
  }
  return null;
}

function resolveGoalTeam(coord: GridCoord): TeamId | null {
  if (coord.x === 0 || (coord.x === PLAYER_FLAG_BASE.x && coord.z === PLAYER_FLAG_BASE.z)) {
    return 'PLAYER';
  }
  if (coord.x === BOARD_WIDTH - 1 || (coord.x === AI_FLAG_BASE.x && coord.z === AI_FLAG_BASE.z)) {
    return 'AI';
  }
  return null;
}

/**
 * Genera la matrice canonica `board[z][x]` (10 righe × 16 colonne) dell'arena 3D multilivello.
 */
export function createArenaBoard(): TileData[][] {
  const upperHalf = buildUpperHalfBlueprint();
  const board: TileData[][] = [];

  for (let z = 0; z < BOARD_HEIGHT; z++) {
    const row: TileData[] = [];
    for (let x = 0; x < BOARD_WIDTH; x++) {
      const sourceCoord =
        z < 5
          ? { x, z }
          : { x: BOARD_WIDTH - 1 - x, z: BOARD_HEIGHT - 1 - z };

      const blueprint = upperHalf[sourceCoord.z]?.[sourceCoord.x] ?? {
        elevation: 0 as ElevationLevel,
      };
      const coord: GridCoord = { x, z };

      row.push({
        coord,
        elevation: blueprint.elevation,
        hasPillar: Boolean(blueprint.hasPillar),
        specialZone: blueprint.specialZone ?? null,
        ...(blueprint.warpPairId ? { warpPairId: blueprint.warpPairId } : {}),
        deploymentTeam: resolveDeploymentTeam(coord, blueprint),
        goalTeam: resolveGoalTeam(coord),
        flagBaseTeam: resolveFlagBaseTeam(coord),
      });
    }
    board.push(row);
  }

  return board;
}

export function isValidCoord(coord: GridCoord): boolean {
  return (
    Number.isInteger(coord.x) &&
    Number.isInteger(coord.z) &&
    coord.x >= 0 &&
    coord.x < BOARD_WIDTH &&
    coord.z >= 0 &&
    coord.z < BOARD_HEIGHT
  );
}

export function getTile(board: TileData[][], coord: GridCoord): TileData | null {
  if (!isValidCoord(coord)) {
    return null;
  }
  return board[coord.z]?.[coord.x] ?? null;
}

export function cloneBoard(board: TileData[][]): TileData[][] {
  return board.map((row) =>
    row.map((tile) => ({
      ...tile,
      coord: { ...tile.coord },
    })),
  );
}

export function getTileSurfaceY(elevation: ElevationLevel): number {
  return elevation * ELEVATION_STEP_HEIGHT;
}

export function gridToWorld(
  coord: GridCoord,
  elevation: ElevationLevel = 0,
  yOffset = 0,
): THREE.Vector3 {
  return new THREE.Vector3(
    (coord.x - BOARD_WIDTH / 2 + 0.5) * TILE_SIZE,
    getTileSurfaceY(elevation) + yOffset,
    (coord.z - BOARD_HEIGHT / 2 + 0.5) * TILE_SIZE,
  );
}

export function worldToGrid(point: THREE.Vector3): GridCoord | null {
  const gx = Math.floor(point.x / TILE_SIZE + BOARD_WIDTH / 2);
  const gz = Math.floor(point.z / TILE_SIZE + BOARD_HEIGHT / 2);
  const coord = { x: gx, z: gz };
  return isValidCoord(coord) ? coord : null;
}

export function getDeployableTiles(board: TileData[][], team: TeamId): TileData[] {
  const result: TileData[] = [];
  for (const row of board) {
    for (const tile of row) {
      if (tile.deploymentTeam === team && !tile.hasPillar) {
        result.push(tile);
      }
    }
  }
  return result;
}

export function getGoalTiles(board: TileData[][], team: TeamId): TileData[] {
  const result: TileData[] = [];
  for (const row of board) {
    for (const tile of row) {
      if (tile.goalTeam === team && !tile.hasPillar) {
        result.push(tile);
      }
    }
  }
  return result;
}

export function getFlagBaseTile(board: TileData[][], team: TeamId): TileData | null {
  for (const row of board) {
    for (const tile of row) {
      if (tile.flagBaseTeam === team) {
        return tile;
      }
    }
  }
  return null;
}
