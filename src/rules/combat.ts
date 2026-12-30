import { getFallImpactDamage } from '../board/constants';
import { getDeployableTiles, getTile } from '../board/mapGenerator';
import type {
  ElevationLevel,
  FlagState,
  GridCoord,
  MirageDecoy,
  TeamId,
  TileData,
  UnitInstance,
} from '../types/game';
import {
  dropCarriedFlag,
  resolveTileFlagInteraction,
  triggerMagCatcherOnDroppedFlags,
} from './flagRules';
import {
  type RngFn,
  areAdjacent,
  buildOccupiedCoordsSet,
  getDecoyAt,
  getEffectiveArm,
  getEffectiveFor,
  getEffectivePlasmaDamage,
  getUnitAt,
  hasPassive,
  isUnitActive,
  isUnitOnField,
  rollPercent,
  syncCarriedFlagPosition,
  syncUnitElevationFromBoard,
} from './helpers';

export const KO_DURATION_TURNS = 2;

export interface DamageResult {
  damageDealt: number;
  remainingHp: number;
  triggeredKO: boolean;
  droppedFlag: boolean;
  logMessages: string[];
}

export interface PushOptions {
  stepsCount?: number;
  attackerEffectiveFor?: number;
  ignoreHeavyChassis?: boolean;
  decoys?: ReadonlyArray<MirageDecoy>;
  flags?: Record<TeamId, FlagState>;
  /** Se true, applica il bonus +1 danno Plasma di Arena Overdrive. */
  isOverdrive?: boolean;
}

export interface PushPreviewStep {
  from: GridCoord;
  to: GridCoord;
  blockedByObstacle: boolean;
  crushDamage: number;
  fallDistance: number;
  fallDamage: number;
  plasmaDamage: number;
  causedFallKnockdown: boolean;
}

export interface PushPreview {
  pushBlocked: boolean;
  stepsCompleted: number;
  finalCoord: GridCoord;
  finalElevation: ElevationLevel;
  crushDamage: number;
  fallDamage: number;
  plasmaDamage: number;
  causedFallKnockdown: boolean;
  steps: PushPreviewStep[];
}

export interface PushStepOutcome {
  from: GridCoord;
  to: GridCoord;
  blockedByObstacle: boolean;
  crushDamage: number;
  fallDistance: number;
  fallDamage: number;
  plasmaDamage: number;
  knockedDownByFall: boolean;
}

export interface PushResult {
  pushed: boolean;
  blockedByHeavyChassis: boolean;
  stepsCompleted: number;
  finalCoord: GridCoord;
  totalHazardDamage: number;
  knockedDown: boolean;
  triggeredKO: boolean;
  droppedFlag: boolean;
  steps: PushStepOutcome[];
  logMessages: string[];
}

export interface BlockPreview {
  valid: boolean;
  reason?: string;
  attackerEffectiveFor: number;
  defenderEffectiveFor: number;
  highGroundBonus: number;
  attackerSupport: number;
  defenderSupport: number;
  aerialSuperiorityBonus: number;
  reactivePlatingReflectDamage: number;
  expectedDamage: number;
  pushChancePercent: number;
  knockdownChancePercent: number;
  heavyChassisBlocksPush: boolean;
}

export interface BlockResult extends BlockPreview {
  executed: boolean;
  damageResult: DamageResult | null;
  pushResult: PushResult | null;
  knockedDown: boolean;
  knockdownRoll: number | null;
  scoredPointByTeam: TeamId | null;
  logMessages: string[];
}

export interface KoRecoveryEvent {
  unitId: string;
  unitName: string;
  team: TeamId;
  respawnCoord: GridCoord | null;
  stillWaitingTurns: number;
}

/**
 * Applica un danno diretto a un'unità gestendo riduzione a 0 HP, caduta bandiera e KO Temporaneo (2 turni).
 */
export function applyDamageToUnit(
  unit: UnitInstance,
  rawAmount: number,
  flags: Record<TeamId, FlagState>,
  sourceLabel = 'impatto',
): DamageResult {
  const logs: string[] = [];
  if (!isUnitOnField(unit) || rawAmount <= 0) {
    return {
      damageDealt: 0,
      remainingHp: unit.stats.hp,
      triggeredKO: false,
      droppedFlag: false,
      logMessages: logs,
    };
  }

  const damageDealt = Math.max(0, Math.round(rawAmount));
  unit.stats.hp = Math.max(0, unit.stats.hp - damageDealt);
  logs.push(`${unit.name} subisce ${damageDealt} danni (${sourceLabel}) [HP ${unit.stats.hp}/${unit.stats.maxHp}].`);

  let triggeredKO = false;
  let droppedFlag = false;

  if (unit.stats.hp === 0) {
    triggeredKO = true;
    unit.koTimer = KO_DURATION_TURNS;
    unit.isKnockedDown = false;
    unit.hasMoved = true;
    unit.hasActed = true;

    if (unit.hasFlag) {
      dropCarriedFlag(unit, flags);
      droppedFlag = true;
      logs.push(`${unit.name} va KO e lascia cadere la bandiera a (${unit.position.x}, ${unit.position.z})!`);
    } else {
      logs.push(`${unit.name} è in KO Temporaneo per ${KO_DURATION_TURNS} turni!`);
    }
  }

  return {
    damageDealt,
    remainingHp: unit.stats.hp,
    triggeredKO,
    droppedFlag,
    logMessages: logs,
  };
}

/**
 * Applica lo stato Knockdown a un'unità, facendo cadere l'eventuale bandiera trasportata.
 */
export function applyKnockdown(
  unit: UnitInstance,
  flags: Record<TeamId, FlagState>,
): boolean {
  if (!isUnitOnField(unit)) {
    return false;
  }
  unit.isKnockedDown = true;
  if (unit.hasFlag) {
    dropCarriedFlag(unit, flags);
    return true;
  }
  return false;
}

/**
 * Rialza un'unità atterrata all'inizio della sua attivazione di movimento.
 * Restituisce i punti MOV residui dopo il costo di rialzo (min 0).
 */
export function standUpUnit(unit: UnitInstance): {
  stoodUp: boolean;
  movCost: number;
  remainingMov: number;
} {
  if (!isUnitOnField(unit) || !unit.isKnockedDown) {
    return {
      stoodUp: false,
      movCost: 0,
      remainingMov: unit.stats.mov,
    };
  }

  const movCost = Math.min(2, unit.stats.mov);
  unit.isKnockedDown = false;
  const remainingMov = Math.max(0, unit.stats.mov - movCost);
  if (remainingMov === 0) {
    unit.hasMoved = true;
  }

  return {
    stoodUp: true,
    movCost,
    remainingMov,
  };
}

/**
 * Aggiorna il timer KO delle unità di una squadra e rientra in zona base quelle pronte.
 */
export function tickTeamKoRecovery(
  board: TileData[][],
  units: UnitInstance[],
  team: TeamId,
  decoys: ReadonlyArray<MirageDecoy> = [],
): KoRecoveryEvent[] {
  const events: KoRecoveryEvent[] = [];
  const deployTiles = getDeployableTiles(board, team);
  const occupied = buildOccupiedCoordsSet(units, undefined, decoys);

  for (const unit of units) {
    if (unit.team !== team || unit.koTimer <= 0) continue;

    unit.koTimer = Math.max(0, unit.koTimer - 1);
    if (unit.koTimer === 0) {
      const freeTile =
        deployTiles.find(
          (tile) => !occupied.has(`${tile.coord.x},${tile.coord.z}`),
        ) ?? deployTiles[0];

      if (freeTile) {
        unit.position = { ...freeTile.coord };
        unit.elevation = freeTile.elevation;
        occupied.add(`${freeTile.coord.x},${freeTile.coord.z}`);
      }

      unit.stats.hp = unit.stats.maxHp;
      unit.isKnockedDown = false;
      unit.hasMoved = false;
      unit.hasActed = false;
      unit.hasFlag = false;
      unit.armBonus = 0;
      unit.movPenalty = 0;
      unit.ignoreTackleZones = false;

      events.push({
        unitId: unit.id,
        unitName: unit.name,
        team,
        respawnCoord: freeTile ? { ...freeTile.coord } : null,
        stillWaitingTurns: 0,
      });
    } else {
      events.push({
        unitId: unit.id,
        unitName: unit.name,
        team,
        respawnCoord: null,
        stillWaitingTurns: unit.koTimer,
      });
    }
  }

  return events;
}

function getPushCandidates(
  current: GridCoord,
  dx: number,
  dz: number,
): GridCoord[] {
  const primary: GridCoord = { x: current.x + dx, z: current.z + dz };
  const candidates: GridCoord[] = [primary];

  if (dx !== 0 && dz !== 0) {
    candidates.push({ x: current.x + dx, z: current.z });
    candidates.push({ x: current.x, z: current.z + dz });
  } else if (dx !== 0) {
    candidates.push({ x: current.x + dx, z: current.z - 1 });
    candidates.push({ x: current.x + dx, z: current.z + 1 });
  } else if (dz !== 0) {
    candidates.push({ x: current.x - 1, z: current.z + dz });
    candidates.push({ x: current.x + 1, z: current.z + dz });
  }

  return candidates;
}

/**
 * Verifica canonica della passiva Heavy Chassis:
 * un'unità con `heavy_chassis` è immune alle spinte/trascinamenti provenienti
 * da un'unità con `FOR` effettiva inferiore.
 */
export function isBlockedByHeavyChassis(
  defender: UnitInstance,
  attackerEffectiveFor: number | undefined,
  flags?: Record<TeamId, FlagState>,
  ignoreHeavyChassis = false,
): boolean {
  if (ignoreHeavyChassis || attackerEffectiveFor === undefined) {
    return false;
  }
  return (
    hasPassive(defender, 'heavy_chassis') &&
    attackerEffectiveFor < getEffectiveFor(defender, flags)
  );
}

/**
 * Calcola in modo puro (senza mutare board, unità o bandiere) la traiettoria
 * e i danni attesi di una spinta di `stepsCount` caselle.
 */
export function previewPush(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  sourceCoord: GridCoord,
  defender: UnitInstance,
  options: PushOptions = {},
): PushPreview {
  const stepsCount = Math.max(1, options.stepsCount ?? 1);
  const decoys = options.decoys ?? [];

  if (!isUnitOnField(defender)) {
    return {
      pushBlocked: false,
      stepsCompleted: 0,
      finalCoord: { ...defender.position },
      finalElevation: defender.elevation,
      crushDamage: 0,
      fallDamage: 0,
      plasmaDamage: 0,
      causedFallKnockdown: false,
      steps: [],
    };
  }

  if (
    isBlockedByHeavyChassis(
      defender,
      options.attackerEffectiveFor,
      options.flags,
      options.ignoreHeavyChassis,
    )
  ) {
    return {
      pushBlocked: true,
      stepsCompleted: 0,
      finalCoord: { ...defender.position },
      finalElevation: defender.elevation,
      crushDamage: 0,
      fallDamage: 0,
      plasmaDamage: 0,
      causedFallKnockdown: false,
      steps: [],
    };
  }

  const dx = Math.sign(defender.position.x - sourceCoord.x);
  const dz = Math.sign(defender.position.z - sourceCoord.z);
  let curPos = { ...defender.position };
  let curElev: ElevationLevel = defender.elevation;
  let simulatedHp = defender.stats.hp;
  let stepsCompleted = 0;
  let crushDamage = 0;
  let fallDamage = 0;
  let plasmaDamage = 0;
  let causedFallKnockdown = false;
  const steps: PushPreviewStep[] = [];

  for (let i = 0; i < stepsCount; i++) {
    if (simulatedHp <= 0) break;

    const curTile = getTile(board, curPos);
    if (!curTile) break;

    const candidates = getPushCandidates(curPos, dx, dz);
    let chosenTile: TileData | null = null;

    for (const candidate of candidates) {
      const tile = getTile(board, candidate);
      if (!tile || tile.hasPillar) continue;
      const occupant = getUnitAt(units, candidate);
      if (occupant && occupant.id !== defender.id) continue;
      if (getDecoyAt(decoys, candidate)) continue;
      // Non si può spingere verso l'alto su un muro/dislivello >= +2
      if (tile.elevation - curTile.elevation > 1) continue;
      chosenTile = tile;
      break;
    }

    if (!chosenTile) {
      crushDamage += 1;
      simulatedHp = Math.max(0, simulatedHp - 1);
      steps.push({
        from: { ...curPos },
        to: { ...curPos },
        blockedByObstacle: true,
        crushDamage: 1,
        fallDistance: 0,
        fallDamage: 0,
        plasmaDamage: 0,
        causedFallKnockdown: false,
      });
      break;
    }

    const from = { ...curPos };
    const dropLevels = curTile.elevation - chosenTile.elevation;
    curPos = { ...chosenTile.coord };
    curElev = chosenTile.elevation;
    stepsCompleted += 1;

    let stepFallDamage = 0;
    let stepFallKnockdown = false;
    if (dropLevels >= 2) {
      stepFallDamage = getFallImpactDamage(dropLevels);
      fallDamage += stepFallDamage;
      simulatedHp = Math.max(0, simulatedHp - stepFallDamage);
      if (simulatedHp > 0) {
        stepFallKnockdown = true;
        causedFallKnockdown = true;
      }
    }

    let stepPlasmaDamage = 0;
    if (simulatedHp > 0 && chosenTile.specialZone === 'PLASMA_HAZARD') {
      stepPlasmaDamage = getEffectivePlasmaDamage(options.isOverdrive);
      plasmaDamage += stepPlasmaDamage;
      simulatedHp = Math.max(0, simulatedHp - stepPlasmaDamage);
    }

    steps.push({
      from,
      to: { ...curPos },
      blockedByObstacle: false,
      crushDamage: 0,
      fallDistance: dropLevels >= 2 ? dropLevels : 0,
      fallDamage: stepFallDamage,
      plasmaDamage: stepPlasmaDamage,
      causedFallKnockdown: stepFallKnockdown,
    });
  }

  return {
    pushBlocked: false,
    stepsCompleted,
    finalCoord: curPos,
    finalElevation: curElev,
    crushDamage,
    fallDamage,
    plasmaDamage,
    causedFallKnockdown,
    steps,
  };
}

/**
 * Spinge `defender` lontano da `sourceCoord` per `stepsCount` caselle (default 1),
 * riusando `previewPush()` e applicando Heavy Chassis, collisioni, cadute e Plasma Hazard.
 */
export function pushUnit(
  board: TileData[][],
  units: UnitInstance[],
  flags: Record<TeamId, FlagState>,
  defender: UnitInstance,
  sourceCoord: GridCoord,
  options: Omit<PushOptions, 'flags'> = {},
): PushResult {
  const logs: string[] = [];

  if (!isUnitOnField(defender)) {
    return {
      pushed: false,
      blockedByHeavyChassis: false,
      stepsCompleted: 0,
      finalCoord: { ...defender.position },
      totalHazardDamage: 0,
      knockedDown: defender.isKnockedDown,
      triggeredKO: false,
      droppedFlag: false,
      steps: [],
      logMessages: logs,
    };
  }

  const preview = previewPush(board, units, sourceCoord, defender, {
    ...options,
    flags,
  });

  if (preview.pushBlocked) {
    logs.push(
      `${defender.name} resiste alla spinta grazie a Heavy Chassis (FOR ${options.attackerEffectiveFor} < ${getEffectiveFor(defender, flags)}).`,
    );
    return {
      pushed: false,
      blockedByHeavyChassis: true,
      stepsCompleted: 0,
      finalCoord: { ...defender.position },
      totalHazardDamage: 0,
      knockedDown: defender.isKnockedDown,
      triggeredKO: false,
      droppedFlag: false,
      steps: [],
      logMessages: logs,
    };
  }

  const stepOutcomes: PushStepOutcome[] = [];
  let totalHazardDamage = 0;
  let knockedDown = defender.isKnockedDown;
  let triggeredKO = false;
  let droppedFlag = false;
  let stepsCompleted = 0;

  for (const plannedStep of preview.steps) {
    if (!isUnitOnField(defender)) break;

    if (plannedStep.blockedByObstacle) {
      // Impatto contro bordo, pilastro o altra unità -> +1 danno da schiacciamento
      const crushDmgResult = applyDamageToUnit(
        defender,
        plannedStep.crushDamage,
        flags,
        'impatto ostacolo',
      );
      totalHazardDamage += crushDmgResult.damageDealt;
      if (crushDmgResult.triggeredKO) triggeredKO = true;
      if (crushDmgResult.droppedFlag) droppedFlag = true;
      logs.push(...crushDmgResult.logMessages);

      stepOutcomes.push({
        from: { ...plannedStep.from },
        to: { ...plannedStep.to },
        blockedByObstacle: true,
        crushDamage: crushDmgResult.damageDealt,
        fallDistance: 0,
        fallDamage: 0,
        plasmaDamage: 0,
        knockedDownByFall: false,
      });
      break;
    }

    defender.position = { ...plannedStep.to };
    syncUnitElevationFromBoard(board, defender);
    syncCarriedFlagPosition(defender, flags);
    stepsCompleted += 1;

    let fallDamage = 0;
    let knockedDownByFall = false;
    if (plannedStep.fallDamage > 0) {
      const fallRes = applyDamageToUnit(
        defender,
        plannedStep.fallDamage,
        flags,
        `caduta -${plannedStep.fallDistance}`,
      );
      fallDamage = fallRes.damageDealt;
      totalHazardDamage += fallRes.damageDealt;
      if (fallRes.triggeredKO) triggeredKO = true;
      if (fallRes.droppedFlag) droppedFlag = true;
      logs.push(...fallRes.logMessages);

      if (isUnitOnField(defender)) {
        const droppedOnFall = applyKnockdown(defender, flags);
        if (droppedOnFall) droppedFlag = true;
        knockedDown = true;
        knockedDownByFall = true;
        logs.push(`${defender.name} atterra violentemente ed è Knockdown!`);
      }
    }

    let plasmaDamage = 0;
    if (isUnitOnField(defender) && plannedStep.plasmaDamage > 0) {
      const plasmaRes = applyDamageToUnit(
        defender,
        plannedStep.plasmaDamage,
        flags,
        'Plasma Hazard',
      );
      plasmaDamage = plasmaRes.damageDealt;
      totalHazardDamage += plasmaRes.damageDealt;
      if (plasmaRes.triggeredKO) triggeredKO = true;
      if (plasmaRes.droppedFlag) droppedFlag = true;
      logs.push(...plasmaRes.logMessages);
    }

    stepOutcomes.push({
      from: { ...plannedStep.from },
      to: { ...plannedStep.to },
      blockedByObstacle: false,
      crushDamage: 0,
      fallDistance: plannedStep.fallDistance,
      fallDamage,
      plasmaDamage,
      knockedDownByFall,
    });
  }

  return {
    pushed: stepsCompleted > 0,
    blockedByHeavyChassis: false,
    stepsCompleted,
    finalCoord: { ...defender.position },
    totalHazardDamage,
    knockedDown,
    triggeredKO,
    droppedFlag,
    steps: stepOutcomes,
    logMessages: logs,
  };
}

function countAdjacentAssist(
  units: ReadonlyArray<UnitInstance>,
  team: TeamId,
  aroundCoord: GridCoord,
  requiredElevation: TileData['elevation'],
  excludeUnitId: string,
): number {
  let assist = 0;
  for (const unit of units) {
    if (unit.id === excludeUnitId || unit.team !== team) continue;
    if (!isUnitActive(unit)) continue;
    if (unit.elevation !== requiredElevation) continue;
    if (areAdjacent(unit.position, aroundCoord)) {
      assist += 1;
    }
  }
  return Math.min(2, assist);
}

/**
 * Calcola l'anteprima deterministica di un Placcaggio / Block tra `attacker` e `defender`.
 */
export function previewBlock(
  units: ReadonlyArray<UnitInstance>,
  attacker: UnitInstance,
  defender: UnitInstance,
  flags?: Record<TeamId, FlagState>,
  isOverdrive = false,
): BlockPreview {
  if (!isUnitActive(attacker)) {
    return {
      valid: false,
      reason: 'L’attaccante non è attivo o è atterrato.',
      attackerEffectiveFor: 0,
      defenderEffectiveFor: 0,
      highGroundBonus: 0,
      attackerSupport: 0,
      defenderSupport: 0,
      aerialSuperiorityBonus: 0,
      reactivePlatingReflectDamage: 0,
      expectedDamage: 0,
      pushChancePercent: 0,
      knockdownChancePercent: 0,
      heavyChassisBlocksPush: false,
    };
  }

  if (!isUnitOnField(defender) || attacker.team === defender.team) {
    return {
      valid: false,
      reason: 'Bersaglio nemico non valido.',
      attackerEffectiveFor: 0,
      defenderEffectiveFor: 0,
      highGroundBonus: 0,
      attackerSupport: 0,
      defenderSupport: 0,
      aerialSuperiorityBonus: 0,
      reactivePlatingReflectDamage: 0,
      expectedDamage: 0,
      pushChancePercent: 0,
      knockdownChancePercent: 0,
      heavyChassisBlocksPush: false,
    };
  }

  if (!areAdjacent(attacker.position, defender.position)) {
    return {
      valid: false,
      reason: 'Il bersaglio deve essere adiacente per il placcaggio.',
      attackerEffectiveFor: 0,
      defenderEffectiveFor: 0,
      highGroundBonus: 0,
      attackerSupport: 0,
      defenderSupport: 0,
      aerialSuperiorityBonus: 0,
      reactivePlatingReflectDamage: 0,
      expectedDamage: 0,
      pushChancePercent: 0,
      knockdownChancePercent: 0,
      heavyChassisBlocksPush: false,
    };
  }

  if (Math.abs(attacker.elevation - defender.elevation) > 1) {
    return {
      valid: false,
      reason: 'Dislivello eccessivo per un placcaggio ravvicinato.',
      attackerEffectiveFor: 0,
      defenderEffectiveFor: 0,
      highGroundBonus: 0,
      attackerSupport: 0,
      defenderSupport: 0,
      aerialSuperiorityBonus: 0,
      reactivePlatingReflectDamage: 0,
      expectedDamage: 0,
      pushChancePercent: 0,
      knockdownChancePercent: 0,
      heavyChassisBlocksPush: false,
    };
  }

  const highGroundBonus =
    attacker.elevation > defender.elevation
      ? Math.min(2, attacker.elevation - defender.elevation)
      : 0;
  const attackerSupport = countAdjacentAssist(
    units,
    attacker.team,
    defender.position,
    defender.elevation,
    attacker.id,
  );
  const defenderSupport = countAdjacentAssist(
    units,
    defender.team,
    attacker.position,
    attacker.elevation,
    defender.id,
  );

  const attackerBaseFor = getEffectiveFor(attacker, flags);
  const defenderBaseFor = getEffectiveFor(defender, flags);
  const attackerEffectiveFor = attackerBaseFor + highGroundBonus + attackerSupport;
  const defenderEffectiveFor = defenderBaseFor + defenderSupport;
  const forDelta = attackerEffectiveFor - defenderEffectiveFor;

  // Passiva Aerial Superiority (Freya): +2 danno extra da High Ground
  const aerialSuperiorityBonus =
    hasPassive(attacker, 'aerial_superiority') && attacker.elevation > defender.elevation
      ? 2
      : 0;

  // Passiva Reactive Plating (Vexx): riflette 1 danno agli attaccanti in mischia
  const reactivePlatingReflectDamage = hasPassive(defender, 'reactive_plating') ? 1 : 0;

  const armMitigation = Math.floor(getEffectiveArm(defender, isOverdrive) / 2);

  let expectedDamage: number;
  let pushChancePercent: number;
  let knockdownChancePercent: number;

  if (forDelta > 0) {
    expectedDamage = Math.max(1, 2 + forDelta + aerialSuperiorityBonus - armMitigation);
    pushChancePercent = 100;
    knockdownChancePercent = Math.min(95, 55 + forDelta * 15);
  } else if (forDelta === 0) {
    expectedDamage = Math.max(1, 2 + aerialSuperiorityBonus - armMitigation);
    pushChancePercent = 100;
    knockdownChancePercent = 40;
  } else {
    expectedDamage = Math.max(1, 1 + aerialSuperiorityBonus - Math.floor(armMitigation / 2));
    pushChancePercent = Math.max(20, 50 + forDelta * 15);
    knockdownChancePercent = Math.max(10, 25 + forDelta * 10);
  }

  const heavyChassisBlocksPush = isBlockedByHeavyChassis(
    defender,
    attackerBaseFor,
    flags,
  );

  if (heavyChassisBlocksPush) {
    pushChancePercent = 0;
  }

  return {
    valid: true,
    attackerEffectiveFor,
    defenderEffectiveFor,
    highGroundBonus,
    attackerSupport,
    defenderSupport,
    aerialSuperiorityBonus,
    reactivePlatingReflectDamage,
    expectedDamage,
    pushChancePercent,
    knockdownChancePercent,
    heavyChassisBlocksPush,
  };
}

/**
 * Risolve un Placcaggio / Block completo con confronto FOR, danno ridotto da ARM,
 * spinta di 1 casella (con caduta / plasma) e possibile Knockdown.
 */
export function resolveBlock(
  board: TileData[][],
  units: UnitInstance[],
  flags: Record<TeamId, FlagState>,
  attacker: UnitInstance,
  defender: UnitInstance,
  options: {
    scores?: Record<TeamId, number>;
    rng?: RngFn;
    consumeAction?: boolean;
    decoys?: ReadonlyArray<MirageDecoy>;
    isOverdrive?: boolean;
  } = {},
): BlockResult {
  const preview = previewBlock(units, attacker, defender, flags, options.isOverdrive);
  if (!preview.valid) {
    return {
      ...preview,
      executed: false,
      damageResult: null,
      pushResult: null,
      knockedDown: false,
      knockdownRoll: null,
      scoredPointByTeam: null,
      logMessages: preview.reason ? [preview.reason] : [],
    };
  }

  const rng = options.rng ?? Math.random;
  const consumeAction = options.consumeAction ?? true;
  const logs: string[] = [];

  if (consumeAction) {
    attacker.hasActed = true;
  }

  const attackerOrigin = { ...attacker.position };
  const attackerBaseFor = getEffectiveFor(attacker, flags);
  const damageResult = applyDamageToUnit(
    defender,
    preview.expectedDamage,
    flags,
    `placcaggio di ${attacker.name} (FOR ${preview.attackerEffectiveFor} vs ${preview.defenderEffectiveFor})`,
  );
  logs.push(...damageResult.logMessages);

  let pushResult: PushResult | null = null;
  let knockedDown = defender.isKnockedDown;
  let knockdownRoll: number | null = null;
  let scoredPointByTeam: TeamId | null = null;

  if (preview.reactivePlatingReflectDamage > 0 && isUnitOnField(attacker)) {
    const reflectRes = applyDamageToUnit(
      attacker,
      preview.reactivePlatingReflectDamage,
      flags,
      `Reactive Plating di ${defender.name}`,
    );
    logs.push(...reflectRes.logMessages);
  }

  if (isUnitOnField(defender)) {
    const shouldPush =
      preview.pushChancePercent === 100 ||
      rollPercent(preview.pushChancePercent, rng).success;

    if (shouldPush || preview.heavyChassisBlocksPush) {
      pushResult = pushUnit(board, units, flags, defender, attackerOrigin, {
        stepsCount: 1,
        attackerEffectiveFor: attackerBaseFor,
        decoys: options.decoys,
        isOverdrive: options.isOverdrive,
      });
      logs.push(...pushResult.logMessages);
      if (pushResult.knockedDown) {
        knockedDown = true;
      }
    }

    if (isUnitOnField(defender) && !defender.isKnockedDown) {
      const kdCheck = rollPercent(preview.knockdownChancePercent, rng);
      knockdownRoll = kdCheck.roll;
      if (kdCheck.success) {
        const dropped = applyKnockdown(defender, flags);
        knockedDown = true;
        logs.push(
          `${defender.name} viene atterrato (Knockdown ${preview.knockdownChancePercent}%, roll ${kdCheck.roll})${
            dropped ? ' e lascia cadere la bandiera!' : '.'
          }`,
        );
      }
    }

    if (isUnitActive(defender)) {
      const flagRes = resolveTileFlagInteraction(board, defender, flags, options.scores);
      logs.push(...flagRes.logMessages);
      if (flagRes.scoredPointByTeam) {
        scoredPointByTeam = flagRes.scoredPointByTeam;
      }
    }
  }

  const magRes = triggerMagCatcherOnDroppedFlags(board, units, flags, options.scores);
  logs.push(...magRes.logMessages);
  if (magRes.scoredPointByTeam && !scoredPointByTeam) {
    scoredPointByTeam = magRes.scoredPointByTeam;
  }

  return {
    ...preview,
    executed: true,
    damageResult,
    pushResult,
    knockedDown,
    knockdownRoll,
    scoredPointByTeam,
    logMessages: logs,
  };
}
