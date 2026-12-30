import {
  type ReachableTileInfo,
  getTile,
  hasLineOfSight,
} from '../board';
import {
  areAdjacent,
  chebyshevDistance,
  getDecoyAt,
  getEffectiveArm,
  getEffectiveFor,
  getEffectivePlasmaDamage,
  getThreateningDecoys,
  getThreateningEnemies,
  getUnitAbilityId,
  getUnitAt,
  hasClearStraightPath,
  hasPassive,
  isBlockedByHeavyChassis,
  isStraightLine,
  isUnitActive,
  isUnitOnField,
  previewPush,
  sameCoord,
} from '../rules';
import type { GridCoord, TileData, UnitInstance } from '../types/game';
import { computeReverseDistanceMap, getMapDistance } from './distanceMap';
import {
  type BestAbilityOption,
  type MatchSituation,
  createVirtualUnitSnapshot,
  isAiGoalTile,
  scorePassAction,
  scorePositionState,
} from './scoring';

export interface AbilityEvalContext {
  sit: MatchSituation;
  caster: UnitInstance;
  casterCoord: GridCoord;
  casterElev: TileData['elevation'];
  hasFlagNow: boolean;
  fromPath?: ReachableTileInfo;
}

export type AbilityEvaluator = (ctx: AbilityEvalContext) => BestAbilityOption[];

function isInEnemyLockdownZone(
  sit: MatchSituation,
  coord: GridCoord,
  elev: TileData['elevation'],
): boolean {
  return sit.activePlayerUnits.some(
    (enemy) =>
      hasPassive(enemy, 'lockdown_zone') &&
      enemy.elevation === elev &&
      areAdjacent(enemy.position, coord),
  );
}

function selectBestDiveLanding(
  ctx: AbilityEvalContext,
  target: UnitInstance,
  isLethalEstimate: (landingElev: TileData['elevation']) => boolean,
): TileData | null {
  const { sit, casterCoord, casterElev } = ctx;
  const { board, units, decoys, isOverdriveActive } = sit.state;
  const plasmaDamage = getEffectivePlasmaDamage(isOverdriveActive);

  let best: TileData | null = null;
  let bestScore = -Infinity;

  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dz === 0) continue;
      const coord: GridCoord = { x: target.position.x + dx, z: target.position.z + dz };
      const tile = getTile(board, coord);
      if (!tile || tile.hasPillar) continue;
      const occ = getUnitAt(units, coord);
      if (occ && !(coord.x === casterCoord.x && coord.z === casterCoord.z)) continue;
      if (getDecoyAt(decoys, coord)) continue;

      let s = tile.elevation * 4;
      if (tile.elevation > target.elevation || casterElev > target.elevation) {
        s += 12; // Aerial Superiority (+2 danno)
      }
      if (tile.specialZone === 'PLASMA_HAZARD') {
        s -= 26 * plasmaDamage;
      }
      // Penalizza atterrare dentro Lockdown Zone se non letale o su non-portatore
      if (
        isInEnemyLockdownZone(sit, coord, tile.elevation) &&
        !target.hasFlag &&
        !isLethalEstimate(tile.elevation)
      ) {
        s -= 36;
      }
      const goalDist = getMapDistance(
        sit.distToAiGoal,
        coord,
        sit.aiGoalTiles.map((t) => t.coord),
      );
      s -= goalDist * 0.3;
      if (s > bestScore) {
        bestScore = s;
        best = tile;
      }
    }
  }
  return best;
}

const evaluateHydraulicSlam: AbilityEvaluator = (ctx) => {
  const { sit, caster, casterCoord, casterElev } = ctx;
  const { board, units, decoys, flags, isOverdriveActive } = sit.state;
  const { virtualUnit, virtualUnits } = createVirtualUnitSnapshot(
    units,
    caster,
    casterCoord,
    casterElev,
  );

  const results: BestAbilityOption[] = [];
  const casterEffectiveFor = getEffectiveFor(caster, flags);

  for (const enemy of sit.playerUnits) {
    if (chebyshevDistance(casterCoord, enemy.position) !== 1) continue;
    if (Math.abs(casterElev - enemy.elevation) > 1) continue;

    const slamDmg = Math.max(
      2,
      3 +
        Math.floor(casterEffectiveFor / 2) -
        Math.floor(getEffectiveArm(enemy, isOverdriveActive) / 2),
    );
    const push = previewPush(board, virtualUnits, casterCoord, enemy, {
      stepsCount: 2,
      attackerEffectiveFor: casterEffectiveFor + 2,
      decoys,
      flags,
      isOverdrive: isOverdriveActive,
    });

    let score = slamDmg * 9 + 34;
    if (hasPassive(enemy, 'reactive_plating')) {
      score -= caster.stats.hp <= 1 ? 220 : 8;
    }
    if (enemy.stats.hp <= slamDmg + push.fallDamage + push.plasmaDamage + push.crushDamage) {
      score += 55;
    }
    if (enemy.hasFlag) {
      score += 135 * sit.carrierDangerMultiplier;
    }
    if (push.fallDamage > 0) {
      score += 50 + push.fallDamage * 10 + (enemy.hasFlag ? 95 : 0);
    }
    if (push.plasmaDamage > 0) {
      score += 45 * (push.plasmaDamage / 3) + (isOverdriveActive ? 10 : 0);
    }
    if (push.crushDamage > 0) score += 14;
    if (virtualUnit.hasFlag && !enemy.hasFlag) score -= 25;

    results.push({
      options: { targetUnit: enemy, targetCoord: { ...enemy.position } },
      score,
      description: `Hydraulic Slam su ${enemy.name}`,
    });
  }
  return results;
};

const evaluateSeismicStomp: AbilityEvaluator = (ctx) => {
  const { sit, caster, casterCoord, casterElev } = ctx;
  const { board, units, decoys, flags, isOverdriveActive } = sit.state;

  const adjacentEnemies = sit.playerUnits.filter(
    (enemy) =>
      enemy.elevation === casterElev &&
      areAdjacent(casterCoord, enemy.position),
  );
  if (adjacentEnemies.length === 0) return [];

  const { virtualUnits } = createVirtualUnitSnapshot(
    units,
    caster,
    casterCoord,
    casterElev,
  );
  const casterEffectiveFor = getEffectiveFor(caster, flags);
  let totalScore = adjacentEnemies.length >= 2 ? 22 : 6;

  for (const enemy of adjacentEnemies) {
    const stompDmg = Math.max(
      1,
      2 +
        Math.floor(casterEffectiveFor / 3) -
        Math.floor(getEffectiveArm(enemy, isOverdriveActive) / 2),
    );
    const push = previewPush(board, virtualUnits, casterCoord, enemy, {
      stepsCount: 1,
      attackerEffectiveFor: casterEffectiveFor,
      decoys,
      flags,
      isOverdrive: isOverdriveActive,
    });

    let enemyScore = stompDmg * 8 + 12;
    if (enemy.stats.hp <= stompDmg + push.fallDamage + push.plasmaDamage + push.crushDamage) {
      enemyScore += 44;
    }
    if (enemy.hasFlag) {
      enemyScore += 45 * sit.carrierDangerMultiplier;
    }
    if (push.fallDamage > 0) {
      enemyScore += 45 + push.fallDamage * 9 + (enemy.hasFlag ? 90 : 0);
    }
    if (push.plasmaDamage > 0) {
      enemyScore += 38 * (push.plasmaDamage / 3) + (isOverdriveActive ? 8 : 0);
    }
    if (push.crushDamage > 0) enemyScore += 10;
    totalScore += enemyScore;
  }

  if (totalScore <= 16) return [];
  return [
    {
      options: { targetCoord: { ...casterCoord } },
      score: totalScore,
      description: `Seismic Stomp (${adjacentEnemies.length} nemici)`,
    },
  ];
};

const evaluateBlinkSkate: AbilityEvaluator = (ctx) => {
  const { sit, caster, casterCoord, casterElev, hasFlagNow } = ctx;
  const { board, units, decoys, isOverdriveActive } = sit.state;
  const plasmaDamage = getEffectivePlasmaDamage(isOverdriveActive);
  const results: BestAbilityOption[] = [];

  const isCurrentlyMarked =
    getThreateningEnemies(board, units, casterCoord, 'AI').length +
      getThreateningDecoys(board, decoys, casterCoord, 'AI').length >
    0;

  const baseStandScore = scorePositionState(
    sit,
    { ...caster, hasFlag: hasFlagNow },
    casterCoord,
  );

  for (const row of board) {
    for (const tile of row) {
      if (tile.hasPillar) continue;
      if (sameCoord(tile.coord, casterCoord)) continue;
      if (chebyshevDistance(casterCoord, tile.coord) > 3) continue;
      if (tile.elevation - casterElev > 2) continue;
      const occ = getUnitAt(units, tile.coord);
      if (occ && occ.id !== caster.id) continue;
      if (getDecoyAt(decoys, tile.coord)) continue;

      let s = scorePositionState(sit, { ...caster, hasFlag: hasFlagNow }, tile.coord);
      if (tile.specialZone === 'PLASMA_HAZARD') {
        s -= caster.stats.hp <= plasmaDamage ? 500 : 16 * plasmaDamage;
      }
      if (isCurrentlyMarked) {
        s += 28;
      }
      if (tile.elevation - casterElev >= 2) s += 10;

      if (s > baseStandScore + 12 || s >= 1000) {
        results.push({
          options: { targetCoord: { ...tile.coord } },
          score: s - baseStandScore + 14,
          description: `Blink-Skate su (${tile.coord.x}, ${tile.coord.z})`,
          resultingCoord: { ...tile.coord },
          resultingElev: tile.elevation,
        });
      }
    }
  }
  results.sort((a, b) => b.score - a.score);
  results.splice(4);
  return results;
};

/**
 * Stima quanto una casella funga da collo di bottiglia davanti alla Goal Zone del Player:
 * conta pilastri/bordi/plasma/dislivelli adiacenti e verifica se la casella si trova lungo
 * una corsia stretta verso la meta avversaria.
 */
function scorePlayerGoalBottleneck(
  sit: MatchSituation,
  coord: GridCoord,
  elev: TileData['elevation'],
): number {
  const { board } = sit.state;
  const playerGoalCoords = sit.playerGoalTiles.map((t) => t.coord);
  const distToPlayerGoal = getMapDistance(sit.distToPlayerGoal, coord, playerGoalCoords);
  if (distToPlayerGoal > 10) return 0;

  let tightWalls = 0;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dz === 0) continue;
      const n = getTile(board, { x: coord.x + dx, z: coord.z + dz });
      if (!n) {
        tightWalls += 0.6;
      } else if (n.hasPillar) {
        tightWalls += 1.8;
      } else if (n.specialZone === 'PLASMA_HAZARD') {
        tightWalls += 1.4;
      } else if (Math.abs(n.elevation - elev) >= 2) {
        tightWalls += 1.0;
      }
    }
  }

  let score = 0;
  if (tightWalls >= 2.2) {
    score += Math.min(26, tightWalls * 5.2);
  }
  if (sit.playerCarrier) {
    const carrierGoalDist = getMapDistance(
      sit.distToPlayerGoal,
      sit.playerCarrier.position,
      playerGoalCoords,
    );
    if (distToPlayerGoal < carrierGoalDist && chebyshevDistance(coord, sit.playerCarrier.position) <= 3) {
      score += 18 * (sit.carrierDangerMultiplier / 1.5);
    }
  }
  return score;
}

const evaluateMirageDecoy: AbilityEvaluator = (ctx) => {
  const { sit, casterCoord, casterElev, hasFlagNow } = ctx;
  const { board, units, decoys } = sit.state;
  const markers =
    getThreateningEnemies(board, units, casterCoord, 'AI').length +
    getThreateningDecoys(board, decoys, casterCoord, 'AI').length;
  const nearbyEnemies = sit.activePlayerUnits.filter(
    (e) => e.elevation === casterElev && areAdjacent(casterCoord, e.position),
  ).length;

  let score = 8;
  if (markers > 0) {
    score += hasFlagNow ? 75 : 36;
  }
  if (nearbyEnemies > 0) {
    score += nearbyEnemies * 18;
  }

  // Priorità ai colli di bottiglia davanti alla meta Player per bloccare il portatore o i runner
  const bottleneckBonus = scorePlayerGoalBottleneck(sit, casterCoord, casterElev);
  score += bottleneckBonus;

  if (sit.playerCarrier && chebyshevDistance(casterCoord, sit.playerCarrier.position) <= 2) {
    score += 24;
    if (bottleneckBonus >= 10) {
      // Un'esca che sigilla fisicamente un collo di bottiglia davanti alla meta Player è decisiva
      score += 20;
    }
  }

  if (score < 22) return [];
  return [
    {
      options: { targetCoord: { ...casterCoord } },
      score,
      description: `Mirage Decoy su (${casterCoord.x}, ${casterCoord.z})`,
      resultingCoord: { ...casterCoord },
      resultingElev: casterElev,
      grantsMirageInvis: true,
    },
  ];
};

const evaluateSkyDiveTackle: AbilityEvaluator = (ctx) => {
  const { sit, caster, casterCoord, casterElev, hasFlagNow } = ctx;
  const { isOverdriveActive } = sit.state;
  const plasmaDamage = getEffectivePlasmaDamage(isOverdriveActive);
  const hasAerial = hasPassive(caster, 'aerial_superiority');
  const results: BestAbilityOption[] = [];

  for (const enemy of sit.playerUnits) {
    if (chebyshevDistance(casterCoord, enemy.position) > 3) continue;

    const estimateDmg = (landingElev: TileData['elevation']): number => {
      const aerialBonus =
        hasAerial && (casterElev > enemy.elevation || landingElev > enemy.elevation) ? 2 : 0;
      return Math.max(
        1,
        3 + aerialBonus - Math.floor(getEffectiveArm(enemy, isOverdriveActive) / 2),
      );
    };

    const landing = selectBestDiveLanding(
      ctx,
      enemy,
      (landingElev) => estimateDmg(landingElev) >= enemy.stats.hp,
    );
    if (!landing) continue;

    const aerialBonus =
      hasAerial && (casterElev > enemy.elevation || landing.elevation > enemy.elevation)
        ? 2
        : 0;
    const dmg = estimateDmg(landing.elevation);
    const isLethal = enemy.stats.hp <= dmg;

    let score = dmg * 9 + 40;
    if (hasPassive(enemy, 'reactive_plating')) {
      score -= caster.stats.hp <= 1 ? 220 : 8;
    }
    if (aerialBonus > 0) score += 16;
    if (isLethal) score += 48;
    if (enemy.hasFlag) {
      score += 180 * sit.carrierDangerMultiplier;
    }
    if (landing.specialZone === 'PLASMA_HAZARD') {
      score -= caster.stats.hp <= plasmaDamage ? 220 : 23 * plasmaDamage;
    }
    // Penalità se si atterra dentro una Lockdown Zone quando il colpo non è letale né su portatore
    if (
      isInEnemyLockdownZone(sit, landing.coord, landing.elevation) &&
      !isLethal &&
      !enemy.hasFlag
    ) {
      score -= 42;
    }
    if (hasFlagNow) score -= 40;

    results.push({
      options: {
        targetUnit: enemy,
        targetCoord: { ...enemy.position },
        landingCoord: { ...landing.coord },
      },
      score,
      description: `Sky-Dive Tackle su ${enemy.name}`,
      resultingCoord: { ...landing.coord },
      resultingElev: landing.elevation,
    });
  }
  return results;
};

const evaluatePhotonLance: AbilityEvaluator = (ctx) => {
  const { sit, caster, casterCoord, casterElev, hasFlagNow } = ctx;
  const { board, units, decoys, flags, isOverdriveActive } = sit.state;
  const { virtualUnits } = createVirtualUnitSnapshot(
    units,
    caster,
    casterCoord,
    casterElev,
  );
  const casterEffectiveFor = getEffectiveFor(caster, flags);
  const results: BestAbilityOption[] = [];

  for (const enemy of sit.playerUnits) {
    const dist = chebyshevDistance(casterCoord, enemy.position);
    if (dist < 1 || dist > 4) continue;
    if (!isStraightLine(casterCoord, enemy.position)) continue;
    if (!hasClearStraightPath(board, virtualUnits, casterCoord, enemy.position, decoys)) {
      continue;
    }
    if (!hasLineOfSight(board, casterCoord, enemy.position)) continue;

    const hgBonus = casterElev > enemy.elevation ? 1 : 0;
    const dmg = Math.max(
      2,
      3 + hgBonus - Math.floor(getEffectiveArm(enemy, isOverdriveActive) / 2),
    );
    const push = previewPush(board, virtualUnits, casterCoord, enemy, {
      stepsCount: 1,
      attackerEffectiveFor: casterEffectiveFor,
      decoys,
      flags,
      isOverdrive: isOverdriveActive,
    });

    let score = dmg * 9 + 22;
    if (enemy.stats.hp <= dmg + push.fallDamage + push.plasmaDamage + push.crushDamage) {
      score += 50;
    }
    if (enemy.hasFlag) {
      score += 115 * sit.carrierDangerMultiplier;
    } else if (enemy.role === 'STRIKER' && enemy.position.x >= 7) {
      score += 24;
    }
    if (push.fallDamage > 0) {
      score += 45 + push.fallDamage * 9 + (enemy.hasFlag ? 90 : 0);
    }
    if (push.plasmaDamage > 0) {
      score += 40 * (push.plasmaDamage / 3) + (isOverdriveActive ? 8 : 0);
    }
    if (push.crushDamage > 0) score += 12;

    if (enemy.hasFlag && !push.causedFallKnockdown) {
      const beforeD = getMapDistance(
        sit.distToPlayerGoal,
        enemy.position,
        sit.playerGoalTiles.map((t) => t.coord),
      );
      const afterD = getMapDistance(
        sit.distToPlayerGoal,
        push.finalCoord,
        sit.playerGoalTiles.map((t) => t.coord),
      );
      if (afterD < beforeD) score -= 24;
      else if (afterD > beforeD) score += 20;
    }

    if (hasFlagNow && !enemy.hasFlag) score -= 35;

    results.push({
      options: { targetUnit: enemy, targetCoord: { ...enemy.position } },
      score,
      description: `Photon Lance su ${enemy.name}`,
    });
  }
  return results;
};

const evaluateGravityGrapple: AbilityEvaluator = (ctx) => {
  const { sit, caster, casterCoord, casterElev } = ctx;
  const { board, units, decoys, flags, isOverdriveActive } = sit.state;
  const plasmaDamage = getEffectivePlasmaDamage(isOverdriveActive);
  const { virtualUnits } = createVirtualUnitSnapshot(
    units,
    caster,
    casterCoord,
    casterElev,
  );
  const results: BestAbilityOption[] = [];

  for (const enemy of sit.playerUnits) {
    const dist = chebyshevDistance(casterCoord, enemy.position);
    if (dist < 2 || dist > 4) continue;
    if (!isStraightLine(casterCoord, enemy.position)) continue;
    if (!hasClearStraightPath(board, virtualUnits, casterCoord, enemy.position, decoys)) {
      continue;
    }
    if (!hasLineOfSight(board, casterCoord, enemy.position)) continue;
    if (isBlockedByHeavyChassis(enemy, getEffectiveFor(caster, flags), flags)) {
      continue;
    }

    const dx = Math.sign(enemy.position.x - casterCoord.x);
    const dz = Math.sign(enemy.position.z - casterCoord.z);
    const pullDest: GridCoord = { x: casterCoord.x + dx, z: casterCoord.z + dz };
    const destTile = getTile(board, pullDest);
    if (!destTile || destTile.hasPillar) continue;
    if (getUnitAt(virtualUnits, pullDest) || getDecoyAt(decoys, pullDest)) continue;

    let score = 26;
    const drop = enemy.elevation - destTile.elevation;
    if (drop >= 2) {
      const fallDmg = drop === 2 ? 2 : 4;
      score += 36 + fallDmg * 8;
    }
    if (destTile.specialZone === 'PLASMA_HAZARD') {
      score += 14 * plasmaDamage;
    }
    if (enemy.hasFlag) {
      const beforeGoal = getMapDistance(
        sit.distToPlayerGoal,
        enemy.position,
        sit.playerGoalTiles.map((t) => t.coord),
      );
      const afterGoal = getMapDistance(
        sit.distToPlayerGoal,
        pullDest,
        sit.playerGoalTiles.map((t) => t.coord),
      );
      score += 110 * sit.carrierDangerMultiplier;
      if (afterGoal > beforeGoal) {
        score += (afterGoal - beforeGoal) * 28;
      } else if (afterGoal < beforeGoal) {
        score -= 60;
      }
    }

    results.push({
      options: { targetUnit: enemy, targetCoord: { ...enemy.position } },
      score,
      description: `Gravity Grapple su ${enemy.name}`,
    });
  }
  return results;
};

const evaluateMagCannonPass: AbilityEvaluator = (ctx) => {
  const { sit, caster, casterCoord, casterElev, hasFlagNow } = ctx;
  if (!hasFlagNow) return [];

  const results: BestAbilityOption[] = [];
  for (const ally of sit.aiUnits) {
    if (ally.id === caster.id || !isUnitActive(ally) || ally.hasFlag) continue;
    const evalPass = scorePassAction(
      sit,
      caster,
      casterCoord,
      casterElev,
      ally,
      true,
    );
    if (evalPass.valid && evalPass.score > 10) {
      results.push({
        options: {
          targetUnit: ally,
          targetCoord: { ...ally.position },
        },
        score: evalPass.score + 12,
        description: `Mag-Cannon Pass a ${ally.name}`,
      });
    }
  }
  return results;
};

const evaluatePhaseSwap: AbilityEvaluator = (ctx) => {
  const { sit, caster, casterCoord, hasFlagNow } = ctx;
  const { board, units, decoys, flags, isOverdriveActive } = sit.state;
  const plasmaDamage = getEffectivePlasmaDamage(isOverdriveActive);
  const results: BestAbilityOption[] = [];

  const casterTile = getTile(board, casterCoord);
  const casterGoalDist = getMapDistance(
    sit.distToAiGoal,
    casterCoord,
    sit.aiGoalTiles.map((t) => t.coord),
  );
  const casterThreat =
    getThreateningEnemies(board, units, casterCoord, 'AI').length +
    getThreateningDecoys(board, decoys, casterCoord, 'AI').length;
  const casterNeedsArcane =
    caster.stats.hp < caster.stats.maxHp ||
    Object.values(caster.cooldowns).some((cd) => cd > 0);

  // 1. Scambio tattico con alleato (+1 ARM per 1 turno)
  for (const ally of sit.aiUnits) {
    if (ally.id === caster.id || !isUnitOnField(ally)) continue;
    const dist = chebyshevDistance(casterCoord, ally.position);
    if (dist < 1 || dist > 4) continue;
    if (dist > 1 && !hasLineOfSight(board, casterCoord, ally.position)) continue;

    const allyGoalDist = getMapDistance(
      sit.distToAiGoal,
      ally.position,
      sit.aiGoalTiles.map((t) => t.coord),
    );
    const allyTile = getTile(board, ally.position);
    const allyThreat =
      getThreateningEnemies(board, units, ally.position, 'AI').length +
      getThreateningDecoys(board, decoys, ally.position, 'AI').length;
    const allyNeedsArcane =
      ally.stats.hp < ally.stats.maxHp ||
      Object.values(ally.cooldowns).some((cd) => cd > 0);

    if (ally.hasFlag) {
      if (casterTile && isAiGoalTile(casterTile) && sit.ownFlagAtBase) {
        results.push({
          options: { targetUnit: ally, targetCoord: { ...ally.position } },
          score: 1120,
          description: `Phase Swap in meta con ${ally.name}`,
          resultingCoord: { ...ally.position },
          resultingElev: ally.elevation,
        });
        continue;
      }
      if (casterGoalDist + 2 <= allyGoalDist) {
        const gain =
          (allyGoalDist - casterGoalDist) * 16 + (allyThreat - casterThreat) * 16 + 10;
        if (gain > 22) {
          results.push({
            options: { targetUnit: ally, targetCoord: { ...ally.position } },
            score: gain,
            description: `Phase Swap tattico con ${ally.name}`,
            resultingCoord: { ...ally.position },
            resultingElev: ally.elevation,
          });
          continue;
        }
      }
      // Porta un alleato portatore su JUMP_PAD per fuggire/saltare verso la meta
      if (casterTile?.specialZone === 'JUMP_PAD' && allyTile?.specialZone !== 'JUMP_PAD') {
        results.push({
          options: { targetUnit: ally, targetCoord: { ...ally.position } },
          score: 48 + Math.max(0, allyThreat - casterThreat) * 12,
          description: `Phase Swap portatore su Jump Pad con ${ally.name}`,
          resultingCoord: { ...ally.position },
          resultingElev: ally.elevation,
        });
        continue;
      }
    } else if (hasFlagNow && allyTile) {
      if (isAiGoalTile(allyTile) && sit.ownFlagAtBase) {
        results.push({
          options: { targetUnit: ally, targetCoord: { ...ally.position } },
          score: 1120,
          description: `Phase Swap portatore in meta con ${ally.name}`,
          resultingCoord: { ...ally.position },
          resultingElev: ally.elevation,
        });
        continue;
      }
      if (allyGoalDist + 2 <= casterGoalDist) {
        const gain =
          (casterGoalDist - allyGoalDist) * 15 + (casterThreat - allyThreat) * 14 + 10;
        if (gain > 22) {
          results.push({
            options: { targetUnit: ally, targetCoord: { ...ally.position } },
            score: gain,
            description: `Phase Swap verso meta con ${ally.name}`,
            resultingCoord: { ...ally.position },
            resultingElev: ally.elevation,
          });
          continue;
        }
      }
      if (allyTile.specialZone === 'JUMP_PAD' && casterTile?.specialZone !== 'JUMP_PAD') {
        results.push({
          options: { targetUnit: ally, targetCoord: { ...ally.position } },
          score: 44 + Math.max(0, casterThreat - allyThreat) * 12,
          description: `Phase Swap verso Jump Pad con ${ally.name}`,
          resultingCoord: { ...ally.position },
          resultingElev: ally.elevation,
        });
        continue;
      }
    } else {
      // Valuta scambi verso alleato posizionato su ARCANE_NODE o JUMP_PAD
      let zoneScore = 0;
      if (allyTile?.specialZone === 'ARCANE_NODE' && casterNeedsArcane) {
        zoneScore += caster.stats.hp < caster.stats.maxHp - 1 ? 34 : 26;
      } else if (casterTile?.specialZone === 'ARCANE_NODE' && allyNeedsArcane && ally.stats.hp <= ally.stats.maxHp - 2) {
        zoneScore += 32;
      }
      if (allyTile?.specialZone === 'JUMP_PAD' && !caster.hasMoved) {
        zoneScore += 28;
      } else if (casterTile?.specialZone === 'JUMP_PAD' && !ally.hasMoved && ally.role === 'STRIKER') {
        zoneScore += 30;
      }
      if (allyThreat >= 1 && casterThreat === 0) {
        zoneScore = Math.max(zoneScore, 26);
      }
      if (zoneScore >= 24) {
        results.push({
          options: { targetUnit: ally, targetCoord: { ...ally.position } },
          score: zoneScore,
          description: `Phase Swap tattico con ${ally.name}`,
          resultingCoord: { ...ally.position },
          resultingElev: ally.elevation,
        });
      }
    }
  }

  // 2. Scambio con nemico non-Portatore entro 4 caselle in LoS
  for (const enemy of sit.playerUnits) {
    if (enemy.hasFlag) continue;
    const dist = chebyshevDistance(casterCoord, enemy.position);
    if (dist < 1 || dist > 4) continue;
    if (dist > 1 && !hasLineOfSight(board, casterCoord, enemy.position)) continue;

    const enemyTile = getTile(board, enemy.position);
    if (!enemyTile) continue;
    if (enemyTile.specialZone === 'PLASMA_HAZARD' && caster.stats.hp <= plasmaDamage) continue;

    let score = 0;
    if (hasFlagNow) {
      const enemyGoalDist = getMapDistance(
        sit.distToAiGoal,
        enemy.position,
        sit.aiGoalTiles.map((t) => t.coord),
      );
      if (isAiGoalTile(enemyTile) && sit.ownFlagAtBase) {
        score = 1100;
      } else if (enemyGoalDist + 2 <= casterGoalDist) {
        score = (casterGoalDist - enemyGoalDist) * 14;
      } else if (enemyTile.specialZone === 'JUMP_PAD') {
        score = 38;
      }
    } else {
      if (
        flags.PLAYER.status !== 'CARRIED' &&
        sameCoord(enemy.position, flags.PLAYER.position)
      ) {
        score += 240;
      }
      if (casterTile?.specialZone === 'PLASMA_HAZARD') {
        score += 14 * plasmaDamage;
      }
      if (
        enemyTile.specialZone === 'ARCANE_NODE' &&
        (casterNeedsArcane || enemy.stats.hp < enemy.stats.maxHp)
      ) {
        score += 28;
      }
      if (
        sit.aiCarrier &&
        chebyshevDistance(enemy.position, sit.aiCarrier.position) <= 2 &&
        (hasPassive(enemy, 'lockdown_zone') || enemy.role === 'ENFORCER')
      ) {
        score += 38;
      }
    }

    if (score > 24) {
      results.push({
        options: { targetUnit: enemy, targetCoord: { ...enemy.position } },
        score,
        description: `Phase Swap su nemico ${enemy.name}`,
        resultingCoord: { ...enemy.position },
        resultingElev: enemy.elevation,
      });
    }
  }
  return results;
};

const evaluateTectonicHoloBlock: AbilityEvaluator = (ctx) => {
  const { sit, caster, casterCoord, casterElev } = ctx;
  const { board, units, decoys, flags, isOverdriveActive } = sit.state;
  const ownDropped = flags.AI.status === 'DROPPED' ? flags.AI.position : null;
  const enemyDropped = flags.PLAYER.status === 'DROPPED' ? flags.PLAYER.position : null;
  const playerGoalCoords = sit.playerGoalTiles.map((t) => t.coord);
  const aiGoalCoords = sit.aiGoalTiles.map((t) => t.coord);

  const carrierBeforeDist = sit.playerCarrier
    ? getMapDistance(sit.distToPlayerGoal, sit.playerCarrier.position, playerGoalCoords)
    : null;
  const aiCarrierBeforeDist = sit.aiCarrier
    ? getMapDistance(sit.distToAiGoal, sit.aiCarrier.position, aiGoalCoords)
    : null;

  const results: BestAbilityOption[] = [];

  for (const row of board) {
    for (const tile of row) {
      if (tile.hasPillar || tile.flagBaseTeam || tile.goalTeam) continue;
      if (chebyshevDistance(casterCoord, tile.coord) > 3) continue;
      if (getUnitAt(units, tile.coord)) continue;
      if (getDecoyAt(decoys, tile.coord)) continue;

      const hasDroppedFlag =
        (ownDropped && sameCoord(ownDropped, tile.coord)) ||
        (enemyDropped && sameCoord(enemyDropped, tile.coord));

      // 1. BARRIER: verifica la chiusura effettiva del percorso o la deviazione imposta al portatore Player
      if (!hasDroppedFlag && !tile.specialZone) {
        let barrierScore = 0;
        if (sit.playerCarrier && carrierBeforeDist !== null) {
          const dToCarrier = chebyshevDistance(tile.coord, sit.playerCarrier.position);
          const tileGoalDist = getMapDistance(sit.distToPlayerGoal, tile.coord, playerGoalCoords);
          if (dToCarrier <= 3 && tileGoalDist <= carrierBeforeDist + 1) {
            const blockedDistMap = computeReverseDistanceMap(board, playerGoalCoords, {
              blockedCoord: tile.coord,
              isOverdrive: isOverdriveActive,
            });
            const afterDist = blockedDistMap.get(
              `${sit.playerCarrier.position.x},${sit.playerCarrier.position.z}`,
            );

            if (afterDist === undefined) {
              // Chiusura completa della linea verso la meta Player!
              barrierScore = 96 * sit.carrierDangerMultiplier;
            } else {
              const detour = afterDist - carrierBeforeDist;
              if (detour >= 1) {
                barrierScore = (42 + Math.min(48, detour * 18)) * sit.carrierDangerMultiplier;
              } else if (dToCarrier <= 2 && tileGoalDist < carrierBeforeDist) {
                barrierScore = 30 * sit.carrierDangerMultiplier;
              }
            }
          }
        } else {
          for (const enemy of sit.activePlayerUnits) {
            if (
              chebyshevDistance(tile.coord, enemy.position) === 1 &&
              tile.coord.x > enemy.position.x &&
              enemy.position.x >= 5
            ) {
              barrierScore = Math.max(barrierScore, 28);
            }
          }
        }

        // Evita di allungare il percorso del nostro stesso portatore
        if (sit.aiCarrier && aiCarrierBeforeDist !== null && barrierScore > 0) {
          const dToAiCarrier = chebyshevDistance(tile.coord, sit.aiCarrier.position);
          if (dToAiCarrier <= 2) {
            barrierScore = 0;
          } else {
            const aiBlockedMap = computeReverseDistanceMap(board, aiGoalCoords, {
              blockedCoord: tile.coord,
              isOverdrive: isOverdriveActive,
            });
            const aiAfter = aiBlockedMap.get(
              `${sit.aiCarrier.position.x},${sit.aiCarrier.position.z}`,
            );
            if (aiAfter === undefined || aiAfter > aiCarrierBeforeDist + 1) {
              barrierScore = 0;
            }
          }
        }

        if (barrierScore > 20) {
          results.push({
            options: { targetCoord: { ...tile.coord }, tectonicMode: 'BARRIER' },
            score: barrierScore,
            description: `Tectonic Barriera in (${tile.coord.x}, ${tile.coord.z})`,
          });
        }
      }

      // 2. RAISE per creare High Ground al proprio portatore / alleato / sé stesso
      if (tile.elevation < 3) {
        let raiseScore = 0;
        if (chebyshevDistance(tile.coord, casterCoord) === 1 && tile.elevation === casterElev) {
          raiseScore += 18;
        }
        for (const ally of sit.aiUnits) {
          if (
            ally.id !== caster.id &&
            chebyshevDistance(tile.coord, ally.position) === 1 &&
            (hasPassive(ally, 'aerial_superiority') || ally.hasFlag)
          ) {
            raiseScore += 22;
          }
        }
        if (raiseScore > 18) {
          results.push({
            options: { targetCoord: { ...tile.coord }, tectonicMode: 'RAISE' },
            score: raiseScore,
            description: `Tectonic Alza (${tile.coord.x}, ${tile.coord.z})`,
          });
        }
      }

      // 3. LOWER per abbassare un rialzo sotto/davanti a un nemico
      if (tile.elevation >= 2) {
        let lowerScore = 0;
        for (const enemy of sit.activePlayerUnits) {
          if (chebyshevDistance(tile.coord, enemy.position) === 1 && enemy.elevation >= 2) {
            lowerScore += 24;
          }
        }
        if (lowerScore > 20) {
          results.push({
            options: { targetCoord: { ...tile.coord }, tectonicMode: 'LOWER' },
            score: lowerScore,
            description: `Tectonic Abbassa (${tile.coord.x}, ${tile.coord.z})`,
          });
        }
      }
    }
  }

  results.sort((a, b) => b.score - a.score);
  results.splice(3);
  return results;
};

/**
 * Registro tipizzato degli handler per tutte le 10 abilità uniche del roster.
 */
export const ABILITY_EVALUATORS: Record<string, AbilityEvaluator> = {
  hydraulic_slam: evaluateHydraulicSlam,
  seismic_stomp: evaluateSeismicStomp,
  blink_skate: evaluateBlinkSkate,
  mirage_decoy: evaluateMirageDecoy,
  sky_dive_tackle: evaluateSkyDiveTackle,
  photon_lance: evaluatePhotonLance,
  gravity_grapple: evaluateGravityGrapple,
  mag_cannon_pass: evaluateMagCannonPass,
  phase_swap: evaluatePhaseSwap,
  tectonic_holo_block: evaluateTectonicHoloBlock,
};

export function evaluateClassAbilitiesAt(
  sit: MatchSituation,
  caster: UnitInstance,
  casterCoord: GridCoord,
  casterElev: TileData['elevation'],
  fromPath?: ReachableTileInfo,
): BestAbilityOption[] {
  const abilityId = getUnitAbilityId(caster);
  if ((caster.cooldowns[abilityId] ?? 0) !== 0) {
    return [];
  }
  const evaluator = ABILITY_EVALUATORS[abilityId];
  if (!evaluator) {
    return [];
  }

  const { flags } = sit.state;
  const hasFlagNow =
    caster.hasFlag ||
    (flags.PLAYER.status !== 'CARRIED' &&
      (sameCoord(flags.PLAYER.position, casterCoord) ||
        Boolean(fromPath?.path.some((s) => sameCoord(s.coord, flags.PLAYER.position)))));

  return evaluator({
    sit,
    caster,
    casterCoord,
    casterElev,
    hasFlagNow,
    fromPath,
  });
}
