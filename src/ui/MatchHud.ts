import { ARENA_PRESETS, SPECIAL_ZONE_SPECS, type PathStep, getTile } from '../board';
import { getClassDefinition, getUnitActiveAbility, getUnitPassive } from '../entities';
import {
  evaluateFlagPass,
  evaluatePathDodgeProfile,
  getDecoyAt,
  getEffectiveArm,
  getEffectiveFor,
  getUnitAt,
  getUnitById,
  isUnitActive,
  isUnitOnField,
  previewAbility,
  previewBlock,
  previewPush,
} from '../rules';
import type { MatchManager, PlayerCommandMode } from '../state';
import type { FlagState, GamePhase, GridCoord, TeamId, UnitInstance } from '../types/game';
import { AthleteTurntablePreview } from './AthleteTurntablePreview';
import { isActionCommandMode, isTectonicMode } from './formatters';
import {
  escapeHtml,
  getAbilityIconSvg,
  getActionIconSvg,
  getCornerBracketsSvg,
  getFlagStatusIconSvg,
  getRoleEmblemSvg,
} from './icons';

function phaseLabel(phase: string): string {
  switch (phase) {
    case 'DEPLOYMENT':
      return 'SCHIERAMENTO';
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

function classifyLogEntry(entry: string): string {
  const lower = entry.toLowerCase();
  if (lower.includes('overdrive')) {
    return 'log-entry--overdrive';
  }
  if (lower.includes('punto') || lower.includes('vittoria') || lower.includes('bandiera') || lower.includes('capture')) {
    return 'log-entry--flag';
  }
  if (lower.includes('placc') || lower.includes('spint') || lower.includes('ko') || lower.includes('knockdown') || lower.includes('danno')) {
    return 'log-entry--combat';
  }
  if (lower.includes('schivata') || lower.includes('dodge')) {
    return 'log-entry--dodge';
  }
  if (lower.includes('pass') || lower.includes('handoff') || lower.includes('lancio')) {
    return 'log-entry--pass';
  }
  if (
    lower.includes('abilità') ||
    lower.includes('blink') ||
    lower.includes('slam') ||
    lower.includes('lance') ||
    lower.includes('swap') ||
    lower.includes('mirage') ||
    lower.includes('tectonic') ||
    lower.includes('grapple') ||
    lower.includes('stomp') ||
    lower.includes('dive')
  ) {
    return 'log-entry--ability';
  }
  return '';
}

/**
 * HUD Tattico professionale da videogioco sci-fi/fantasy:
 * - Top Scoreboard: broadcast header con gemme energetiche Best-of-3 e icone Bandiera dedicate
 * - Cockpit Atleta (basso-sinistra): cornici sfaccettate, turntable 3D, barra HP a tacche con flash danno e stat SVG
 * - Action Dock (basso-centro): console tattica sagomata, icone abilità uniche SVG, overlay Cooldown radiale e stato Azione Armata
 * - Destra: controlli rapidi, roster diamante, ispettore tattico e log categorizzato
 */
export class MatchHud {
  private readonly root: HTMLElement;
  private readonly manager: MatchManager;
  private readonly onToggleGrid: () => void;
  private readonly onResetCamera: () => void;
  private readonly onToggleTackleZones: () => void;
  private readonly onToggleMute: () => void;
  private readonly onToggleAutoCamera: () => void;
  private gridVisible = true;
  private tackleZonesVisible = false;
  private muted = false;
  private autoCameraEnabled = true;
  private hoveredCoord: GridCoord | null = null;
  private hoveredPathSteps: PathStep[] | null = null;
  private readonly portraitHost: HTMLElement;
  private portraitPreview: AthleteTurntablePreview | null = null;

  private lastPortraitUnitId: string | null = null;
  private lastPortraitHp = -1;

  private lastBannerPhase: GamePhase | null = null;
  private lastBannerKey = '';
  private lastOverdriveActive = false;
  private bannerEl: HTMLElement | null = null;
  private bannerTimer: number | null = null;
  private cdToastTimer: number | null = null;

  constructor(
    container: HTMLElement,
    manager: MatchManager,
    callbacks: {
      onToggleGrid: () => void;
      onResetCamera: () => void;
      onToggleTackleZones: () => void;
      onToggleMute: () => void;
      onToggleAutoCamera: () => void;
      initialMuted?: boolean;
      initialAutoCameraEnabled?: boolean;
    },
  ) {
    this.manager = manager;
    this.onToggleGrid = callbacks.onToggleGrid;
    this.onResetCamera = callbacks.onResetCamera;
    this.onToggleTackleZones = callbacks.onToggleTackleZones;
    this.onToggleMute = callbacks.onToggleMute;
    this.onToggleAutoCamera = callbacks.onToggleAutoCamera;
    this.muted = callbacks.initialMuted ?? false;
    this.autoCameraEnabled = callbacks.initialAutoCameraEnabled ?? true;

    this.root = document.createElement('div');
    this.root.className = 'match-hud-layer';
    container.appendChild(this.root);

    this.portraitHost = document.createElement('div');
    this.portraitHost.className = 'bb-card__portrait-host';

    this.bannerEl = document.createElement('div');
    this.bannerEl.className = 'hud-dynamic-banner';
    this.bannerEl.style.display = 'none';
    container.appendChild(this.bannerEl);

    this.root.addEventListener('click', this.handleClick);
    this.render();
  }

  public setGridVisible(visible: boolean): void {
    this.gridVisible = visible;
    this.render();
  }

  public setTackleZonesVisible(visible: boolean): void {
    this.tackleZonesVisible = visible;
    const btn = this.root.querySelector<HTMLElement>('[data-hud-util="tackle-zones"]');
    if (btn) {
      btn.classList.toggle('hud-btn--tz-active', visible);
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    const btn = this.root.querySelector<HTMLElement>('[data-hud-util="mute"]');
    if (!btn) return;
    btn.classList.toggle('hud-btn--muted', muted);
    btn.classList.toggle('hud-btn--active', !muted);
    btn.title = muted ? 'Riattiva Audio (M)' : 'Silenzia Audio (M)';
    btn.setAttribute('aria-pressed', String(!muted));
    btn.innerHTML = `${getActionIconSvg(muted ? 'AUDIO_OFF' : 'AUDIO_ON', 13)} <span>${muted ? 'Muto (M)' : 'Audio (M)'}</span>`;
  }

  public setAutoCameraEnabled(enabled: boolean): void {
    this.autoCameraEnabled = enabled;
    const btn = this.root.querySelector<HTMLElement>('[data-hud-util="auto-cam"]');
    if (!btn) return;
    btn.classList.toggle('hud-btn--active-cam', enabled);
    btn.title = enabled ? 'Disattiva Regia Camera Automatica' : 'Attiva Regia Camera Automatica';
    btn.setAttribute('aria-pressed', String(enabled));
    btn.innerHTML = `${getActionIconSvg('AUTO_CAM', 13)} <span>${enabled ? 'Regia On' : 'Regia Off'}</span>`;
  }

  public setHoveredCoord(coord: GridCoord | null): void {
    this.hoveredCoord = coord ? { ...coord } : null;
    if (!coord) this.hoveredPathSteps = null;
    this.renderHoverInspectorOnly();
  }

  public setHoveredInfo(coord: GridCoord | null, pathSteps: PathStep[] | null): void {
    this.hoveredCoord = coord ? { ...coord } : null;
    this.hoveredPathSteps = pathSteps;
    this.renderHoverInspectorOnly();
  }

  public notifyAbilityCooldown(cooldownTurns: number, abilityName: string): void {
    const slot = this.root.querySelector<HTMLElement>('.action-slot--ability');
    if (slot) {
      slot.classList.remove('is-cd-denied');
      window.requestAnimationFrame(() => {
        slot.classList.add('is-cd-denied');
      });
    }
    const toast = this.root.querySelector<HTMLElement>('#hud-cd-toast');
    if (toast) {
      toast.textContent = `${abilityName} in cooldown (${cooldownTurns} ${cooldownTurns === 1 ? 'turno' : 'turni'})`;
      toast.classList.add('is-visible');
    }
    if (this.cdToastTimer !== null) {
      window.clearTimeout(this.cdToastTimer);
    }
    this.cdToastTimer = window.setTimeout(() => {
      this.cdToastTimer = null;
      this.root.querySelector<HTMLElement>('#hud-cd-toast')?.classList.remove('is-visible');
      this.root.querySelector<HTMLElement>('.action-slot--ability')?.classList.remove('is-cd-denied');
    }, 1250);
  }

  public showBanner(
    title: string,
    subtitle: string,
    variant: 'player' | 'ai' | 'score' | 'overdrive',
  ): void {
    if (!this.bannerEl) return;
    if (this.bannerTimer !== null) {
      window.clearTimeout(this.bannerTimer);
      this.bannerTimer = null;
    }

    this.bannerEl.className = `hud-dynamic-banner hud-dynamic-banner--${variant} is-showing`;
    this.bannerEl.innerHTML = `
      <div class="hud-dynamic-banner__eyebrow">${escapeHtml(subtitle)}</div>
      <div class="hud-dynamic-banner__title">${escapeHtml(title)}</div>
    `;
    this.bannerEl.style.display = 'flex';

    void this.bannerEl.offsetWidth;
    this.bannerEl.classList.add('is-animate');

    this.bannerTimer = window.setTimeout(() => {
      if (this.bannerEl) {
        this.bannerEl.classList.remove('is-showing', 'is-animate');
        this.bannerEl.style.display = 'none';
      }
      this.bannerTimer = null;
    }, variant === 'score' || variant === 'overdrive' ? 2300 : 1450);
  }

  public render(): void {
    const state = this.manager.getState();
    const visible = state.phase !== 'DRAFT' && state.phase !== 'MAIN_MENU';
    this.root.style.display = visible ? 'block' : 'none';
    if (!visible) {
      this.disposePortraitPreview();
      this.lastBannerPhase = state.phase;
      this.lastBannerKey = '';
      this.lastOverdriveActive = false;
      this.lastPortraitUnitId = null;
      this.lastPortraitHp = -1;
      if (this.bannerEl) {
        this.bannerEl.style.display = 'none';
      }
      return;
    }

    const overdriveJustActivated = state.isOverdriveActive && !this.lastOverdriveActive;
    const bannerKey = `${state.phase}-${state.roundNumber}-${state.turnNumber}-${state.scores.PLAYER}-${state.scores.AI}-${state.isOverdriveActive ? 1 : 0}`;
    if (bannerKey !== this.lastBannerKey) {
      if (overdriveJustActivated) {
        this.showBanner(
          'ARENA OVERDRIVE',
          '+1 PLASMA · +1 MOV PORTATORE · -1 ARM',
          'overdrive',
        );
      } else if (state.phase === 'PLAYER_TURN' && this.lastBannerPhase !== 'PLAYER_TURN') {
        this.showBanner('TURNO PLAYER', `ROUND ${state.roundNumber} · TURNO ${state.turnNumber}`, 'player');
      } else if (state.phase === 'AI_TURN' && this.lastBannerPhase !== 'AI_TURN') {
        this.showBanner('TURNO IA', `ROUND ${state.roundNumber} · TURNO ${state.turnNumber}`, 'ai');
      } else if (state.phase === 'ROUND_END' && this.lastBannerPhase !== 'ROUND_END') {
        const roundWinner = this.manager.getLastRoundWinner() ?? 'PLAYER';
        this.showBanner(
          'PUNTO ASSEGNATO',
          `${roundWinner === 'PLAYER' ? 'PLAYER' : 'IA'} · ${state.scores.PLAYER} — ${state.scores.AI}`,
          'score',
        );
      }
      this.lastBannerPhase = state.phase;
      this.lastBannerKey = bannerKey;
    }
    this.lastOverdriveActive = state.isOverdriveActive;

    const prevLogEl = this.root.querySelector<HTMLElement>('.tactical-log');
    const prevLogScrollTop = prevLogEl ? prevLogEl.scrollTop : 0;

    this.portraitHost.remove();

    const displayedUnit =
      state.phase === 'DEPLOYMENT' ? null : this.getDisplayedAthleteUnit();

    const tookDamage = Boolean(
      displayedUnit &&
        this.lastPortraitUnitId === displayedUnit.id &&
        displayedUnit.stats.hp < this.lastPortraitHp,
    );

    const topBarHtml = this.renderTopBar();
    const leftHtml =
      state.phase === 'DEPLOYMENT'
        ? this.renderDeploymentPanel()
        : this.renderAthleteCardBottomLeft(displayedUnit, tookDamage);
    const centerBarHtml =
      state.phase === 'DEPLOYMENT' ? '' : this.renderDuelystActionBar();
    const rightHtml = this.renderRightColumn();
    const modalHtml = this.renderPhaseModal();

    this.root.innerHTML = `
      ${topBarHtml}
      <div class="hud-bottom-left">${leftHtml}</div>
      <div class="hud-bottom-center">${centerBarHtml}</div>
      <div class="hud-right-col">${rightHtml}</div>
      ${modalHtml}
    `;

    const nextLogEl = this.root.querySelector<HTMLElement>('.tactical-log');
    if (nextLogEl && prevLogScrollTop > 0) {
      nextLogEl.scrollTop = prevLogScrollTop;
    }

    this.lastPortraitUnitId = displayedUnit?.id ?? null;
    this.lastPortraitHp = displayedUnit?.stats.hp ?? -1;

    this.syncPortraitPreview(displayedUnit);
    this.renderHoverInspectorOnly();
  }

  private getDisplayedAthleteUnit(): UnitInstance | null {
    const state = this.manager.getState();
    return (
      state.units.find((u) => u.id === state.selectedUnitId) ??
      state.units.find((u) => u.team === 'PLAYER' && isUnitOnField(u)) ??
      null
    );
  }

  private syncPortraitPreview(unit: UnitInstance | null): void {
    if (!unit) {
      this.disposePortraitPreview();
      return;
    }
    const slot = this.root.querySelector<HTMLElement>('#bb-card-portrait-slot');
    if (!slot) {
      this.disposePortraitPreview();
      return;
    }

    if (!this.portraitPreview) {
      this.portraitPreview = new AthleteTurntablePreview({
        container: this.portraitHost,
        athleteId: unit.templateId,
        team: unit.team,
        width: 78,
        height: 78,
        autoRotateSpeed: 0.78,
        interactive: true,
      });
    } else {
      this.portraitPreview.setAthlete(unit.templateId, unit.team);
    }

    slot.appendChild(this.portraitHost);
  }

  private disposePortraitPreview(): void {
    if (this.portraitPreview) {
      this.portraitPreview.dispose();
      this.portraitPreview = null;
    }
    this.portraitHost.remove();
  }

  private formatFlagStatus(flag: FlagState): { text: string; badgeClass: string; iconSvg: string } {
    const state = this.manager.getState();
    const iconSvg = getFlagStatusIconSvg(flag.status, 13);
    if (flag.status === 'AT_BASE') {
      return { text: 'IN BASE', badgeClass: 'flag-pill--base', iconSvg };
    }
    if (flag.status === 'CARRIED' && flag.carrierUnitId) {
      const carrier = getUnitById(state.units, flag.carrierUnitId);
      const shortName = carrier?.name.split(' ')[0] ?? 'Atleta';
      return {
        text: shortName.toUpperCase(),
        badgeClass: 'flag-pill--carried',
        iconSvg,
      };
    }
    return {
      text: `TERRA ${flag.position.x},${flag.position.z}`,
      badgeClass: 'flag-pill--dropped',
      iconSvg,
    };
  }

  private renderTopBar(): string {
    const state = this.manager.getState();
    const pScore = state.scores.PLAYER;
    const aScore = state.scores.AI;
    const turnBadgeClass =
      state.phase === 'PLAYER_TURN'
        ? 'badge--ok'
        : state.phase === 'AI_TURN'
          ? 'badge--danger'
          : 'badge--special';

    const pFlag = this.formatFlagStatus(state.flags.PLAYER);
    const aFlag = this.formatFlagStatus(state.flags.AI);

    const renderGems = (score: number, cls: string) =>
      [0, 1]
        .map((idx) => `<span class="score-gem ${idx < score ? `is-lit ${cls}` : ''}" aria-hidden="true"></span>`)
        .join('');

    return `
      <header class="scoreboard-bar" role="banner">
        <div class="scoreboard-bar__rail" aria-hidden="true"></div>

        <div class="scoreboard-team scoreboard-team--player">
          <div class="team-flag-status">
            <span class="team-tag">PLAYER</span>
            <span class="flag-pill ${pFlag.badgeClass}">${pFlag.iconSvg}<span>${escapeHtml(pFlag.text)}</span></span>
          </div>
          <div class="score-gems" aria-label="Punti Player ${pScore} su 2">${renderGems(pScore, 'gem-player')}</div>
          <strong class="team-score">${pScore}</strong>
        </div>

        <div class="scoreboard-center">
          <div class="scoreboard-round">R${state.roundNumber} · T${state.turnNumber} · BO3</div>
          <div class="scoreboard-meta-row">
            <span class="scoreboard-arena">${escapeHtml(ARENA_PRESETS[state.arenaPreset].shortLabel)}</span>
            ${
              state.isOverdriveActive
                ? `<span class="overdrive-pill" title="Overdrive attivo: +1 danno Plasma, +1 MOV ai portatori, -1 ARM (min 0)">${getActionIconSvg('PLASMA', 10)} OVERDRIVE</span>`
                : ''
            }
          </div>
          <div class="scoreboard-phase ${turnBadgeClass}">${phaseLabel(state.phase)}</div>
        </div>

        <div class="scoreboard-team scoreboard-team--ai">
          <strong class="team-score">${aScore}</strong>
          <div class="score-gems" aria-label="Punti IA ${aScore} su 2">${renderGems(aScore, 'gem-ai')}</div>
          <div class="team-flag-status team-flag-status--right">
            <span class="team-tag">IA</span>
            <span class="flag-pill ${aFlag.badgeClass}"><span>${escapeHtml(aFlag.text)}</span>${aFlag.iconSvg}</span>
          </div>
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
        const accent = `#${def.accentColorHex.toString(16).padStart(6, '0')}`;
        return `
          <div class="bench-unit ${selected ? 'bench-unit--selected' : ''}" data-select-unit="${unit.id}" style="--unit-accent:${accent}">
            <div class="bench-unit__icon" style="color:${accent}">${getRoleEmblemSvg(unit.role, 18)}</div>
            <div class="bench-unit__main">
              <div class="bench-unit__name">${escapeHtml(unit.name)}</div>
              <div class="bench-unit__sub">${escapeHtml(def.displayName)} · MOV ${unit.stats.mov} · FOR ${unit.stats.for} · AGI ${unit.stats.agi}</div>
            </div>
            <div class="bench-unit__right">
              ${
                deployed
                  ? `<span class="core-hud__badge badge--ok">${unit.position.x},${unit.position.z}</span>
                     <button type="button" class="hud-btn bench-remove-btn" data-undeploy-unit="${unit.id}" title="Riporta in panchina">${getActionIconSvg('CLOSE', 11)}</button>`
                  : `<span class="core-hud__badge badge--warn">Panchina</span>`
              }
            </div>
          </div>
        `;
      })
      .join('');

    return `
      <section class="hud-panel hud-framed deploy-panel">
        ${getCornerBracketsSvg('hud-corners-sm')}
        <div class="hud-panel__header">
          <h2>Schieramento (${placedCount}/${playerUnits.length})</h2>
        </div>
        <p class="hud-help">
          Seleziona un atleta e clicca una casella blu nella tua metà campo per posizionarlo.
        </p>
        <div class="bench-list">${unitRows}</div>
        <div class="hud-panel__actions">
          <button type="button" class="hud-btn" data-deploy-action="auto">Auto-Schiera</button>
          <button type="button" class="hud-btn hud-btn--primary hud-btn--icon" data-deploy-action="start" ${
            allPlaced ? '' : 'disabled'
          }><span>Inizia Round</span>${getActionIconSvg('ARROW_RIGHT', 13)}</button>
        </div>
      </section>
    `;
  }

  private renderAthleteCardBottomLeft(unit: UnitInstance | null, tookDamage: boolean): string {
    const state = this.manager.getState();

    if (!unit) {
      return `
        <section class="hud-panel hud-framed bb-card bb-card--empty">
          ${getCornerBracketsSvg('hud-corners-sm')}
          <div class="hud-help">Clicca un atleta sul campo per aprire il Cockpit Tattico.</div>
        </section>
      `;
    }

    const def = getClassDefinition(unit.classId);
    const passive = getUnitPassive(unit);
    const accent = `#${def.accentColorHex.toString(16).padStart(6, '0')}`;
    const hpPct = Math.max(0, Math.min(100, (unit.stats.hp / unit.stats.maxHp) * 100));
    const hpCls = hpPct > 55 ? 'hp--ok' : hpPct > 28 ? 'hp--warn' : 'hp--danger';
    const effFor = getEffectiveFor(unit, state.flags);
    const effArm = getEffectiveArm(unit, state.isOverdriveActive);
    const effMov =
      unit.team === state.activeTeam
        ? this.manager.getUnitAvailableMov(unit.id, false) || unit.stats.mov
        : Math.max(0, unit.stats.mov - (unit.movPenalty ?? 0));

    let statusBadge = '<span class="core-hud__badge badge--ok">Pronto</span>';
    if (unit.koTimer > 0) {
      statusBadge = `<span class="core-hud__badge badge--danger">${getActionIconSvg('KO', 10)} KO ${unit.koTimer}T</span>`;
    } else if (unit.isKnockedDown) {
      statusBadge = `<span class="core-hud__badge badge--warn">${getActionIconSvg('KD', 10)} KD</span>`;
    } else if (unit.team === state.activeTeam) {
      if (this.manager.isUnitTurnDone(unit)) {
        statusBadge = `<span class="core-hud__badge">${getActionIconSvg('CHECK', 10)} Fine</span>`;
      } else if (unit.hasMoved || unit.hasActed) {
        statusBadge = '<span class="core-hud__badge badge--warn">1 Azione</span>';
      }
    } else {
      statusBadge = `<span class="core-hud__badge">${unit.team === 'AI' ? 'Nemico' : 'Attesa'}</span>`;
    }

    const segments = Math.min(unit.stats.maxHp, 18);
    const filledSegments =
      unit.stats.hp <= 0 ? 0 : Math.max(1, Math.round((unit.stats.hp / unit.stats.maxHp) * segments));
    const hpSegmentsHtml = Array.from({ length: segments }, (_, i) => {
      const filled = i < filledSegments;
      return `<span class="hp-seg ${filled ? hpCls : 'hp-seg--empty'}"></span>`;
    }).join('');

    const teamBorderCls = unit.team === 'PLAYER' ? 'bb-card--player' : 'bb-card--ai';

    return `
      <section class="hud-panel hud-framed bb-card ${teamBorderCls} ${tookDamage ? 'is-damaged' : ''}" style="--class-accent: ${accent}">
        ${getCornerBracketsSvg('hud-corners-sm')}
        <div class="bb-card__head">
          <div class="bb-card__portrait-3d" id="bb-card-portrait-slot" title="Anteprima 3D — trascina per ruotare">
            <span class="bb-card__role-emblem" style="color:${accent};border-color:${accent}99">${getRoleEmblemSvg(unit.role, 14)}</span>
          </div>
          <div class="bb-card__identity">
            <div class="bb-card__role-row">
              <span class="bb-card__role">${escapeHtml(unit.roleLabel || def.roleLabel)}</span>
              ${unit.hasFlag ? `<span class="core-hud__badge badge--gold">${getActionIconSvg('FLAG_CARRIED', 10)} Flag</span>` : ''}
              ${unit.ignoreTackleZones ? '<span class="core-hud__badge badge--ok">Mirage</span>' : ''}
            </div>
            <h3 class="bb-card__name">${escapeHtml(unit.name)}</h3>
            <div class="bb-card__sub">
              <span>${escapeHtml(def.displayName)}</span>
              <span class="bb-card__elev">${getActionIconSvg('ELEVATION', 11)} h${unit.elevation}</span>
            </div>
          </div>
          <div class="bb-card__status">${statusBadge}</div>
        </div>

        <div class="bb-card__hp-row">
          <div class="bb-card__hp-label">
            <span>INTEGRITÀ HP</span>
            <strong>${unit.stats.hp} <small>/ ${unit.stats.maxHp}</small></strong>
          </div>
          <div class="bb-hp-segmented" aria-label="HP ${unit.stats.hp} su ${unit.stats.maxHp}">
            ${hpSegmentsHtml}
          </div>
        </div>

        <div class="bb-stats-grid">
          <div class="bb-stat"><span>${getActionIconSvg('MOVE', 10)} MOV</span><strong>${effMov}</strong></div>
          <div class="bb-stat"><span>${getActionIconSvg('BLOCK', 10)} FOR</span><strong>${effFor}</strong></div>
          <div class="bb-stat"><span>${getActionIconSvg('DODGE_DIE', 10)} AGI</span><strong>${unit.stats.agi}</strong></div>
          <div class="bb-stat"><span>${getActionIconSvg('SHIELD_ARM', 10)} ARM</span><strong>${effArm}</strong></div>
        </div>

        <div class="bb-passive-box" tabindex="0">
          <div class="bb-passive-box__title">
            <span class="kit-icon kit-icon--passive">${getActionIconSvg('PASSIVE', 13)}</span>
            <span class="tag-passive">PASSIVA</span>
            <strong>${escapeHtml(passive.name)}</strong>
            <span class="bb-passive-box__hint">${getActionIconSvg('INFO', 12)}</span>
          </div>
          <div class="bb-passive-tooltip">
            <strong>${escapeHtml(passive.name)}</strong>
            <p>${escapeHtml(passive.description)}</p>
          </div>
        </div>
      </section>
    `;
  }

  private renderDuelystActionBar(): string {
    const state = this.manager.getState();
    const isPlayerTurn = state.phase === 'PLAYER_TURN';
    const unit = state.units.find((u) => u.id === state.selectedUnitId) ?? null;

    if (!isPlayerTurn || !unit || unit.team !== 'PLAYER' || !isUnitOnField(unit)) {
      const waitMsg =
        state.phase === 'AI_TURN'
          ? 'Turno IA in corso — valutazione tattica...'
          : 'Seleziona un atleta Player attivo per i comandi.';
      return `
        <div class="duelyst-bar duelyst-bar--waiting hud-framed">
          ${getCornerBracketsSvg('hud-corners-sm')}
          <span class="waiting-pulse">${getActionIconSvg('ORBIT', 15)}</span>
          <span>${waitMsg}</span>
        </div>
      `;
    }

    const commandMode = this.manager.getCommandMode();
    const canMove = this.manager.canUnitMove(unit.id);
    const canAct = this.manager.canUnitAct(unit.id);
    const availMov = this.manager.getUnitAvailableMov(unit.id, false);
    const sprintMov = this.manager.getUnitAvailableMov(unit.id, true);

    const ability = getUnitActiveAbility(unit);
    const cd = unit.cooldowns[ability.id] ?? 0;
    const cdRatio = ability.cooldown > 0 ? Math.max(0, Math.min(1, cd / ability.cooldown)) : 0;
    const cdDeg = Math.round(cdRatio * 360);
    const blockTargets = canAct ? this.manager.getValidBlockTargets(unit.id) : [];
    const abilityTargets = canAct && cd === 0 ? this.manager.getValidAbilityTargetsForUnit(unit.id) : [];
    const passTargets = canAct && unit.hasFlag ? this.manager.getValidPassTargets(unit.id) : [];

    let subcontrolsHtml = '';
    if (commandMode !== 'DEFAULT') {
      const modeNames: Record<Exclude<PlayerCommandMode, 'DEFAULT'>, string> = {
        MOVE: 'Movimento',
        BLOCK: 'Placcaggio',
        PASS: 'Passaggio Bandiera',
        ABILITY: ability.name,
        SPRINT: 'Scatto (+2 MOV)',
      };

      const tectonicButtons =
        commandMode === 'ABILITY' && ability.id === 'tectonic_holo_block'
          ? `
            <div class="duelyst-tectonic-modes">
              <button type="button" class="hud-btn ${this.manager.getTectonicMode() === 'RAISE' ? 'hud-btn--active' : ''}" data-tectonic="RAISE">Alza +1</button>
              <button type="button" class="hud-btn ${this.manager.getTectonicMode() === 'LOWER' ? 'hud-btn--active' : ''}" data-tectonic="LOWER">Abbassa -1</button>
              <button type="button" class="hud-btn ${this.manager.getTectonicMode() === 'BARRIER' ? 'hud-btn--active' : ''}" data-tectonic="BARRIER">Barriera</button>
            </div>
          `
          : '';

      subcontrolsHtml = `
        <div class="cancel-action-pill-row">
          ${tectonicButtons}
          <button type="button" class="cancel-action-pill" data-cancel-mode="true" title="Annulla azione armata">
            <span class="cancel-action-pill__pulse" aria-hidden="true"></span>
            <span class="cancel-action-pill__mode">${escapeHtml(modeNames[commandMode])} ARMATA</span>
            <kbd>ESC / DX</kbd>
            <span class="cancel-action-pill__icon">${getActionIconSvg('CANCEL', 13)}</span>
          </button>
        </div>
      `;
    }

    const doneDisabled = this.manager.isUnitTurnDone(unit);
    const showStandup = unit.isKnockedDown && !unit.hasMoved;

    return `
      <div class="duelyst-bar-wrap">
        <div id="hud-cd-toast" class="hud-cd-toast" role="status" aria-live="polite"></div>
        ${subcontrolsHtml}
        <div class="duelyst-bar">
          <div class="duelyst-bar__rail" aria-hidden="true"></div>

          <button type="button" class="action-slot ${commandMode === 'MOVE' ? 'action-slot--active' : ''}" data-cmd-mode="MOVE" ${canMove ? '' : 'disabled'}>
            <span class="action-slot__key">1</span>
            <span class="action-slot__icon">${getActionIconSvg('MOVE', 22)}</span>
            <span class="action-slot__label">Muovi</span>
            <span class="action-slot__meta">${availMov} MOV</span>
          </button>

          <button type="button" class="action-slot ${commandMode === 'BLOCK' ? 'action-slot--active' : ''}" data-cmd-mode="BLOCK" ${canAct && blockTargets.length > 0 ? '' : 'disabled'}>
            <span class="action-slot__key">2</span>
            <span class="action-slot__icon">${getActionIconSvg('BLOCK', 22)}</span>
            <span class="action-slot__label">Placca</span>
            <span class="action-slot__meta">${blockTargets.length} BERS</span>
          </button>

          <button type="button" class="action-slot ${commandMode === 'PASS' ? 'action-slot--active' : ''}" data-cmd-mode="PASS" ${canAct && unit.hasFlag && passTargets.length > 0 ? '' : 'disabled'}>
            <span class="action-slot__key">3</span>
            <span class="action-slot__icon">${getActionIconSvg('PASS', 22)}</span>
            <span class="action-slot__label">Passa</span>
            <span class="action-slot__meta">${unit.hasFlag ? `${passTargets.length} RIC` : 'NO FLAG'}</span>
          </button>

          <div class="action-slot-tooltip-wrap">
            <button type="button" class="action-slot action-slot--ability ${cd > 0 ? 'is-cooldown' : ''} ${commandMode === 'ABILITY' ? 'action-slot--active' : ''}" data-cmd-mode="ABILITY" ${canAct && cd === 0 && abilityTargets.length > 0 ? '' : 'disabled'}>
              <span class="action-slot__key">4</span>
              <span class="action-slot__icon">${getAbilityIconSvg(ability.id, 24)}</span>
              <span class="action-slot__label">${escapeHtml(ability.name)}</span>
              <span class="action-slot__meta">${cd > 0 ? `CD ${cd}` : `${abilityTargets.length} BERS`}</span>
              ${
                cd > 0
                  ? `<span class="action-slot__cd-overlay" style="--cd-deg:${cdDeg}deg" aria-label="Cooldown ${cd} turni"><b>${cd}</b><small>CD</small></span>`
                  : ''
              }
            </button>
            <div class="ability-hover-tooltip">
              <div class="ability-hover-tooltip__head">
                <span class="ability-hover-tooltip__icon">${getAbilityIconSvg(ability.id, 16)}</span>
                <strong>${escapeHtml(ability.name)}</strong>
                <span>CD ${ability.cooldown} · R${ability.range}</span>
              </div>
              <p>${escapeHtml(ability.description)}</p>
            </div>
          </div>

          ${
            showStandup
              ? `<button type="button" class="action-slot action-slot--warn" data-unit-action="standup">
                   <span class="action-slot__key">5</span>
                   <span class="action-slot__icon">${getActionIconSvg('STANDUP', 22)}</span>
                   <span class="action-slot__label">Rialzati</span>
                   <span class="action-slot__meta">-2 MOV</span>
                 </button>`
              : `<button type="button" class="action-slot" data-unit-action="finish" ${doneDisabled ? 'disabled' : ''}>
                   <span class="action-slot__key">5</span>
                   <span class="action-slot__icon">${getActionIconSvg('FINISH', 22)}</span>
                   <span class="action-slot__label">Fine</span>
                   <span class="action-slot__meta">CHIUDI</span>
                 </button>`
          }

          <button type="button" class="action-slot action-slot--sprint ${commandMode === 'SPRINT' ? 'action-slot--active' : ''}" data-cmd-mode="SPRINT" ${canAct ? '' : 'disabled'} title="Usa l'azione per ottenere +2 MOV extra">
            <span class="action-slot__key">6</span>
            <span class="action-slot__icon">${getActionIconSvg('SPRINT', 22)}</span>
            <span class="action-slot__label">Scatto</span>
            <span class="action-slot__meta">${canAct ? `${sprintMov} MOV` : '+2 MOV'}</span>
          </button>
        </div>
      </div>
    `;
  }

  private renderRightColumn(): string {
    const state = this.manager.getState();
    const isPlayerTurn = state.phase === 'PLAYER_TURN';
    const playerUnits = state.units.filter((u) => u.team === 'PLAYER');

    const quickSquadHtml =
      state.phase === 'DEPLOYMENT'
        ? ''
        : `
      <section class="hud-panel hud-framed hud-panel--compact">
        ${getCornerBracketsSvg('hud-corners-sm')}
        <div class="hud-panel__header">
          <h2>Roster Player</h2>
          <span class="hud-help">${playerUnits.filter((u) => isUnitActive(u) && !this.manager.isUnitTurnDone(u)).length} pronti</span>
        </div>
        <div class="quick-roster">
          ${playerUnits
            .map((u) => {
              const selected = state.selectedUnitId === u.id;
              const done = this.manager.isUnitTurnDone(u);
              let badgeHtml = `<span class="qr-gem qr-gem--ready"></span>`;
              if (u.koTimer > 0) {
                badgeHtml = `<span class="qr-tag qr-tag--ko">KO${u.koTimer}</span>`;
              } else if (u.isKnockedDown) {
                badgeHtml = `<span class="qr-tag qr-tag--kd">KD</span>`;
              } else if (done) {
                badgeHtml = `<span class="qr-icon">${getActionIconSvg('CHECK', 10)}</span>`;
              } else if (u.hasFlag) {
                badgeHtml = `<span class="qr-icon qr-icon--flag">${getActionIconSvg('FLAG_CARRIED', 11)}</span>`;
              }
              return `
                <button type="button" class="quick-roster__pill ${selected ? 'is-selected' : ''} ${done ? 'is-done' : ''}" data-select-unit="${u.id}">
                  <span class="qr-name">${escapeHtml(u.name.split(' ')[0] ?? u.name)}</span>
                  ${badgeHtml}
                </button>
              `;
            })
            .join('')}
        </div>
      </section>
    `;

    const logHtml = state.actionLog
      .slice(0, 14)
      .map((entry) => `<div class="log-entry ${classifyLogEntry(entry)}">${escapeHtml(entry)}</div>`)
      .join('');

    return `
      <section class="hud-panel hud-framed hud-controls-panel">
        ${getCornerBracketsSvg('hud-corners-sm')}
        <div class="hud-controls-grid">
          <button type="button" class="hud-btn hud-btn--icon ${this.gridVisible ? 'hud-btn--active' : ''}" data-hud-util="grid">${getActionIconSvg('GRID', 12)} <span>Griglia (G)</span></button>
          <button type="button" class="hud-btn hud-btn--icon" data-hud-util="camera">${getActionIconSvg('CAMERA', 12)} <span>Vista (C)</span></button>
          <button type="button" class="hud-btn hud-btn--icon ${this.muted ? 'hud-btn--muted' : 'hud-btn--active'}" data-hud-util="mute" title="${this.muted ? 'Riattiva Audio (M)' : 'Silenzia Audio (M)'}" aria-pressed="${!this.muted}">${getActionIconSvg(this.muted ? 'AUDIO_OFF' : 'AUDIO_ON', 13)} <span>${this.muted ? 'Muto (M)' : 'Audio (M)'}</span></button>
          <button type="button" class="hud-btn hud-btn--icon ${this.autoCameraEnabled ? 'hud-btn--active-cam' : ''}" data-hud-util="auto-cam" title="${this.autoCameraEnabled ? 'Disattiva Regia Camera Automatica' : 'Attiva Regia Camera Automatica'}" aria-pressed="${this.autoCameraEnabled}">${getActionIconSvg('AUTO_CAM', 13)} <span>${this.autoCameraEnabled ? 'Regia On' : 'Regia Off'}</span></button>
          <button type="button" class="hud-btn hud-btn--icon hud-controls-span hud-btn--tz ${this.tackleZonesVisible ? 'hud-btn--tz-active' : ''}" data-hud-util="tackle-zones" title="Evidenzia le zone di placcaggio nemiche in Muovi/Scatto">${getActionIconSvg('DODGE_DIE', 12)} <span>Tackle Zones (T)</span></button>
          <button type="button" class="hud-btn hud-btn--primary hud-controls-span" data-turn-action="end-turn" ${isPlayerTurn ? '' : 'disabled'}>Termina Turno (Spazio)</button>
          <button type="button" class="hud-btn hud-btn--icon" data-hud-util="menu">${getActionIconSvg('HOME', 12)} <span>Menu</span></button>
          <button type="button" class="hud-btn hud-btn--danger hud-btn--icon" data-hud-util="restart">${getActionIconSvg('RESTART', 12)} <span>Riavvia</span></button>
        </div>
      </section>

      ${quickSquadHtml}

      <section class="hud-panel hud-framed hud-panel--compact">
        ${getCornerBracketsSvg('hud-corners-sm')}
        <div class="hud-panel__header">
          <h2>Ispettore Tattico</h2>
        </div>
        <div id="hud-hover-inspector" class="hover-inspector">Passa il cursore sull’arena per dettagli.</div>
      </section>

      <section class="hud-panel hud-framed hud-log-panel">
        ${getCornerBracketsSvg('hud-corners-sm')}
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
      el.innerHTML = 'Passa il cursore su caselle, Zone Speciali o atleti.';
      return;
    }

    const state = this.manager.getState();
    const tile = getTile(state.board, this.hoveredCoord);
    if (!tile) return;

    const lines: string[] = [
      `<div class="insp-line">Casella <strong>(${tile.coord.x},${tile.coord.z})</strong> · ${getActionIconSvg('ELEVATION', 11)} <strong>h${tile.elevation}</strong>${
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
        `<div><strong>${escapeHtml(hoveredUnit.name)}</strong> (${hoveredUnit.team}) · HP <b>${hoveredUnit.stats.hp}/${hoveredUnit.stats.maxHp}</b> · FOR <b>${getEffectiveFor(hoveredUnit, state.flags)}</b> · AGI <b>${hoveredUnit.stats.agi}</b> · ARM <b>${getEffectiveArm(hoveredUnit, state.isOverdriveActive)}</b></div>`,
      );
    }

    const hoveredDecoy = getDecoyAt(state.decoys, this.hoveredCoord);
    if (hoveredDecoy) {
      lines.push(
        `<div><span class="core-hud__badge badge--special">Ologramma Esca</span> Blocca la casella e proietta Tackle Zone (${hoveredDecoy.ownerTeam}).</div>`,
      );
    }

    const selected = state.units.find((u) => u.id === state.selectedUnitId) ?? null;
    if (state.phase === 'PLAYER_TURN' && selected && selected.team === 'PLAYER' && isUnitOnField(selected)) {
      const mode = this.manager.getCommandMode();
      if (mode === 'BLOCK' && hoveredUnit && hoveredUnit.team === 'AI') {
        const prev = previewBlock(
          state.units,
          selected,
          hoveredUnit,
          state.flags,
          state.isOverdriveActive,
        );
        if (prev.valid) {
          const simDef: UnitInstance = {
            ...hoveredUnit,
            stats: { ...hoveredUnit.stats, hp: Math.max(0, hoveredUnit.stats.hp - prev.expectedDamage) },
          };
          const pushPrev =
            simDef.stats.hp > 0
              ? previewPush(state.board, state.units, selected.position, simDef, {
                  stepsCount: 1,
                  attackerEffectiveFor: getEffectiveFor(selected, state.flags),
                  decoys: state.decoys,
                  flags: state.flags,
                  isOverdrive: state.isOverdriveActive,
                })
              : null;
          const hazardParts: string[] = [];
          if (pushPrev) {
            if (pushPrev.fallDamage > 0) hazardParts.push(`Caduta -${pushPrev.fallDamage}`);
            if (pushPrev.plasmaDamage > 0) hazardParts.push(`Plasma -${pushPrev.plasmaDamage}`);
            if (pushPrev.crushDamage > 0) hazardParts.push(`Impatto -${pushPrev.crushDamage}`);
          }
          const totalDmg =
            prev.expectedDamage +
            (pushPrev ? pushPrev.fallDamage + pushPrev.crushDamage + pushPrev.plasmaDamage : 0);
          const willKO = totalDmg >= hoveredUnit.stats.hp;
          const pushLabel = prev.heavyChassisBlocksPush
            ? 'Heavy Chassis (no spinta)'
            : pushPrev && pushPrev.stepsCompleted > 0
              ? `-> (${pushPrev.finalCoord.x},${pushPrev.finalCoord.z})`
              : `Spinta ${prev.pushChancePercent}%`;
          lines.push(
            `<div><span class="core-hud__badge badge--danger">${getActionIconSvg('BLOCK', 10)} Placca${willKO ? ' · KO!' : ''}</span> FOR ${prev.attackerEffectiveFor}v${prev.defenderEffectiveFor} · Danni <strong>${totalDmg}</strong> · KD ${prev.knockdownChancePercent}% · ${pushLabel}${
              hazardParts.length > 0 ? ` · ${hazardParts.join(' · ')}` : ''
            }${
              prev.reactivePlatingReflectDamage > 0
                ? ` · Rifl -${prev.reactivePlatingReflectDamage} HP`
                : ''
            }</div>`,
          );
        }
      } else if (mode === 'PASS' && hoveredUnit && hoveredUnit.team === 'PLAYER' && hoveredUnit.id !== selected.id) {
        const passEval = evaluateFlagPass(state.board, state.units, selected, hoveredUnit, {
          decoys: state.decoys,
        });
        if (passEval.valid) {
          lines.push(
            `<div><span class="core-hud__badge badge--ok">${getActionIconSvg('PASS', 10)} ${passEval.isHandoff ? 'Handoff 100%' : `Pass ${passEval.chancePercent}%`}</span> LoS ok · ${passEval.breakdown.map(escapeHtml).join(' · ')}</div>`,
          );
        } else if (passEval.reason) {
          lines.push(
            `<div><span class="core-hud__badge badge--danger">${getActionIconSvg('PASS', 10)} Non valido</span> ${escapeHtml(passEval.reason)}</div>`,
          );
        }
      } else if (mode === 'ABILITY') {
        const abPrev = previewAbility(state.board, state.units, state.flags, selected, {
          targetCoord: this.hoveredCoord,
          targetUnit: hoveredUnit,
          tectonicMode: this.manager.getTectonicMode(),
          decoys: state.decoys,
          isOverdrive: state.isOverdriveActive,
        });
        if (abPrev.valid) {
          const details: string[] = [];
          if (abPrev.requiresLineOfSight) {
            details.push(abPrev.hasLineOfSight ? 'LoS ok' : 'LoS ostruita');
          }
          if (abPrev.abilityId === 'mag_cannon_pass' && abPrev.passEvaluation) {
            details.push(`Prob. ${abPrev.passEvaluation.chancePercent}%`);
            details.push(...abPrev.passEvaluation.breakdown.map(escapeHtml));
          } else if (abPrev.abilityId === 'tectonic_holo_block') {
            details.push(
              abPrev.createsBarrier
                ? `Barriera ${abPrev.durationTurns ?? 2}T`
                : `Quota h${abPrev.resultingElevation}`,
            );
            if (abPrev.specialZoneWarning) details.push(escapeHtml(abPrev.specialZoneWarning));
          } else if (abPrev.abilityId === 'phase_swap') {
            details.push(abPrev.swapsWithAlly ? '+1 ARM (1T)' : 'Swap nemico');
            if (abPrev.casterPlasmaDamage > 0) details.push(`Tu: Plasma -${abPrev.casterPlasmaDamage}`);
            if (abPrev.plasmaDamage > 0) details.push(`Bers: Plasma -${abPrev.plasmaDamage}`);
          } else if (abPrev.abilityId === 'blink_skate') {
            details.push(`Atterr. h${abPrev.landingElevation}`);
            details.push('Ignora TZ');
            if (abPrev.casterPlasmaDamage > 0) details.push(`Plasma -${abPrev.casterPlasmaDamage}`);
          } else if (abPrev.abilityId === 'mirage_decoy') {
            details.push('Ignora TZ · Esca 1T');
          } else if (abPrev.abilityId === 'seismic_stomp') {
            details.push(`${abPrev.targets.length} nemici`);
            details.push(`Tot ${abPrev.totalDamage} DMG`);
            if (abPrev.willKO) details.push('KO!');
            if (abPrev.heavyChassisBlocked) details.push('Heavy Chassis');
          } else {
            if (abPrev.totalDamage > 0) details.push(`${abPrev.totalDamage} DMG`);
            if (abPrev.willKO) details.push('KO!');
            if (abPrev.appliesKnockdown) details.push('Knockdown');
            if (abPrev.forcesFlagDrop) details.push('Caduta bandiera');
            if (abPrev.movPenalty > 0) details.push(`-${abPrev.movPenalty} MOV`);
            if (abPrev.fallDamage > 0) details.push(`Caduta -${abPrev.fallDamage}`);
            if (abPrev.plasmaDamage > 0) details.push(`Plasma -${abPrev.plasmaDamage}`);
            if (abPrev.crushDamage > 0) details.push(`Impatto -${abPrev.crushDamage}`);
            if (abPrev.heavyChassisBlocked) details.push('Heavy Chassis');
            if (abPrev.reactivePlatingReflectDamage > 0) details.push(`Rifl -${abPrev.reactivePlatingReflectDamage}`);
            if (abPrev.pushedTo) details.push(`-> (${abPrev.pushedTo.x},${abPrev.pushedTo.z})`);
            if (abPrev.landingCoord && abPrev.abilityId === 'sky_dive_tackle') {
              details.push(`Atterr. (${abPrev.landingCoord.x},${abPrev.landingCoord.z})`);
            }
            if (abPrev.casterPlasmaDamage > 0) details.push(`Tu: Plasma -${abPrev.casterPlasmaDamage}`);
          }
          lines.push(
            `<div><span class="core-hud__badge ${abPrev.willKO ? 'badge--danger' : 'badge--special'}">${getAbilityIconSvg(abPrev.abilityId, 11)} ${escapeHtml(abPrev.abilityName)}</span> ${details.join(' · ')}</div>`,
          );
        }
      } else if (
        (mode === 'MOVE' || mode === 'SPRINT') &&
        this.hoveredPathSteps &&
        this.hoveredPathSteps.length > 0
      ) {
        const dodgeProfile = evaluatePathDodgeProfile(
          state.board,
          state.units,
          selected,
          selected.position,
          this.hoveredPathSteps,
          state.decoys,
        );
        if (dodgeProfile.dodgeChecks > 0) {
          const checkText =
            dodgeProfile.dodgeChecks > 1
              ? `${dodgeProfile.dodgeChecks} tiri · min ${dodgeProfile.lowestStepPercent}%`
              : '1 tiro su percorso A*';
          lines.push(
            `<div><span class="core-hud__badge badge--warn">${getActionIconSvg('DODGE_DIE', 10)} Schivata ${dodgeProfile.combinedSuccessPercent}%</span> ${checkText}</div>`,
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
          <div class="phase-modal hud-framed">
            ${getCornerBracketsSvg()}
            <div class="draft-kicker">ROUND ${state.roundNumber} COMPLETATO</div>
            <h2>Punto ${winner === 'PLAYER' ? 'PLAYER' : 'IA'}!</h2>
            <p class="phase-modal__score">PLAYER <strong>${state.scores.PLAYER}</strong> — <strong>${state.scores.AI}</strong> IA</p>
            <p class="phase-modal__desc">HP, cooldown, unità KO e bandiere saranno ripristinati per il round successivo.</p>
            <div class="phase-modal__actions">
              <button type="button" class="hud-btn hud-btn--primary hud-btn--icon" data-modal-action="next-round"><span>Prepara Round ${state.roundNumber + 1}</span>${getActionIconSvg('ARROW_RIGHT', 14)}</button>
              <button type="button" class="hud-btn" data-modal-action="main-menu">Menu Principale</button>
            </div>
          </div>
        </div>
      `;
    }

    if (state.phase === 'MATCH_OVER') {
      const playerWon = state.winner === 'PLAYER';
      return `
        <div class="phase-modal-backdrop">
          <div class="phase-modal hud-framed ${playerWon ? 'phase-modal--victory' : 'phase-modal--defeat'}">
            ${getCornerBracketsSvg()}
            <div class="draft-kicker">FINE PARTITA // BEST OF 3</div>
            <h2>${playerWon ? 'VITTORIA!' : 'SCONFITTA'}</h2>
            <p class="phase-modal__score">PLAYER <strong>${state.scores.PLAYER}</strong> — <strong>${state.scores.AI}</strong> IA</p>
            <p class="phase-modal__desc">${
              playerWon
                ? 'La tua squadra ha dominato la cyber-arena conquistando 2 punti!'
                : 'L’IA ha raggiunto per prima 2 punti. Riorganizza il Draft per la rivincita!'
            }</p>
            <div class="phase-modal__actions">
              <button type="button" class="hud-btn hud-btn--primary" data-modal-action="new-match">Nuova Partita (Draft)</button>
              <button type="button" class="hud-btn" data-modal-action="main-menu">Menu Principale</button>
            </div>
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
    if (util === 'tackle-zones') {
      this.onToggleTackleZones();
      return;
    }
    if (util === 'mute') {
      this.onToggleMute();
      return;
    }
    if (util === 'auto-cam') {
      this.onToggleAutoCamera();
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
    if (util === 'menu') {
      this.manager.returnToMainMenu();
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

    if (target.closest<HTMLElement>('[data-cancel-mode]')) {
      this.manager.cancelCommandMode();
      return;
    }

    const cmdMode = target.closest<HTMLElement>('[data-cmd-mode]')?.dataset.cmdMode;
    if (isActionCommandMode(cmdMode)) {
      this.manager.toggleCommandMode(cmdMode);
      return;
    }

    const tectonic = target.closest<HTMLElement>('[data-tectonic]')?.dataset.tectonic;
    if (isTectonicMode(tectonic)) {
      this.manager.setTectonicMode(tectonic);
      return;
    }

    const unitAction = target.closest<HTMLElement>('[data-unit-action]')?.dataset.unitAction;
    const selectedId = this.manager.getState().selectedUnitId;
    if (unitAction && selectedId) {
      if (unitAction === 'standup') this.manager.standUp(selectedId);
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
    } else if (modalAction === 'main-menu') {
      this.manager.returnToMainMenu();
    }
  };

  public dispose(): void {
    if (this.bannerTimer !== null) {
      window.clearTimeout(this.bannerTimer);
      this.bannerTimer = null;
    }
    if (this.cdToastTimer !== null) {
      window.clearTimeout(this.cdToastTimer);
      this.cdToastTimer = null;
    }
    this.bannerEl?.remove();
    this.disposePortraitPreview();
    this.root.removeEventListener('click', this.handleClick);
    this.root.remove();
  }
}
