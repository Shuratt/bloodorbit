import type {
  ArenaPresetId,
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
} from './constants';

export interface ArenaPresetMeta {
  id: ArenaPresetId;
  name: string;
  shortLabel: string;
  description: string;
}

export const ARENA_PRESET_ORDER: ReadonlyArray<ArenaPresetId> = [
  'CORE_SPIRE',
  'PLASMA_TRENCH',
  'TWIN_CONDUIT',
];

export const ARENA_PRESETS: Record<ArenaPresetId, ArenaPresetMeta> = {
  CORE_SPIRE: {
    id: 'CORE_SPIRE',
    name: 'Core Spire',
    shortLabel: 'CORE SPIRE',
    description:
      'Arena bilanciata con guglia centrale h=3, corsie laterali Roller-Boost, coppia Warp centrale e due griglie al Plasma.',
  },
  PLASMA_TRENCH: {
    id: 'PLASMA_TRENCH',
    name: 'Plasma Trench',
    shortLabel: 'PLASMA TRENCH',
    description:
      'Corridoi mediani saturi di Plasma Hazard ai lati di una stretta spina rialzata, aggirabili tramite passerelle esterne h=2 con Arcane Node e Roller-Boost.',
  },
  TWIN_CONDUIT: {
    id: 'TWIN_CONDUIT',
    name: 'Twin Conduit',
    shortLabel: 'TWIN CONDUIT',
    description:
      'Doppia coppia di Warp Conduit (alpha/beta) per imboscate trasversali, due torri laterali h=3, fossa plasma centrale e Jump Pad di scavalco.',
  },
};

export function getArenaPresetForRound(roundNumber: number): ArenaPresetId {
  const index = (Math.max(1, Math.floor(roundNumber)) - 1) % ARENA_PRESET_ORDER.length;
  return ARENA_PRESET_ORDER[index] ?? 'CORE_SPIRE';
}

interface HalfMapTileBlueprint {
  elevation: ElevationLevel;
  hasPillar?: boolean;
  specialZone?: SpecialZoneType | null;
  warpPairId?: string;
}

const PLAYER_FLAG_BASE: GridCoord = { x: 1, z: 4 };
const AI_FLAG_BASE: GridCoord = { x: 14, z: 5 };
const CONDUIT_ALPHA_ID = 'conduit-alpha';
const CONDUIT_BETA_ID = 'conduit-beta';

function createEmptyUpperHalf(): {
  rows: HalfMapTileBlueprint[][];
  set: (x: number, z: number, patch: Partial<HalfMapTileBlueprint>) => void;
} {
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

  return { rows, set };
}

/**
 * Definisce le righe superiori z = 0..4 del preset `CORE_SPIRE`.
 * Le righe z = 5..9 sono generate tramite simmetria rotazionale a 180°
 * rispetto al centro (7.5, 4.5) per garantire equità assoluta tra PLAYER e AI.
 */
function buildCoreSpireUpperHalf(): HalfMapTileBlueprint[][] {
  const { rows, set } = createEmptyUpperHalf();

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

/**
 * Definisce le righe superiori z = 0..4 del preset `PLASMA_TRENCH`:
 * corridoi centrali al plasma affiancati da passerelle alte esterne h=2,
 * rampe laterali con Roller-Boost, Arcane Node sopraelevato e Jump Pad d'assalto.
 */
function buildPlasmaTrenchUpperHalf(): HalfMapTileBlueprint[][] {
  const { rows, set } = createEmptyUpperHalf();

  // --- Passerella alta esterna (z = 0) ---
  set(3, 0, { elevation: 1 });
  set(4, 0, { elevation: 1 });
  for (let x = 5; x <= 10; x++) {
    set(x, 0, {
      elevation: 2,
      ...(x === 7 ? { specialZone: 'ARCANE_NODE' as SpecialZoneType } : {}),
    });
  }
  set(11, 0, { elevation: 1 });
  set(12, 0, { elevation: 1 });

  // --- Corsia di raccordo con Roller-Boost simmetrici (z = 1) ---
  for (let x = 3; x <= 12; x++) {
    set(x, 1, {
      elevation: 1,
      ...(x === 5 || x === 10 ? { specialZone: 'ROLLER_BOOST' as SpecialZoneType } : {}),
    });
  }

  // --- Parapetti di copertura e varchi verso la trincea (z = 2) ---
  set(1, 2, { elevation: 1 });
  set(2, 2, { elevation: 1 });
  set(3, 2, { elevation: 1 });
  set(4, 2, { elevation: 1, hasPillar: true });
  set(11, 2, { elevation: 1, hasPillar: true });
  set(12, 2, { elevation: 1 });
  set(13, 2, { elevation: 1 });
  set(14, 2, { elevation: 1 });

  // --- Trincea centrale al Plasma con ponte sicuro su x = 7 (z = 3) ---
  set(2, 3, { elevation: 1 });
  set(5, 3, { elevation: 0, specialZone: 'PLASMA_HAZARD' });
  set(6, 3, { elevation: 0, specialZone: 'PLASMA_HAZARD' });
  set(7, 3, { elevation: 1 });
  set(8, 3, { elevation: 0, specialZone: 'PLASMA_HAZARD' });
  set(9, 3, { elevation: 0, specialZone: 'PLASMA_HAZARD' });
  set(12, 3, { elevation: 1 });

  // --- Asse centrale: Jump Pad, trincea Plasma e spina rialzata h=2 (z = 4) ---
  set(1, 4, { elevation: 1 });
  set(2, 4, { elevation: 1 });
  set(3, 4, { elevation: 1, specialZone: 'JUMP_PAD' });
  set(5, 4, { elevation: 0, specialZone: 'PLASMA_HAZARD' });
  set(6, 4, { elevation: 1 });
  set(7, 4, { elevation: 2 });
  set(8, 4, { elevation: 1 });
  set(9, 4, { elevation: 0, specialZone: 'PLASMA_HAZARD' });
  set(12, 4, { elevation: 1 });

  return rows;
}

/**
 * Definisce le righe superiori z = 0..4 del preset `TWIN_CONDUIT`:
 * doppia coppia di Warp Conduit (`conduit-alpha` e `conduit-beta`),
 * torri laterali scalabili h=3, Arcane Node centrale e fossa Plasma con Jump Pad.
 */
function buildTwinConduitUpperHalf(): HalfMapTileBlueprint[][] {
  const { rows, set } = createEmptyUpperHalf();

  // --- Torre laterale Nord h=3 con rampe graduali (z = 0) ---
  set(5, 0, { elevation: 1 });
  set(6, 0, { elevation: 2 });
  set(7, 0, { elevation: 3 });
  set(8, 0, { elevation: 2 });
  set(9, 0, { elevation: 1 });

  // --- Anello alto, Roller-Boost e portale Alpha (z = 1) ---
  set(2, 1, { elevation: 1 });
  set(3, 1, { elevation: 1, specialZone: 'ROLLER_BOOST' });
  set(4, 1, { elevation: 1, specialZone: 'WARP_CONDUIT', warpPairId: CONDUIT_ALPHA_ID });
  set(5, 1, { elevation: 1 });
  set(6, 1, { elevation: 1 });
  set(7, 1, { elevation: 2 });
  set(8, 1, { elevation: 1 });
  set(9, 1, { elevation: 1 });
  set(11, 1, { elevation: 1, specialZone: 'ROLLER_BOOST' });
  set(12, 1, { elevation: 1 });

  // --- Pilastri mediani e portale Beta trasversale (z = 2) ---
  set(1, 2, { elevation: 1 });
  set(2, 2, { elevation: 1 });
  set(3, 2, { elevation: 1 });
  set(4, 2, { elevation: 1 });
  set(6, 2, { elevation: 1, hasPillar: true });
  set(7, 2, { elevation: 1 });
  set(8, 2, { elevation: 1 });
  set(9, 2, { elevation: 1, hasPillar: true });
  set(10, 2, { elevation: 1, specialZone: 'WARP_CONDUIT', warpPairId: CONDUIT_BETA_ID });
  set(11, 2, { elevation: 1 });
  set(12, 2, { elevation: 1 });
  set(13, 2, { elevation: 1 });

  // --- Accessi laterali e Arcane Node conteso (z = 3) ---
  set(2, 3, { elevation: 1 });
  set(4, 3, { elevation: 1 });
  set(7, 3, { elevation: 1, specialZone: 'ARCANE_NODE' });
  set(11, 3, { elevation: 1 });
  set(13, 3, { elevation: 1 });

  // --- Fossa plasma centrale con Jump Pad di attraversamento (z = 4) ---
  set(1, 4, { elevation: 1 });
  set(2, 4, { elevation: 1 });
  set(3, 4, { elevation: 1 });
  set(5, 4, { elevation: 1 });
  set(6, 4, { elevation: 1, specialZone: 'JUMP_PAD' });
  set(7, 4, { elevation: 0, specialZone: 'PLASMA_HAZARD' });
  set(8, 4, { elevation: 0, specialZone: 'PLASMA_HAZARD' });
  set(9, 4, { elevation: 1 });
  set(10, 4, { elevation: 1 });
  set(12, 4, { elevation: 1 });

  return rows;
}

function buildUpperHalfBlueprint(presetId: ArenaPresetId): HalfMapTileBlueprint[][] {
  switch (presetId) {
    case 'PLASMA_TRENCH':
      return buildPlasmaTrenchUpperHalf();
    case 'TWIN_CONDUIT':
      return buildTwinConduitUpperHalf();
    case 'CORE_SPIRE':
    default:
      return buildCoreSpireUpperHalf();
  }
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
 * Genera la matrice canonica `board[z][x]` (10 righe × 16 colonne) dell'arena 3D multilivello
 * per il preset specificato (default `'CORE_SPIRE'`).
 */
export function createArenaBoard(presetId: ArenaPresetId = 'CORE_SPIRE'): TileData[][] {
  const upperHalf = buildUpperHalfBlueprint(presetId);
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
