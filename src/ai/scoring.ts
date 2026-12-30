import { getGoalTiles, getTile } from '../board';
import type { ReachableTileInfo } from '../board';
import {
  type AbilityExecutionOptions,
  evaluateFlagPass,
  evaluatePathDodgeProfile,
  getEffectiveFor,
  getEffectivePlasmaDamage,
  getThreateningDecoys,
  getThreateningEnemies,
  getUnitAbilityId,
  hasPassive,
  isUnitActive,
  isUnitOnField,
  previewBlock,
  previewPush,
  sameCoord,
  chebyshevDistance,
  MAX_MAG_CANNON_PASS_RANGE,
} from '../rules';
import type {
  GridCoord,
  MatchState,
  TileData,
  UnitInstance,
} from '../types/game';
import { DistanceMapCache, getMapDistance } from './distanceMap';

export interface MatchSituation {
  state: Readonly<MatchState>;
  aiUnits: UnitInstance[];
  playerUnits: UnitInstance[];
  activePlayerUnits: UnitInstance[];
  aiGoalTiles: TileData[];
  playerGoalTiles: TileData[];
  aiCarrier: UnitInstance | null;
  playerCarrier: UnitInstance | null;
  ownFlagReturnedNeeded: boolean;
  ownFlagAtBase: boolean;
  distToAiGoal: Map<string, number>;
  distToPlayerGoal: Map<string, number>;
  distToEnemyFlag: Map<string, number>;
  distToOwnDroppedFlag: Map<string, number>;
  distToPlayerCarrier: Map<string, number>;
  carrierDangerMultiplier: number;
}

export interface BestAbilityOption {
  options: AbilityExecutionOptions;
  score: number;
  description: string;
  resultingCoord?: GridCoord;
  resultingElev?: TileData['elevation'];
  grantsMirageInvis?: boolean;
}

export function createVirtualUnitSnapshot(
  units: ReadonlyArray<UnitInstance>,
  unit: UnitInstance,
  overrideCoord: GridCoord,
  overrideElevation: TileData['elevation'],
  overrides: Partial<UnitInstance> = {},
): { virtualUnit: UnitInstance; virtualUnits: UnitInstance[] } {
  const virtualUnit: UnitInstance = {
    ...unit,
    position: { ...overrideCoord },
    elevation: overrideElevation,
    stats: { ...unit.stats },
    cooldowns: { ...unit.cooldowns },
    ...overrides,
  };
  const virtualUnits = units.map((u) => (u.id === unit.id ? virtualUnit : u));
  return { virtualUnit, virtualUnits };
}

export function isAiGoalTile(tile: TileData): boolean {
  return tile.goalTeam === 'AI' && !tile.hasPillar;
}

export function assessMatchSituation(
  state: Readonly<MatchState>,
  distanceCache?: DistanceMapCache,
): MatchSituation {
  const aiUnits = state.units.filter((u) => u.team === 'AI' && isUnitOnField(u));
  const playerUnits = state.units.filter((u) => u.team === 'PLAYER' && isUnitOnField(u));
  const activePlayerUnits = playerUnits.filter((u) => isUnitActive(u));
  const aiGoalTiles = getGoalTiles(state.board, 'AI').filter((t) => !t.hasPillar);
  const playerGoalTiles = getGoalTiles(state.board, 'PLAYER').filter((t) => !t.hasPillar);

  const aiCarrier = aiUnits.find((u) => u.hasFlag) ?? null;
  const playerCarrier = playerUnits.find((u) => u.hasFlag) ?? null;
  const ownFlag = state.flags.AI;
  const enemyFlag = state.flags.PLAYER;

  const cache = distanceCache ?? new DistanceMapCache();
  const goalMaps = cache.getGoalMaps(state);
  const distToAiGoal = goalMaps.distToAiGoal;
  const distToPlayerGoal = goalMaps.distToPlayerGoal;
  const distToEnemyFlag = cache.getDynamicTargetMap(
    state,
    'enemyFlag',
    enemyFlag.status !== 'CARRIED' ? enemyFlag.position : null,
  );
  const distToOwnDroppedFlag = cache.getDynamicTargetMap(
    state,
    'ownDroppedFlag',
    ownFlag.status === 'DROPPED' ? ownFlag.position : null,
  );
  const distToPlayerCarrier = cache.getDynamicTargetMap(
    state,
    'playerCarrier',
    playerCarrier ? playerCarrier.position : null,
  );

  let carrierDangerMultiplier = 1.0;
  if (playerCarrier) {
    const carrierDistToGoal = getMapDistance(
      distToPlayerGoal,
      playerCarrier.position,
      playerGoalTiles.map((t) => t.coord),
    );
    const effectiveCarrierMov =
      playerCarrier.stats.mov + (state.isOverdriveActive ? 1 : 0);
    carrierDangerMultiplier =
      carrierDistToGoal <= effectiveCarrierMov + 2 ? 2.2 : 1.5;
  }

  return {
    state,
    aiUnits,
    playerUnits,
    activePlayerUnits,
    aiGoalTiles,
    playerGoalTiles,
    aiCarrier,
    playerCarrier,
    ownFlagReturnedNeeded: ownFlag.status !== 'AT_BASE',
    ownFlagAtBase: ownFlag.status === 'AT_BASE',
    distToAiGoal,
    distToPlayerGoal,
    distToEnemyFlag,
    distToOwnDroppedFlag,
    distToPlayerCarrier,
    carrierDangerMultiplier,
  };
}

export function scoreTileSafety(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  unit: UnitInstance,
  coord: GridCoord,
  elev: TileData['elevation'],
  sit: MatchSituation,
): number {
  let score = 0;

  // Threat da nemici attivi sul campo ed esche Mirage
  const immediateMarkers = getThreateningEnemies(board, units, coord, 'AI');
  const decoyMarkers = getThreateningDecoys(board, sit.state.decoys, coord, 'AI');
  for (const enemy of immediateMarkers) {
    const wardenPenalty = hasPassive(enemy, 'lockdown_zone') ? 12 : 0;
    const enforcerPenalty = enemy.role === 'ENFORCER' ? 6 : 0;
    score -= (unit.hasFlag ? 24 : 7) + wardenPenalty + enforcerPenalty;
  }
  if (decoyMarkers.length > 0 && !unit.ignoreTackleZones) {
    score -= (unit.hasFlag ? 18 : 6) * decoyMarkers.length;
  }

  // Rischio intercetto da nemici vicini (soprattutto se portatore bandiera)
  if (unit.hasFlag) {
    for (const enemy of sit.activePlayerUnits) {
      const dist = chebyshevDistance(coord, enemy.position);
      const enemyAbility = getUnitAbilityId(enemy);
      if (enemyAbility === 'sky_dive_tackle' && dist <= enemy.stats.mov + 3) {
        score -= dist <= 3 ? 28 : 12;
      } else if (dist <= enemy.stats.mov + 1) {
        score -= 8;
      }
      if (hasPassive(enemy, 'lockdown_zone') && dist <= 4) {
        score -= 6;
      }
    }

    // Protezione vicino ai propri difensori/supporti
    for (const ally of sit.aiUnits) {
      if (ally.id === unit.id || !isUnitActive(ally)) continue;
      const d = chebyshevDistance(coord, ally.position);
      if (d <= 2 && (ally.role === 'WARDEN' || ally.role === 'ENFORCER')) {
        score += 7;
      }
      if (d <= 2 && hasPassive(ally, 'data_link')) {
        score += 4;
      }
    }
  }

  // Pericolo di essere spinti da un nemico adiacente in un dirupo o Plasma
  for (const enemy of immediateMarkers) {
    const pushSteps = getUnitAbilityId(enemy) === 'hydraulic_slam' ? 2 : 1;
    const pushTest = previewPush(
      board,
      units,
      enemy.position,
      { ...unit, position: coord, elevation: elev },
      {
        stepsCount: pushSteps,
        attackerEffectiveFor: getEffectiveFor(enemy, sit.state.flags),
        decoys: sit.state.decoys,
        flags: sit.state.flags,
        isOverdrive: sit.state.isOverdriveActive,
      },
    );
    if (pushTest.fallDamage > 0) score -= 18;
    if (pushTest.plasmaDamage > 0) score -= sit.state.isOverdriveActive ? 22 : 16;
  }

  return score;
}

export function scorePositionState(
  sit: MatchSituation,
  unit: UnitInstance,
  coord: GridCoord,
  fromPath?: ReachableTileInfo,
): number {
  const { board, units, isOverdriveActive } = sit.state;
  const tile = getTile(board, coord);
  if (!tile || tile.hasPillar) return -9999;

  const plasmaDamage = getEffectivePlasmaDamage(isOverdriveActive);
  let score = 0;

  // 1. Verifica eventi immediati sulla casella (Segnatura, Recupero Bandiera, Raccolta Bandiera)
  const ownFlag = sit.state.flags.AI;
  const enemyFlag = sit.state.flags.PLAYER;
  const hasFlagAfterStep =
    unit.hasFlag ||
    (enemyFlag.status !== 'CARRIED' && sameCoord(enemyFlag.position, coord));

  const willReturnOwnFlag =
    ownFlag.status === 'DROPPED' && sameCoord(ownFlag.position, coord);
  const ownFlagSafeAfterStep = sit.ownFlagAtBase || willReturnOwnFlag;

  if (hasFlagAfterStep && isAiGoalTile(tile) && ownFlagSafeAfterStep) {
    score += 1200; // Segnatura immediata!
  }

  if (willReturnOwnFlag) {
    score += sit.aiCarrier ? 520 : 340;
  }

  if (!unit.hasFlag && enemyFlag.status !== 'CARRIED' && sameCoord(enemyFlag.position, coord)) {
    score += enemyFlag.status === 'DROPPED' ? 290 : 260;
    if (hasPassive(unit, 'scavenger') && enemyFlag.status === 'DROPPED') {
      score += 20; // Scavenger 0 MOV
    }
  }

  // 2. Valutazione Dodge / Plasma / Caduta lungo il percorso
  if (fromPath) {
    const dodge = evaluatePathDodgeProfile(
      board,
      units,
      unit,
      unit.position,
      fromPath.path,
      sit.state.decoys,
    );
    if (dodge.dodgeChecks > 0) {
      if (unit.hasFlag) {
        if (dodge.combinedSuccessPercent < 70) {
          score -= 130 + (70 - dodge.combinedSuccessPercent) * 1.5;
        } else {
          score -= (100 - dodge.combinedSuccessPercent) * 1.6;
        }
      } else if (dodge.combinedSuccessPercent < 62) {
        score -= 85 + (62 - dodge.combinedSuccessPercent) * 1.4 + dodge.dodgeChecks * 14;
      } else {
        score -= (100 - dodge.combinedSuccessPercent) * 0.45;
      }
    }

    if (fromPath.hasFallRisk) {
      const lethalFall = unit.stats.hp <= fromPath.totalImpactDamage;
      score -= unit.hasFlag || lethalFall ? 420 : 120;
    }

    if (fromPath.totalPlasmaDamage > 0) {
      const lethalPlasma = unit.stats.hp <= fromPath.totalPlasmaDamage;
      score -= lethalPlasma ? 520 : 42 * (fromPath.totalPlasmaDamage / 3);
    }

    if (fromPath.usedRollerBoost) score += 10;
    if (fromPath.viaJumpPad) score += 8;
    if (fromPath.viaWarpConduit) score += 6;
  }

  // Penalità diretta se la casella di arrivo è PLASMA_HAZARD
  if (tile.specialZone === 'PLASMA_HAZARD') {
    score -= unit.stats.hp <= plasmaDamage ? 500 : 15 * plasmaDamage;
  }

  // 3. Obiettivi Strategici CTF in base al possesso della bandiera
  if (hasFlagAfterStep) {
    const goalDist = getMapDistance(
      sit.distToAiGoal,
      coord,
      sit.aiGoalTiles.map((t) => t.coord),
    );
    const startGoalDist = getMapDistance(
      sit.distToAiGoal,
      unit.position,
      sit.aiGoalTiles.map((t) => t.coord),
    );

    if (ownFlagSafeAfterStep) {
      score += (startGoalDist - goalDist) * 16 + Math.max(0, 20 - goalDist) * 3.5;
    } else {
      score += (startGoalDist - goalDist) * 8 + Math.max(0, 18 - goalDist) * 2;
    }
    score += scoreTileSafety(board, units, unit, coord, tile.elevation, sit);
  } else if (sit.playerCarrier) {
    const carrierDist = getMapDistance(sit.distToPlayerCarrier, coord, [
      sit.playerCarrier.position,
    ]);
    const startCarrierDist = getMapDistance(sit.distToPlayerCarrier, unit.position, [
      sit.playerCarrier.position,
    ]);
    const isBlitzerOrBruiser =
      unit.role === 'BLITZER' || unit.role === 'ENFORCER' || unit.role === 'WARDEN';
    const interceptWeight = (isBlitzerOrBruiser ? 14 : 10) * sit.carrierDangerMultiplier;

    score += (startCarrierDist - carrierDist) * interceptWeight;

    const chebToCarrier = chebyshevDistance(coord, sit.playerCarrier.position);
    if (chebToCarrier === 1 && tile.elevation === sit.playerCarrier.elevation) {
      score += 48 * sit.carrierDangerMultiplier;
      if (hasPassive(unit, 'lockdown_zone')) score += 28;
      if (hasPassive(unit, 'mag_catcher')) score += 16;
    } else if (chebToCarrier <= 3 && getUnitAbilityId(unit) === 'sky_dive_tackle') {
      score += 24 * sit.carrierDangerMultiplier;
    }

    const carrierGoalDist = getMapDistance(
      sit.distToPlayerGoal,
      sit.playerCarrier.position,
      sit.playerGoalTiles.map((t) => t.coord),
    );
    const tileGoalDist = getMapDistance(
      sit.distToPlayerGoal,
      coord,
      sit.playerGoalTiles.map((t) => t.coord),
    );
    if (tileGoalDist < carrierGoalDist && chebToCarrier <= 4) {
      score += 18 * sit.carrierDangerMultiplier;
    }

    score += scoreTileSafety(board, units, unit, coord, tile.elevation, sit) * 0.4;
  } else if (sit.ownFlagReturnedNeeded) {
    const dropDist = getMapDistance(sit.distToOwnDroppedFlag, coord, [ownFlag.position]);
    const startDropDist = getMapDistance(sit.distToOwnDroppedFlag, unit.position, [
      ownFlag.position,
    ]);
    score += (startDropDist - dropDist) * 16;
  } else if (!sit.aiCarrier && enemyFlag.status !== 'CARRIED') {
    const flagDist = getMapDistance(sit.distToEnemyFlag, coord, [enemyFlag.position]);
    const startFlagDist = getMapDistance(sit.distToEnemyFlag, unit.position, [
      enemyFlag.position,
    ]);

    if (unit.role === 'STRIKER' || unit.role === 'QUARTERBACK') {
      score += (startFlagDist - flagDist) * 13;
    } else if (unit.role === 'BLITZER') {
      score += (startFlagDist - flagDist) * 9;
    } else if (unit.role === 'ENFORCER') {
      score += (startFlagDist - flagDist) * 7;
      score += Math.max(0, 5 - Math.abs(coord.x - 7.5)) * 2.5;
    } else if (unit.role === 'WARDEN') {
      const distHome = chebyshevDistance(coord, ownFlag.homePosition);
      score += Math.max(0, 5 - Math.abs(distHome - 2.5)) * 5;
      if (coord.x <= ownFlag.homePosition.x) score += 6;
    } else if (unit.role === 'SUPPORT') {
      score += Math.max(0, 4 - Math.abs(coord.x - 9.5)) * 2.5;
    }
  } else if (sit.aiCarrier) {
    const carrierDist = chebyshevDistance(coord, sit.aiCarrier.position);
    if (unit.role === 'STRIKER' || unit.role === 'QUARTERBACK') {
      const myGoalDist = getMapDistance(
        sit.distToAiGoal,
        coord,
        sit.aiGoalTiles.map((t) => t.coord),
      );
      const carrierGoalDist = getMapDistance(
        sit.distToAiGoal,
        sit.aiCarrier.position,
        sit.aiGoalTiles.map((t) => t.coord),
      );
      if (myGoalDist < carrierGoalDist && carrierDist <= 6) {
        score += 22;
      }
    } else if (carrierDist <= 3) {
      score += 12;
    }
  }

  // 4. Verticalità / High Ground & Controllo Zone Speciali
  score += tile.elevation * (hasPassive(unit, 'aerial_superiority') ? 5.5 : 3.4);

  for (const enemy of sit.activePlayerUnits) {
    const d = chebyshevDistance(coord, enemy.position);
    if (d <= 2 && tile.elevation > enemy.elevation) {
      score += 6;
    }
  }

  if (tile.specialZone === 'ARCANE_NODE') {
    const hasCooldown = Object.values(unit.cooldowns).some((cd) => cd > 0);
    if (unit.stats.hp < unit.stats.maxHp) score += 16;
    if (hasCooldown) score += 12;
  }

  if (hasPassive(unit, 'data_link')) {
    for (const ally of sit.aiUnits) {
      if (ally.id === unit.id) continue;
      if (
        (ally.hasFlag || getUnitAbilityId(ally) === 'mag_cannon_pass') &&
        chebyshevDistance(coord, ally.position) <= 2
      ) {
        score += 12;
      }
    }
  }

  if (
    hasPassive(unit, 'reactive_plating') &&
    (chebyshevDistance(coord, sit.state.flags.PLAYER.position) <= 3 ||
      chebyshevDistance(coord, sit.state.flags.AI.position) <= 3)
  ) {
    score += 10;
  }

  if (hasPassive(unit, 'tailwind_aura')) {
    let buffedAllies = 0;
    for (const ally of sit.aiUnits) {
      if (
        ally.id !== unit.id &&
        !ally.hasMoved &&
        !ally.hasActed &&
        chebyshevDistance(coord, ally.position) <= 2
      ) {
        buffedAllies += 1;
      }
    }
    score += Math.min(2, buffedAllies) * 6;
  }

  return score;
}

export function scoreBlockAction(
  sit: MatchSituation,
  attacker: UnitInstance,
  attackerCoord: GridCoord,
  attackerElev: TileData['elevation'],
  enemy: UnitInstance,
): number {
  const { board, isOverdriveActive } = sit.state;
  const { virtualUnit, virtualUnits } = createVirtualUnitSnapshot(
    sit.state.units,
    attacker,
    attackerCoord,
    attackerElev,
  );

  const preview = previewBlock(
    virtualUnits,
    virtualUnit,
    enemy,
    sit.state.flags,
    isOverdriveActive,
  );
  if (!preview.valid) return -9999;

  if (virtualUnit.hasFlag) {
    if (!enemy.hasFlag && preview.expectedDamage < enemy.stats.hp) {
      return -40;
    }
  }

  let score =
    preview.expectedDamage * 9 +
    (preview.knockdownChancePercent / 100) * 28 +
    preview.highGroundBonus * 6 +
    preview.aerialSuperiorityBonus * 5 +
    preview.attackerSupport * 6;

  if (preview.reactivePlatingReflectDamage > 0) {
    score -= attacker.stats.hp <= preview.reactivePlatingReflectDamage ? 220 : 8;
  }

  if (enemy.stats.hp <= preview.expectedDamage) {
    score += 48;
  }

  if (enemy.hasFlag) {
    score += (70 + preview.knockdownChancePercent * 0.9) * sit.carrierDangerMultiplier;
  }

  if (preview.pushChancePercent > 0 && !preview.heavyChassisBlocksPush) {
    const push = previewPush(board, virtualUnits, attackerCoord, enemy, {
      stepsCount: 1,
      attackerEffectiveFor: getEffectiveFor(virtualUnit, sit.state.flags),
      decoys: sit.state.decoys,
      flags: sit.state.flags,
      isOverdrive: isOverdriveActive,
    });
    const pushProb = preview.pushChancePercent / 100;
    if (push.fallDamage > 0) {
      score += (42 + push.fallDamage * 9 + (enemy.hasFlag ? 90 : 0)) * pushProb;
    }
    if (push.plasmaDamage > 0) {
      const lethal = enemy.stats.hp <= preview.expectedDamage + push.plasmaDamage;
      score += (38 + (isOverdriveActive ? 10 : 0) + (lethal ? 30 : 0)) * pushProb;
    }
    if (push.crushDamage > 0) {
      score += 12 * pushProb;
    }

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
      if (afterD < beforeD) {
        score -= 30 * pushProb;
      } else if (afterD > beforeD) {
        score += 18 * pushProb;
      }
    }
  }

  if (preview.attackerEffectiveFor + 1 < preview.defenderEffectiveFor && !enemy.hasFlag) {
    score -= 18;
  }

  return score;
}

export function scorePassAction(
  sit: MatchSituation,
  passer: UnitInstance,
  passerCoord: GridCoord,
  passerElev: TileData['elevation'],
  receiver: UnitInstance,
  useMagCannon: boolean,
): { valid: boolean; score: number } {
  const { board, units } = sit.state;
  const { virtualUnit, virtualUnits } = createVirtualUnitSnapshot(
    units,
    passer,
    passerCoord,
    passerElev,
    { hasFlag: true },
  );

  const evalRes = evaluateFlagPass(board, virtualUnits, virtualUnit, receiver, {
    ignoreDistancePenalty: useMagCannon,
    maxRange: useMagCannon ? MAX_MAG_CANNON_PASS_RANGE : undefined,
    decoys: sit.state.decoys,
  });

  if (!evalRes.valid) return { valid: false, score: -9999 };

  const receiverTile = getTile(board, receiver.position);
  if (!receiverTile) return { valid: false, score: -9999 };

  const receiverGoalDist = getMapDistance(
    sit.distToAiGoal,
    receiver.position,
    sit.aiGoalTiles.map((t) => t.coord),
  );
  const passerGoalDist = getMapDistance(
    sit.distToAiGoal,
    passerCoord,
    sit.aiGoalTiles.map((t) => t.coord),
  );

  if (isAiGoalTile(receiverTile) && sit.ownFlagAtBase) {
    const score = 1100 * (evalRes.chancePercent / 100);
    return { valid: true, score };
  }

  const receiverThreat =
    getThreateningEnemies(board, virtualUnits, receiver.position, 'AI').length +
    getThreateningDecoys(board, sit.state.decoys, receiver.position, 'AI').length;
  const passerThreat =
    getThreateningEnemies(board, virtualUnits, passerCoord, 'AI').length +
    getThreateningDecoys(board, sit.state.decoys, passerCoord, 'AI').length;

  if (!evalRes.isHandoff && evalRes.chancePercent < 62 && passerThreat < 2) {
    return { valid: true, score: -40 };
  }
  if (receiverThreat > 0 && receiverGoalDist >= passerGoalDist) {
    return { valid: true, score: -35 };
  }

  let score = 0;
  const progressGain = passerGoalDist - receiverGoalDist;
  if (progressGain >= 2) {
    score += progressGain * 14;
  } else if (passerThreat >= 1 && receiverThreat === 0) {
    score += 38;
  } else if (receiver.role === 'STRIKER' && passer.role !== 'STRIKER' && progressGain >= 0) {
    score += 24;
  } else {
    return { valid: true, score: -25 };
  }

  if (evalRes.isHandoff) {
    score += 25;
  } else {
    score += (evalRes.chancePercent - 65) * 0.8;
  }
  if (receiverThreat > 0) score -= receiverThreat * 28;
  if (!receiver.hasMoved) score += 16;

  return { valid: true, score };
}
