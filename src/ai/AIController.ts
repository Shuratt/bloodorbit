import {
  coordKey,
  getDeployableTiles,
  getFlagBaseTile,
  getReachableTiles,
  getTile,
} from '../board';
import {
  DRAFT_BUDGET_CREDITS,
  MAX_ROSTER_SIZE,
  MIN_ROSTER_SIZE,
  ROSTER_POOL,
  type RosterAthleteTemplate,
} from '../entities';
import {
  buildOccupiedCoordsSet,
  chebyshevDistance,
  isUnitActive,
  isUnitOnField,
  previewBlock,
} from '../rules';
import type { GridCoord, MatchState, SportRole, TileData, UnitInstance } from '../types/game';

/**
 * Interfaccia minima che `MatchManager` espone al controller IA per eseguire azioni
 * rispettando le stesse regole, log e animazioni 3D del giocatore umano.
 */
export interface AITurnDriver {
  getState(): Readonly<MatchState>;
  moveUnit(unitId: string, targetCoord: GridCoord): boolean;
  blockUnit(attackerId: string, defenderId: string): boolean;
  standUp(unitId: string): boolean;
  endActiveTurn(): void;
}

function pickRandom<T>(items: ReadonlyArray<T>): T | null {
  if (items.length === 0) return null;
  const idx = Math.floor(Math.random() * items.length);
  return items[idx] ?? null;
}

/**
 * Selettore preliminare bilanciato per il Draft dell'IA entro `budget` crediti (default 1000).
 * Garantisce 4..6 atleti unici con copertura mista tra corsa, difesa e supporto/sfondamento.
 */
export function selectBalancedAIRoster(
  budget: number = DRAFT_BUDGET_CREDITS,
): RosterAthleteTemplate[] {
  const chosen: RosterAthleteTemplate[] = [];
  const chosenIds = new Set<string>();
  let remaining = budget;

  const tryPickRole = (roles: SportRole[]): boolean => {
    const candidates = ROSTER_POOL.filter(
      (athlete) =>
        !chosenIds.has(athlete.id) &&
        roles.includes(athlete.role) &&
        athlete.cost <= remaining,
    );
    const pick = pickRandom(candidates);
    if (!pick) return false;
    chosen.push(pick);
    chosenIds.add(pick.id);
    remaining -= pick.cost;
    return true;
  };

  // Nucleo bilanciato: 1 Striker, 1 Warden/Enforcer, 1 Blitzer/Enforcer, 1 QB/Support
  tryPickRole(['STRIKER']);
  tryPickRole(['WARDEN', 'ENFORCER']);
  tryPickRole(['BLITZER', 'ENFORCER']);
  tryPickRole(['QUARTERBACK', 'SUPPORT']);

  // Riempie il roster fino a 5-6 atleti finché restano crediti sufficienti e rispettando il minimo 4
  while (chosen.length < MAX_ROSTER_SIZE) {
    const slotsLeftAfterThis = Math.max(0, MIN_ROSTER_SIZE - (chosen.length + 1));
    const minReserve = slotsLeftAfterThis * 130;
    const candidates = ROSTER_POOL.filter(
      (athlete) =>
        !chosenIds.has(athlete.id) && athlete.cost <= remaining - minReserve,
    );
    if (candidates.length === 0) break;

    // Preferisce atleti con buon rapporto impatto/costo lasciando varietà
    const pick = pickRandom(candidates);
    if (!pick) break;
    chosen.push(pick);
    chosenIds.add(pick.id);
    remaining -= pick.cost;
  }

  return chosen;
}

/**
 * Calcola uno schieramento iniziale tattico per le unità IA nella propria metà campo (`x >= 10`).
 */
export function computeAIDeployment(
  board: TileData[][],
  aiUnits: ReadonlyArray<UnitInstance>,
): Map<string, GridCoord> {
  const validTiles = getDeployableTiles(board, 'AI');
  const assigned = new Map<string, GridCoord>();
  const usedKeys = new Set<string>();
  const flagBase = getFlagBaseTile(board, 'AI')?.coord ?? { x: 14, z: 5 };

  const scoreTileForRole = (tile: TileData, role: SportRole): number => {
    const distFromFlag = chebyshevDistance(tile.coord, flagBase);
    const edgeBias = Math.abs(tile.coord.z - 4.5);

    switch (role) {
      case 'WARDEN':
      case 'SUPPORT':
        return tile.coord.x * 2 - distFromFlag * 3 + tile.elevation * 1.5;
      case 'ENFORCER':
      case 'BLITZER':
        return (16 - tile.coord.x) * 2.5 - edgeBias * 0.8 + tile.elevation * 2;
      case 'STRIKER':
      case 'QUARTERBACK':
        return (16 - tile.coord.x) * 1.8 + edgeBias * 2.2 + tile.elevation;
    }
  };

  for (const unit of aiUnits) {
    const available = validTiles.filter((t) => !usedKeys.has(coordKey(t.coord)));
    if (available.length === 0) break;

    available.sort((a, b) => scoreTileForRole(b, unit.role) - scoreTileForRole(a, unit.role));
    const chosen = available[0]!;
    assigned.set(unit.id, { ...chosen.coord });
    usedKeys.add(coordKey(chosen.coord));
  }

  return assigned;
}

/**
 * Controller modulare dell'IA per la Fase 4 (esegue un turno CTF base passo dopo passo;
 * verrà esteso con euristica avanzata nella Fase 5).
 */
export class AIController {
  private readonly stepDelayMs: number;
  private cancelled = false;

  constructor(stepDelayMs = 360) {
    this.stepDelayMs = stepDelayMs;
  }

  public cancel(): void {
    this.cancelled = true;
  }

  public async executeTurn(driver: AITurnDriver): Promise<void> {
    this.cancelled = false;
    const initialState = driver.getState();
    if (initialState.phase !== 'AI_TURN') return;

    const aiUnitIds = initialState.units
      .filter((u) => u.team === 'AI' && isUnitOnField(u))
      .map((u) => u.id);

    for (const unitId of aiUnitIds) {
      if (this.cancelled) return;
      const state = driver.getState();
      if (state.phase !== 'AI_TURN') return;

      const unit = state.units.find((u) => u.id === unitId);
      if (!unit || !isUnitOnField(unit)) continue;

      await this.delay(this.stepDelayMs);
      if (this.cancelled || driver.getState().phase !== 'AI_TURN') return;

      this.playSingleUnit(driver, unitId);
    }

    await this.delay(this.stepDelayMs);
    if (this.cancelled) return;

    if (driver.getState().phase === 'AI_TURN') {
      driver.endActiveTurn();
    }
  }

  private playSingleUnit(driver: AITurnDriver, unitId: string): void {
    let state = driver.getState();
    let unit = state.units.find((u) => u.id === unitId);
    if (!unit || !isUnitOnField(unit)) return;

    // 1. Se atterrato, prova a rialzarsi (o muoversi verso obiettivo rialzandosi)
    if (unit.isKnockedDown && !unit.hasMoved) {
      if (unit.stats.mov <= 2) {
        driver.standUp(unit.id);
        return;
      }
    }

    // 2. Determina obiettivo primario CTF
    const objective = this.pickObjectiveCoord(state, unit);

    // 3. Se non trasporta la bandiera ed è adiacente a un nemico con buon block, attacca
    if (!unit.hasFlag && !unit.hasActed && isUnitActive(unit)) {
      const target = this.findBestAdjacentBlockTarget(state, unit);
      if (target && target.score >= 2.5) {
        driver.blockUnit(unit.id, target.enemy.id);
      }
    }

    // 4. Movimento verso l'obiettivo
    state = driver.getState();
    if (state.phase !== 'AI_TURN') return;
    unit = state.units.find((u) => u.id === unitId);
    if (!unit || !isUnitOnField(unit)) return;

    if (!unit.hasMoved) {
      const occupied = buildOccupiedCoordsSet(state.units, unit.id);
      const reachable = getReachableTiles(state.board, unit.position, unit.stats.mov, {
        occupiedCoords: occupied,
        preferSafePath: true,
      });

      const currentDist = chebyshevDistance(unit.position, objective);
      let bestTileCoord: GridCoord | null = null;
      let bestScore = -Infinity;

      for (const info of reachable.values()) {
        const dist = chebyshevDistance(info.coord, objective);
        const tile = getTile(state.board, info.coord);
        if (!tile) continue;

        let score = (currentDist - dist) * 10;
        if (info.hasFallRisk) score -= 20;
        if (info.totalPlasmaDamage > 0) score -= 25;
        score += tile.elevation * 0.6;

        // Bonus immediato se raccoglie la bandiera o segna
        if (
          dist === 0 ||
          (state.flags.PLAYER.status !== 'CARRIED' &&
            info.coord.x === state.flags.PLAYER.position.x &&
            info.coord.z === state.flags.PLAYER.position.z)
        ) {
          score += 40;
        }

        if (score > bestScore) {
          bestScore = score;
          bestTileCoord = info.coord;
        }
      }

      if (bestTileCoord && bestScore > -5) {
        driver.moveUnit(unit.id, bestTileCoord);
      }
    }

    // 5. Dopo il movimento, se resta l'azione e un nemico è adiacente, esegue Block
    state = driver.getState();
    if (state.phase !== 'AI_TURN') return;
    unit = state.units.find((u) => u.id === unitId);
    if (!unit || !isUnitActive(unit) || unit.hasActed || unit.hasFlag) return;

    const postMoveTarget = this.findBestAdjacentBlockTarget(state, unit);
    if (postMoveTarget) {
      driver.blockUnit(unit.id, postMoveTarget.enemy.id);
    }
  }

  private pickObjectiveCoord(state: Readonly<MatchState>, unit: UnitInstance): GridCoord {
    if (unit.hasFlag) {
      return state.flags.AI.homePosition;
    }
    if (state.flags.AI.status === 'DROPPED') {
      return state.flags.AI.position;
    }
    if (state.flags.PLAYER.status === 'CARRIED' && state.flags.PLAYER.carrierUnitId) {
      const carrier = state.units.find((u) => u.id === state.flags.PLAYER.carrierUnitId);
      if (carrier) return carrier.position;
    }
    if (state.flags.PLAYER.status !== 'CARRIED') {
      return state.flags.PLAYER.position;
    }
    return state.flags.AI.homePosition;
  }

  private findBestAdjacentBlockTarget(
    state: Readonly<MatchState>,
    attacker: UnitInstance,
  ): { enemy: UnitInstance; score: number } | null {
    let best: { enemy: UnitInstance; score: number } | null = null;

    for (const enemy of state.units) {
      if (enemy.team === attacker.team || !isUnitOnField(enemy)) continue;
      const preview = previewBlock(state.units, attacker, enemy);
      if (!preview.valid) continue;

      let score = preview.expectedDamage + preview.knockdownChancePercent / 40;
      if (enemy.hasFlag) score += 5;
      if (enemy.stats.hp <= preview.expectedDamage) score += 4;

      if (!best || score > best.score) {
        best = { enemy, score };
      }
    }

    return best;
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }
}
