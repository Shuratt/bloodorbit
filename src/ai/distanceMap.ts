import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  coordKey,
  evaluateVerticalStep,
  findWarpTwin,
  getGoalTiles,
  getJumpPadTargets,
  getTile,
} from '../board';
import { chebyshevDistance, getEffectivePlasmaDamage } from '../rules';
import type { GridCoord, MatchState, TileData } from '../types/game';

export interface ReverseDistanceMapOptions {
  /** Eventuale casella trattata virtualmente come invalicabile (es. test barriera Tectonic). */
  blockedCoord?: GridCoord;
  /** Se true, aggiorna la penalità di attraversamento Plasma per Arena Overdrive (+1 danno). */
  isOverdrive?: boolean;
}

export interface GoalDistanceMaps {
  boardSignature: string;
  distToAiGoal: Map<string, number>;
  distToPlayerGoal: Map<string, number>;
}

function isValidDiagonalStep(
  board: TileData[][],
  fromTile: TileData,
  dx: number,
  dz: number,
  blockedKey: string | null,
): boolean {
  if (dx === 0 || dz === 0) return true;
  const flankA = getTile(board, { x: fromTile.coord.x + dx, z: fromTile.coord.z });
  const flankB = getTile(board, { x: fromTile.coord.x, z: fromTile.coord.z + dz });
  if (!flankA || !flankB) return false;
  const aBlocked =
    flankA.hasPillar ||
    (blockedKey !== null && coordKey(flankA.coord) === blockedKey) ||
    flankA.elevation - fromTile.elevation > 1;
  const bBlocked =
    flankB.hasPillar ||
    (blockedKey !== null && coordKey(flankB.coord) === blockedKey) ||
    flankB.elevation - fromTile.elevation > 1;
  return !(aBlocked && bBlocked);
}

/**
 * Calcola un hash deterministico della geometria della board rilevante per il Dijkstra inverso
 * (quote, pilastri/barriere, zone speciali, warpPairId, goalTeam e stato Overdrive).
 */
export function computeBoardGeometrySignature(
  board: TileData[][],
  isOverdrive = false,
): string {
  let hash = 2166136261 >>> 0;
  const mix = (value: number): void => {
    hash ^= value & 0xff;
    hash = Math.imul(hash, 16777619) >>> 0;
  };

  mix(isOverdrive ? 1 : 0);
  for (let z = 0; z < board.length; z++) {
    const row = board[z];
    if (!row) continue;
    for (let x = 0; x < row.length; x++) {
      const tile = row[x];
      if (!tile) continue;
      mix(tile.elevation + 1);
      mix(tile.hasPillar ? 7 : 3);
      const zone = tile.specialZone;
      mix(
        zone === 'ROLLER_BOOST'
          ? 11
          : zone === 'WARP_CONDUIT'
            ? 13
            : zone === 'JUMP_PAD'
              ? 17
              : zone === 'PLASMA_HAZARD'
                ? 19
                : zone === 'ARCANE_NODE'
                  ? 23
                  : 1,
      );
      if (tile.warpPairId) {
        for (let i = 0; i < tile.warpPairId.length; i++) {
          mix(tile.warpPairId.charCodeAt(i));
        }
      }
      mix(tile.goalTeam === 'PLAYER' ? 29 : tile.goalTeam === 'AI' ? 31 : 2);
    }
  }
  return hash.toString(16);
}

/**
 * Calcola in un'unica passata la distanza 3D minima da ogni casella della mappa
 * verso un insieme di destinazioni obiettivo, tenendo conto di quote (+1 max climb),
 * pilastri, Warp Conduit, Jump Pad e penalità di caduta/plasma.
 */
export function computeReverseDistanceMap(
  board: TileData[][],
  goalCoords: ReadonlyArray<GridCoord>,
  options: ReverseDistanceMapOptions = {},
): Map<string, number> {
  const distMap = new Map<string, number>();
  if (goalCoords.length === 0) return distMap;

  const blockedKey = options.blockedCoord ? coordKey(options.blockedCoord) : null;
  const plasmaHazardCost = 5 + getEffectivePlasmaDamage(options.isOverdrive); // 8 base, 9 in Overdrive
  const isBlocked = (tile: TileData): boolean =>
    tile.hasPillar || (blockedKey !== null && coordKey(tile.coord) === blockedKey);

  const warpTwins = new Map<string, TileData>();
  const jumpIncoming = new Map<string, GridCoord[]>();

  for (const row of board) {
    for (const tile of row) {
      if (isBlocked(tile)) continue;
      if (tile.specialZone === 'WARP_CONDUIT') {
        const twin = findWarpTwin(board, tile.coord);
        if (twin && !isBlocked(twin)) {
          warpTwins.set(coordKey(tile.coord), twin);
        }
      } else if (tile.specialZone === 'JUMP_PAD') {
        const targets = getJumpPadTargets(board, tile.coord);
        for (const t of targets) {
          const tk = coordKey(t);
          if (blockedKey !== null && tk === blockedKey) continue;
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
    if (!tile || isBlocked(tile)) continue;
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
    if (!currTile || isBlocked(currTile)) continue;

    // 1. Passi inversi da caselle adiacenti -> currTile
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dz === 0) continue;
        const px = curr.coord.x + dx;
        const pz = curr.coord.z + dz;
        if (px < 0 || px >= BOARD_WIDTH || pz < 0 || pz >= BOARD_HEIGHT) continue;
        const prevTile = getTile(board, { x: px, z: pz });
        if (!prevTile || isBlocked(prevTile)) continue;

        if (!isValidDiagonalStep(board, prevTile, -dx, -dz, blockedKey)) continue;

        const step = evaluateVerticalStep(prevTile, currTile, { allowDrops: true });
        if (!step.allowed) continue;

        const hazardCost =
          (step.triggersFallRisk ? 8 : 0) +
          (currTile.specialZone === 'PLASMA_HAZARD' ? plasmaHazardCost : 0);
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
      const landPenalty = currTile.specialZone === 'PLASMA_HAZARD' ? plasmaHazardCost : 0;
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

export function getMapDistance(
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

/**
 * Cache di turno/round per le mappe Dijkstra inverse (`distToAiGoal`, `distToPlayerGoal`)
 * e le mappe dinamiche verso bandiera/portatore.
 * Si invalida automaticamente solo quando cambia round, preset arena, stato Overdrive
 * o geometria della board (es. `Tectonic Holo-Block`).
 */
export class DistanceMapCache {
  private roundNumber = -1;
  private arenaPreset = '';
  private boardSignature = '';
  private distToAiGoal: Map<string, number> = new Map();
  private distToPlayerGoal: Map<string, number> = new Map();

  private dynamicMaps = new Map<string, Map<string, number>>();

  public invalidate(): void {
    this.roundNumber = -1;
    this.arenaPreset = '';
    this.boardSignature = '';
    this.distToAiGoal = new Map();
    this.distToPlayerGoal = new Map();
    this.dynamicMaps.clear();
  }

  public getGoalMaps(state: Readonly<MatchState>): GoalDistanceMaps {
    const signature = computeBoardGeometrySignature(state.board, state.isOverdriveActive);
    const cacheValid =
      this.roundNumber === state.roundNumber &&
      this.arenaPreset === state.arenaPreset &&
      this.boardSignature === signature;

    if (!cacheValid) {
      const aiGoalCoords = getGoalTiles(state.board, 'AI')
        .filter((t) => !t.hasPillar)
        .map((t) => t.coord);
      const playerGoalCoords = getGoalTiles(state.board, 'PLAYER')
        .filter((t) => !t.hasPillar)
        .map((t) => t.coord);

      this.roundNumber = state.roundNumber;
      this.arenaPreset = state.arenaPreset;
      this.boardSignature = signature;
      this.distToAiGoal = computeReverseDistanceMap(state.board, aiGoalCoords, {
        isOverdrive: state.isOverdriveActive,
      });
      this.distToPlayerGoal = computeReverseDistanceMap(state.board, playerGoalCoords, {
        isOverdrive: state.isOverdriveActive,
      });
      // Ogni cambio di geometria invalida anche le mappe dinamiche
      this.dynamicMaps.clear();
    }

    return {
      boardSignature: this.boardSignature,
      distToAiGoal: this.distToAiGoal,
      distToPlayerGoal: this.distToPlayerGoal,
    };
  }

  public getDynamicTargetMap(
    state: Readonly<MatchState>,
    slotKey: string,
    targetCoord: GridCoord | null,
  ): Map<string, number> {
    if (!targetCoord) {
      return new Map<string, number>();
    }
    // Assicura che la firma board sia allineata e che eventuali cambi geometria puliscano dynamicMaps
    this.getGoalMaps(state);
    const cacheKey = `${slotKey}:${coordKey(targetCoord)}`;
    const cached = this.dynamicMaps.get(cacheKey);
    if (cached) {
      return cached;
    }
    const computed = computeReverseDistanceMap(state.board, [targetCoord], {
      isOverdrive: state.isOverdriveActive,
    });
    this.dynamicMaps.set(cacheKey, computed);
    return computed;
  }
}
