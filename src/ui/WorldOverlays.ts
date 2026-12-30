import * as THREE from 'three';
import { SPECIAL_ZONE_SPECS, type PathStep, getTile, gridToWorld } from '../board';
import type { UnitVisualHandle } from '../entities';
import {
  evaluateFlagPass,
  evaluatePathDodgeProfile,
  getDecoyAt,
  getEffectiveFor,
  getEffectivePlasmaDamage,
  getUnitAt,
  isUnitOnField,
  previewAbility,
  previewBlock,
  previewPush,
} from '../rules';
import type { MatchManager } from '../state';
import type { GridCoord, UnitInstance } from '../types/game';
import { escapeHtml, getActionIconSvg } from './icons';

interface UnitChipRefs {
  el: HTMLElement;
  hpBar: HTMLElement;
  hpText: HTMLElement;
  dot: HTMLElement;
  elevBadge: HTMLElement;
  elevText: HTMLElement;
  flagTag: HTMLElement;
  nameEl: HTMLElement;
  lastHp: number;
  lastMaxHp: number;
  lastElev: number;
  lastHasFlag: boolean;
  lastExpanded: boolean;
  cachedWidth: number;
  cachedHeight: number;
  flashTimer: number | null;
  flashRafId: number | null;
}

export interface PathBadgeData {
  coord: GridCoord;
  elevation: number;
  dodgePercent: number | null;
  dodgeChecks: number;
  hasFallRisk: boolean;
  impactDamage: number;
  climbCount: number;
  viaJump: boolean;
  viaWarp: boolean;
  hasPlasma: boolean;
}

/**
 * Gestisce gli overlay HTML proiettati nello spazio 3D:
 * - Targhette unità compatte pro: barra HP a tacche discrete (con flash danno),
 *   indicatore diamante Pronto/Attivato, badge quota (`h1/h2/h3`) e Bandiera animata SVG
 * - Badge tattici sul terreno con icone SVG custom (Dado Schivata, Caduta, Quota, Bandiera)
 */
export class WorldOverlays {
  private readonly root: HTMLElement;
  private readonly unitsLayer: HTMLElement;
  private readonly badgeEl: HTMLElement;
  private readonly manager: MatchManager;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly unitChips = new Map<string, UnitChipRefs>();
  private readonly projVec = new THREE.Vector3();
  private readonly resizeObserver: ResizeObserver | null;
  private viewportWidth: number;
  private viewportHeight: number;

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

    this.viewportWidth = container.clientWidth || window.innerWidth;
    this.viewportHeight = container.clientHeight || window.innerHeight;
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const w = entry.contentRect.width;
        const h = entry.contentRect.height;
        if (w > 0 && h > 0) {
          this.viewportWidth = w;
          this.viewportHeight = h;
        }
      });
      this.resizeObserver.observe(container);
    } else {
      this.resizeObserver = null;
    }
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
    const dodgeProfile = evaluatePathDodgeProfile(
      state.board,
      state.units,
      selectedUnit,
      selectedUnit.position,
      pathSteps,
      state.decoys,
    );
    const minDodge = dodgeProfile.dodgeChecks > 0 ? dodgeProfile.combinedSuccessPercent : null;

    let hasFallRisk = false;
    let impactDamage = 0;
    let climbCount = 0;
    let viaJump = false;
    let viaWarp = false;
    let hasPlasma = false;

    for (const step of pathSteps) {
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
    }

    const destStep = pathSteps[pathSteps.length - 1]!;
    this.activePathBadge = {
      coord: { ...destStep.coord },
      elevation: destStep.elevation,
      dodgePercent: minDodge,
      dodgeChecks: dodgeProfile.dodgeChecks,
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

    const width = this.viewportWidth || window.innerWidth;
    const height = this.viewportHeight || window.innerHeight;
    const activeIds = new Set<string>();
    const placedChips: Array<{
      chip: UnitChipRefs;
      sx: number;
      sy: number;
      w: number;
      h: number;
      z: number;
    }> = [];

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
      this.projVec.y += 1.38;
      this.projVec.project(this.camera);

      if (this.projVec.z > 1 || this.projVec.z < -1) {
        chip.el.style.display = 'none';
        continue;
      }

      const sx = (this.projVec.x * 0.5 + 0.5) * width;
      const sy = (-this.projVec.y * 0.5 + 0.5) * height;
      chip.el.style.display = 'flex';

      // Flash bianco/cremisi quando l'unità subisce danno (senza reflow forzato)
      if (unit.stats.hp < chip.lastHp) {
        chip.el.classList.remove('is-damaged');
        if (chip.flashRafId !== null) window.cancelAnimationFrame(chip.flashRafId);
        if (chip.flashTimer !== null) window.clearTimeout(chip.flashTimer);
        chip.flashRafId = window.requestAnimationFrame(() => {
          chip.flashRafId = null;
          chip.el.classList.add('is-damaged');
          chip.flashTimer = window.setTimeout(() => {
            chip.el.classList.remove('is-damaged');
            chip.flashTimer = null;
          }, 460);
        });
      }

      const hpChanged = unit.stats.hp !== chip.lastHp || unit.stats.maxHp !== chip.lastMaxHp;
      if (hpChanged) {
        this.updateHpTicks(chip, unit.stats.hp, unit.stats.maxHp);
        chip.hpText.textContent = `${unit.stats.hp}`;
        chip.lastHp = unit.stats.hp;
        chip.lastMaxHp = unit.stats.maxHp;
      }

      const isSelected = state.selectedUnitId === unit.id;
      const isHovered =
        this.hoveredCoord !== null &&
        unit.position.x === this.hoveredCoord.x &&
        unit.position.z === this.hoveredCoord.z;
      const isExpanded = isSelected || isHovered;

      if (unit.hasFlag !== chip.lastHasFlag) {
        chip.flagTag.style.display = unit.hasFlag ? 'inline-flex' : 'none';
        chip.el.classList.toggle('unit-chip--carrier', unit.hasFlag);
        chip.lastHasFlag = unit.hasFlag;
        this.updateChipCachedSize(chip, unit, isExpanded);
      }

      chip.el.classList.toggle('unit-chip--selected', isSelected);
      chip.el.classList.toggle('unit-chip--expanded', isExpanded);

      if (isExpanded !== chip.lastExpanded) {
        chip.lastExpanded = isExpanded;
        chip.nameEl.style.display = isExpanded ? 'inline-block' : 'none';
        chip.hpText.style.display = isExpanded ? 'inline-block' : 'none';
        chip.elevBadge.style.display = isExpanded && unit.elevation > 0 ? 'inline-flex' : 'none';
        this.updateChipCachedSize(chip, unit, isExpanded);
      }

      if (unit.elevation !== chip.lastElev) {
        if (unit.elevation > 0) {
          chip.elevText.textContent = `h${unit.elevation}`;
        }
        chip.elevBadge.style.display = isExpanded && unit.elevation > 0 ? 'inline-flex' : 'none';
        chip.lastElev = unit.elevation;
        this.updateChipCachedSize(chip, unit, isExpanded);
      } else if (hpChanged) {
        this.updateChipCachedSize(chip, unit, isExpanded);
      }

      let dotClass = 'dot--ready';
      if (unit.isKnockedDown) {
        dotClass = 'dot--kd';
      } else if (unit.team === state.activeTeam) {
        if (this.manager.isUnitTurnDone(unit)) dotClass = 'dot--done';
        else if (unit.hasMoved || unit.hasActed) dotClass = 'dot--partial';
      } else {
        dotClass = 'dot--idle';
      }
      chip.dot.className = `unit-chip__diamond ${dotClass}`;

      placedChips.push({
        chip,
        sx,
        sy,
        w: chip.cachedWidth,
        h: chip.cachedHeight,
        z: this.projVec.z,
      });
    }

    // Leggero pass di de-overlap in screen-space: evita sovrapposizioni tra unità adiacenti
    placedChips.sort((a, b) => b.sy - a.sy);
    const settled: Array<{ left: number; right: number; top: number; bottom: number }> = [];
    const padX = 4;
    const padY = 4;

    for (const item of placedChips) {
      let curY = item.sy;
      for (let attempt = 0; attempt < 6; attempt++) {
        const left = item.sx - item.w * 0.5 - padX;
        const right = item.sx + item.w * 0.5 + padX;
        const bottom = curY;
        const top = curY - item.h - padY;

        let pushed = false;
        for (const box of settled) {
          if (right > box.left && left < box.right && bottom > box.top && top < box.bottom) {
            curY = box.top - 1;
            pushed = true;
            break;
          }
        }
        if (!pushed) break;
      }

      settled.push({
        left: item.sx - item.w * 0.5,
        right: item.sx + item.w * 0.5,
        top: curY - item.h,
        bottom: curY,
      });
      item.chip.el.style.transform = `translate3d(${item.sx.toFixed(1)}px, ${curY.toFixed(1)}px, 0) translate(-50%, -100%)`;
      item.chip.el.style.zIndex = String(Math.round((1 - item.z) * 100));
    }

    for (const [id, chip] of this.unitChips.entries()) {
      if (!activeIds.has(id)) {
        if (chip.flashTimer !== null) window.clearTimeout(chip.flashTimer);
        if (chip.flashRafId !== null) window.cancelAnimationFrame(chip.flashRafId);
        chip.el.remove();
        this.unitChips.delete(id);
      }
    }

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

  private updateHpTicks(chip: UnitChipRefs, hp: number, maxHp: number): void {
    const clampedMax = Math.max(1, Math.min(maxHp, 18));
    const ratio = maxHp > 0 ? Math.max(0, Math.min(1, hp / maxHp)) : 0;
    const filledCount = hp <= 0 ? 0 : Math.max(1, Math.round(ratio * clampedMax));
    const hpPct = ratio * 100;
    const toneClass = hpPct > 55 ? 'hp--ok' : hpPct > 28 ? 'hp--warn' : 'hp--danger';

    const ticksHtml = Array.from({ length: clampedMax }, (_, idx) => {
      const filled = idx < filledCount;
      return `<i class="unit-chip__tick ${filled ? toneClass : 'tick--empty'}"></i>`;
    }).join('');
    chip.hpBar.innerHTML = ticksHtml;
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
        const checksSuffix = p.dodgeChecks > 1 ? ` (${p.dodgeChecks}×)` : '';
        badges.push(`<span class="wbadge ${cls}">${getActionIconSvg('DODGE_DIE', 11)} Schivata ${p.dodgePercent}%${checksSuffix}</span>`);
      }
      if (p.hasFallRisk) {
        badges.push(`<span class="wbadge wbadge--danger">${getActionIconSvg('BOLT_FALL', 11)} Caduta -${p.impactDamage} HP</span>`);
      }
      if (p.climbCount > 0) {
        badges.push(`<span class="wbadge wbadge--cyan">${getActionIconSvg('ELEVATION', 11)} Salita +${p.climbCount}</span>`);
      }
      if (p.viaJump) {
        badges.push(`<span class="wbadge wbadge--ok">${getActionIconSvg('JUMP', 11)} Balzo</span>`);
      }
      if (p.viaWarp) {
        badges.push(`<span class="wbadge wbadge--violet">${getActionIconSvg('WARP', 11)} Warp</span>`);
      }
      if (p.hasPlasma) {
        badges.push(`<span class="wbadge wbadge--danger">${getActionIconSvg('PLASMA', 11)} Plasma -3 HP</span>`);
      }
    } else if (state.phase === 'PLAYER_TURN') {
      const selected = state.units.find((u) => u.id === state.selectedUnitId) ?? null;
      const hoveredUnit = getUnitAt(state.units, this.hoveredCoord);
      const mode = this.manager.getCommandMode();

      const hoveredDecoy = getDecoyAt(state.decoys, this.hoveredCoord);
      if (hoveredDecoy) {
        badges.push(`<span class="wbadge wbadge--cyan">${getActionIconSvg('ABILITY', 11)} Mirage Decoy (TZ)</span>`);
      }

      if (selected && selected.team === 'PLAYER' && isUnitOnField(selected)) {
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
            const totalDmg =
              prev.expectedDamage +
              (pushPrev ? pushPrev.fallDamage + pushPrev.crushDamage + pushPrev.plasmaDamage : 0);
            const willKO = totalDmg >= hoveredUnit.stats.hp;

            badges.push(
              `<span class="wbadge wbadge--danger">${getActionIconSvg('BLOCK', 11)} ${totalDmg} DMG · KD ${prev.knockdownChancePercent}%${
                prev.reactivePlatingReflectDamage > 0 ? ' · Rifl -1' : ''
              }</span>`,
            );
            if (willKO) {
              badges.push(`<span class="wbadge wbadge--ko">${getActionIconSvg('KO', 11)} KO!</span>`);
            }
            if (prev.heavyChassisBlocksPush) {
              badges.push(`<span class="wbadge wbadge--cyan">${getActionIconSvg('SHIELD_ARM', 11)} Heavy Chassis</span>`);
            } else if (pushPrev) {
              if (pushPrev.fallDamage > 0) {
                badges.push(`<span class="wbadge wbadge--warn">${getActionIconSvg('BOLT_FALL', 11)} Caduta -${pushPrev.fallDamage}</span>`);
              }
              if (pushPrev.plasmaDamage > 0) {
                badges.push(`<span class="wbadge wbadge--danger">${getActionIconSvg('PLASMA', 11)} Plasma -${pushPrev.plasmaDamage}</span>`);
              }
              if (pushPrev.crushDamage > 0) {
                badges.push(`<span class="wbadge wbadge--warn">${getActionIconSvg('BLOCK', 11)} Impatto -${pushPrev.crushDamage}</span>`);
              }
            }
          }
        } else if (mode === 'PASS' && hoveredUnit && hoveredUnit.team === 'PLAYER' && hoveredUnit.id !== selected.id) {
          const passEval = evaluateFlagPass(state.board, state.units, selected, hoveredUnit, {
            decoys: state.decoys,
          });
          if (passEval.valid) {
            badges.push(
              `<span class="wbadge wbadge--gold">${getActionIconSvg('PASS', 11)} ${passEval.isHandoff ? 'Handoff 100%' : `Pass ${passEval.chancePercent}%`}</span>`,
            );
          } else if (passEval.reason?.includes('Linea di Vista')) {
            badges.push(`<span class="wbadge wbadge--danger">${getActionIconSvg('PASS', 11)} LoS ostruita</span>`);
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
            if (abPrev.abilityId === 'mag_cannon_pass' && abPrev.passEvaluation) {
              badges.push(
                `<span class="wbadge wbadge--gold">${getActionIconSvg('PASS', 11)} Mag ${abPrev.passEvaluation.chancePercent}%</span>`,
              );
            } else if (abPrev.abilityId === 'tectonic_holo_block') {
              const label = abPrev.createsBarrier
                ? 'Barriera 2T'
                : `${abPrev.tectonicMode === 'RAISE' ? '+1' : '-1'} -> h${abPrev.resultingElevation}`;
              badges.push(`<span class="wbadge wbadge--violet">${getActionIconSvg('ELEVATION', 11)} ${label}</span>`);
              if (abPrev.specialZoneWarning) {
                badges.push(`<span class="wbadge wbadge--cyan">${getActionIconSvg('INFO', 10)} Zona attiva</span>`);
              }
            } else if (abPrev.abilityId === 'phase_swap') {
              badges.push(
                `<span class="wbadge wbadge--violet">${getActionIconSvg('WARP', 11)} Swap${abPrev.armBonus ? ' · +1 ARM' : ''}</span>`,
              );
              if (abPrev.casterPlasmaDamage > 0 || abPrev.plasmaDamage > 0) {
                badges.push(
                  `<span class="wbadge wbadge--danger">${getActionIconSvg('PLASMA', 11)} Plasma -${getEffectivePlasmaDamage(state.isOverdriveActive)}</span>`,
                );
              }
            } else if (abPrev.abilityId === 'blink_skate') {
              badges.push(`<span class="wbadge wbadge--cyan">${getActionIconSvg('JUMP', 11)} Blink -> h${abPrev.landingElevation}</span>`);
              if (abPrev.casterPlasmaDamage > 0) {
                badges.push(`<span class="wbadge wbadge--danger">${getActionIconSvg('PLASMA', 11)} Plasma -${abPrev.casterPlasmaDamage}</span>`);
              }
            } else if (abPrev.abilityId === 'mirage_decoy') {
              badges.push(`<span class="wbadge wbadge--cyan">${getActionIconSvg('ABILITY', 11)} Esca TZ (1T)</span>`);
            } else if (abPrev.abilityId === 'seismic_stomp') {
              badges.push(`<span class="wbadge wbadge--danger">${getActionIconSvg('ABILITY', 11)} ${abPrev.targets.length} bers · ${abPrev.totalDamage} DMG</span>`);
              if (abPrev.willKO) {
                badges.push(`<span class="wbadge wbadge--ko">${getActionIconSvg('KO', 11)} KO!</span>`);
              }
            } else {
              if (abPrev.totalDamage > 0) {
                badges.push(
                  `<span class="wbadge wbadge--danger">${getActionIconSvg('ABILITY', 11)} ${abPrev.totalDamage} DMG${abPrev.movPenalty > 0 ? ` · -${abPrev.movPenalty} MOV` : ''}</span>`,
                );
              } else if (abPrev.pushedTo) {
                badges.push(
                  `<span class="wbadge wbadge--violet">${getActionIconSvg('ABILITY', 11)} Pull (${abPrev.pushedTo.x},${abPrev.pushedTo.z})</span>`,
                );
              }
              if (abPrev.willKO) {
                badges.push(`<span class="wbadge wbadge--ko">${getActionIconSvg('KO', 11)} KO!</span>`);
              }
              if (abPrev.heavyChassisBlocked) {
                badges.push(`<span class="wbadge wbadge--cyan">${getActionIconSvg('SHIELD_ARM', 11)} Heavy Chassis</span>`);
              }
              if (abPrev.fallDamage > 0) {
                badges.push(`<span class="wbadge wbadge--warn">${getActionIconSvg('BOLT_FALL', 11)} Caduta -${abPrev.fallDamage}</span>`);
              }
              if (abPrev.plasmaDamage > 0) {
                badges.push(`<span class="wbadge wbadge--danger">${getActionIconSvg('PLASMA', 11)} Plasma -${abPrev.plasmaDamage}</span>`);
              }
              if (abPrev.reactivePlatingReflectDamage > 0) {
                badges.push(`<span class="wbadge wbadge--warn">${getActionIconSvg('PLASMA', 11)} Rifl -${abPrev.reactivePlatingReflectDamage}</span>`);
              }
              if (abPrev.casterPlasmaDamage > 0) {
                badges.push(`<span class="wbadge wbadge--danger">${getActionIconSvg('PLASMA', 11)} Atterr. Plasma -${abPrev.casterPlasmaDamage}</span>`);
              }
            }
          }
        }
      }
    }

    if (badges.length === 0) {
      if (tile.specialZone) {
        const spec = SPECIAL_ZONE_SPECS[tile.specialZone];
        const zIcon =
          tile.specialZone === 'ROLLER_BOOST'
            ? 'SPRINT'
            : tile.specialZone === 'WARP_CONDUIT'
              ? 'WARP'
              : tile.specialZone === 'JUMP_PAD'
                ? 'JUMP'
                : tile.specialZone === 'PLASMA_HAZARD'
                  ? 'PLASMA'
                  : 'ABILITY';
        badges.push(
          `<span class="wbadge wbadge--violet">${getActionIconSvg(zIcon, 11)} ${escapeHtml(spec.label)}</span>`,
        );
      } else if (tile.elevation > 0 && !tile.hasPillar) {
        badges.push(`<span class="wbadge wbadge--cyan">${getActionIconSvg('ELEVATION', 11)} h${tile.elevation}</span>`);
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

    const flagTag = document.createElement('span');
    flagTag.className = 'unit-chip__flag';
    flagTag.innerHTML = getActionIconSvg('FLAG_CARRIED', 13);
    flagTag.style.display = 'none';

    const top = document.createElement('div');
    top.className = 'unit-chip__top';

    const dot = document.createElement('span');
    dot.className = 'unit-chip__diamond dot--ready';

    const nameEl = document.createElement('span');
    nameEl.className = 'unit-chip__name';
    nameEl.textContent = unit.name.split(' ')[0] ?? unit.name;
    nameEl.style.display = 'none';

    const elevBadge = document.createElement('span');
    elevBadge.className = 'unit-chip__elev';
    elevBadge.style.display = 'none';
    const elevText = document.createElement('span');
    elevText.textContent = unit.elevation > 0 ? `h${unit.elevation}` : '';
    elevBadge.append(elevText);

    const hpText = document.createElement('span');
    hpText.className = 'unit-chip__hp-num';
    hpText.textContent = `${unit.stats.hp}`;
    hpText.style.display = 'none';

    top.append(dot, nameEl, elevBadge, hpText);

    const hpBar = document.createElement('div');
    hpBar.className = 'unit-chip__hp-ticks';

    el.append(flagTag, top, hpBar);

    const chip: UnitChipRefs = {
      el,
      hpBar,
      hpText,
      dot,
      elevBadge,
      elevText,
      flagTag,
      nameEl,
      lastHp: unit.stats.hp,
      lastMaxHp: unit.stats.maxHp,
      lastElev: unit.elevation,
      lastHasFlag: unit.hasFlag,
      lastExpanded: false,
      cachedWidth: 56,
      cachedHeight: 14,
      flashTimer: null,
      flashRafId: null,
    };
    this.updateChipCachedSize(chip, unit, false);
    this.updateHpTicks(chip, unit.stats.hp, unit.stats.maxHp);
    return chip;
  }

  private updateChipCachedSize(chip: UnitChipRefs, unit: UnitInstance, isExpanded: boolean): void {
    const tickW = Math.min(unit.stats.maxHp, 18) * 3.8 + 18;
    if (!isExpanded) {
      chip.cachedWidth = Math.max(46, Math.round(tickW));
      chip.cachedHeight = 14 + (unit.hasFlag ? 16 : 0);
      return;
    }
    const shortName = unit.name.split(' ')[0] ?? unit.name;
    const hpDigits = String(unit.stats.hp).length;
    const elevExtra = unit.elevation > 0 ? 22 : 0;
    const estimatedW = 34 + shortName.length * 6.5 + hpDigits * 7 + elevExtra;
    const expandedTickW = Math.min(unit.stats.maxHp, 18) * 5.2 + 12;
    chip.cachedWidth = Math.max(86, Math.round(Math.max(estimatedW, expandedTickW)));
    chip.cachedHeight = 28 + (unit.hasFlag ? 16 : 0);
  }

  public dispose(): void {
    this.resizeObserver?.disconnect();
    for (const chip of this.unitChips.values()) {
      if (chip.flashTimer !== null) window.clearTimeout(chip.flashTimer);
      if (chip.flashRafId !== null) window.cancelAnimationFrame(chip.flashRafId);
    }
    this.unitChips.clear();
    this.root.remove();
  }
}
