import { getFallImpactDamage } from '../board/constants';
import { getTile } from '../board/mapGenerator';
import { findPath, hasLineOfSight } from '../board/pathfinding';
import type { PathStep } from '../board/pathfinding';
import { SPECIAL_ZONE_SPECS, coordKey } from '../board/specialZoneLogic';
import { getUnitActiveAbility } from '../entities/rosterPool';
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
  type KoRecoveryEvent,
  type PushResult,
  applyDamageToUnit,
  applyKnockdown,
  isBlockedByHeavyChassis,
  pushUnit,
  standUpUnit,
  tickTeamKoRecovery,
} from './combat';
import {
  MAX_MAG_CANNON_PASS_RANGE,
  executeFlagPass,
  resolveTileFlagInteraction,
  triggerMagCatcherOnDroppedFlags,
} from './flagRules';
import {
  type RngFn,
  type TemporaryBarrier,
  areAdjacent,
  buildOccupiedCoordsSet,
  chebyshevDistance,
  computeUnitTurnMovBudget,
  getDecoyAt,
  getEffectiveArm,
  getEffectiveFor,
  getUnitAt,
  hasClearStraightPath,
  hasPassive,
  isStraightLine,
  isUnitActive,
  isUnitOnField,
  sameCoord,
  syncCarriedFlagPosition,
  syncUnitElevationFromBoard,
} from './helpers';
import { type DodgeCheckResult, resolveDodgeCheck } from './tackleZones';

export type TectonicMode = 'RAISE' | 'LOWER' | 'BARRIER';

let mirageDecoySeq = 0;

function extractPushMetrics(pushRes: PushResult | null): {
  fallDistance: number;
  plasmaDamage: number;
  heavyChassisBlocked: boolean;
} {
  if (!pushRes) {
    return { fallDistance: 0, plasmaDamage: 0, heavyChassisBlocked: false };
  }
  return {
    fallDistance: pushRes.steps.reduce((acc, s) => Math.max(acc, s.fallDistance), 0),
    plasmaDamage: pushRes.steps.reduce((acc, s) => acc + s.plasmaDamage, 0),
    heavyChassisBlocked: pushRes.blockedByHeavyChassis,
  };
}

export interface MoveExecutionOptions {
  scores?: Record<TeamId, number>;
  rng?: RngFn;
  rollerBoostUsed?: boolean;
  preferSafePath?: boolean;
  /** Override opzionale del budget MOV (es. Scatto Extra +2 o MOV residui dopo rialzo). */
  movBudgetOverride?: number;
  /** Permette di eseguire uno spostamento anche se `hasMoved` è già true (es. Scatto Extra). */
  ignoreHasMoved?: boolean;
  /** Esche olografiche attive sull'arena. */
  decoys?: ReadonlyArray<MirageDecoy>;
}

export interface MoveExecutionResult {
  executed: boolean;
  reason?: string;
  stoodUpFirst: boolean;
  startCoord: GridCoord;
  finalCoord: GridCoord;
  completedSteps: PathStep[];
  dodgeChecks: DodgeCheckResult[];
  failedDodge: DodgeCheckResult | null;
  plasmaDamageTaken: number;
  triggeredKO: boolean;
  pickedUpFlag: boolean;
  returnedOwnFlag: boolean;
  scoredPointByTeam: TeamId | null;
  usedRollerBoost: boolean;
  logMessages: string[];
}

export interface AbilityStruckTarget {
  unitId: string;
  preCoord: GridCoord;
  preElev: ElevationLevel;
  postCoord: GridCoord;
  postElev: ElevationLevel;
  damageDealt: number;
  knockedDown: boolean;
  triggeredKO: boolean;
  fallDistance: number;
  plasmaDamage: number;
  heavyChassisBlocked: boolean;
}

export interface AbilityExecutionOptions {
  targetUnit?: UnitInstance | null;
  targetCoord?: GridCoord | null;
  landingCoord?: GridCoord | null;
  tectonicMode?: TectonicMode;
  temporaryBarriers?: TemporaryBarrier[];
  decoys?: MirageDecoy[];
  scores?: Record<TeamId, number>;
  rng?: RngFn;
}

export interface AbilityExecutionResult {
  executed: boolean;
  abilityId: string;
  abilityName: string;
  reason?: string;
  boardGeometryChanged: boolean;
  affectedCoords: GridCoord[];
  struckTargets: AbilityStruckTarget[];
  swappedTargetId?: string;
  reflectedDamage?: number;
  scoredPointByTeam: TeamId | null;
  logMessages: string[];
}

export interface TurnStartSummary {
  recoveredUnits: KoRecoveryEvent[];
  expiredBarriers: GridCoord[];
  expiredDecoys: GridCoord[];
  logMessages: string[];
}

export interface ArcaneNodeTriggerEvent {
  unitId: string;
  coord: GridCoord;
  elev: ElevationLevel;
  hpRestored: number;
  cooldownReduced: number;
}

export interface TurnEndSummary {
  arcaneHealedUnitIds: string[];
  arcaneNodeEvents: ArcaneNodeTriggerEvent[];
  logMessages: string[];
}

/**
 * Esegue il movimento completo di un'unità lungo il percorso A* 3D verso `targetCoord`,
 * risolvendo rialzo da Knockdown, Schivate (Dodge %), Zone Speciali e Cattura Bandiera.
 */
export function executeUnitMove(
  board: TileData[][],
  units: UnitInstance[],
  flags: Record<TeamId, FlagState>,
  unit: UnitInstance,
  targetCoord: GridCoord,
  options: MoveExecutionOptions = {},
): MoveExecutionResult {
  const startCoord = { ...unit.position };
  const logs: string[] = [];
  const decoys = options.decoys ?? [];

  if (!isUnitOnField(unit)) {
    return {
      executed: false,
      reason: 'Unità fuori campo (KO).',
      stoodUpFirst: false,
      startCoord,
      finalCoord: startCoord,
      completedSteps: [],
      dodgeChecks: [],
      failedDodge: null,
      plasmaDamageTaken: 0,
      triggeredKO: false,
      pickedUpFlag: false,
      returnedOwnFlag: false,
      scoredPointByTeam: null,
      usedRollerBoost: false,
      logMessages: ['Unità fuori campo (KO).'],
    };
  }

  if (unit.hasMoved && !options.ignoreHasMoved) {
    return {
      executed: false,
      reason: 'Movimento già consumato in questo turno.',
      stoodUpFirst: false,
      startCoord,
      finalCoord: startCoord,
      completedSteps: [],
      dodgeChecks: [],
      failedDodge: null,
      plasmaDamageTaken: 0,
      triggeredKO: false,
      pickedUpFlag: false,
      returnedOwnFlag: false,
      scoredPointByTeam: null,
      usedRollerBoost: false,
      logMessages: ['Movimento già consumato in questo turno.'],
    };
  }

  let stoodUpFirst = false;
  let availableMov = options.movBudgetOverride ?? computeUnitTurnMovBudget(units, unit);

  if (unit.isKnockedDown) {
    const turnMov = options.movBudgetOverride ?? computeUnitTurnMovBudget(units, unit);
    const standRes = standUpUnit(unit);
    stoodUpFirst = standRes.stoodUp;
    availableMov = Math.max(0, turnMov - standRes.movCost);
    logs.push(`${unit.name} si rialza da terra (costo ${standRes.movCost} MOV).`);
    if (availableMov <= 0) {
      unit.hasMoved = true;
      return {
        executed: true,
        stoodUpFirst,
        startCoord,
        finalCoord: { ...unit.position },
        completedSteps: [],
        dodgeChecks: [],
        failedDodge: null,
        plasmaDamageTaken: 0,
        triggeredKO: false,
        pickedUpFlag: false,
        returnedOwnFlag: false,
        scoredPointByTeam: null,
        usedRollerBoost: false,
        logMessages: logs,
      };
    }
  }

  const occupied = buildOccupiedCoordsSet(units, unit.id, decoys);
  const pathResult = findPath(board, startCoord, targetCoord, availableMov, {
    occupiedCoords: occupied,
    rollerBoostUsed: options.rollerBoostUsed,
    preferSafePath: options.preferSafePath,
    ignoreClimbPenalty: hasPassive(unit, 'feather_step'),
  });

  if (!pathResult || pathResult.path.length === 0) {
    return {
      executed: false,
      reason: 'Destinazione non raggiungibile con il budget MOV disponibile.',
      stoodUpFirst,
      startCoord,
      finalCoord: startCoord,
      completedSteps: [],
      dodgeChecks: [],
      failedDodge: null,
      plasmaDamageTaken: 0,
      triggeredKO: false,
      pickedUpFlag: false,
      returnedOwnFlag: false,
      scoredPointByTeam: null,
      usedRollerBoost: false,
      logMessages: [...logs, 'Destinazione non raggiungibile.'],
    };
  }

  const rng = options.rng ?? Math.random;
  const completedSteps: PathStep[] = [];
  const dodgeChecks: DodgeCheckResult[] = [];
  let failedDodge: DodgeCheckResult | null = null;
  let plasmaDamageTaken = 0;
  let triggeredKO = false;
  let pickedUpFlag = false;
  let returnedOwnFlag = false;
  let scoredPointByTeam: TeamId | null = null;
  let usedRollerBoost = options.rollerBoostUsed ?? false;
  let remainingBudget = availableMov;

  for (const step of pathResult.path) {
    const prevCoord = { ...unit.position };

    // Tiro Dodge quando si esce da una casella in Tackle Zone (non su Jump Pad / Warp)
    if (step.moveKind !== 'JUMP_PAD' && step.moveKind !== 'WARP_CONDUIT') {
      const dodge = resolveDodgeCheck(board, units, unit, prevCoord, step.coord, rng, decoys);
      if (dodge.triggered) {
        dodgeChecks.push(dodge);
        if (!dodge.success) {
          failedDodge = dodge;
          const dropped = applyKnockdown(unit, flags);
          logs.push(
            `${unit.name} fallisce la Schivata (${dodge.chancePercent}%, roll ${dodge.roll}) ed è Knockdown su (${prevCoord.x}, ${prevCoord.z})${
              dropped ? ' lasciando cadere la bandiera!' : '!'
            }`,
          );
          if (dropped) {
            const magRes = triggerMagCatcherOnDroppedFlags(board, units, flags, options.scores);
            logs.push(...magRes.logMessages);
            if (magRes.scoredPointByTeam) scoredPointByTeam = magRes.scoredPointByTeam;
          }
          break;
        }
        logs.push(
          `${unit.name} schiva la marcatura (${dodge.chancePercent}%, roll ${dodge.roll}).`,
        );
      }
    }

    // Avanzamento sulla casella successiva
    unit.position = { ...step.coord };
    unit.elevation = step.elevation;
    remainingBudget = Math.max(0, remainingBudget - step.stepCost);
    completedSteps.push(step);

    if (step.specialZoneTriggered === 'ROLLER_BOOST' && !usedRollerBoost) {
      usedRollerBoost = true;
      remainingBudget += SPECIAL_ZONE_SPECS.ROLLER_BOOST.movBonus ?? 2;
      logs.push(`${unit.name} attiva Roller-Boost (+2 MOV)!`);
    }

    if (step.plasmaDamage > 0) {
      const dmgRes = applyDamageToUnit(unit, step.plasmaDamage, flags, 'Plasma Hazard');
      plasmaDamageTaken += dmgRes.damageDealt;
      logs.push(...dmgRes.logMessages);
      if (dmgRes.droppedFlag) {
        const magRes = triggerMagCatcherOnDroppedFlags(board, units, flags, options.scores);
        logs.push(...magRes.logMessages);
        if (magRes.scoredPointByTeam) scoredPointByTeam = magRes.scoredPointByTeam;
      }
      if (dmgRes.triggeredKO) {
        triggeredKO = true;
        break;
      }
    }

    if (step.impactDamage > 0) {
      const fallRes = applyDamageToUnit(
        unit,
        step.impactDamage,
        flags,
        `caduta -${step.fallDistance}`,
      );
      logs.push(...fallRes.logMessages);
      if (fallRes.droppedFlag) {
        const magRes = triggerMagCatcherOnDroppedFlags(board, units, flags, options.scores);
        logs.push(...magRes.logMessages);
        if (magRes.scoredPointByTeam) scoredPointByTeam = magRes.scoredPointByTeam;
      }
      if (fallRes.triggeredKO) {
        triggeredKO = true;
        break;
      }
      if (step.requiresStabilityTest) {
        const dropped = applyKnockdown(unit, flags);
        logs.push(
          `${unit.name} subisce Knockdown da caduta${dropped ? ' e perde la bandiera!' : '.'}`,
        );
        if (dropped) {
          const magRes = triggerMagCatcherOnDroppedFlags(board, units, flags, options.scores);
          logs.push(...magRes.logMessages);
          if (magRes.scoredPointByTeam) scoredPointByTeam = magRes.scoredPointByTeam;
        }
        break;
      }
    }

    // Controllo bandiere sulla casella raggiunta
    const flagRes = resolveTileFlagInteraction(board, unit, flags, options.scores);
    if (flagRes.pickedUpEnemyFlag) pickedUpFlag = true;
    if (flagRes.returnedOwnFlagToBase) returnedOwnFlag = true;
    logs.push(...flagRes.logMessages);

    if (flagRes.scoredPointByTeam) {
      scoredPointByTeam = flagRes.scoredPointByTeam;
      break;
    }

    if (flagRes.extraMovCost > 0) {
      if (remainingBudget < flagRes.extraMovCost) {
        remainingBudget = 0;
        break;
      }
      remainingBudget -= flagRes.extraMovCost;
    }
  }

  unit.hasMoved = true;

  return {
    executed: true,
    stoodUpFirst,
    startCoord,
    finalCoord: { ...unit.position },
    completedSteps,
    dodgeChecks,
    failedDodge,
    plasmaDamageTaken,
    triggeredKO,
    pickedUpFlag,
    returnedOwnFlag,
    scoredPointByTeam,
    usedRollerBoost,
    logMessages: logs,
  };
}

function findBestDiveLandingTile(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  attacker: UnitInstance,
  target: UnitInstance,
  preferredCoord?: GridCoord | null,
  decoys: ReadonlyArray<MirageDecoy> = [],
): TileData | null {
  const isValidLanding = (coord: GridCoord): TileData | null => {
    const tile = getTile(board, coord);
    if (!tile || tile.hasPillar) return null;
    if (!areAdjacent(coord, target.position)) return null;
    const occupant = getUnitAt(units, coord);
    if (occupant && occupant.id !== attacker.id) return null;
    if (getDecoyAt(decoys, coord)) return null;
    return tile;
  };

  if (preferredCoord) {
    const pref = isValidLanding(preferredCoord);
    if (pref) return pref;
  }

  let best: TileData | null = null;
  let bestScore = -Infinity;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dz === 0) continue;
      const tile = isValidLanding({ x: target.position.x + dx, z: target.position.z + dz });
      if (!tile) continue;

      const hazardPenalty = tile.specialZone === 'PLASMA_HAZARD' ? -10 : 0;
      const highGroundBonus = tile.elevation > target.elevation ? 4 : tile.elevation;
      const distPenalty = chebyshevDistance(attacker.position, tile.coord) * 0.2;
      const score = highGroundBonus + hazardPenalty - distPenalty;

      if (score > bestScore) {
        bestScore = score;
        best = tile;
      }
    }
  }
  return best;
}

/**
 * Calcola le coordinate valide bersagliabili dall'abilità attiva specifica di `caster`.
 */
export function getAbilityValidTargets(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  flags: Record<TeamId, FlagState>,
  caster: UnitInstance,
  decoys: ReadonlyArray<MirageDecoy> = [],
): GridCoord[] {
  const ability = getUnitActiveAbility(caster);
  if (!isUnitActive(caster) || caster.hasActed) return [];
  if ((caster.cooldowns[ability.id] ?? 0) > 0) return [];

  const targets: GridCoord[] = [];

  switch (ability.id) {
    case 'hydraulic_slam': {
      for (const unit of units) {
        if (unit.team === caster.team || !isUnitOnField(unit)) continue;
        if (
          areAdjacent(caster.position, unit.position) &&
          Math.abs(caster.elevation - unit.elevation) <= 1
        ) {
          targets.push({ ...unit.position });
        }
      }
      break;
    }

    case 'seismic_stomp': {
      const hasEnemy = units.some(
        (unit) =>
          unit.team !== caster.team &&
          isUnitOnField(unit) &&
          unit.elevation === caster.elevation &&
          areAdjacent(caster.position, unit.position),
      );
      if (hasEnemy) {
        targets.push({ ...caster.position });
      }
      break;
    }

    case 'blink_skate': {
      for (const row of board) {
        for (const tile of row) {
          if (tile.hasPillar) continue;
          if (sameCoord(tile.coord, caster.position)) continue;
          if (chebyshevDistance(caster.position, tile.coord) > ability.range) continue;
          if (tile.elevation - caster.elevation > 2) continue;
          if (getUnitAt(units, tile.coord)) continue;
          if (getDecoyAt(decoys, tile.coord)) continue;
          targets.push({ ...tile.coord });
        }
      }
      break;
    }

    case 'mirage_decoy': {
      targets.push({ ...caster.position });
      break;
    }

    case 'tectonic_holo_block': {
      for (const row of board) {
        for (const tile of row) {
          if (tile.hasPillar || tile.flagBaseTeam) continue;
          if (chebyshevDistance(caster.position, tile.coord) > ability.range) continue;
          if (getUnitAt(units, tile.coord)) continue;
          if (getDecoyAt(decoys, tile.coord)) continue;
          const hasDroppedFlag =
            (flags.PLAYER.status === 'DROPPED' && sameCoord(flags.PLAYER.position, tile.coord)) ||
            (flags.AI.status === 'DROPPED' && sameCoord(flags.AI.position, tile.coord));
          if (hasDroppedFlag) continue;
          targets.push({ ...tile.coord });
        }
      }
      break;
    }

    case 'gravity_grapple': {
      for (const unit of units) {
        if (unit.team === caster.team || !isUnitOnField(unit)) continue;
        const dist = chebyshevDistance(caster.position, unit.position);
        if (dist < 2 || dist > ability.range) continue;
        if (!isStraightLine(caster.position, unit.position)) continue;
        if (!hasClearStraightPath(board, units, caster.position, unit.position, decoys)) continue;
        if (!hasLineOfSight(board, caster.position, unit.position)) continue;
        const dx = Math.sign(unit.position.x - caster.position.x);
        const dz = Math.sign(unit.position.z - caster.position.z);
        const pullDest: GridCoord = { x: caster.position.x + dx, z: caster.position.z + dz };
        const pullTile = getTile(board, pullDest);
        if (!pullTile || pullTile.hasPillar || getUnitAt(units, pullDest) || getDecoyAt(decoys, pullDest)) {
          continue;
        }
        targets.push({ ...unit.position });
      }
      break;
    }

    case 'sky_dive_tackle': {
      for (const unit of units) {
        if (unit.team === caster.team || !isUnitOnField(unit)) continue;
        if (chebyshevDistance(caster.position, unit.position) > ability.range) continue;
        if (findBestDiveLandingTile(board, units, caster, unit, null, decoys)) {
          targets.push({ ...unit.position });
        }
      }
      break;
    }

    case 'photon_lance': {
      for (const unit of units) {
        if (unit.team === caster.team || !isUnitOnField(unit)) continue;
        const dist = chebyshevDistance(caster.position, unit.position);
        if (dist < 1 || dist > ability.range) continue;
        if (!isStraightLine(caster.position, unit.position)) continue;
        if (!hasClearStraightPath(board, units, caster.position, unit.position, decoys)) continue;
        if (!hasLineOfSight(board, caster.position, unit.position)) continue;
        targets.push({ ...unit.position });
      }
      break;
    }

    case 'mag_cannon_pass': {
      if (!caster.hasFlag) break;
      for (const unit of units) {
        if (unit.team !== caster.team || unit.id === caster.id || !isUnitActive(unit)) continue;
        if (unit.hasFlag) continue;
        const dist = chebyshevDistance(caster.position, unit.position);
        if (
          dist <= MAX_MAG_CANNON_PASS_RANGE &&
          (dist <= 1 || hasLineOfSight(board, caster.position, unit.position))
        ) {
          targets.push({ ...unit.position });
        }
      }
      break;
    }

    case 'phase_swap': {
      for (const unit of units) {
        if (unit.id === caster.id || !isUnitOnField(unit)) continue;
        const dist = chebyshevDistance(caster.position, unit.position);
        if (dist < 1 || dist > ability.range) continue;
        if (unit.team !== caster.team && unit.hasFlag) continue;
        if (dist > 1 && !hasLineOfSight(board, caster.position, unit.position)) continue;
        targets.push({ ...unit.position });
      }
      break;
    }
  }

  return targets;
}

/**
 * Esegue l'abilità attiva specifica di `caster`, aggiornando cooldown, board, esche e stato CTF.
 */
export function executeAbility(
  board: TileData[][],
  units: UnitInstance[],
  flags: Record<TeamId, FlagState>,
  caster: UnitInstance,
  options: AbilityExecutionOptions = {},
): AbilityExecutionResult {
  const ability = getUnitActiveAbility(caster);
  const logs: string[] = [];
  const decoys = options.decoys ?? [];

  const fail = (reason: string): AbilityExecutionResult => ({
    executed: false,
    abilityId: ability.id,
    abilityName: ability.name,
    reason,
    boardGeometryChanged: false,
    affectedCoords: [],
    struckTargets: [],
    scoredPointByTeam: null,
    logMessages: [reason],
  });

  if (!isUnitActive(caster)) {
    return fail('L’unità non è attiva o è atterrata.');
  }
  if (caster.hasActed) {
    return fail('Azione già consumata in questo turno.');
  }
  if ((caster.cooldowns[ability.id] ?? 0) > 0) {
    return fail(`${ability.name} è in cooldown (${caster.cooldowns[ability.id]} turni).`);
  }

  const targetUnit =
    options.targetUnit ??
    (options.targetCoord ? getUnitAt(units, options.targetCoord) : null);

  switch (ability.id) {
    case 'hydraulic_slam': {
      if (!targetUnit || targetUnit.team === caster.team || !isUnitOnField(targetUnit)) {
        return fail('Seleziona un nemico adiacente per Hydraulic Slam.');
      }
      if (!areAdjacent(caster.position, targetUnit.position)) {
        return fail('Hydraulic Slam richiede un bersaglio adiacente.');
      }
      if (Math.abs(caster.elevation - targetUnit.elevation) > 1) {
        return fail('Dislivello eccessivo per Hydraulic Slam (max 1 livello).');
      }

      const preTargetCoord = { ...targetUnit.position };
      const preTargetElev = targetUnit.elevation;
      const wasKnockedDown = targetUnit.isKnockedDown;

      caster.hasActed = true;
      caster.cooldowns[ability.id] = ability.cooldown;

      const slamDmg = Math.max(
        2,
        3 + Math.floor(getEffectiveFor(caster, flags) / 2) - Math.floor(getEffectiveArm(targetUnit) / 2),
      );
      const dmgRes = applyDamageToUnit(targetUnit, slamDmg, flags, 'Hydraulic Slam');
      logs.push(...dmgRes.logMessages);

      let reflectedDamage = 0;
      if (hasPassive(targetUnit, 'reactive_plating') && isUnitOnField(caster)) {
        const reflectRes = applyDamageToUnit(
          caster,
          1,
          flags,
          `Reactive Plating di ${targetUnit.name}`,
        );
        reflectedDamage = reflectRes.damageDealt;
        logs.push(...reflectRes.logMessages);
      }

      let pushRes: PushResult | null = null;
      if (isUnitOnField(targetUnit)) {
        pushRes = pushUnit(board, units, flags, targetUnit, caster.position, {
          stepsCount: 2,
          attackerEffectiveFor: getEffectiveFor(caster, flags) + 2,
          decoys,
        });
        logs.push(...pushRes.logMessages);

        if (isUnitOnField(targetUnit)) {
          const dropped = applyKnockdown(targetUnit, flags);
          logs.push(
            `${targetUnit.name} subisce Knockdown da Hydraulic Slam${
              dropped ? ' e perde la bandiera!' : '!'
            }`,
          );
        }
      }

      const pushMetrics = extractPushMetrics(pushRes);
      const magRes = triggerMagCatcherOnDroppedFlags(board, units, flags, options.scores);
      logs.push(...magRes.logMessages);

      return {
        executed: true,
        abilityId: ability.id,
        abilityName: ability.name,
        boardGeometryChanged: false,
        affectedCoords: [{ ...targetUnit.position }],
        struckTargets: [
          {
            unitId: targetUnit.id,
            preCoord: preTargetCoord,
            preElev: preTargetElev,
            postCoord: { ...targetUnit.position },
            postElev: targetUnit.elevation,
            damageDealt: dmgRes.damageDealt + (pushRes?.totalHazardDamage ?? 0),
            knockedDown: !wasKnockedDown && targetUnit.isKnockedDown,
            triggeredKO: dmgRes.triggeredKO || Boolean(pushRes?.triggeredKO),
            fallDistance: pushMetrics.fallDistance,
            plasmaDamage: pushMetrics.plasmaDamage,
            heavyChassisBlocked: pushMetrics.heavyChassisBlocked,
          },
        ],
        reflectedDamage: reflectedDamage > 0 ? reflectedDamage : undefined,
        scoredPointByTeam: magRes.scoredPointByTeam,
        logMessages: logs,
      };
    }

    case 'seismic_stomp': {
      const enemies = units.filter(
        (u) =>
          u.team !== caster.team &&
          isUnitOnField(u) &&
          u.elevation === caster.elevation &&
          areAdjacent(caster.position, u.position),
      );
      if (enemies.length === 0) {
        return fail('Nessun nemico adiacente alla stessa quota per Seismic Stomp.');
      }

      caster.hasActed = true;
      caster.cooldowns[ability.id] = ability.cooldown;
      logs.push(`${caster.name} scatena Seismic Stomp travolgendo ${enemies.length} nemici!`);

      const affectedCoords: GridCoord[] = [];
      const struckTargets: AbilityStruckTarget[] = [];
      let scoredPointByTeam: TeamId | null = null;
      const casterEffectiveFor = getEffectiveFor(caster, flags);

      for (const enemy of enemies) {
        const preCoord = { ...enemy.position };
        const preElev = enemy.elevation;
        const wasKnockedDown = enemy.isKnockedDown;
        const stompDmg = Math.max(
          1,
          2 + Math.floor(casterEffectiveFor / 3) - Math.floor(getEffectiveArm(enemy) / 2),
        );

        const dmgRes = applyDamageToUnit(enemy, stompDmg, flags, 'Seismic Stomp');
        logs.push(...dmgRes.logMessages);

        let pushRes: PushResult | null = null;
        if (isUnitOnField(enemy)) {
          pushRes = pushUnit(board, units, flags, enemy, caster.position, {
            stepsCount: 1,
            attackerEffectiveFor: casterEffectiveFor,
            decoys,
          });
          logs.push(...pushRes.logMessages);

          if (isUnitActive(enemy)) {
            const flagRes = resolveTileFlagInteraction(board, enemy, flags, options.scores);
            logs.push(...flagRes.logMessages);
            if (flagRes.scoredPointByTeam) {
              scoredPointByTeam = flagRes.scoredPointByTeam;
            }
          }
        }

        const pushMetrics = extractPushMetrics(pushRes);
        affectedCoords.push({ ...enemy.position });
        struckTargets.push({
          unitId: enemy.id,
          preCoord,
          preElev,
          postCoord: { ...enemy.position },
          postElev: enemy.elevation,
          damageDealt: dmgRes.damageDealt + (pushRes?.totalHazardDamage ?? 0),
          knockedDown: !wasKnockedDown && enemy.isKnockedDown,
          triggeredKO: dmgRes.triggeredKO || Boolean(pushRes?.triggeredKO),
          fallDistance: pushMetrics.fallDistance,
          plasmaDamage: pushMetrics.plasmaDamage,
          heavyChassisBlocked: pushMetrics.heavyChassisBlocked,
        });
      }

      const magRes = triggerMagCatcherOnDroppedFlags(board, units, flags, options.scores);
      logs.push(...magRes.logMessages);
      if (magRes.scoredPointByTeam && !scoredPointByTeam) {
        scoredPointByTeam = magRes.scoredPointByTeam;
      }

      return {
        executed: true,
        abilityId: ability.id,
        abilityName: ability.name,
        boardGeometryChanged: false,
        affectedCoords,
        struckTargets,
        scoredPointByTeam,
        logMessages: logs,
      };
    }

    case 'blink_skate': {
      const dest = options.targetCoord;
      if (!dest) return fail('Specifica una casella valida per Blink-Skate.');
      const destTile = getTile(board, dest);
      if (!destTile || destTile.hasPillar || getUnitAt(units, dest) || getDecoyAt(decoys, dest)) {
        return fail('La casella di arrivo deve essere libera.');
      }
      if (
        sameCoord(dest, caster.position) ||
        chebyshevDistance(caster.position, dest) > ability.range
      ) {
        return fail('Destinazione fuori portata per Blink-Skate (max 3 caselle).');
      }
      if (destTile.elevation - caster.elevation > 2) {
        return fail('Blink-Skate può scalare al massimo +2 livelli.');
      }

      caster.hasActed = true;
      caster.cooldowns[ability.id] = ability.cooldown;
      caster.position = { ...dest };
      caster.elevation = destTile.elevation;
      syncCarriedFlagPosition(caster, flags);
      logs.push(
        `${caster.name} esegue Blink-Skate su (${dest.x}, ${dest.z}) ignorando le Tackle Zones!`,
      );

      let scoredPointByTeam: TeamId | null = null;
      if (destTile.specialZone === 'PLASMA_HAZARD') {
        const plasmaRes = applyDamageToUnit(
          caster,
          SPECIAL_ZONE_SPECS.PLASMA_HAZARD.directDamage ?? 3,
          flags,
          'Plasma Hazard',
        );
        logs.push(...plasmaRes.logMessages);
      }

      if (isUnitActive(caster)) {
        const flagRes = resolveTileFlagInteraction(board, caster, flags, options.scores);
        logs.push(...flagRes.logMessages);
        scoredPointByTeam = flagRes.scoredPointByTeam;
      }

      const magRes = triggerMagCatcherOnDroppedFlags(board, units, flags, options.scores);
      logs.push(...magRes.logMessages);
      if (magRes.scoredPointByTeam && !scoredPointByTeam) {
        scoredPointByTeam = magRes.scoredPointByTeam;
      }

      return {
        executed: true,
        abilityId: ability.id,
        abilityName: ability.name,
        boardGeometryChanged: false,
        affectedCoords: [{ ...dest }],
        struckTargets: [],
        scoredPointByTeam,
        logMessages: logs,
      };
    }

    case 'mirage_decoy': {
      caster.hasActed = true;
      caster.cooldowns[ability.id] = ability.cooldown;
      caster.ignoreTackleZones = true;

      options.decoys?.push({
        id: `decoy-${caster.id}-${++mirageDecoySeq}`,
        ownerTeam: caster.team,
        ownerUnitId: caster.id,
        coord: { ...caster.position },
        elevation: caster.elevation,
        remainingTurns: 1,
      });

      logs.push(
        `${caster.name} attiva Mirage Decoy su (${caster.position.x}, ${caster.position.z}): ignora le Tackle Zones e lascia un ologramma esca per 1 turno!`,
      );

      return {
        executed: true,
        abilityId: ability.id,
        abilityName: ability.name,
        boardGeometryChanged: false,
        affectedCoords: [{ ...caster.position }],
        struckTargets: [],
        scoredPointByTeam: null,
        logMessages: logs,
      };
    }

    case 'tectonic_holo_block': {
      const dest = options.targetCoord;
      if (!dest) return fail('Specifica una casella libera entro raggio 3.');
      const tile = getTile(board, dest);
      if (!tile || tile.hasPillar || tile.flagBaseTeam || getUnitAt(units, dest) || getDecoyAt(decoys, dest)) {
        return fail('Casella non valida per Tectonic Holo-Block.');
      }
      if (chebyshevDistance(caster.position, dest) > ability.range) {
        return fail('Casella fuori raggio (max 3).');
      }

      const mode: TectonicMode = options.tectonicMode ?? 'RAISE';
      if (mode === 'RAISE' && tile.elevation >= 3) {
        return fail('La casella è già alla quota massima (3).');
      }
      if (mode === 'LOWER' && tile.elevation <= 0) {
        return fail('La casella è già alla quota minima (0).');
      }
      if (mode === 'BARRIER') {
        const hasDroppedFlag =
          (flags.PLAYER.status === 'DROPPED' && sameCoord(flags.PLAYER.position, dest)) ||
          (flags.AI.status === 'DROPPED' && sameCoord(flags.AI.position, dest));
        if (hasDroppedFlag) {
          return fail('Impossibile erigere una barriera su una bandiera a terra.');
        }
      }

      caster.hasActed = true;
      caster.cooldowns[ability.id] = ability.cooldown;

      if (mode === 'RAISE') {
        tile.elevation = Math.min(3, tile.elevation + 1) as ElevationLevel;
        logs.push(
          `${caster.name} solleva (${dest.x}, ${dest.z}) al livello ${tile.elevation} con Tectonic Holo-Block.`,
        );
      } else if (mode === 'LOWER') {
        tile.elevation = Math.max(0, tile.elevation - 1) as ElevationLevel;
        logs.push(
          `${caster.name} abbassa (${dest.x}, ${dest.z}) al livello ${tile.elevation} con Tectonic Holo-Block.`,
        );
      } else {
        tile.hasPillar = true;
        options.temporaryBarriers?.push({
          coord: { ...dest },
          ownerTeam: caster.team,
          remainingTurns: 2,
        });
        logs.push(
          `${caster.name} crea una Barriera Olografica temporanea su (${dest.x}, ${dest.z}) per 2 turni.`,
        );
      }

      return {
        executed: true,
        abilityId: ability.id,
        abilityName: ability.name,
        boardGeometryChanged: true,
        affectedCoords: [{ ...dest }],
        struckTargets: [],
        scoredPointByTeam: null,
        logMessages: logs,
      };
    }

    case 'gravity_grapple': {
      if (!targetUnit || targetUnit.team === caster.team || !isUnitOnField(targetUnit)) {
        return fail('Seleziona un nemico in linea retta entro 4 caselle.');
      }
      const dist = chebyshevDistance(caster.position, targetUnit.position);
      if (dist < 2 || dist > ability.range) {
        return fail('Il bersaglio deve trovarsi tra 2 e 4 caselle di distanza.');
      }
      if (!isStraightLine(caster.position, targetUnit.position)) {
        return fail('Gravity Grapple richiede una linea retta ortogonale o diagonale.');
      }
      if (!hasClearStraightPath(board, units, caster.position, targetUnit.position, decoys)) {
        return fail('Traiettoria ostruita da pilastri, esche o altre unità.');
      }
      if (!hasLineOfSight(board, caster.position, targetUnit.position)) {
        return fail('Linea di Vista ostruita per Gravity Grapple.');
      }

      const dx = Math.sign(targetUnit.position.x - caster.position.x);
      const dz = Math.sign(targetUnit.position.z - caster.position.z);
      const pullDest: GridCoord = { x: caster.position.x + dx, z: caster.position.z + dz };
      const destTile = getTile(board, pullDest);
      if (!destTile || destTile.hasPillar || getUnitAt(units, pullDest) || getDecoyAt(decoys, pullDest)) {
        return fail('Casella adiacente di arrivo non disponibile.');
      }

      const preTargetCoord = { ...targetUnit.position };
      const preTargetElev = targetUnit.elevation;

      caster.hasActed = true;
      caster.cooldowns[ability.id] = ability.cooldown;

      if (
        isBlockedByHeavyChassis(
          targetUnit,
          getEffectiveFor(caster, flags),
          flags,
        )
      ) {
        logs.push(
          `${targetUnit.name} ancora i piedi con Heavy Chassis e resiste a Gravity Grapple!`,
        );
        return {
          executed: true,
          abilityId: ability.id,
          abilityName: ability.name,
          boardGeometryChanged: false,
          affectedCoords: [{ ...targetUnit.position }],
          struckTargets: [
            {
              unitId: targetUnit.id,
              preCoord: preTargetCoord,
              preElev: preTargetElev,
              postCoord: { ...targetUnit.position },
              postElev: targetUnit.elevation,
              damageDealt: 0,
              knockedDown: false,
              triggeredKO: false,
              fallDistance: 0,
              plasmaDamage: 0,
              heavyChassisBlocked: true,
            },
          ],
          scoredPointByTeam: null,
          logMessages: logs,
        };
      }

      const prevElev = targetUnit.elevation;
      targetUnit.position = { ...pullDest };
      syncUnitElevationFromBoard(board, targetUnit);
      syncCarriedFlagPosition(targetUnit, flags);
      logs.push(
        `${caster.name} aggancia ${targetUnit.name} con Gravity Grapple e lo trascina in (${pullDest.x}, ${pullDest.z})!`,
      );

      const dropLevels = prevElev - targetUnit.elevation;
      let totalDmg = 0;
      let triggeredKO = false;
      let plasmaDamage = 0;
      if (dropLevels >= 2) {
        const fallDmg = getFallImpactDamage(dropLevels);
        const fallRes = applyDamageToUnit(targetUnit, fallDmg, flags, 'trascinamento da dislivello');
        totalDmg += fallRes.damageDealt;
        if (fallRes.triggeredKO) triggeredKO = true;
        logs.push(...fallRes.logMessages);
      }

      if (isUnitOnField(targetUnit) && destTile.specialZone === 'PLASMA_HAZARD') {
        const plasmaRes = applyDamageToUnit(
          targetUnit,
          SPECIAL_ZONE_SPECS.PLASMA_HAZARD.directDamage ?? 3,
          flags,
          'Plasma Hazard',
        );
        totalDmg += plasmaRes.damageDealt;
        plasmaDamage = plasmaRes.damageDealt;
        if (plasmaRes.triggeredKO) triggeredKO = true;
        logs.push(...plasmaRes.logMessages);
      }

      let scoredPointByTeam: TeamId | null = null;
      const flagRes = isUnitActive(targetUnit)
        ? resolveTileFlagInteraction(board, targetUnit, flags, options.scores)
        : null;
      if (flagRes) {
        logs.push(...flagRes.logMessages);
        if (flagRes.scoredPointByTeam) scoredPointByTeam = flagRes.scoredPointByTeam;
      }

      const magRes = triggerMagCatcherOnDroppedFlags(board, units, flags, options.scores);
      logs.push(...magRes.logMessages);
      if (magRes.scoredPointByTeam && !scoredPointByTeam) {
        scoredPointByTeam = magRes.scoredPointByTeam;
      }

      return {
        executed: true,
        abilityId: ability.id,
        abilityName: ability.name,
        boardGeometryChanged: false,
        affectedCoords: [{ ...pullDest }],
        struckTargets: [
          {
            unitId: targetUnit.id,
            preCoord: preTargetCoord,
            preElev: preTargetElev,
            postCoord: { ...targetUnit.position },
            postElev: targetUnit.elevation,
            damageDealt: totalDmg,
            knockedDown: false,
            triggeredKO,
            fallDistance: dropLevels >= 2 ? dropLevels : 0,
            plasmaDamage,
            heavyChassisBlocked: false,
          },
        ],
        scoredPointByTeam,
        logMessages: logs,
      };
    }

    case 'sky_dive_tackle': {
      if (!targetUnit || targetUnit.team === caster.team || !isUnitOnField(targetUnit)) {
        return fail('Seleziona un nemico entro 3 caselle per Sky-Dive Tackle.');
      }
      if (chebyshevDistance(caster.position, targetUnit.position) > ability.range) {
        return fail('Bersaglio fuori gittata per Sky-Dive Tackle (max 3 caselle).');
      }

      const landingTile = findBestDiveLandingTile(
        board,
        units,
        caster,
        targetUnit,
        options.landingCoord,
        decoys,
      );
      if (!landingTile) {
        return fail('Nessuna casella di atterraggio libera adiacente al bersaglio.');
      }

      const startElev = caster.elevation;
      const preTargetCoord = { ...targetUnit.position };
      const preTargetElev = targetUnit.elevation;
      const wasKnockedDown = targetUnit.isKnockedDown;

      caster.hasActed = true;
      caster.cooldowns[ability.id] = ability.cooldown;
      caster.position = { ...landingTile.coord };
      caster.elevation = landingTile.elevation;
      syncCarriedFlagPosition(caster, flags);

      const aerialBonus =
        hasPassive(caster, 'aerial_superiority') &&
        (startElev > targetUnit.elevation || landingTile.elevation > targetUnit.elevation)
          ? 2
          : 0;
      const dmg = Math.max(
        1,
        3 + aerialBonus - Math.floor(getEffectiveArm(targetUnit) / 2),
      );

      logs.push(
        `${caster.name} esegue Sky-Dive Tackle su ${targetUnit.name} atterrando in (${landingTile.coord.x}, ${landingTile.coord.z})!`,
      );

      const dmgRes = applyDamageToUnit(targetUnit, dmg, flags, 'Sky-Dive Tackle');
      logs.push(...dmgRes.logMessages);

      let reflectedDamage = 0;
      if (hasPassive(targetUnit, 'reactive_plating') && isUnitOnField(caster)) {
        const reflectRes = applyDamageToUnit(
          caster,
          1,
          flags,
          `Reactive Plating di ${targetUnit.name}`,
        );
        reflectedDamage = reflectRes.damageDealt;
        logs.push(...reflectRes.logMessages);
      }

      if (isUnitOnField(targetUnit)) {
        const hadFlag = targetUnit.hasFlag;
        applyKnockdown(targetUnit, flags);
        logs.push(
          `${targetUnit.name} viene atterrato${
            hadFlag ? ' e lascia cadere forzatamente la bandiera!' : '!'
          }`,
        );
      }

      let scoredPointByTeam: TeamId | null = null;
      if (isUnitOnField(caster) && landingTile.specialZone === 'PLASMA_HAZARD') {
        const plasmaRes = applyDamageToUnit(
          caster,
          SPECIAL_ZONE_SPECS.PLASMA_HAZARD.directDamage ?? 3,
          flags,
          'Plasma Hazard',
        );
        logs.push(...plasmaRes.logMessages);
      }
      if (isUnitActive(caster)) {
        const flagRes = resolveTileFlagInteraction(board, caster, flags, options.scores);
        logs.push(...flagRes.logMessages);
        scoredPointByTeam = flagRes.scoredPointByTeam;
      }

      const magRes = triggerMagCatcherOnDroppedFlags(board, units, flags, options.scores);
      logs.push(...magRes.logMessages);
      if (magRes.scoredPointByTeam && !scoredPointByTeam) {
        scoredPointByTeam = magRes.scoredPointByTeam;
      }

      return {
        executed: true,
        abilityId: ability.id,
        abilityName: ability.name,
        boardGeometryChanged: false,
        affectedCoords: [{ ...landingTile.coord }, { ...targetUnit.position }],
        struckTargets: [
          {
            unitId: targetUnit.id,
            preCoord: preTargetCoord,
            preElev: preTargetElev,
            postCoord: { ...targetUnit.position },
            postElev: targetUnit.elevation,
            damageDealt: dmgRes.damageDealt,
            knockedDown: !wasKnockedDown && targetUnit.isKnockedDown,
            triggeredKO: dmgRes.triggeredKO,
            fallDistance: 0,
            plasmaDamage: 0,
            heavyChassisBlocked: false,
          },
        ],
        reflectedDamage: reflectedDamage > 0 ? reflectedDamage : undefined,
        scoredPointByTeam,
        logMessages: logs,
      };
    }

    case 'photon_lance': {
      if (!targetUnit || targetUnit.team === caster.team || !isUnitOnField(targetUnit)) {
        return fail('Seleziona un nemico in linea retta entro 4 caselle per Photon Lance.');
      }
      const dist = chebyshevDistance(caster.position, targetUnit.position);
      if (dist < 1 || dist > ability.range) {
        return fail('Bersaglio fuori portata per Photon Lance (max 4 caselle).');
      }
      if (!isStraightLine(caster.position, targetUnit.position)) {
        return fail('Photon Lance richiede una traiettoria in linea retta.');
      }
      if (!hasClearStraightPath(board, units, caster.position, targetUnit.position, decoys)) {
        return fail('Traiettoria ostruita da pilastri, esche o altre unità.');
      }
      if (!hasLineOfSight(board, caster.position, targetUnit.position)) {
        return fail('Linea di Vista ostruita per Photon Lance.');
      }

      const preTargetCoord = { ...targetUnit.position };
      const preTargetElev = targetUnit.elevation;
      const wasKnockedDown = targetUnit.isKnockedDown;

      caster.hasActed = true;
      caster.cooldowns[ability.id] = ability.cooldown;

      const highGroundBonus = caster.elevation > targetUnit.elevation ? 1 : 0;
      const dmg = Math.max(
        2,
        3 + highGroundBonus - Math.floor(getEffectiveArm(targetUnit) / 2),
      );

      logs.push(`${caster.name} scaglia Photon Lance contro ${targetUnit.name}!`);
      const dmgRes = applyDamageToUnit(targetUnit, dmg, flags, 'Photon Lance');
      logs.push(...dmgRes.logMessages);

      let scoredPointByTeam: TeamId | null = null;
      let pushRes: PushResult | null = null;
      if (isUnitOnField(targetUnit)) {
        targetUnit.movPenalty = Math.max(targetUnit.movPenalty ?? 0, 2);
        logs.push(`${targetUnit.name} subisce -2 MOV per 1 turno.`);

        pushRes = pushUnit(board, units, flags, targetUnit, caster.position, {
          stepsCount: 1,
          attackerEffectiveFor: getEffectiveFor(caster, flags),
          decoys,
        });
        logs.push(...pushRes.logMessages);

        if (isUnitActive(targetUnit)) {
          const flagRes = resolveTileFlagInteraction(board, targetUnit, flags, options.scores);
          logs.push(...flagRes.logMessages);
          if (flagRes.scoredPointByTeam) {
            scoredPointByTeam = flagRes.scoredPointByTeam;
          }
        }
      }

      const pushMetrics = extractPushMetrics(pushRes);
      const magRes = triggerMagCatcherOnDroppedFlags(board, units, flags, options.scores);
      logs.push(...magRes.logMessages);
      if (magRes.scoredPointByTeam && !scoredPointByTeam) {
        scoredPointByTeam = magRes.scoredPointByTeam;
      }

      return {
        executed: true,
        abilityId: ability.id,
        abilityName: ability.name,
        boardGeometryChanged: false,
        affectedCoords: [{ ...targetUnit.position }],
        struckTargets: [
          {
            unitId: targetUnit.id,
            preCoord: preTargetCoord,
            preElev: preTargetElev,
            postCoord: { ...targetUnit.position },
            postElev: targetUnit.elevation,
            damageDealt: dmgRes.damageDealt + (pushRes?.totalHazardDamage ?? 0),
            knockedDown: !wasKnockedDown && targetUnit.isKnockedDown,
            triggeredKO: dmgRes.triggeredKO || Boolean(pushRes?.triggeredKO),
            fallDistance: pushMetrics.fallDistance,
            plasmaDamage: pushMetrics.plasmaDamage,
            heavyChassisBlocked: pushMetrics.heavyChassisBlocked,
          },
        ],
        scoredPointByTeam,
        logMessages: logs,
      };
    }

    case 'mag_cannon_pass': {
      if (!caster.hasFlag) {
        return fail('Devi trasportare la bandiera per effettuare un Mag-Cannon Pass.');
      }
      if (!targetUnit || targetUnit.team !== caster.team || targetUnit.id === caster.id) {
        return fail('Seleziona un alleato valido per Mag-Cannon Pass.');
      }
      if (!isUnitActive(targetUnit)) {
        return fail('L’alleato bersaglio deve essere attivo e non atterrato.');
      }

      const passRes = executeFlagPass(board, units, flags, caster, targetUnit, {
        ignoreDistancePenalty: true,
        maxRange: MAX_MAG_CANNON_PASS_RANGE,
        scores: options.scores,
        rng: options.rng,
        consumeAction: true,
        decoys,
      });

      if (!passRes.executed) {
        return fail(passRes.reason ?? 'Passaggio Mag-Cannon non valido.');
      }

      caster.cooldowns[ability.id] = ability.cooldown;
      return {
        executed: true,
        abilityId: ability.id,
        abilityName: ability.name,
        boardGeometryChanged: false,
        affectedCoords: [{ ...targetUnit.position }],
        struckTargets: [],
        scoredPointByTeam: passRes.scoredPointByTeam,
        logMessages: passRes.logMessages,
      };
    }

    case 'phase_swap': {
      if (!targetUnit || targetUnit.id === caster.id || !isUnitOnField(targetUnit)) {
        return fail('Seleziona un alleato o un nemico non-Portatore entro 4 caselle.');
      }
      const dist = chebyshevDistance(caster.position, targetUnit.position);
      if (dist < 1 || dist > ability.range) {
        return fail('Bersaglio fuori portata per Phase Swap (max 4 caselle).');
      }
      if (targetUnit.team !== caster.team && targetUnit.hasFlag) {
        return fail('Phase Swap non può bersagliare un nemico che trasporta la bandiera.');
      }
      if (dist > 1 && !hasLineOfSight(board, caster.position, targetUnit.position)) {
        return fail('Linea di Vista ostruita per Phase Swap.');
      }

      caster.hasActed = true;
      caster.cooldowns[ability.id] = ability.cooldown;

      const casterPos = { ...caster.position };
      const casterElev = caster.elevation;
      caster.position = { ...targetUnit.position };
      caster.elevation = targetUnit.elevation;
      targetUnit.position = casterPos;
      targetUnit.elevation = casterElev;

      syncCarriedFlagPosition(caster, flags);
      syncCarriedFlagPosition(targetUnit, flags);

      if (targetUnit.team === caster.team) {
        targetUnit.armBonus = Math.max(targetUnit.armBonus ?? 0, 1);
        logs.push(
          `${caster.name} attiva Phase Swap scambiandosi con ${targetUnit.name} (+1 ARM per 1 turno)!`,
        );
      } else {
        logs.push(
          `${caster.name} attiva Phase Swap e scambia posizione con il nemico ${targetUnit.name}!`,
        );
      }

      let scoredPointByTeam: TeamId | null = null;
      for (const moved of [caster, targetUnit]) {
        const landedTile = getTile(board, moved.position);
        if (landedTile?.specialZone === 'PLASMA_HAZARD' && isUnitOnField(moved)) {
          const plasmaRes = applyDamageToUnit(
            moved,
            SPECIAL_ZONE_SPECS.PLASMA_HAZARD.directDamage ?? 3,
            flags,
            'Plasma Hazard',
          );
          logs.push(...plasmaRes.logMessages);
        }
        if (isUnitActive(moved)) {
          const res = resolveTileFlagInteraction(board, moved, flags, options.scores);
          logs.push(...res.logMessages);
          if (res.scoredPointByTeam) {
            scoredPointByTeam = res.scoredPointByTeam;
          }
        }
      }

      const magRes = triggerMagCatcherOnDroppedFlags(board, units, flags, options.scores);
      logs.push(...magRes.logMessages);
      if (magRes.scoredPointByTeam && !scoredPointByTeam) {
        scoredPointByTeam = magRes.scoredPointByTeam;
      }

      return {
        executed: true,
        abilityId: ability.id,
        abilityName: ability.name,
        boardGeometryChanged: false,
        affectedCoords: [{ ...caster.position }, { ...targetUnit.position }],
        struckTargets: [],
        swappedTargetId: targetUnit.id,
        scoredPointByTeam,
        logMessages: logs,
      };
    }

    default:
      return fail(`Abilità sconosciuta: ${ability.id}`);
  }
}

/**
 * Aggiorna la durata delle barriere olografiche temporanee (2 turni) rimuovendo quelle scadute.
 */
export function tickTemporaryBarriers(
  board: TileData[][],
  barriers: TemporaryBarrier[],
  ownerTeam?: TeamId,
): GridCoord[] {
  const expired: GridCoord[] = [];
  for (let i = barriers.length - 1; i >= 0; i--) {
    const barrier = barriers[i]!;
    if (ownerTeam && barrier.ownerTeam !== ownerTeam) continue;

    barrier.remainingTurns -= 1;
    if (barrier.remainingTurns <= 0) {
      const tile = getTile(board, barrier.coord);
      if (tile) {
        tile.hasPillar = false;
      }
      expired.push({ ...barrier.coord });
      barriers.splice(i, 1);
    }
  }
  return expired;
}

/**
 * Aggiorna la durata delle esche olografiche (`MirageDecoy`) rimuovendo quelle scadute.
 */
export function tickMirageDecoys(
  decoys: MirageDecoy[],
  ownerTeam?: TeamId,
): GridCoord[] {
  const expired: GridCoord[] = [];
  for (let i = decoys.length - 1; i >= 0; i--) {
    const decoy = decoys[i]!;
    if (ownerTeam && decoy.ownerTeam !== ownerTeam) continue;

    decoy.remainingTurns -= 1;
    if (decoy.remainingTurns <= 0) {
      expired.push({ ...decoy.coord });
      decoys.splice(i, 1);
    }
  }
  return expired;
}

/**
 * Esegue l'inizio turno per `team`: decrementa cooldown, aggiorna barriere ed esche temporanee,
 * gestisce il rientro da KO Temporaneo (2 turni) e resetta i flag di attivazione turno.
 */
export function tickTeamTurnStart(
  board: TileData[][],
  units: UnitInstance[],
  team: TeamId,
  temporaryBarriers: TemporaryBarrier[] = [],
  decoys: MirageDecoy[] = [],
): TurnStartSummary {
  const logs: string[] = [];

  for (const unit of units) {
    if (unit.team !== team) continue;
    unit.armBonus = 0;
    unit.ignoreTackleZones = false;
    for (const abilityId of Object.keys(unit.cooldowns)) {
      const cd = unit.cooldowns[abilityId] ?? 0;
      if (cd > 0) {
        unit.cooldowns[abilityId] = cd - 1;
      }
    }
    if (unit.koTimer === 0 && unit.stats.hp > 0) {
      unit.hasMoved = false;
      unit.hasActed = false;
    }
  }

  const expiredBarriers = tickTemporaryBarriers(board, temporaryBarriers, team);
  for (const coord of expiredBarriers) {
    logs.push(`La Barriera Olografica in (${coord.x}, ${coord.z}) si dissolve.`);
  }

  const expiredDecoys = tickMirageDecoys(decoys, team);
  for (const coord of expiredDecoys) {
    logs.push(`L’ologramma esca Mirage in (${coord.x}, ${coord.z}) svanisce.`);
  }

  const recoveredUnits = tickTeamKoRecovery(board, units, team, decoys);
  for (const ev of recoveredUnits) {
    if (ev.stillWaitingTurns === 0 && ev.respawnCoord) {
      logs.push(
        `${ev.unitName} rientra dal KO nella zona base (${ev.respawnCoord.x}, ${ev.respawnCoord.z})!`,
      );
    } else {
      logs.push(`${ev.unitName} recupera dal KO (${ev.stillWaitingTurns} turni rimanenti).`);
    }
  }

  return {
    recoveredUnits,
    expiredBarriers,
    expiredDecoys,
    logMessages: logs,
  };
}

/**
 * Esegue gli effetti di fine turno per `team`: rigenerazione Arcane Nano-Node (+2 HP / -1 CD)
 * e rimozione penalità MOV / invisibilità di turno.
 */
export function tickTeamTurnEnd(
  board: TileData[][],
  units: UnitInstance[],
  team: TeamId,
): TurnEndSummary {
  const logs: string[] = [];
  const arcaneHealedUnitIds: string[] = [];
  const arcaneNodeEvents: ArcaneNodeTriggerEvent[] = [];
  const healSpec = SPECIAL_ZONE_SPECS.ARCANE_NODE.healHp ?? 2;
  const cdRed = SPECIAL_ZONE_SPECS.ARCANE_NODE.cooldownReduction ?? 1;

  for (const unit of units) {
    if (unit.team !== team) continue;
    unit.movPenalty = 0;
    unit.ignoreTackleZones = false;

    if (!isUnitOnField(unit)) continue;
    const tile = getTile(board, unit.position);
    if (!tile || tile.specialZone !== 'ARCANE_NODE') continue;

    const prevHp = unit.stats.hp;
    unit.stats.hp = Math.min(unit.stats.maxHp, unit.stats.hp + healSpec);
    const hpRestored = unit.stats.hp - prevHp;
    let maxCdReduced = 0;
    for (const key of Object.keys(unit.cooldowns)) {
      const cd = unit.cooldowns[key] ?? 0;
      if (cd > 0) {
        const nextCd = Math.max(0, cd - cdRed);
        maxCdReduced = Math.max(maxCdReduced, cd - nextCd);
        unit.cooldowns[key] = nextCd;
      }
    }
    arcaneHealedUnitIds.push(unit.id);
    arcaneNodeEvents.push({
      unitId: unit.id,
      coord: { ...unit.position },
      elev: unit.elevation,
      hpRestored,
      cooldownReduced: maxCdReduced,
    });
    logs.push(
      `${unit.name} sfrutta Arcane Nano-Node (+${hpRestored} HP, -${cdRed} CD).`,
    );
  }

  return {
    arcaneHealedUnitIds,
    arcaneNodeEvents,
    logMessages: logs,
  };
}

export function getUnitCoordKey(unit: UnitInstance): string {
  return coordKey(unit.position);
}
