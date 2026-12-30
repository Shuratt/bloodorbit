import * as THREE from 'three';
import { SPECIAL_ZONE_SPECS, type PathStep, getTile, gridToWorld } from '../board';
import type { UnitVisualHandle } from '../entities';
import {
  calculateDodgeChance,
  evaluateFlagPass,
  getDecoyAt,
  getUnitAt,
  isUnitOnField,
  previewBlock,
} from '../rules';
import type { MatchManager } from '../state';
import type { GridCoord, UnitInstance } from '../types/game';

interface UnitChipRefs {
  el: HTMLElement;
  hpFill: HTMLElement;
  hpText: HTMLElement;
  dot: HTMLElement;
  flagTag: HTMLElement;
  nameEl: HTMLElement;
}

export interface PathBadgeData {
  coord: GridCoord;
  elevation: number;
  dodgePercent: number | null;
  hasFallRisk: boolean;
  impactDamage: number;
  climbCount: number;
  viaJump: boolean;
  viaWarp: boolean;
  hasPlasma: boolean;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Gestisce gli overlay HTML proiettati nello spazio 3D:
 * - Indicatori compatti HP / stato attivazione / bandiera ancorati alle unità 3D
 * - Badge tattici sul terreno per anteprima percorso (Schivata %, dislivello, caduta) e Zone Speciali
 */
export class WorldOverlays {
  private readonly root: HTMLElement;
  private readonly unitsLayer: HTMLElement;
  private readonly badgeEl: HTMLElement;
  private readonly manager: MatchManager;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly unitChips = new Map<string, UnitChipRefs>();
  private readonly projVec = new THREE.Vector3();

  private hoveredCoord: GridCoord | null = null;
  private activePathBadge: PathBadgeData | null = null;

  constructor(
    container: HTMLElement,
    manager: MatchManager,
    camera: THREE.PerspectiveCamera,
  ) {
    this.manager = manager;
    this.camera = camera;

    this.root = document.createElement('div');
    this.root.className = 'world-overlays-layer';

    this.unitsLayer = document.createElement('div');
    this.unitsLayer.className = 'world-units-layer';

    this.badgeEl = document.createElement('div');
    this.badgeEl.className = 'world-cursor-badge';
    this.badgeEl.style.display = 'none';

    this.root.appendChild(this.unitsLayer);
    this.root.appendChild(this.badgeEl);
    container.appendChild(this.root);
  }

  public setHoveredInfo(
    coord: GridCoord | null,
    pathSteps: PathStep[] | null,
    selectedUnit: UnitInstance | null,
  ): void {
    this.hoveredCoord = coord ? { ...coord } : null;

    if (!coord || !pathSteps || pathSteps.length === 0 || !selectedUnit) {
      this.activePathBadge = null;
      this.refreshBadgeContent();
      return;
    }

    const state = this.manager.getState();
    let minDodge: number | null = null;
    let prevCoord: GridCoord = selectedUnit.position;
    let hasFallRisk = false;
    let impactDamage = 0;
    let climbCount = 0;
    let viaJump = false;
    let viaWarp = false;
    let hasPlasma = false;

    for (const step of pathSteps) {
      if (step.moveKind !== 'WARP_CONDUIT' && step.moveKind !== 'JUMP_PAD') {
        const dodge = calculateDodgeChance(
          state.board,
          state.units,
          selectedUnit,
          prevCoord,
          step.coord,
          state.decoys,
        );
        if (dodge.required) {
          minDodge =
            minDodge === null ? dodge.chancePercent : Math.min(minDodge, dodge.chancePercent);
        }
      }
      if (step.triggersFallRisk) {
        hasFallRisk = true;
        impactDamage += step.impactDamage;
      }
      if (step.elevationDelta > 0 && step.moveKind === 'CLIMB') {
        climbCount += step.elevationDelta;
      }
      if (step.moveKind === 'JUMP_PAD') viaJump = true;
      if (step.moveKind === 'WARP_CONDUIT') viaWarp = true;
      if (step.specialZoneTriggered === 'PLASMA_HAZARD') hasPlasma = true;

      prevCoord = step.coord;
    }

    const destStep = pathSteps[pathSteps.length - 1]!;
    this.activePathBadge = {
      coord: { ...destStep.coord },
      elevation: destStep.elevation,
      dodgePercent: minDodge,
      hasFallRisk,
      impactDamage,
      climbCount,
      viaJump,
      viaWarp,
      hasPlasma,
    };

    this.refreshBadgeContent();
  }

  public update(unitVisuals: Map<string, UnitVisualHandle>): void {
    const state = this.manager.getState();
    const visible = state.phase !== 'DRAFT' && state.phase !== 'MAIN_MENU';
    this.root.style.display = visible ? 'block' : 'none';
    if (!visible) return;

    const width = this.root.clientWidth || window.innerWidth;
    const height = this.root.clientHeight || window.innerHeight;
    const activeIds = new Set<string>();

    for (const unit of state.units) {
      const visual = unitVisuals.get(unit.id);
      const isDeployed =
        state.phase !== 'DEPLOYMENT' || unit.team === 'AI' || this.manager.isUnitDeployed(unit.id);

      if (!visual || !visual.root.visible || !isUnitOnField(unit) || !isDeployed) {
        continue;
      }

      activeIds.add(unit.id);
      let chip = this.unitChips.get(unit.id);
      if (!chip) {
        chip = this.createUnitChip(unit);
        this.unitChips.set(unit.id, chip);
        this.unitsLayer.appendChild(chip.el);
      }

      this.projVec.copy(visual.root.position);
      this.projVec.y += 1.32;
      this.projVec.project(this.camera);

      if (this.projVec.z > 1 || this.projVec.z < -1) {
        chip.el.style.display = 'none';
        continue;
      }

      const sx = (this.projVec.x * 0.5 + 0.5) * width;
      const sy = (-this.projVec.y * 0.5 + 0.5) * height;
      chip.el.style.display = 'flex';
      chip.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;

      const hpPct = Math.max(0, Math.min(100, (unit.stats.hp / unit.stats.maxHp) * 100));
      chip.hpFill.style.width = `${hpPct}%`;
      chip.hpFill.className = `unit-chip__hp-fill ${
        hpPct > 55 ? 'hp--ok' : hpPct > 28 ? 'hp--warn' : 'hp--danger'
      }`;
      chip.hpText.textContent = `${unit.stats.hp}`;
      chip.flagTag.style.display = unit.hasFlag ? 'inline-flex' : 'none';
      chip.el.classList.toggle('unit-chip--selected', state.selectedUnitId === unit.id);

      let dotClass = 'dot--ready';
      if (unit.isKnockedDown) {
        dotClass = 'dot--kd';
      } else if (unit.team === state.activeTeam) {
        if (this.manager.isUnitTurnDone(unit)) dotClass = 'dot--done';
        else if (unit.hasMoved || unit.hasActed) dotClass = 'dot--partial';
      } else {
        dotClass = 'dot--idle';
      }
      chip.dot.className = `unit-chip__dot ${dotClass}`;
    }

    for (const [id, chip] of this.unitChips.entries()) {
      if (!activeIds.has(id)) {
        chip.el.remove();
        this.unitChips.delete(id);
      }
    }

    // Posiziona il badge tattico sul terreno se visibile
    if (this.hoveredCoord && this.badgeEl.style.display !== 'none') {
      const tile = getTile(state.board, this.hoveredCoord);
      if (tile) {
        const worldPos = gridToWorld(tile.coord, tile.elevation, tile.hasPillar ? 2.1 : 0.42);
        this.projVec.copy(worldPos).project(this.camera);
        if (this.projVec.z >= -1 && this.projVec.z <= 1) {
          const sx = (this.projVec.x * 0.5 + 0.5) * width;
          const sy = (-this.projVec.y * 0.5 + 0.5) * height;
          this.badgeEl.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -115%)`;
        }
      }
    }
  }

  private refreshBadgeContent(): void {
    const state = this.manager.getState();
    if (!this.hoveredCoord || state.phase === 'DRAFT' || state.phase === 'MAIN_MENU') {
      this.badgeEl.style.display = 'none';
      return;
    }

    const tile = getTile(state.board, this.hoveredCoord);
    if (!tile) {
      this.badgeEl.style.display = 'none';
      return;
    }

    const badges: string[] = [];

    if (this.activePathBadge) {
      const p = this.activePathBadge;
      if (p.dodgePercent !== null) {
        const cls = p.dodgePercent >= 70 ? 'wbadge--ok' : p.dodgePercent >= 45 ? 'wbadge--warn' : 'wbadge--danger';
        badges.push(`<span class="wbadge ${cls}">Schivata ${p.dodgePercent}%</span>`);
      }
      if (p.hasFallRisk) {
        badges.push(`<span class="wbadge wbadge--danger">Caduta -${p.impactDamage} HP</span>`);
      }
      if (p.climbCount > 0) {
        badges.push(`<span class="wbadge wbadge--cyan">Salita +${p.climbCount}</span>`);
      }
      if (p.viaJump) {
        badges.push('<span class="wbadge wbadge--ok">Balzo</span>');
      }
      if (p.viaWarp) {
        badges.push('<span class="wbadge wbadge--violet">Warp</span>');
      }
      if (p.hasPlasma) {
        badges.push('<span class="wbadge wbadge--danger">Plasma -3 HP</span>');
      }
    } else if (state.phase === 'PLAYER_TURN') {
      const selected = state.units.find((u) => u.id === state.selectedUnitId) ?? null;
      const hoveredUnit = getUnitAt(state.units, this.hoveredCoord);
      const mode = this.manager.getCommandMode();

      const hoveredDecoy = getDecoyAt(state.decoys, this.hoveredCoord);
      if (hoveredDecoy) {
        badges.push('<span class="wbadge wbadge--cyan">Mirage Decoy (TZ)</span>');
      }

      if (selected && selected.team === 'PLAYER' && isUnitOnField(selected) && hoveredUnit) {
        if (mode === 'BLOCK' && hoveredUnit.team === 'AI') {
          const prev = previewBlock(state.units, selected, hoveredUnit, state.flags);
          if (prev.valid) {
            badges.push(
              `<span class="wbadge wbadge--danger">Placca · ${prev.expectedDamage} DMG · KD ${prev.knockdownChancePercent}%${
                prev.reactivePlatingReflectDamage > 0 ? ' · Rifl -1' : ''
              }</span>`,
            );
          }
        } else if (mode === 'PASS' && hoveredUnit.team === 'PLAYER' && hoveredUnit.id !== selected.id) {
          const passEval = evaluateFlagPass(state.board, state.units, selected, hoveredUnit, {
            decoys: state.decoys,
          });
          if (passEval.valid) {
            badges.push(
              `<span class="wbadge wbadge--gold">${passEval.isHandoff ? 'Handoff 100%' : `Passaggio ${passEval.chancePercent}%`}</span>`,
            );
          }
        }
      }
    }

    if (badges.length === 0) {
      if (tile.specialZone) {
        const spec = SPECIAL_ZONE_SPECS[tile.specialZone];
        badges.push(
          `<span class="wbadge wbadge--violet">${escapeHtml(spec.label)} (${escapeHtml(spec.shortTag)})</span>`,
        );
      } else if (tile.elevation > 0 && !tile.hasPillar) {
        badges.push(`<span class="wbadge wbadge--cyan">Quota h=${tile.elevation}</span>`);
      }
    }

    if (badges.length === 0) {
      this.badgeEl.style.display = 'none';
      return;
    }

    this.badgeEl.innerHTML = badges.join('');
    this.badgeEl.style.display = 'flex';
  }

  private createUnitChip(unit: UnitInstance): UnitChipRefs {
    const el = document.createElement('div');
    el.className = `unit-chip ${unit.team === 'PLAYER' ? 'unit-chip--player' : 'unit-chip--ai'}`;

    const top = document.createElement('div');
    top.className = 'unit-chip__top';

    const dot = document.createElement('span');
    dot.className = 'unit-chip__dot';

    const nameEl = document.createElement('span');
    nameEl.className = 'unit-chip__name';
    nameEl.textContent = unit.name.split(' ')[0] ?? unit.name;

    const flagTag = document.createElement('span');
    flagTag.className = 'unit-chip__flag';
    flagTag.textContent = '⚑';
    flagTag.style.display = 'none';

    const hpText = document.createElement('span');
    hpText.className = 'unit-chip__hp-num';

    top.append(dot, nameEl, flagTag, hpText);

    const hpTrack = document.createElement('div');
    hpTrack.className = 'unit-chip__hp-track';
    const hpFill = document.createElement('div');
    hpFill.className = 'unit-chip__hp-fill';
    hpTrack.appendChild(hpFill);

    el.append(top, hpTrack);

    return { el, hpFill, hpText, dot, flagTag, nameEl };
  }

  public dispose(): void {
    this.unitChips.clear();
    this.root.remove();
  }
}
