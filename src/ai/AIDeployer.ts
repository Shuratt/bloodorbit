import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  coordKey,
  getDeployableTiles,
  getFlagBaseTile,
  getTile,
  hasLineOfSight,
} from '../board';
import { chebyshevDistance } from '../rules';
import type { GridCoord, SportRole, TeamId, TileData, UnitInstance } from '../types/game';

export interface ArenaDeploymentAnalysis {
  team: TeamId;
  ownFlagBase: GridCoord;
  enemyFlagBase: GridCoord;
  deployableTiles: TileData[];
  rollerBoostTiles: TileData[];
  jumpPadTiles: TileData[];
  warpTiles: TileData[];
  arcaneNodeTiles: TileData[];
  plasmaTiles: TileData[];
  pillarTiles: TileData[];
  highGroundTiles: TileData[];
  losSampleTargets: GridCoord[];
  losScoreByKey: Map<string, number>;
  chokepointScoreByKey: Map<string, number>;
}

const DEPLOY_PRIORITY_ORDER: Record<SportRole, number> = {
  WARDEN: 0,
  ENFORCER: 1,
  STRIKER: 2,
  BLITZER: 3,
  SUPPORT: 4,
  QUARTERBACK: 5,
};

function minDistanceToTiles(coord: GridCoord, targets: ReadonlyArray<TileData>): number {
  if (targets.length === 0) return Infinity;
  let best = Infinity;
  for (const t of targets) {
    const d = chebyshevDistance(coord, t.coord);
    if (d < best) best = d;
  }
  return best;
}

function countAdjacentObstaclesOrDrops(board: TileData[][], tile: TileData): number {
  let score = 0;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dz === 0) continue;
      const neighbor = getTile(board, {
        x: tile.coord.x + dx,
        z: tile.coord.z + dz,
      });
      if (!neighbor) continue;
      if (neighbor.hasPillar) score += 2.2;
      else if (neighbor.specialZone === 'PLASMA_HAZARD') score += 1.6;
      else if (Math.abs(neighbor.elevation - tile.elevation) >= 2) score += 1.2;
    }
  }
  return score;
}

/**
 * Analizza geometricamente l'arena 16×10 prima del round per identificare:
 * - Piedistalli Bandiera e assi di copertura
 * - Corsie veloci (`ROLLER_BOOST`, `JUMP_PAD`, `WARP_CONDUIT`)
 * - Colli di bottiglia centrali (adiacenza a pilastri, plasma e dislivelli)
 * - Rialzi tattici (`elevation >= 2`, `ARCANE_NODE`) e copertura Linea di Vista (LoS)
 */
export function analyzeArenaMap(
  board: TileData[][],
  team: TeamId = 'AI',
): ArenaDeploymentAnalysis {
  const ownFlagBase =
    getFlagBaseTile(board, team)?.coord ??
    (team === 'AI' ? { x: 14, z: 5 } : { x: 1, z: 4 });
  const enemyFlagBase =
    getFlagBaseTile(board, team === 'AI' ? 'PLAYER' : 'AI')?.coord ??
    (team === 'AI' ? { x: 1, z: 4 } : { x: 14, z: 5 });

  const deployableTiles = getDeployableTiles(board, team);
  const rollerBoostTiles: TileData[] = [];
  const jumpPadTiles: TileData[] = [];
  const warpTiles: TileData[] = [];
  const arcaneNodeTiles: TileData[] = [];
  const plasmaTiles: TileData[] = [];
  const pillarTiles: TileData[] = [];
  const highGroundTiles: TileData[] = [];

  for (const row of board) {
    for (const tile of row) {
      if (tile.hasPillar) {
        pillarTiles.push(tile);
        continue;
      }
      if (tile.elevation >= 2) {
        highGroundTiles.push(tile);
      }
      switch (tile.specialZone) {
        case 'ROLLER_BOOST':
          rollerBoostTiles.push(tile);
          break;
        case 'JUMP_PAD':
          jumpPadTiles.push(tile);
          break;
        case 'WARP_CONDUIT':
          warpTiles.push(tile);
          break;
        case 'ARCANE_NODE':
          arcaneNodeTiles.push(tile);
          break;
        case 'PLASMA_HAZARD':
          plasmaTiles.push(tile);
          break;
      }
    }
  }

  // Campione rappresentativo della fascia centrale dell'arena per valutare la Linea di Vista
  const losSampleTargets: GridCoord[] = [];
  for (let x = 5; x <= 11; x += 2) {
    for (let z = 1; z <= 8; z += 2) {
      const sample = getTile(board, { x, z });
      if (sample && !sample.hasPillar) {
        losSampleTargets.push({ x, z });
      }
    }
  }

  const losScoreByKey = new Map<string, number>();
  const chokepointScoreByKey = new Map<string, number>();

  for (const tile of deployableTiles) {
    const key = coordKey(tile.coord);
    let visibleCount = 0;
    for (const target of losSampleTargets) {
      if (hasLineOfSight(board, tile.coord, target)) {
        visibleCount += 1;
      }
    }
    const losRatio =
      losSampleTargets.length > 0 ? visibleCount / losSampleTargets.length : 0;
    losScoreByKey.set(key, losRatio);
    chokepointScoreByKey.set(key, countAdjacentObstaclesOrDrops(board, tile));
  }

  return {
    team,
    ownFlagBase,
    enemyFlagBase,
    deployableTiles,
    rollerBoostTiles,
    jumpPadTiles,
    warpTiles,
    arcaneNodeTiles,
    plasmaTiles,
    pillarTiles,
    highGroundTiles,
    losSampleTargets,
    losScoreByKey,
    chokepointScoreByKey,
  };
}

/**
 * Calcola uno schieramento tattico contestuale per le unità IA nella propria metà campo:
 * - `WARDEN`: ancorato davanti al Piedistallo Base e alle strettoie difensive
 * - `ENFORCER`: a presidio dei colli di bottiglia centrali e linee adiacenti a pilastri/plasma
 * - `STRIKER`: allineato sulle corsie con `ROLLER_BOOST` o `JUMP_PAD` (diversificando le corsie)
 * - `BLITZER`: in posizione avanzata/elevata pronta all'intercetto aereo
 * - `SUPPORT` / `QUARTERBACK`: vicino a rialzi (`elevation >= 1..2`, `ARCANE_NODE`) con alta LoS
 */
export function computeAIDeployment(
  board: TileData[][],
  aiUnits: ReadonlyArray<UnitInstance>,
): Map<string, GridCoord> {
  const analysis = analyzeArenaMap(board, 'AI');
  const assigned = new Map<string, GridCoord>();
  const usedKeys = new Set<string>();
  const placedRunners: GridCoord[] = [];
  const placedAll: Array<{ role: SportRole; coord: GridCoord }> = [];

  const ownSideBoosters = analysis.rollerBoostTiles.filter(
    (t) => t.coord.x >= Math.floor(BOARD_WIDTH / 2),
  );
  const ownSideJumps = analysis.jumpPadTiles.filter(
    (t) => t.coord.x >= Math.floor(BOARD_WIDTH / 2),
  );
  const ownSideWarps = analysis.warpTiles.filter(
    (t) => t.coord.x >= Math.floor(BOARD_WIDTH / 2),
  );
  const ownSideHighGround = analysis.highGroundTiles.filter(
    (t) => t.coord.x >= Math.floor(BOARD_WIDTH / 2),
  );
  const ownSideArcane = analysis.arcaneNodeTiles.filter(
    (t) => t.coord.x >= Math.floor(BOARD_WIDTH / 2),
  );

  const orderedUnits = [...aiUnits].sort(
    (a, b) => DEPLOY_PRIORITY_ORDER[a.role] - DEPLOY_PRIORITY_ORDER[b.role],
  );

  const scoreTileForUnit = (tile: TileData, unit: UnitInstance): number => {
    const key = coordKey(tile.coord);
    const distToOwnFlag = chebyshevDistance(tile.coord, analysis.ownFlagBase);
    const forwardProgress = BOARD_WIDTH - 1 - tile.coord.x; // maggiore vicino a x=10
    const losRatio = analysis.losScoreByKey.get(key) ?? 0;
    const chokeScore = analysis.chokepointScoreByKey.get(key) ?? 0;
    const isBetweenCenterAndFlag =
      tile.coord.x <= analysis.ownFlagBase.x &&
      Math.abs(tile.coord.z - analysis.ownFlagBase.z) <= 3;

    const distBoost = minDistanceToTiles(tile.coord, ownSideBoosters);
    const distJump = minDistanceToTiles(tile.coord, ownSideJumps);
    const distWarp = minDistanceToTiles(tile.coord, ownSideWarps);
    const distHigh = minDistanceToTiles(tile.coord, ownSideHighGround);
    const distArcane = minDistanceToTiles(tile.coord, ownSideArcane);
    const distPlasma = minDistanceToTiles(tile.coord, analysis.plasmaTiles);

    // Penalità leggera se si ammassano unità troppo vicine sulle retrovie senza motivo
    const crowdingPenalty = placedAll.reduce((acc, p) => {
      const d = chebyshevDistance(tile.coord, p.coord);
      return d === 1 ? acc + 1.2 : acc;
    }, 0);

    switch (unit.role) {
      case 'WARDEN': {
        // Sentinella davanti al Piedistallo Base (distanza ideale 2..3 sul fronte sinistro/centrale)
        let score = 20 - Math.abs(distToOwnFlag - 2.4) * 5.5;
        if (isBetweenCenterAndFlag) score += 7;
        score += chokeScore * 1.4;
        score += tile.elevation * 2.5;
        score += losRatio * 2;
        if (tile.coord.x > analysis.ownFlagBase.x) score -= 8;
        return score - crowdingPenalty * 0.5;
      }

      case 'ENFORCER': {
        // Prima linea ai colli di bottiglia centrali (x ~ 10..11, z centrale 2..7)
        const centerLaneBias = Math.max(0, 4 - Math.abs(tile.coord.z - 4.5));
        let score = forwardProgress * 2.6 + chokeScore * 2.8 + centerLaneBias * 1.8;
        score += tile.elevation * 2.8;
        if (distPlasma <= 2) score += 3.5; // pronto a spingere i nemici nel plasma
        if (distToOwnFlag <= 4) score += 2.5;
        return score - crowdingPenalty;
      }

      case 'STRIKER': {
        // Runner sulle corsie con ROLLER_BOOST o JUMP_PAD, evitando di sovrapporre 2 runner sulla stessa corsia
        const minRunnerLaneDist = Math.min(distBoost, distJump);
        let score = forwardProgress * 2.2;
        if (Number.isFinite(minRunnerLaneDist)) {
          score += Math.max(0, 8 - minRunnerLaneDist * 3.2) * 2.4;
        }
        // Bonus extra se allineato in riga con un Roller-Boost o adiacente a Jump Pad
        if (ownSideBoosters.some((b) => Math.abs(b.coord.z - tile.coord.z) <= 1)) {
          score += 5;
        }
        if (ownSideJumps.some((j) => chebyshevDistance(j.coord, tile.coord) <= 2)) {
          score += 5;
        }
        if (distWarp <= 2) score += 3.5;
        score += tile.elevation * 1.2;

        // Se un altro Striker è già stato piazzato, spinge il secondo sulla corsia opposta
        for (const otherRunner of placedRunners) {
          const zSeparation = Math.abs(tile.coord.z - otherRunner.z);
          score += Math.min(5, zSeparation) * 1.8;
          if (chebyshevDistance(tile.coord, otherRunner) <= 2) {
            score -= 10;
          }
        }
        return score - crowdingPenalty * 0.4;
      }

      case 'BLITZER': {
        // Intercettore avanzato su rialzi vicini al centro / Jump Pad / Warp
        let score = forwardProgress * 2.4 + tile.elevation * 3.8 + losRatio * 4;
        if (distJump <= 2) score += 5;
        if (distWarp <= 2) score += 4;
        if (distHigh <= 1) score += 3;
        score += Math.max(0, 3.5 - Math.abs(tile.coord.z - 4.5));
        return score - crowdingPenalty * 0.6;
      }

      case 'SUPPORT': {
        // Technomancer vicino a rialzi / Arcane Node con ampia Linea di Vista e vicinanza agli alleati
        let score = tile.elevation * 4.2 + losRatio * 14;
        if (Number.isFinite(distHigh)) score += Math.max(0, 4 - distHigh) * 2.6;
        if (Number.isFinite(distArcane)) score += Math.max(0, 4 - distArcane) * 2.5;
        if (tile.coord.x >= 11 && tile.coord.x <= 13) score += 3.5;
        // Vicino a un eventuale allele/QB per sinergia Data-Link
        const allySupportCount = placedAll.filter(
          (p) => chebyshevDistance(tile.coord, p.coord) <= 3,
        ).length;
        score += Math.min(2, allySupportCount) * 2.5;
        return score;
      }

      case 'QUARTERBACK': {
        // Thrower vicino a rialzi con ottima LoS, a metà strada tra retrovia e corsie runner
        let score = tile.elevation * 3.5 + losRatio * 15;
        if (Number.isFinite(distHigh)) score += Math.max(0, 4 - distHigh) * 2.2;
        if (tile.coord.x >= 11 && tile.coord.x <= 13) score += 4;
        if (distToOwnFlag >= 2 && distToOwnFlag <= 4) score += 3;
        // Premia linea di vista e vicinanza ai Runner/Support già schierati (per passaggi/swap)
        for (const p of placedAll) {
          const d = chebyshevDistance(tile.coord, p.coord);
          if ((p.role === 'STRIKER' || p.role === 'SUPPORT') && d >= 2 && d <= 5) {
            score += 3;
          }
        }
        return score - crowdingPenalty * 0.5;
      }
    }
  };

  for (const unit of orderedUnits) {
    const available = analysis.deployableTiles.filter(
      (t) => !usedKeys.has(coordKey(t.coord)),
    );
    if (available.length === 0) break;

    available.sort((a, b) => scoreTileForUnit(b, unit) - scoreTileForUnit(a, unit));
    const chosen = available[0]!;
    assigned.set(unit.id, { ...chosen.coord });
    usedKeys.add(coordKey(chosen.coord));
    placedAll.push({ role: unit.role, coord: { ...chosen.coord } });
    if (unit.role === 'STRIKER') {
      placedRunners.push({ ...chosen.coord });
    }
  }

  // Fallback difensivo se qualche unità non è ancora mappata
  const remainingCenterBias = (t: TileData) =>
    BOARD_HEIGHT - Math.abs(t.coord.z - 4.5);
  for (const unit of aiUnits) {
    if (assigned.has(unit.id)) continue;
    const free = analysis.deployableTiles
      .filter((t) => !usedKeys.has(coordKey(t.coord)))
      .sort((a, b) => remainingCenterBias(b) - remainingCenterBias(a))[0];
    if (!free) break;
    assigned.set(unit.id, { ...free.coord });
    usedKeys.add(coordKey(free.coord));
  }

  return assigned;
}
