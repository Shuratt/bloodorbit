import { SPECIAL_ZONE_SPECS, getTile } from '../board';
import { getClassDefinition } from '../entities';
import {
  calculateDodgeChance,
  evaluateFlagPass,
  getUnitAt,
  isUnitActive,
  isUnitOnField,
  previewBlock,
} from '../rules';
import type { MatchManager, PlayerCommandMode } from '../state';
import type { GridCoord, TeamId, UnitInstance } from '../types/game';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function phaseLabel(phase: string): string {
  switch (phase) {
    case 'DEPLOYMENT':
      return 'SCHIERAMENTO PRE-PARTITA';
    case 'PLAYER_TURN':
      return 'TURNO PLAYER';
    case 'AI_TURN':
      return 'TURNO IA';
    case 'ROUND_END':
      return 'FINE ROUND';
    case 'MATCH_OVER':
      return 'PARTITA CONCLUSA';
    default:
      return phase;
  }
}

/**
 * Interfaccia HUD tattica per le fasi `DEPLOYMENT`, `PLAYER_TURN`, `AI_TURN`, `ROUND_END` e `MATCH_OVER`.
 */
export class MatchHud {
  private readonly root: HTMLElement;
  private readonly manager: MatchManager;
  private readonly onToggleGrid: () => void;
  private readonly onResetCamera: () => void;
  private gridVisible = true;
  private hoveredCoord: GridCoord | null = null;

  constructor(
    container: HTMLElement,
    manager: MatchManager,
    callbacks: { onToggleGrid: () => void; onResetCamera: () => void },
  ) {
    this.manager = manager;
    this.onToggleGrid = callbacks.onToggleGrid;
    this.onResetCamera = callbacks.onResetCamera;

    this.root = document.createElement('div');
    this.root.className = 'match-hud-layer';
    container.appendChild(this.root);

    this.root.addEventListener('click', this.handleClick);
    this.render();
  }

  public setGridVisible(visible: boolean): void {
    this.gridVisible = visible;
    this.render();
  }

  public setHoveredCoord(coord: GridCoord | null): void {
    this.hoveredCoord = coord ? { ...coord } : null;
    this.renderHoverInspectorOnly();
  }

  public render(): void {
    const state = this.manager.getState();
    const visible = state.phase !== 'DRAFT';
    this.root.style.display = visible ? 'block' : 'none';
    if (!visible) return;

    const topBarHtml = this.renderScoreboardBar();
    const leftPanelHtml =
      state.phase === 'DEPLOYMENT'
        ? this.renderDeploymentPanel()
        : this.renderMatchCommandPanel();
    const rightPanelHtml = this.renderInspectorAndLogPanel();
    const modalHtml = this.renderPhaseModal();

    this.root.innerHTML = `
      ${topBarHtml}
      <div class="hud-columns">
        <div class="hud-col-left">${leftPanelHtml}</div>
        <div class="hud-col-right">${rightPanelHtml}</div>
      </div>
      ${modalHtml}
    `;

    this.renderHoverInspectorOnly();
  }

  private renderScoreboardBar(): string {
    const state = this.manager.getState();
    const pScore = state.scores.PLAYER;
    const aScore = state.scores.AI;
    const turnBadgeClass =
      state.phase === 'PLAYER_TURN'
        ? 'badge--ok'
        : state.phase === 'AI_TURN'
          ? 'badge--danger'
          : 'badge--special';

    const renderPips = (score: number, cls: string) =>
      [0, 1]
        .map((idx) => `<span class="score-pip ${idx < score ? cls : ''}"></span>`)
        .join('');

    return `
      <header class="scoreboard-bar">
        <div class="scoreboard-team scoreboard-team--player">
          <span class="team-tag">PLAYER</span>
          <div class="score-pips">${renderPips(pScore, 'pip-player')}</div>
          <strong class="team-score">${pScore}</strong>
        </div>

        <div class="scoreboard-center">
          <div class="scoreboard-round">ROUND ${state.roundNumber} · TURNO ${state.turnNumber} · BEST OF 3</div>
          <div class="core-hud__badge ${turnBadgeClass}">${phaseLabel(state.phase)}</div>
        </div>

        <div class="scoreboard-team scoreboard-team--ai">
          <strong class="team-score">${aScore}</strong>
          <div class="score-pips">${renderPips(aScore, 'pip-ai')}</div>
          <span class="team-tag">IA</span>
        </div>

        <div class="scoreboard-utils">
          <button type="button" class="hud-btn ${this.gridVisible ? 'hud-btn--active' : ''}" data-hud-util="grid">Griglia [G]: ${this.gridVisible ? 'ON' : 'OFF'}</button>
          <button type="button" class="hud-btn" data-hud-util="camera">Camera [C]</button>
          <button type="button" class="hud-btn" data-hud-util="restart">Nuova Partita</button>
        </div>
      </header>
    `;
  }

  private renderDeploymentPanel(): string {
    const state = this.manager.getState();
    const playerUnits = this.manager.getPlayerUnits();
    const allPlaced = this.manager.areAllPlayerUnitsDeployed();
    const placedCount = playerUnits.filter((u) => this.manager.isUnitDeployed(u.id)).length;

    const unitRows = playerUnits
      .map((unit) => {
        const deployed = this.manager.isUnitDeployed(unit.id);
        const selected = state.selectedUnitId === unit.id;
        const def = getClassDefinition(unit.classId);
        return `
          <div class="bench-unit ${selected ? 'bench-unit--selected' : ''}" data-select-unit="${unit.id}">
            <div class="bench-unit__main">
              <div class="bench-unit__name">${escapeHtml(unit.name)}</div>
              <div class="bench-unit__sub">${escapeHtml(def.displayName)} · MOV ${unit.stats.mov} · FOR ${unit.stats.for} · AGI ${unit.stats.agi}</div>
            </div>
            <div class="bench-unit__right">
              ${
                deployed
                  ? `<span class="core-hud__badge badge--ok">(${unit.position.x}, ${unit.position.z})</span>
                     <button type="button" class="hud-btn" data-undeploy-unit="${unit.id}" title="Riporta in panchina">×</button>`
                  : `<span class="core-hud__badge badge--warn">Panchina</span>`
              }
            </div>
          </div>
        `;
      })
      .join('');

    return `
      <section class="hud-panel">
        <div class="hud-panel__header">
          <h2>Schieramento (${placedCount}/${playerUnits.length})</h2>
        </div>
        <p class="hud-help">
          Seleziona un atleta qui sotto e clicca una casella blu nella tua metà campo per posizionarlo o spostarlo.
        </p>
        <div class="bench-list">${unitRows}</div>
        <div class="hud-panel__actions">
          <button type="button" class="hud-btn" data-deploy-action="auto">Auto-Schiera</button>
          <button type="button" class="hud-btn hud-btn--primary" data-deploy-action="start" ${
            allPlaced ? '' : 'disabled'
          }>Inizia Round →</button>
        </div>
      </section>
    `;
  }

  private renderMatchCommandPanel(): string {
    const state = this.manager.getState();
    const isPlayerTurn = state.phase === 'PLAYER_TURN';
    const playerUnits = state.units.filter((u) => u.team === 'PLAYER');

    const rosterRows = playerUnits
      .map((u) => {
        const selected = state.selectedUnitId === u.id;
        const done = this.manager.isUnitTurnDone(u);
        const statusBadge =
          u.koTimer > 0
            ? `<span class="core-hud__badge badge--danger">KO (${u.koTimer})</span>`
            : u.isKnockedDown
              ? `<span class="core-hud__badge badge--warn">Atterrato</span>`
              : done
                ? `<span class="core-hud__badge">Agito</span>`
                : u.hasMoved || u.hasActed
                  ? `<span class="core-hud__badge badge--warn">1 Azione</span>`
                  : `<span class="core-hud__badge badge--ok">Pronto</span>`;

        return `
          <div class="squad-row ${selected ? 'squad-row--selected' : ''} ${done ? 'squad-row--done' : ''}" data-select-unit="${u.id}">
            <div class="squad-row__top">
              <strong>${escapeHtml(u.name)}</strong>
              <div>
                ${u.hasFlag ? '<span class="core-hud__badge badge--special">Bandiera</span>' : ''}
                ${statusBadge}
              </div>
            </div>
            <div class="squad-row__hp">
              <span>HP ${u.stats.hp}/${u.stats.maxHp}</span>
              <span>MOV ${u.stats.mov} · FOR ${u.stats.for} · AGI ${u.stats.agi}</span>
            </div>
          </div>
        `;
      })
      .join('');

    const selectedUnit = state.units.find((u) => u.id === state.selectedUnitId) ?? null;
    const selectedPanel = selectedUnit
      ? this.renderSelectedUnitControls(selectedUnit, isPlayerTurn)
      : `<div class="hud-help">${
          state.phase === 'AI_TURN'
            ? 'L’IA sta pianificando la prossima attivazione tattica...'
            : 'Seleziona un atleta alleato per muoverti o eseguire un’azione.'
        }</div>`;

    return `
      <section class="hud-panel">
        <div class="hud-panel__header">
          <h2>Squadra Player (IGOUGO)</h2>
          <button type="button" class="hud-btn hud-btn--primary" data-turn-action="end-turn" ${
            isPlayerTurn ? '' : 'disabled'
          }>Termina Turno →</button>
        </div>
        <div class="squad-list">${rosterRows}</div>
        <div class="hud-divider"></div>
        ${selectedPanel}
      </section>
    `;
  }

  private renderSelectedUnitControls(unit: UnitInstance, isPlayerTurn: boolean): string {
    const def = getClassDefinition(unit.classId);
    const isOwn = unit.team === 'PLAYER';
    const commandMode = this.manager.getCommandMode();
    const canMove = isPlayerTurn && isOwn && this.manager.canUnitMove(unit.id);
    const canAct = isPlayerTurn && isOwn && this.manager.canUnitAct(unit.id);
    const availMov = this.manager.getUnitAvailableMov(unit.id);

    const ability = def.activeAbility;
    const cd = unit.cooldowns[ability.id] ?? 0;
    const blockTargets = canAct ? this.manager.getValidBlockTargets(unit.id) : [];
    const abilityTargets = canAct && cd === 0 ? this.manager.getValidAbilityTargetsForUnit(unit.id) : [];
    const passTargets = canAct && unit.hasFlag ? this.manager.getValidPassTargets(unit.id) : [];

    let extraAbilitySubcontrols = '';
    if (isPlayerTurn && isOwn && commandMode === 'ABILITY') {
      if (unit.classId === 'TECHNOMANCER_WEAVER') {
        const tMode = this.manager.getTectonicMode();
        extraAbilitySubcontrols = `
          <div class="submode-row">
            <span>Modalità Tectonic:</span>
            <button type="button" class="hud-btn ${tMode === 'RAISE' ? 'hud-btn--active' : ''}" data-tectonic="RAISE">Alza +1</button>
            <button type="button" class="hud-btn ${tMode === 'LOWER' ? 'hud-btn--active' : ''}" data-tectonic="LOWER">Abbassa -1</button>
            <button type="button" class="hud-btn ${tMode === 'BARRIER' ? 'hud-btn--active' : ''}" data-tectonic="BARRIER">Barriera</button>
          </div>
        `;
      } else if (unit.classId === 'SYNTH_GOBLIN_QB') {
        const mMode = this.manager.getMagCannonMode();
        extraAbilitySubcontrols = `
          <div class="submode-row">
            <span>Mag-Cannon:</span>
            <button type="button" class="hud-btn ${mMode === 'LONG_PASS' ? 'hud-btn--active' : ''}" data-magcannon="LONG_PASS" ${unit.hasFlag ? '' : 'disabled'}>Lancio (7)</button>
            <button type="button" class="hud-btn ${mMode === 'POSITION_SWAP' ? 'hud-btn--active' : ''}" data-magcannon="POSITION_SWAP">Scambio (3)</button>
          </div>
        `;
      }
    }

    const modeHintMap: Record<PlayerCommandMode, string> = {
      DEFAULT: 'Seleziona un comando qui sotto o clicca un altro atleta alleato.',
      MOVE: canMove
        ? 'Clicca una casella evidenziata in ciano/verde/viola per muoverti.'
        : 'Movimento già usato in questo turno.',
      BLOCK: 'Modalità Placcaggio: clicca un nemico evidenziato in rosso.',
      ABILITY: `Abilità ${escapeHtml(ability.name)}: clicca un bersaglio evidenziato in ambra.`,
      PASS: 'Modalità Passaggio: clicca un alleato evidenziato in verde.',
    };

    const modeBtn = (mode: PlayerCommandMode, label: string, enabled: boolean) => `
      <button type="button" class="hud-btn ${commandMode === mode ? 'hud-btn--active' : ''}" data-cmd-mode="${mode}" ${
        enabled ? '' : 'disabled'
      }>${label}</button>
    `;

    return `
      <div class="selected-unit-box">
        <div class="selected-unit-box__head">
          <div>
            <div class="selected-unit-box__class">${escapeHtml(def.displayName)} (${unit.team})</div>
            <h3>${escapeHtml(unit.name)}</h3>
          </div>
          <div class="selected-unit-box__hp">HP ${unit.stats.hp}/${unit.stats.maxHp}</div>
        </div>

        <div class="unit-mini-stats">
          <span>MOV ${unit.stats.mov}</span>
          <span>FOR ${unit.stats.for}</span>
          <span>AGI ${unit.stats.agi}</span>
          <span>ARM ${unit.stats.arm}</span>
          <span>Quota h=${unit.elevation}</span>
        </div>

        ${
          isOwn && isPlayerTurn
            ? `
          <div class="unit-turn-flags">
            <span>Movimento: <strong>${canMove ? `${availMov} MOV disp.` : 'Usato'}</strong></span>
            <span>Azione: <strong>${!unit.hasActed ? (isUnitActive(unit) ? 'Disponibile' : 'Atterrato') : 'Usata'}</strong></span>
          </div>

          <div class="action-buttons-grid">
            ${modeBtn('MOVE', `Muovi (${availMov})`, canMove)}
            ${modeBtn('BLOCK', `Placca (${blockTargets.length})`, canAct && blockTargets.length > 0)}
            ${modeBtn(
              'ABILITY',
              cd > 0 ? `${ability.name} (CD ${cd})` : `${ability.name} (${abilityTargets.length})`,
              canAct && cd === 0 && abilityTargets.length > 0,
            )}
            ${modeBtn('PASS', `Passa (${passTargets.length})`, canAct && unit.hasFlag && passTargets.length > 0)}
            <button type="button" class="hud-btn" data-unit-action="sprint" ${
              canAct ? '' : 'disabled'
            }>Scatto +2</button>
            ${
              unit.isKnockedDown && !unit.hasMoved
                ? `<button type="button" class="hud-btn hud-btn--active" data-unit-action="standup">Rialzati (-2 MOV)</button>`
                : `<button type="button" class="hud-btn" data-unit-action="finish" ${
                    !this.manager.isUnitTurnDone(unit) ? '' : 'disabled'
                  }>Chiudi Unità</button>`
            }
          </div>
          <div class="hud-help">${modeHintMap[commandMode]}</div>
          ${extraAbilitySubcontrols}
        `
            : `<div class="hud-help">${
                !isOwn && this.manager.getState().phase === 'AI_TURN'
                  ? '<span class="core-hud__badge badge--danger">IA In Attivazione</span> '
                  : ''
              }${escapeHtml(def.passive.name)}: ${escapeHtml(def.passive.description)}</div>`
        }
      </div>
    `;
  }

  private renderInspectorAndLogPanel(): string {
    const state = this.manager.getState();
    const logHtml = state.actionLog
      .slice(0, 8)
      .map((entry) => `<div class="log-entry">${escapeHtml(entry)}</div>`)
      .join('');

    return `
      <section class="hud-panel hud-panel--compact">
        <div class="hud-panel__header">
          <h2>Ispettore Tattico</h2>
        </div>
        <div id="hud-hover-inspector" class="hover-inspector">Passa il cursore sull’arena per dettagli.</div>
      </section>

      <section class="hud-panel hud-panel--compact">
        <div class="hud-panel__header">
          <h2>Log Tattico</h2>
        </div>
        <div class="tactical-log">${logHtml}</div>
      </section>
    `;
  }

  private renderHoverInspectorOnly(): void {
    const el = this.root.querySelector<HTMLElement>('#hud-hover-inspector');
    if (!el) return;

    if (!this.hoveredCoord) {
      el.innerHTML = 'Passa il cursore su una casella o un atleta per l’anteprima tattica.';
      return;
    }

    const state = this.manager.getState();
    const tile = getTile(state.board, this.hoveredCoord);
    if (!tile) return;

    const lines: string[] = [
      `<div>Casella <strong>(${tile.coord.x}, ${tile.coord.z})</strong> · Quota <strong>h=${tile.elevation}</strong>${
        tile.hasPillar ? ' · <span class="core-hud__badge badge--danger">Pilastro</span>' : ''
      }</div>`,
    ];

    if (tile.specialZone) {
      const spec = SPECIAL_ZONE_SPECS[tile.specialZone];
      lines.push(
        `<div><span class="core-hud__badge badge--special">${escapeHtml(spec.label)}</span> ${escapeHtml(spec.description)}</div>`,
      );
    }

    const hoveredUnit = getUnitAt(state.units, this.hoveredCoord);
    if (hoveredUnit) {
      lines.push(
        `<div><strong>${escapeHtml(hoveredUnit.name)}</strong> (${hoveredUnit.team}) · HP ${hoveredUnit.stats.hp}/${hoveredUnit.stats.maxHp} · FOR ${hoveredUnit.stats.for} · AGI ${hoveredUnit.stats.agi} · ARM ${hoveredUnit.stats.arm}</div>`,
      );
    }

    const selected = state.units.find((u) => u.id === state.selectedUnitId) ?? null;
    if (state.phase === 'PLAYER_TURN' && selected && selected.team === 'PLAYER' && isUnitOnField(selected)) {
      const mode = this.manager.getCommandMode();
      if (mode === 'BLOCK' && hoveredUnit && hoveredUnit.team === 'AI') {
        const prev = previewBlock(state.units, selected, hoveredUnit);
        if (prev.valid) {
          lines.push(
            `<div><span class="core-hud__badge badge--danger">Placcaggio</span> FOR ${prev.attackerEffectiveFor} vs ${prev.defenderEffectiveFor} · Danni <strong>${prev.expectedDamage}</strong> · Spinta ${prev.pushChancePercent}% · KD ${prev.knockdownChancePercent}%</div>`,
          );
        }
      } else if (mode === 'PASS' && hoveredUnit && hoveredUnit.team === 'PLAYER' && hoveredUnit.id !== selected.id) {
        const passEval = evaluateFlagPass(state.board, state.units, selected, hoveredUnit);
        if (passEval.valid) {
          lines.push(
            `<div><span class="core-hud__badge badge--ok">${passEval.isHandoff ? 'Handoff 100%' : `Passaggio ${passEval.chancePercent}%`}</span> ${passEval.breakdown.map(escapeHtml).join(' · ')}</div>`,
          );
        }
      } else if (mode === 'MOVE' && !hoveredUnit && !tile.hasPillar) {
        const dodge = calculateDodgeChance(
          state.board,
          state.units,
          selected,
          selected.position,
          this.hoveredCoord,
        );
        if (dodge.required) {
          lines.push(
            `<div><span class="core-hud__badge badge--warn">Schivata ${dodge.chancePercent}%</span> ${dodge.breakdown.map(escapeHtml).join(' · ')}</div>`,
          );
        }
      }
    }

    el.innerHTML = lines.join('');
  }

  private renderPhaseModal(): string {
    const state = this.manager.getState();
    if (state.phase === 'ROUND_END') {
      const winner: TeamId = this.manager.getLastRoundWinner() ?? 'PLAYER';
      return `
        <div class="phase-modal-backdrop">
          <div class="phase-modal">
            <div class="draft-kicker">ROUND ${state.roundNumber} COMPLETATO</div>
            <h2>Punto ${winner === 'PLAYER' ? 'PLAYER' : 'IA'}!</h2>
            <p class="phase-modal__score">Punteggio: <strong>PLAYER ${state.scores.PLAYER} — ${state.scores.AI} IA</strong> (al meglio dei 3 punti)</p>
            <p class="phase-modal__desc">HP, cooldown, unità KO e bandiere saranno ripristinati per il round successivo.</p>
            <button type="button" class="hud-btn hud-btn--primary" data-modal-action="next-round">Prepara Round ${state.roundNumber + 1} →</button>
          </div>
        </div>
      `;
    }

    if (state.phase === 'MATCH_OVER') {
      const playerWon = state.winner === 'PLAYER';
      return `
        <div class="phase-modal-backdrop">
          <div class="phase-modal ${playerWon ? 'phase-modal--victory' : 'phase-modal--defeat'}">
            <div class="draft-kicker">FINE PARTITA // BEST OF 3</div>
            <h2>${playerWon ? 'VITTORIA!' : 'SCONFITTA'}</h2>
            <p class="phase-modal__score">Risultato Finale: <strong>PLAYER ${state.scores.PLAYER} — ${state.scores.AI} IA</strong></p>
            <p class="phase-modal__desc">${
              playerWon
                ? 'La tua squadra ha dominato la cyber-arena conquistando 2 punti!'
                : 'L’IA ha raggiunto per prima 2 punti. Riorganizza il Draft per la rivincita!'
            }</p>
            <button type="button" class="hud-btn hud-btn--primary" data-modal-action="new-match">Nuova Partita (Draft)</button>
          </div>
        </div>
      `;
    }

    return '';
  }

  private readonly handleClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const util = target.closest<HTMLElement>('[data-hud-util]')?.dataset.hudUtil;
    if (util === 'grid') {
      this.onToggleGrid();
      return;
    }
    if (util === 'camera') {
      this.onResetCamera();
      return;
    }
    if (util === 'restart') {
      this.manager.restartMatch();
      return;
    }

    const undeployId = target.closest<HTMLElement>('[data-undeploy-unit]')?.dataset.undeployUnit;
    if (undeployId) {
      this.manager.removeUnitFromDeployment(undeployId);
      return;
    }

    const selectId = target.closest<HTMLElement>('[data-select-unit]')?.dataset.selectUnit;
    if (selectId) {
      this.manager.selectUnit(selectId);
      return;
    }

    const deployAction = target.closest<HTMLElement>('[data-deploy-action]')?.dataset.deployAction;
    if (deployAction === 'auto') {
      this.manager.autoDeployPlayerRemaining();
      return;
    }
    if (deployAction === 'start') {
      this.manager.startRound();
      return;
    }

    const cmdMode = target.closest<HTMLElement>('[data-cmd-mode]')?.dataset.cmdMode as
      | PlayerCommandMode
      | undefined;
    if (cmdMode) {
      this.manager.setCommandMode(cmdMode);
      return;
    }

    const tectonic = target.closest<HTMLElement>('[data-tectonic]')?.dataset.tectonic as
      | 'RAISE'
      | 'LOWER'
      | 'BARRIER'
      | undefined;
    if (tectonic) {
      this.manager.setTectonicMode(tectonic);
      return;
    }

    const magCannon = target.closest<HTMLElement>('[data-magcannon]')?.dataset.magcannon as
      | 'LONG_PASS'
      | 'POSITION_SWAP'
      | undefined;
    if (magCannon) {
      this.manager.setMagCannonMode(magCannon);
      return;
    }

    const unitAction = target.closest<HTMLElement>('[data-unit-action]')?.dataset.unitAction;
    const selectedId = this.manager.getState().selectedUnitId;
    if (unitAction && selectedId) {
      if (unitAction === 'sprint') this.manager.sprintUnit(selectedId);
      else if (unitAction === 'standup') this.manager.standUp(selectedId);
      else if (unitAction === 'finish') this.manager.finishUnitActivation(selectedId);
      return;
    }

    const turnAction = target.closest<HTMLElement>('[data-turn-action]')?.dataset.turnAction;
    if (turnAction === 'end-turn') {
      this.manager.endActiveTurn();
      return;
    }

    const modalAction = target.closest<HTMLElement>('[data-modal-action]')?.dataset.modalAction;
    if (modalAction === 'next-round') {
      this.manager.proceedToNextRound();
    } else if (modalAction === 'new-match') {
      this.manager.restartMatch();
    }
  };

  public dispose(): void {
    this.root.removeEventListener('click', this.handleClick);
    this.root.remove();
  }
}
