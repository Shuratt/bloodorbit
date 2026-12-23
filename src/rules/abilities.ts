import {
  SPECIAL_ZONE_SPECS,
  coordKey,
  findPath,
  getTile,
  hasLineOfSight,
} from '../board';
import type { PathStep } from '../board';
import { getClassDefinition } from '../entities';
import type {
  ElevationLevel,
  FlagState,
  GridCoord,
  TeamId,
  TileData,
  UnitInstance,
} from '../types/game';
import {
  type KoRecoveryEvent,
  applyDamageToUnit,
  applyKnockdown,
  pushUnit,
  standUpUnit,
  tickTeamKoRecovery,
} from './combat';
import {
  MAX_MAG_CANNON_PASS_RANGE,
  dropCarriedFlag,
  executeFlagPass,
  resolveTileFlagInteraction,
} from './flagRules';
import {
  type RngFn,
  type TemporaryBarrier,
  areAdjacent,
  buildOccupiedCoordsSet,
  chebyshevDistance,
  getUnitAt,
  isUnitActive,
  isUnitOnField,
  sameCoord,
  syncUnitElevationFromBoard,
} from './helpers';
import { type DodgeCheckResult, resolveDodgeCheck } from './tackleZones';

export type TectonicMode = 'RAISE' | 'LOWER' | 'BARRIER';
export type MagCannonMode = 'LONG_PASS' | 'POSITION_SWAP';

export interface MoveExecutionOptions {
  scores?: Record<TeamId, number>;
  rng?: RngFn;
  rollerBoostUsed?: boolean;
  preferSafePath?: boolean;
  /** Override opzionale del budget MOV (es. Scatto Extra +2 o MOV residui dopo rialzo). */
  movBudgetOverride?: number;
  /** Permette di eseguire uno spostamento anche se `hasMoved` è già true (es. Scatto Extra). */
  ignoreHasMoved?: boolean;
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

export interface AbilityExecutionOptions {
  targetUnit?: UnitInstance | null;
  targetCoord?: GridCoord | null;
  landingCoord?: GridCoord | null;
  tectonicMode?: TectonicMode;
  magCannonMode?: MagCannonMode;
  temporaryBarriers?: TemporaryBarrier[];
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
  scoredPointByTeam: TeamId | null;
  logMessages: string[];
}

export interface TurnStartSummary {
  recoveredUnits: KoRecoveryEvent[];
  expiredBarriers: GridCoord[];
  logMessages: string[];
}

export interface TurnEndSummary {
  arcaneHealedUnitIds: string[];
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
  let availableMov = options.movBudgetOverride ?? unit.stats.mov;

  if (unit.isKnockedDown) {
    const standRes = standUpUnit(unit);
    stoodUpFirst = standRes.stoodUp;
    availableMov =
      options.movBudgetOverride !== undefined
        ? Math.max(0, options.movBudgetOverride - standRes.movCost)
        : standRes.remainingMov;
    logs.push(`${unit.name} si rialza da terra (costo ${standRes.movCost} MOV).`);
    if (availableMov <= 0) {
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

  const occupied = buildOccupiedCoordsSet(units, unit.id);
  const pathResult = findPath(board, startCoord, targetCoord, availableMov, {
    occupiedCoords: occupied,
    rollerBoostUsed: options.rollerBoostUsed,
    preferSafePath: options.preferSafePath,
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
      const dodge = resolveDodgeCheck(board, units, unit, prevCoord, step.coord, rng);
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
      if (fallRes.triggeredKO) {
        triggeredKO = true;
        break;
      }
      if (step.requiresStabilityTest) {
        const dropped = applyKnockdown(unit, flags);
        logs.push(
          `${unit.name} subisce Knockdown da caduta${dropped ? ' e perde la bandiera!' : '.'}`,
        );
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

function isStraightLine(from: GridCoord, to: GridCoord): boolean {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  return dx === 0 || dz === 0 || Math.abs(dx) === Math.abs(dz);
}

function hasClearStraightPath(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  from: GridCoord,
  to: GridCoord,
): boolean {
  const dx = Math.sign(to.x - from.x);
  const dz = Math.sign(to.z - from.z);
  const steps = chebyshevDistance(from, to);

  for (let i = 1; i < steps; i++) {
    const mid: GridCoord = { x: from.x + dx * i, z: from.z + dz * i };
    const tile = getTile(board, mid);
    if (!tile || tile.hasPillar) return false;
    if (getUnitAt(units, mid)) return false;
  }
  return true;
}

function findBestDiveLandingTile(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  attacker: UnitInstance,
  target: UnitInstance,
  preferredCoord?: GridCoord | null,
): TileData | null {
  const isValidLanding = (coord: GridCoord): TileData | null => {
    const tile = getTile(board, coord);
    if (!tile || tile.hasPillar) return null;
    if (!areAdjacent(coord, target.position)) return null;
    const occupant = getUnitAt(units, coord);
    if (occupant && occupant.id !== attacker.id) return null;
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
 * Calcola le coordinate valide bersagliabili dall'abilità attiva di `caster`.
 */
export function getAbilityValidTargets(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  flags: Record<TeamId, FlagState>,
  caster: UnitInstance,
): GridCoord[] {
  const classDef = getClassDefinition(caster.classId);
  const ability = classDef.activeAbility;
  if (!isUnitActive(caster) || caster.hasActed) return [];
  if ((caster.cooldowns[ability.id] ?? 0) > 0) return [];

  const targets: GridCoord[] = [];

  switch (caster.classId) {
    case 'CYBER_ORC_ENFORCER': {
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

    case 'NEON_ELF_STRIKER': {
      for (const row of board) {
        for (const tile of row) {
          if (tile.hasPillar) continue;
          if (sameCoord(tile.coord, caster.position)) continue;
          if (chebyshevDistance(caster.position, tile.coord) > ability.range) continue;
          if (tile.elevation - caster.elevation > 2) continue;
          if (getUnitAt(units, tile.coord)) continue;
          targets.push({ ...tile.coord });
        }
      }
      break;
    }

    case 'TECHNOMANCER_WEAVER': {
      for (const row of board) {
        for (const tile of row) {
          if (tile.hasPillar || tile.flagBaseTeam) continue;
          if (chebyshevDistance(caster.position, tile.coord) > ability.range) continue;
          if (getUnitAt(units, tile.coord)) continue;
          // Non chiudere la casella di una bandiera a terra
          const hasDroppedFlag =
            (flags.PLAYER.status === 'DROPPED' && sameCoord(flags.PLAYER.position, tile.coord)) ||
            (flags.AI.status === 'DROPPED' && sameCoord(flags.AI.position, tile.coord));
          if (hasDroppedFlag) continue;
          targets.push({ ...tile.coord });
        }
      }
      break;
    }

    case 'CHROME_DWARF_WARDEN': {
      for (const unit of units) {
        if (unit.team === caster.team || !isUnitOnField(unit)) continue;
        const dist = chebyshevDistance(caster.position, unit.position);
        if (dist < 2 || dist > ability.range) continue;
        if (!isStraightLine(caster.position, unit.position)) continue;
        if (!hasClearStraightPath(board, units, caster.position, unit.position)) continue;
        if (!hasLineOfSight(board, caster.position, unit.position)) continue;
        targets.push({ ...unit.position });
      }
      break;
    }

    case 'VALKYRIE_JET_BLITZER': {
      for (const unit of units) {
        if (unit.team === caster.team || !isUnitOnField(unit)) continue;
        if (chebyshevDistance(caster.position, unit.position) > ability.range) continue;
        if (findBestDiveLandingTile(board, units, caster, unit)) {
          targets.push({ ...unit.position });
        }
      }
      break;
    }

    case 'SYNTH_GOBLIN_QB': {
      for (const unit of units) {
        if (unit.team !== caster.team || unit.id === caster.id || !isUnitActive(unit)) continue;
        const dist = chebyshevDistance(caster.position, unit.position);
        if (caster.hasFlag) {
          if (
            !unit.hasFlag &&
            dist <= MAX_MAG_CANNON_PASS_RANGE &&
            (dist <= 1 || hasLineOfSight(board, caster.position, unit.position))
          ) {
            targets.push({ ...unit.position });
          }
        } else if (dist <= 3) {
          targets.push({ ...unit.position });
        }
      }
      break;
    }
  }

  return targets;
}

/**
 * Esegue l'abilità attiva di classe di `caster`, aggiornando cooldown, board e stato CTF.
 */
export function executeAbility(
  board: TileData[][],
  units: UnitInstance[],
  flags: Record<TeamId, FlagState>,
  caster: UnitInstance,
  options: AbilityExecutionOptions = {},
): AbilityExecutionResult {
  const classDef = getClassDefinition(caster.classId);
  const ability = classDef.activeAbility;
  const logs: string[] = [];

  const fail = (reason: string): AbilityExecutionResult => ({
    executed: false,
    abilityId: ability.id,
    abilityName: ability.name,
    reason,
    boardGeometryChanged: false,
    affectedCoords: [],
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

  switch (caster.classId) {
    case 'CYBER_ORC_ENFORCER': {
      if (!targetUnit || targetUnit.team === caster.team || !isUnitOnField(targetUnit)) {
        return fail('Seleziona un nemico adiacente per Hydraulic Slam.');
      }
      if (!areAdjacent(caster.position, targetUnit.position)) {
        return fail('Hydraulic Slam richiede un bersaglio adiacente.');
      }

      caster.hasActed = true;
      caster.cooldowns[ability.id] = ability.cooldown;

      const slamDmg = Math.max(
        2,
        3 + Math.floor(caster.stats.for / 2) - Math.floor(targetUnit.stats.arm / 2),
      );
      const dmgRes = applyDamageToUnit(targetUnit, slamDmg, flags, 'Hydraulic Slam');
      logs.push(...dmgRes.logMessages);

      let scoredPointByTeam: TeamId | null = null;
      if (isUnitOnField(targetUnit)) {
        const pushRes = pushUnit(board, units, flags, targetUnit, caster.position, {
          stepsCount: 2,
          attackerEffectiveFor: caster.stats.for + 2,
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

      return {
        executed: true,
        abilityId: ability.id,
        abilityName: ability.name,
        boardGeometryChanged: false,
        affectedCoords: [{ ...targetUnit.position }],
        scoredPointByTeam,
        logMessages: logs,
      };
    }

    case 'NEON_ELF_STRIKER': {
      const dest = options.targetCoord;
      if (!dest) return fail('Specifica una casella valida per Blink-Skate.');
      const destTile = getTile(board, dest);
      if (!destTile || destTile.hasPillar || getUnitAt(units, dest)) {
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
      logs.push(
        `${caster.name} esegue Blink-Skate su (${dest.x}, ${dest.z}) ignorando le Tackle Zones!`,
      );

      if (destTile.specialZone === 'PLASMA_HAZARD') {
        const plasmaRes = applyDamageToUnit(
          caster,
          SPECIAL_ZONE_SPECS.PLASMA_HAZARD.directDamage ?? 3,
          flags,
          'Plasma Hazard',
        );
        logs.push(...plasmaRes.logMessages);
      }

      const flagRes = resolveTileFlagInteraction(board, caster, flags, options.scores);
      logs.push(...flagRes.logMessages);

      return {
        executed: true,
        abilityId: ability.id,
        abilityName: ability.name,
        boardGeometryChanged: false,
        affectedCoords: [{ ...dest }],
        scoredPointByTeam: flagRes.scoredPointByTeam,
        logMessages: logs,
      };
    }

    case 'TECHNOMANCER_WEAVER': {
      const dest = options.targetCoord;
      if (!dest) return fail('Specifica una casella libera entro raggio 3.');
      const tile = getTile(board, dest);
      if (!tile || tile.hasPillar || tile.flagBaseTeam || getUnitAt(units, dest)) {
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
        scoredPointByTeam: null,
        logMessages: logs,
      };
    }

    case 'CHROME_DWARF_WARDEN': {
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
      if (!hasClearStraightPath(board, units, caster.position, targetUnit.position)) {
        return fail('Traiettoria ostruita da pilastri o altre unità.');
      }
      if (!hasLineOfSight(board, caster.position, targetUnit.position)) {
        return fail('Linea di Vista ostruita per Gravity Grapple.');
      }

      const dx = Math.sign(targetUnit.position.x - caster.position.x);
      const dz = Math.sign(targetUnit.position.z - caster.position.z);
      const pullDest: GridCoord = { x: caster.position.x + dx, z: caster.position.z + dz };
      const destTile = getTile(board, pullDest);
      if (!destTile || destTile.hasPillar || getUnitAt(units, pullDest)) {
        return fail('Casella adiacente di arrivo non disponibile.');
      }

      caster.hasActed = true;
      caster.cooldowns[ability.id] = ability.cooldown;

      if (
        targetUnit.classId === 'CYBER_ORC_ENFORCER' &&
        caster.stats.for < targetUnit.stats.for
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
          scoredPointByTeam: null,
          logMessages: logs,
        };
      }

      const prevElev = targetUnit.elevation;
      targetUnit.position = { ...pullDest };
      syncUnitElevationFromBoard(board, targetUnit);
      logs.push(
        `${caster.name} aggancia ${targetUnit.name} con Gravity Grapple e lo trascina in (${pullDest.x}, ${pullDest.z})!`,
      );

      if (prevElev - targetUnit.elevation >= 2) {
        const fallDmg = prevElev - targetUnit.elevation === 2 ? 2 : 4;
        const fallRes = applyDamageToUnit(targetUnit, fallDmg, flags, 'trascinamento da dislivello');
        logs.push(...fallRes.logMessages);
      }

      if (isUnitOnField(targetUnit) && destTile.specialZone === 'PLASMA_HAZARD') {
        const plasmaRes = applyDamageToUnit(
          targetUnit,
          SPECIAL_ZONE_SPECS.PLASMA_HAZARD.directDamage ?? 3,
          flags,
          'Plasma Hazard',
        );
        logs.push(...plasmaRes.logMessages);
      }

      const flagRes = isUnitActive(targetUnit)
        ? resolveTileFlagInteraction(board, targetUnit, flags, options.scores)
        : null;
      if (flagRes) logs.push(...flagRes.logMessages);

      return {
        executed: true,
        abilityId: ability.id,
        abilityName: ability.name,
        boardGeometryChanged: false,
        affectedCoords: [{ ...pullDest }],
        scoredPointByTeam: flagRes?.scoredPointByTeam ?? null,
        logMessages: logs,
      };
    }

    case 'VALKYRIE_JET_BLITZER': {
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
      );
      if (!landingTile) {
        return fail('Nessuna casella di atterraggio libera adiacente al bersaglio.');
      }

      const startElev = caster.elevation;
      caster.hasActed = true;
      caster.cooldowns[ability.id] = ability.cooldown;
      caster.position = { ...landingTile.coord };
      caster.elevation = landingTile.elevation;

      const aerialBonus =
        startElev > targetUnit.elevation || landingTile.elevation > targetUnit.elevation
          ? 2
          : 0;
      const dmg = Math.max(
        1,
        3 + aerialBonus - Math.floor(targetUnit.stats.arm / 2),
      );

      logs.push(
        `${caster.name} esegue Sky-Dive Tackle su ${targetUnit.name} atterrando in (${landingTile.coord.x}, ${landingTile.coord.z})!`,
      );

      const dmgRes = applyDamageToUnit(targetUnit, dmg, flags, 'Sky-Dive Tackle');
      logs.push(...dmgRes.logMessages);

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
      if (landingTile.specialZone === 'PLASMA_HAZARD') {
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

      return {
        executed: true,
        abilityId: ability.id,
        abilityName: ability.name,
        boardGeometryChanged: false,
        affectedCoords: [{ ...landingTile.coord }, { ...targetUnit.position }],
        scoredPointByTeam,
        logMessages: logs,
      };
    }

    case 'SYNTH_GOBLIN_QB': {
      if (!targetUnit || targetUnit.team !== caster.team || targetUnit.id === caster.id) {
        return fail('Seleziona un alleato valido per Mag-Cannon Pass.');
      }
      if (!isUnitActive(targetUnit)) {
        return fail('L’alleato bersaglio deve essere attivo e non atterrato.');
      }

      const mode: MagCannonMode =
        options.magCannonMode ?? (caster.hasFlag ? 'LONG_PASS' : 'POSITION_SWAP');

      if (mode === 'LONG_PASS') {
        if (!caster.hasFlag) {
          return fail('Devi trasportare la bandiera per effettuare un Mag-Cannon Pass.');
        }

        const passRes = executeFlagPass(board, units, flags, caster, targetUnit, {
          ignoreDistancePenalty: true,
          maxRange: MAX_MAG_CANNON_PASS_RANGE,
          scores: options.scores,
          rng: options.rng,
          consumeAction: true,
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
          scoredPointByTeam: passRes.scoredPointByTeam,
          logMessages: passRes.logMessages,
        };
      }

      // Modalità scambio posizione con alleato entro 3 caselle
      if (chebyshevDistance(caster.position, targetUnit.position) > 3) {
        return fail('Lo scambio posizione richiede un alleato entro 3 caselle.');
      }

      caster.hasActed = true;
      caster.cooldowns[ability.id] = ability.cooldown;

      const casterPos = { ...caster.position };
      const casterElev = caster.elevation;
      caster.position = { ...targetUnit.position };
      caster.elevation = targetUnit.elevation;
      targetUnit.position = casterPos;
      targetUnit.elevation = casterElev;

      logs.push(
        `${caster.name} attiva Mag-Cannon Swap e scambia posizione con ${targetUnit.name}!`,
      );

      let scoredPointByTeam: TeamId | null = null;
      for (const moved of [caster, targetUnit]) {
        const res = resolveTileFlagInteraction(board, moved, flags, options.scores);
        logs.push(...res.logMessages);
        if (res.scoredPointByTeam) {
          scoredPointByTeam = res.scoredPointByTeam;
        }
      }

      return {
        executed: true,
        abilityId: ability.id,
        abilityName: ability.name,
        boardGeometryChanged: false,
        affectedCoords: [{ ...caster.position }, { ...targetUnit.position }],
        scoredPointByTeam,
        logMessages: logs,
      };
    }
  }

  // Fallback difensivo per eventuale uso diretto di dropCarriedFlag
  void dropCarriedFlag;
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
 * Esegue l'inizio turno per `team`: decrementa cooldown, aggiorna barriere temporanee,
 * gestisce il rientro da KO Temporaneo (2 turni) e resetta i flag di attivazione turno.
 */
export function tickTeamTurnStart(
  board: TileData[][],
  units: UnitInstance[],
  team: TeamId,
  temporaryBarriers: TemporaryBarrier[] = [],
): TurnStartSummary {
  const logs: string[] = [];

  for (const unit of units) {
    if (unit.team !== team) continue;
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

  const recoveredUnits = tickTeamKoRecovery(board, units, team);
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
    logMessages: logs,
  };
}

/**
 * Esegue gli effetti di fine turno per `team`: rigenerazione Arcane Nano-Node (+2 HP / -1 CD).
 */
export function tickTeamTurnEnd(
  board: TileData[][],
  units: UnitInstance[],
  team: TeamId,
): TurnEndSummary {
  const logs: string[] = [];
  const arcaneHealedUnitIds: string[] = [];
  const healSpec = SPECIAL_ZONE_SPECS.ARCANE_NODE.healHp ?? 2;
  const cdRed = SPECIAL_ZONE_SPECS.ARCANE_NODE.cooldownReduction ?? 1;

  for (const unit of units) {
    if (unit.team !== team || !isUnitOnField(unit)) continue;
    const tile = getTile(board, unit.position);
    if (!tile || tile.specialZone !== 'ARCANE_NODE') continue;

    const prevHp = unit.stats.hp;
    unit.stats.hp = Math.min(unit.stats.maxHp, unit.stats.hp + healSpec);
    for (const key of Object.keys(unit.cooldowns)) {
      const cd = unit.cooldowns[key] ?? 0;
      if (cd > 0) {
        unit.cooldowns[key] = Math.max(0, cd - cdRed);
      }
    }
    arcaneHealedUnitIds.push(unit.id);
    logs.push(
      `${unit.name} sfrutta Arcane Nano-Node (+${unit.stats.hp - prevHp} HP, -${cdRed} CD).`,
    );
  }

  return {
    arcaneHealedUnitIds,
    logMessages: logs,
  };
}

export function getUnitCoordKey(unit: UnitInstance): string {
  return coordKey(unit.position);
}
