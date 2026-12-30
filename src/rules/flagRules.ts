import { getTile } from '../board/mapGenerator';
import { hasLineOfSight } from '../board/pathfinding';
import type { FlagState, GridCoord, MirageDecoy, TeamId, TileData, UnitInstance } from '../types/game';
import {
  type RngFn,
  areAdjacent,
  chebyshevDistance,
  getDecoyAt,
  getEnemyTeam,
  getUnitAt,
  hasPassive,
  isUnitActive,
  rollPercent,
  sameCoord,
} from './helpers';
import { getThreateningDecoys, getThreateningEnemies } from './tackleZones';

export const MAX_STANDARD_PASS_RANGE = 6;
export const MAX_MAG_CANNON_PASS_RANGE = 7;

export interface FlagPickupOutcome {
  pickedUpEnemyFlag: boolean;
  returnedOwnFlagToBase: boolean;
  extraMovCost: number;
  scoredPointByTeam: TeamId | null;
  logMessages: string[];
}

export interface PassEvaluation {
  valid: boolean;
  reason?: string;
  isHandoff: boolean;
  distance: number;
  hasLineOfSight: boolean;
  chancePercent: number;
  hasDataLinkBonus: boolean;
  highGroundDelta: number;
  breakdown: string[];
}

export interface FlagPassResult extends PassEvaluation {
  executed: boolean;
  success: boolean;
  roll: number | null;
  scatteredTo: GridCoord | null;
  caughtByUnitId: string | null;
  returnedToBase: boolean;
  scoredPointByTeam: TeamId | null;
  logMessages: string[];
}

/**
 * Forza la caduta della bandiera trasportata da `unit` sulla sua casella attuale.
 */
export function dropCarriedFlag(
  unit: UnitInstance,
  flags: Record<TeamId, FlagState>,
): FlagState | null {
  if (!unit.hasFlag) {
    return null;
  }

  const enemyTeam = getEnemyTeam(unit.team);
  const enemyFlag = flags[enemyTeam];
  unit.hasFlag = false;

  if (enemyFlag.carrierUnitId === unit.id || enemyFlag.status === 'CARRIED') {
    enemyFlag.status = 'DROPPED';
    enemyFlag.carrierUnitId = null;
    enemyFlag.position = { ...unit.position };
    return enemyFlag;
  }

  return null;
}

/**
 * Verifica se `unit` ha soddisfatto la condizione di segnatura CTF:
 * - trasporta la bandiera nemica (`unit.hasFlag`)
 * - si trova nella propria Goal Zone o sul proprio Piedistallo Base (`tile.goalTeam === unit.team` o `tile.flagBaseTeam === unit.team`)
 * - la propria bandiera è sicura alla base (`ownFlag.status === 'AT_BASE'`).
 */
export function checkFlagScore(
  board: TileData[][],
  unit: UnitInstance,
  flags: Record<TeamId, FlagState>,
): boolean {
  if (!unit.hasFlag || !isUnitActive(unit)) {
    return false;
  }

  const tile = getTile(board, unit.position);
  if (!tile) return false;

  const inOwnGoalOrBase =
    tile.flagBaseTeam === unit.team || tile.goalTeam === unit.team;
  if (!inOwnGoalOrBase) return false;

  const ownFlag = flags[unit.team];
  return ownFlag.status === 'AT_BASE';
}

/**
 * Resetta entrambe le bandiere sui rispettivi piedistalli di partenza (dopo un punto o nuovo round).
 */
export function resetFlagsToBase(
  flags: Record<TeamId, FlagState>,
  units: ReadonlyArray<UnitInstance>,
): void {
  for (const team of ['PLAYER', 'AI'] as const) {
    const flag = flags[team];
    flag.status = 'AT_BASE';
    flag.carrierUnitId = null;
    flag.position = { ...flag.homePosition };
  }
  for (const unit of units) {
    unit.hasFlag = false;
  }
}

/**
 * Gestisce l'interazione automatica di `unit` con le bandiere presenti sulla sua casella attuale:
 * - Bandiera nemica a terra/base -> raccolta automatica (0 MOV extra per Synth-Goblin QB `Scavenger`, 1 MOV per gli altri se DROPPED)
 * - Bandiera alleata `DROPPED` -> ritorno istantaneo al piedistallo base
 * - Ingresso in Goal/Piedistallo Base con bandiera nemica e propria bandiera sicura -> segnatura!
 */
export function resolveTileFlagInteraction(
  board: TileData[][],
  unit: UnitInstance,
  flags: Record<TeamId, FlagState>,
  scores?: Record<TeamId, number>,
): FlagPickupOutcome {
  const outcome: FlagPickupOutcome = {
    pickedUpEnemyFlag: false,
    returnedOwnFlagToBase: false,
    extraMovCost: 0,
    scoredPointByTeam: null,
    logMessages: [],
  };

  if (!isUnitActive(unit)) {
    return outcome;
  }

  const ownFlag = flags[unit.team];
  const enemyTeam = getEnemyTeam(unit.team);
  const enemyFlag = flags[enemyTeam];

  // 1. Tocco propria bandiera caduta -> ritorno istantaneo in base
  if (
    ownFlag.status === 'DROPPED' &&
    sameCoord(ownFlag.position, unit.position)
  ) {
    ownFlag.status = 'AT_BASE';
    ownFlag.position = { ...ownFlag.homePosition };
    ownFlag.carrierUnitId = null;
    outcome.returnedOwnFlagToBase = true;
    outcome.logMessages.push(
      `${unit.name} recupera e riporta istantaneamente in base la bandiera ${unit.team}.`,
    );
  }

  // 2. Raccolta automatica bandiera nemica (AT_BASE o DROPPED)
  if (
    !unit.hasFlag &&
    enemyFlag.status !== 'CARRIED' &&
    sameCoord(enemyFlag.position, unit.position)
  ) {
    const wasDropped = enemyFlag.status === 'DROPPED';
    enemyFlag.status = 'CARRIED';
    enemyFlag.carrierUnitId = unit.id;
    enemyFlag.position = { ...unit.position };
    unit.hasFlag = true;
    outcome.pickedUpEnemyFlag = true;

    // Passiva Scavenger (Zik): raccolta da terra a costo 0 MOV
    const hasScavenger = hasPassive(unit, 'scavenger');
    if (wasDropped && !hasScavenger) {
      outcome.extraMovCost = 1;
    }

    outcome.logMessages.push(
      `${unit.name} raccoglie la bandiera ${enemyTeam}${
        wasDropped && hasScavenger ? ' (Scavenger: 0 MOV)' : ''
      }!`,
    );
  }

  // Aggiorna la posizione della bandiera trasportata
  if (unit.hasFlag && enemyFlag.carrierUnitId === unit.id) {
    enemyFlag.position = { ...unit.position };
  }

  // 3. Controllo segnatura sul Piedistallo Base / Goal Zone
  if (checkFlagScore(board, unit, flags)) {
    outcome.scoredPointByTeam = unit.team;
    if (scores) {
      scores[unit.team] += 1;
    }
    outcome.logMessages.push(
      `PUNTO! ${unit.name} porta la bandiera ${enemyTeam} alla base ${unit.team}!`,
    );
  }

  return outcome;
}

function hasDataLinkSupport(
  units: ReadonlyArray<UnitInstance>,
  passer: UnitInstance,
  receiver: UnitInstance,
): boolean {
  return units.some(
    (ally) =>
      ally.team === passer.team &&
      hasPassive(ally, 'data_link') &&
      isUnitActive(ally) &&
      (chebyshevDistance(ally.position, passer.position) <= 2 ||
        chebyshevDistance(ally.position, receiver.position) <= 2),
  );
}

/**
 * Valuta un passaggio o Handoff di bandiera tra `passer` e `receiver`.
 */
export function evaluateFlagPass(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  passer: UnitInstance,
  receiver: UnitInstance,
  options: {
    ignoreDistancePenalty?: boolean;
    maxRange?: number;
    decoys?: ReadonlyArray<MirageDecoy>;
  } = {},
): PassEvaluation {
  const dist = chebyshevDistance(passer.position, receiver.position);
  const maxRange = options.maxRange ?? MAX_STANDARD_PASS_RANGE;

  if (!passer.hasFlag) {
    return {
      valid: false,
      reason: 'Il lanciatore non trasporta la bandiera.',
      isHandoff: false,
      distance: dist,
      hasLineOfSight: false,
      chancePercent: 0,
      hasDataLinkBonus: false,
      highGroundDelta: 0,
      breakdown: [],
    };
  }

  if (passer.id === receiver.id || passer.team !== receiver.team) {
    return {
      valid: false,
      reason: 'Il ricevitore deve essere un alleato valido.',
      isHandoff: false,
      distance: dist,
      hasLineOfSight: false,
      chancePercent: 0,
      hasDataLinkBonus: false,
      highGroundDelta: 0,
      breakdown: [],
    };
  }

  if (!isUnitActive(passer) || !isUnitActive(receiver)) {
    return {
      valid: false,
      reason: 'Entrambi gli atleti devono essere attivi e non atterrati.',
      isHandoff: false,
      distance: dist,
      hasLineOfSight: false,
      chancePercent: 0,
      hasDataLinkBonus: false,
      highGroundDelta: 0,
      breakdown: [],
    };
  }

  if (receiver.hasFlag) {
    return {
      valid: false,
      reason: 'Il ricevitore sta già trasportando una bandiera.',
      isHandoff: false,
      distance: dist,
      hasLineOfSight: false,
      chancePercent: 0,
      hasDataLinkBonus: false,
      highGroundDelta: 0,
      breakdown: [],
    };
  }

  // Consegna sicura ad alleato adiacente (Handoff 100%)
  if (areAdjacent(passer.position, receiver.position)) {
    return {
      valid: true,
      isHandoff: true,
      distance: dist,
      hasLineOfSight: true,
      chancePercent: 100,
      hasDataLinkBonus: false,
      highGroundDelta: passer.elevation - receiver.elevation,
      breakdown: ['Handoff adiacente: consegna sicura 100%'],
    };
  }

  if (dist > maxRange) {
    return {
      valid: false,
      reason: `Bersaglio fuori gittata massima (${dist} > ${maxRange}).`,
      isHandoff: false,
      distance: dist,
      hasLineOfSight: false,
      chancePercent: 0,
      hasDataLinkBonus: false,
      highGroundDelta: 0,
      breakdown: [],
    };
  }

  const clearLoS = hasLineOfSight(board, passer.position, receiver.position);
  if (!clearLoS) {
    return {
      valid: false,
      reason: 'Linea di Vista ostruita da pilastri o dislivelli.',
      isHandoff: false,
      distance: dist,
      hasLineOfSight: false,
      chancePercent: 0,
      hasDataLinkBonus: false,
      highGroundDelta: 0,
      breakdown: [],
    };
  }

  const breakdown: string[] = [];
  const baseChance = 50 + passer.stats.agi * 7;
  let total = baseChance;
  breakdown.push(`Base AGI (${passer.stats.agi}): ${baseChance}%`);

  if (!options.ignoreDistancePenalty && dist > 2) {
    const distPenalty = (dist - 2) * 8;
    total -= distPenalty;
    breakdown.push(`Distanza (${dist} caselle): -${distPenalty}%`);
  } else if (options.ignoreDistancePenalty) {
    breakdown.push('Mag-Cannon: nessuna penalità distanza');
  }

  const highGroundDelta = passer.elevation - receiver.elevation;
  if (highGroundDelta > 0) {
    total += 10;
    breakdown.push(`High Ground (+${highGroundDelta}): +10%`);
  } else if (highGroundDelta < 0) {
    total -= 5;
    breakdown.push(`Low Ground (${highGroundDelta}): -5%`);
  }

  // Technomancer Weaver: Passiva Data-Link (+15% entro 2 caselle da lanciatore o ricevitore)
  const dataLink = hasDataLinkSupport(units, passer, receiver);
  if (dataLink) {
    total += 15;
    breakdown.push('Data-Link (Technomancer): +15%');
  }

  const decoys = options.decoys ?? [];
  const passerPressure =
    getThreateningEnemies(board, units, passer.position, passer.team).length +
    getThreateningDecoys(board, decoys, passer.position, passer.team).length;
  if (passerPressure > 0) {
    const p = passerPressure * 10;
    total -= p;
    breakdown.push(`Pressione su lanciatore (${passerPressure}): -${p}%`);
  }

  const receiverPressure =
    getThreateningEnemies(board, units, receiver.position, receiver.team).length +
    getThreateningDecoys(board, decoys, receiver.position, receiver.team).length;
  if (receiverPressure > 0) {
    const p = receiverPressure * 10;
    total -= p;
    breakdown.push(`Copertura su ricevitore (${receiverPressure}): -${p}%`);
  }

  const chancePercent = Math.max(15, Math.min(95, total));
  return {
    valid: true,
    isHandoff: false,
    distance: dist,
    hasLineOfSight: true,
    chancePercent,
    hasDataLinkBonus: dataLink,
    highGroundDelta,
    breakdown,
  };
}

function findScatterTile(
  board: TileData[][],
  center: GridCoord,
  rng: RngFn,
  decoys: ReadonlyArray<MirageDecoy> = [],
): GridCoord {
  const candidates: GridCoord[] = [];
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dz === 0) continue;
      const coord: GridCoord = { x: center.x + dx, z: center.z + dz };
      const tile = getTile(board, coord);
      if (tile && !tile.hasPillar && !getDecoyAt(decoys, coord)) {
        candidates.push(coord);
      }
    }
  }

  if (candidates.length === 0) {
    return { ...center };
  }
  const idx = Math.min(candidates.length - 1, Math.floor(rng() * candidates.length));
  return candidates[idx]!;
}

/**
 * Esegue la consegna (Handoff) o il passaggio a distanza della bandiera,
 * gestendo anche lo scatter adiacente in caso di lancio impreciso.
 */
export interface MagCatcherTriggerResult {
  triggered: boolean;
  caughtByUnitId: string | null;
  returnedToBase: boolean;
  scoredPointByTeam: TeamId | null;
  logMessages: string[];
}

/**
 * Passiva `Mag-Catcher` (Mox "Trickster" Sprocket):
 * intercetta o raccoglie automaticamente una bandiera caduta (`DROPPED`) o rimbalzata
 * su una casella adiacente a lui.
 */
export function triggerMagCatcherOnDroppedFlags(
  board: TileData[][],
  units: ReadonlyArray<UnitInstance>,
  flags: Record<TeamId, FlagState>,
  scores?: Record<TeamId, number>,
): MagCatcherTriggerResult {
  const logs: string[] = [];
  let triggered = false;
  let caughtByUnitId: string | null = null;
  let returnedToBase = false;
  let scoredPointByTeam: TeamId | null = null;

  for (const team of ['PLAYER', 'AI'] as const) {
    const flag = flags[team];
    if (flag.status !== 'DROPPED') continue;
    const flagTile = getTile(board, flag.position);
    if (!flagTile) continue;

    const candidates = units.filter(
      (u) =>
        isUnitActive(u) &&
        hasPassive(u, 'mag_catcher') &&
        u.elevation === flagTile.elevation &&
        areAdjacent(u.position, flag.position) &&
        (u.team === flag.ownerTeam || !u.hasFlag),
    );
    if (candidates.length === 0) continue;

    const catcher =
      candidates.find((u) => u.team === flag.ownerTeam) ?? candidates[0]!;
    triggered = true;

    if (catcher.team === flag.ownerTeam) {
      flag.status = 'AT_BASE';
      flag.position = { ...flag.homePosition };
      flag.carrierUnitId = null;
      returnedToBase = true;
      logs.push(
        `${catcher.name} attiva Mag-Catcher e intercetta la bandiera ${flag.ownerTeam}, riportandola in base!`,
      );
    } else {
      catcher.hasFlag = true;
      flag.status = 'CARRIED';
      flag.carrierUnitId = catcher.id;
      flag.position = { ...catcher.position };
      caughtByUnitId = catcher.id;
      logs.push(
        `${catcher.name} attiva Mag-Catcher e raccoglie al volo la bandiera caduta!`,
      );

      if (checkFlagScore(board, catcher, flags)) {
        scoredPointByTeam = catcher.team;
        if (scores) {
          scores[catcher.team] += 1;
        }
        logs.push(
          `PUNTO! ${catcher.name} completa il recupero Mag-Catcher in meta!`,
        );
      }
    }
  }

  return {
    triggered,
    caughtByUnitId,
    returnedToBase,
    scoredPointByTeam,
    logMessages: logs,
  };
}

export function executeFlagPass(
  board: TileData[][],
  units: UnitInstance[],
  flags: Record<TeamId, FlagState>,
  passer: UnitInstance,
  receiver: UnitInstance,
  options: {
    ignoreDistancePenalty?: boolean;
    maxRange?: number;
    scores?: Record<TeamId, number>;
    rng?: RngFn;
    consumeAction?: boolean;
    decoys?: ReadonlyArray<MirageDecoy>;
  } = {},
): FlagPassResult {
  const evalResult = evaluateFlagPass(board, units, passer, receiver, options);
  if (!evalResult.valid) {
    return {
      ...evalResult,
      executed: false,
      success: false,
      roll: null,
      scatteredTo: null,
      caughtByUnitId: null,
      returnedToBase: false,
      scoredPointByTeam: null,
      logMessages: evalResult.reason ? [evalResult.reason] : [],
    };
  }

  const rng = options.rng ?? Math.random;
  const consumeAction = options.consumeAction ?? true;
  const enemyTeam = getEnemyTeam(passer.team);
  const enemyFlag = flags[enemyTeam];
  const logs: string[] = [];

  if (consumeAction) {
    passer.hasActed = true;
  }

  const rollCheck = evalResult.isHandoff
    ? { success: true, roll: null }
    : rollPercent(evalResult.chancePercent, rng);

  if (rollCheck.success) {
    passer.hasFlag = false;
    receiver.hasFlag = true;
    enemyFlag.status = 'CARRIED';
    enemyFlag.carrierUnitId = receiver.id;
    enemyFlag.position = { ...receiver.position };

    logs.push(
      evalResult.isHandoff
        ? `${passer.name} consegna la bandiera (Handoff) a ${receiver.name}.`
        : `${passer.name} lancia con successo a ${receiver.name} (${evalResult.chancePercent}%, roll ${rollCheck.roll}).`,
    );

    const scored = checkFlagScore(board, receiver, flags);
    if (scored && options.scores) {
      options.scores[receiver.team] += 1;
      logs.push(`PUNTO! ${receiver.name} completa il passaggio in meta!`);
    }

    return {
      ...evalResult,
      executed: true,
      success: true,
      roll: rollCheck.roll,
      scatteredTo: null,
      caughtByUnitId: receiver.id,
      returnedToBase: false,
      scoredPointByTeam: scored ? receiver.team : null,
      logMessages: logs,
    };
  }

  // Lancio fallito -> Rimbalzo (scatter) su casella adiacente al ricevitore
  const scatterCoord = findScatterTile(board, receiver.position, rng, options.decoys ?? []);
  passer.hasFlag = false;
  enemyFlag.status = 'DROPPED';
  enemyFlag.carrierUnitId = null;
  enemyFlag.position = { ...scatterCoord };

  logs.push(
    `Passaggio impreciso di ${passer.name} (${evalResult.chancePercent}%, roll ${rollCheck.roll}): la bandiera rimbalza su (${scatterCoord.x}, ${scatterCoord.z})!`,
  );

  // Verifica se un'unità attiva si trova sulla casella di rimbalzo
  const occupant = getUnitAt(units, scatterCoord);
  if (occupant && isUnitActive(occupant)) {
    if (occupant.team === enemyTeam) {
      // Un difensore avversario intercetta la propria bandiera -> ritorno istantaneo in base
      enemyFlag.status = 'AT_BASE';
      enemyFlag.position = { ...enemyFlag.homePosition };
      enemyFlag.carrierUnitId = null;
      logs.push(`${occupant.name} intercetta il rimbalzo e rimanda la bandiera in base!`);
      return {
        ...evalResult,
        executed: true,
        success: false,
        roll: rollCheck.roll,
        scatteredTo: scatterCoord,
        caughtByUnitId: null,
        returnedToBase: true,
        scoredPointByTeam: null,
        logMessages: logs,
      };
    }

    if (!occupant.hasFlag) {
      // Alleato sulla casella di rimbalzo raccoglie la bandiera
      occupant.hasFlag = true;
      enemyFlag.status = 'CARRIED';
      enemyFlag.carrierUnitId = occupant.id;
      enemyFlag.position = { ...occupant.position };
      logs.push(`${occupant.name} afferra al volo la bandiera rimbalzata!`);

      const scored = checkFlagScore(board, occupant, flags);
      if (scored && options.scores) {
        options.scores[occupant.team] += 1;
        logs.push(`PUNTO! ${occupant.name} trasforma il rimbalzo in meta!`);
      }

      return {
        ...evalResult,
        executed: true,
        success: false,
        roll: rollCheck.roll,
        scatteredTo: scatterCoord,
        caughtByUnitId: occupant.id,
        returnedToBase: false,
        scoredPointByTeam: scored ? occupant.team : null,
        logMessages: logs,
      };
    }
  }

  // Passiva Mag-Catcher: intercetta o raccoglie la bandiera rimbalzata adiacente
  const magCatcherRes = triggerMagCatcherOnDroppedFlags(
    board,
    units,
    flags,
    options.scores,
  );
  logs.push(...magCatcherRes.logMessages);

  return {
    ...evalResult,
    executed: true,
    success: false,
    roll: rollCheck.roll,
    scatteredTo: scatterCoord,
    caughtByUnitId: magCatcherRes.caughtByUnitId,
    returnedToBase: magCatcherRes.returnedToBase,
    scoredPointByTeam: magCatcherRes.scoredPointByTeam,
    logMessages: logs,
  };
}
