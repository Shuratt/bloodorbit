import * as THREE from 'three';
import './style.css';
import {
  ArenaView,
  SPECIAL_ZONE_SPECS,
  createArenaBoard,
  findPath,
  findWarpTwin,
  getDeployableTiles,
  getElevationAdvantage,
  getFlagBaseTile,
  getJumpPadTargets,
  getReachableTiles,
  getTile,
  gridToWorld,
  hasLineOfSight,
  isHighGround,
} from './board';
import type { ReachableTileInfo } from './board';
import { RaycasterManager, SceneManager } from './core';
import {
  ROSTER_POOL,
  createFlagMesh,
  createUnitFromTemplate,
  createUnitMesh,
} from './entities';
import type { FlagVisualHandle, UnitVisualHandle } from './entities';
import {
  calculateDodgeChance,
  getTackleZoneTiles,
  getUnitAt,
  previewBlock,
} from './rules';
import type { GridCoord, TileData, UnitInstance } from './types/game';

type ExplorerMode = 'MOVE' | 'LOS' | 'ZONES' | 'UNITS';

function formatTileTags(tile: TileData): string {
  const tags: string[] = [`h=${tile.elevation}`];
  if (tile.hasPillar) tags.push('PILASTRO');
  if (tile.flagBaseTeam) tags.push(`BANDIERA ${tile.flagBaseTeam}`);
  else if (tile.goalTeam) tags.push(`GOAL ${tile.goalTeam}`);
  if (tile.deploymentTeam) tags.push(`DEPLOY ${tile.deploymentTeam}`);
  if (tile.specialZone) tags.push(SPECIAL_ZONE_SPECS[tile.specialZone].shortTag);
  return tags.join(' · ');
}

function bootstrap(): () => void {
  const app = document.getElementById('app');
  if (!app) {
    throw new Error('Elemento #app non trovato nel DOM');
  }

  const board = createArenaBoard();
  const arenaView = new ArenaView(board, { initialGridVisible: true });

  const sceneManager = new SceneManager({
    container: app,
    defaultTarget: new THREE.Vector3(0, 0.35, 0),
    defaultCameraPosition: new THREE.Vector3(0, 15.2, 16.4),
  });
  sceneManager.scene.add(arenaView.root);

  const raycaster = new RaycasterManager({
    camera: sceneManager.camera,
    domElement: sceneManager.renderer.domElement,
  });
  raycaster.setTargets(arenaView.getRaycastTargets());

  // Stato interattivo di esplorazione Fase 2 & 3
  let mode: ExplorerMode = 'UNITS';
  let movBudget = 5;
  let originCoord: GridCoord = { x: 2, z: 4 };
  let hoveredCoord: GridCoord | null = null;
  let reachableMap: Map<string, ReachableTileInfo> = new Map();

  // Showcase Fase 3: 6 Classi Cyber-Fantasy + 2 Bandiere Energetiche
  const showcaseGroup = new THREE.Group();
  sceneManager.scene.add(showcaseGroup);

  const playerFlagBase = getFlagBaseTile(board, 'PLAYER');
  const aiFlagBase = getFlagBaseTile(board, 'AI');
  const flagVisuals: FlagVisualHandle[] = [
    createFlagMesh('PLAYER'),
    createFlagMesh('AI'),
  ];
  if (playerFlagBase) {
    flagVisuals[0]?.setWorldPosition(
      gridToWorld(playerFlagBase.coord, playerFlagBase.elevation, 0),
    );
  }
  if (aiFlagBase) {
    flagVisuals[1]?.setWorldPosition(
      gridToWorld(aiFlagBase.coord, aiFlagBase.elevation, 0),
    );
  }
  for (const fv of flagVisuals) {
    showcaseGroup.add(fv.root);
  }

  const showcaseSpecs: Array<{
    templateIndex: number;
    team: 'PLAYER' | 'AI';
    coord: GridCoord;
    hasFlag?: boolean;
    knockedDown?: boolean;
  }> = [
    { templateIndex: 6, team: 'PLAYER', coord: { x: 5, z: 4 } }, // Cyber-Orc Enforcer
    { templateIndex: 3, team: 'PLAYER', coord: { x: 7, z: 2 }, hasFlag: true }, // Neon-Elf Striker (Portatore)
    { templateIndex: 4, team: 'PLAYER', coord: { x: 3, z: 2 } }, // Technomancer Weaver
    { templateIndex: 5, team: 'AI', coord: { x: 11, z: 4 } }, // Chrome-Dwarf Warden
    { templateIndex: 8, team: 'AI', coord: { x: 8, z: 3 } }, // Valkyrie Jet-Blitzer
    { templateIndex: 0, team: 'AI', coord: { x: 10, z: 6 }, knockedDown: true }, // Synth-Goblin QB (Knockdown)
  ];

  const showcaseUnits: UnitInstance[] = [];
  const unitVisuals = new Map<string, UnitVisualHandle>();

  showcaseSpecs.forEach((spec, idx) => {
    const template = ROSTER_POOL[spec.templateIndex];
    if (!template) return;
    const tile = getTile(board, spec.coord);
    const unit = createUnitFromTemplate(template, {
      id: `showcase-${idx}`,
      team: spec.team,
      position: spec.coord,
      elevation: tile?.elevation ?? 0,
    });
    unit.hasFlag = Boolean(spec.hasFlag);
    unit.isKnockedDown = Boolean(spec.knockedDown);
    showcaseUnits.push(unit);

    const visual = createUnitMesh(unit.classId, unit.team, {
      coord: unit.position,
      elevation: unit.elevation,
      hasFlag: unit.hasFlag,
      isKnockedDown: unit.isKnockedDown,
    });
    unitVisuals.set(unit.id, visual);
    showcaseGroup.add(visual.root);
  });

  if (showcaseSpecs.some((s) => s.hasFlag)) {
    flagVisuals[1]?.setStatus('CARRIED');
  }
  let selectedShowcaseUnitId: string | null = showcaseUnits[1]?.id ?? null;

  // HUD di test interattivo Fase 2 & 3
  const hud = document.createElement('div');
  hud.className = 'core-hud';
  hud.innerHTML = `
    <div class="core-hud__header">
      <div class="core-hud__title"><span class="core-hud__dot"></span> BloodOrbit — Arena 3D</div>
      <button type="button" class="hud-btn hud-btn--active" id="btn-grid-toggle">Griglia [G]: ON</button>
    </div>
    <div class="core-hud__controls">
      <button type="button" class="hud-btn" data-mode="MOVE">[1] A* 3D</button>
      <button type="button" class="hud-btn" data-mode="LOS">[2] LoS / Quota</button>
      <button type="button" class="hud-btn" data-mode="ZONES">[3] Zone & Deploy</button>
      <button type="button" class="hud-btn hud-btn--active" data-mode="UNITS">[4] Classi & Regole</button>
    </div>
    <div class="core-hud__subrow" id="mov-controls">
      <span>Budget MOV:</span>
      <button type="button" class="hud-btn" data-mov="4">4</button>
      <button type="button" class="hud-btn hud-btn--active" data-mov="5">5</button>
      <button type="button" class="hud-btn" data-mov="6">6</button>
      <button type="button" class="hud-btn" data-mov="7">7</button>
    </div>
    <div class="core-hud__section">
      <div class="core-hud__row">Origine: <strong id="hud-origin">(2, 4)</strong></div>
      <div class="core-hud__row">Cursore: <strong id="hud-hover">—</strong></div>
      <div class="core-hud__row" id="hud-tactical">Clicca una casella per cambiare origine.</div>
      <div class="core-hud__row" id="hud-zone-info"></div>
    </div>
    <div class="core-hud__hint">Click: Origine/Target · [G]: Griglia · [C]: Reset Camera · Drag: Orbita/Pan</div>
  `;
  app.appendChild(hud);

  const gridButton = hud.querySelector<HTMLButtonElement>('#btn-grid-toggle');
  const movControls = hud.querySelector<HTMLElement>('#mov-controls');
  const originEl = hud.querySelector<HTMLElement>('#hud-origin');
  const hoverEl = hud.querySelector<HTMLElement>('#hud-hover');
  const tacticalEl = hud.querySelector<HTMLElement>('#hud-tactical');
  const zoneInfoEl = hud.querySelector<HTMLElement>('#hud-zone-info');
  const modeButtons = Array.from(hud.querySelectorAll<HTMLButtonElement>('[data-mode]'));
  const movButtons = Array.from(hud.querySelectorAll<HTMLButtonElement>('[data-mov]'));

  const syncGridButton = (visible: boolean): void => {
    if (!gridButton) return;
    gridButton.textContent = `Griglia [G]: ${visible ? 'ON' : 'OFF'}`;
    gridButton.classList.toggle('hud-btn--active', visible);
    gridButton.classList.toggle('hud-btn--grid-off', !visible);
  };

  const refreshModeHighlights = (): void => {
    arenaView.clearHighlights();
    arenaView.setPathPreview(null, null);
    arenaView.setLineOfSightPreview(null, null, true);

    const originTile = getTile(board, originCoord);
    if (originEl && originTile) {
      originEl.textContent = `(${originCoord.x}, ${originCoord.z}) · h=${originTile.elevation}`;
    }

    if (movControls) {
      movControls.style.display = mode === 'MOVE' ? 'flex' : 'none';
    }

    if (mode === 'MOVE') {
      arenaView.setHighlights('ORIGIN', [originCoord]);
      reachableMap = getReachableTiles(board, originCoord, movBudget);

      const normalCoords: GridCoord[] = [];
      const fallCoords: GridCoord[] = [];
      const jumpCoords: GridCoord[] = [];
      const warpCoords: GridCoord[] = [];

      for (const info of reachableMap.values()) {
        if (info.hasFallRisk) {
          fallCoords.push(info.coord);
        } else if (info.viaJumpPad) {
          jumpCoords.push(info.coord);
        } else if (info.viaWarpConduit) {
          warpCoords.push(info.coord);
        } else {
          normalCoords.push(info.coord);
        }
      }

      arenaView.setHighlights('MOVE', normalCoords);
      arenaView.setHighlights('JUMP', jumpCoords);
      arenaView.setHighlights('WARP', warpCoords);
      arenaView.setHighlights('MOVE_FALL', fallCoords);
    } else if (mode === 'LOS') {
      arenaView.setHighlights('ORIGIN', [originCoord]);
      const clearTargets: GridCoord[] = [];
      for (const row of board) {
        for (const tile of row) {
          if (tile.hasPillar) continue;
          if (tile.coord.x === originCoord.x && tile.coord.z === originCoord.z) continue;
          if (hasLineOfSight(board, originCoord, tile.coord)) {
            clearTargets.push(tile.coord);
          }
        }
      }
      arenaView.setHighlights('PASS', clearTargets);
    } else if (mode === 'ZONES') {
      const playerDeploy = getDeployableTiles(board, 'PLAYER').map((t) => t.coord);
      const aiDeploy = getDeployableTiles(board, 'AI').map((t) => t.coord);
      arenaView.setHighlights('DEPLOY', playerDeploy);
      arenaView.setHighlights('ATTACK', aiDeploy);
    } else {
      const selected = showcaseUnits.find((u) => u.id === selectedShowcaseUnitId) ?? null;
      for (const [id, visual] of unitVisuals.entries()) {
        visual.setSelected(id === selectedShowcaseUnitId);
      }

      if (selected) {
        arenaView.setHighlights('ORIGIN', [selected.position]);
        const enemyTeam = selected.team === 'PLAYER' ? 'AI' : 'PLAYER';
        const enemyTZ = getTackleZoneTiles(board, showcaseUnits, enemyTeam);
        arenaView.setHighlights('ATTACK', enemyTZ);

        const moveTargets = getReachableTiles(board, selected.position, selected.stats.mov);
        arenaView.setHighlights(
          'MOVE',
          Array.from(moveTargets.values()).map((info) => info.coord),
        );
      }
    }

    showcaseGroup.visible = mode === 'UNITS';
    updateHoverFeedback();
  };

  const updateHoverFeedback = (): void => {
    if (!hoveredCoord) {
      if (hoverEl) hoverEl.textContent = '—';
      if (tacticalEl) {
        tacticalEl.textContent =
          mode === 'MOVE'
            ? `Raggiungibili con ${movBudget} MOV: ${reachableMap.size} caselle.`
            : mode === 'LOS'
              ? 'Passa il cursore su una casella per verificare LoS e High Ground.'
              : mode === 'ZONES'
                ? 'Blu: Deploy PLAYER · Rosso: Deploy AI · Passa su una zona speciale.'
                : 'Showcase 6 Classi 3D + 2 Bandiere: clicca un atleta o passa sulle Tackle Zones.';
      }
      if (zoneInfoEl) zoneInfoEl.innerHTML = '';
      arenaView.setPathPreview(null, null);
      arenaView.setLineOfSightPreview(null, null, true);
      if (mode === 'ZONES') {
        arenaView.clearHighlights('JUMP');
        arenaView.clearHighlights('WARP');
      }
      return;
    }

    const hoveredTile = getTile(board, hoveredCoord);
    const originTile = getTile(board, originCoord);
    if (!hoveredTile || !originTile) return;

    if (hoverEl) {
      hoverEl.textContent = `(${hoveredCoord.x}, ${hoveredCoord.z}) · ${formatTileTags(hoveredTile)}`;
    }

    if (zoneInfoEl) {
      if (hoveredTile.specialZone) {
        const spec = SPECIAL_ZONE_SPECS[hoveredTile.specialZone];
        zoneInfoEl.innerHTML = `<span class="core-hud__badge badge--special">${spec.label}</span> ${spec.description}`;
      } else if (hoveredTile.hasPillar) {
        zoneInfoEl.innerHTML = `<span class="core-hud__badge badge--danger">Pilastro</span> Ostacolo invalicabile: blocca movimento e Linea di Vista.`;
      } else {
        zoneInfoEl.innerHTML = '';
      }
    }

    if (mode === 'MOVE') {
      const pathResult = findPath(board, originCoord, hoveredCoord, movBudget);
      if (!pathResult || pathResult.path.length === 0) {
        arenaView.setPathPreview(null, null);
        if (tacticalEl) {
          tacticalEl.innerHTML =
            hoveredCoord.x === originCoord.x && hoveredCoord.z === originCoord.z
              ? 'Casella di partenza attiva.'
              : `<span class="core-hud__badge badge--danger">Non raggiungibile</span> Fuori budget (${movBudget} MOV) o salita ≥ +2.`;
        }
        return;
      }

      arenaView.setPathPreview(originCoord, pathResult.path);
      if (tacticalEl) {
        const parts: string[] = [
          `Costo: <strong>${pathResult.totalCost}/${pathResult.effectiveBudget} MOV</strong>`,
        ];
        if (pathResult.usedRollerBoost) {
          parts.push(`<span class="core-hud__badge badge--ok">+2 MOV Boost</span>`);
        }
        if (pathResult.viaJumpPad) {
          parts.push(`<span class="core-hud__badge badge--ok">Jump Pad</span>`);
        }
        if (pathResult.viaWarpConduit) {
          parts.push(`<span class="core-hud__badge badge--special">Warp</span>`);
        }
        if (pathResult.hasFallRisk) {
          parts.push(
            `<span class="core-hud__badge badge--warn">Caduta: -${pathResult.totalImpactDamage} HP + Test Stabilità</span>`,
          );
        }
        if (pathResult.totalPlasmaDamage > 0) {
          parts.push(
            `<span class="core-hud__badge badge--danger">Plasma: -${pathResult.totalPlasmaDamage} HP</span>`,
          );
        }
        tacticalEl.innerHTML = parts.join(' ');
      }
    } else if (mode === 'LOS') {
      const clear = hasLineOfSight(board, originCoord, hoveredCoord);
      arenaView.setLineOfSightPreview(originCoord, hoveredCoord, clear);

      const delta = getElevationAdvantage(originTile, hoveredTile);
      const originHG = isHighGround(originTile, hoveredTile);
      const targetHG = isHighGround(hoveredTile, originTile);

      if (tacticalEl) {
        const losBadge = clear
          ? `<span class="core-hud__badge badge--ok">LoS Libera</span>`
          : `<span class="core-hud__badge badge--danger">LoS Bloccata</span>`;
        const hgLabel = originHG
          ? `<span class="core-hud__badge badge--ok">Origine High Ground (+${delta})</span>`
          : targetHG
            ? `<span class="core-hud__badge badge--warn">Bersaglio High Ground (+${Math.abs(delta)})</span>`
            : `<span class="core-hud__badge badge--special">Pari Quota</span>`;
        tacticalEl.innerHTML = `${losBadge} ${hgLabel}`;
      }
    } else if (mode === 'ZONES') {
      arenaView.clearHighlights('JUMP');
      arenaView.clearHighlights('WARP');
      if (hoveredTile.specialZone === 'JUMP_PAD') {
        const targets = getJumpPadTargets(board, hoveredCoord);
        arenaView.setHighlights('JUMP', targets);
        if (tacticalEl) {
          tacticalEl.textContent = `Jump Pad attivo: ${targets.length} atterraggi validi entro 3 caselle (max +2 dislivello).`;
        }
      } else if (hoveredTile.specialZone === 'WARP_CONDUIT') {
        const twin = findWarpTwin(board, hoveredCoord);
        if (twin) {
          arenaView.setHighlights('WARP', [twin.coord]);
          if (tacticalEl) {
            tacticalEl.textContent = `Portale gemello collegato: (${twin.coord.x}, ${twin.coord.z}) · h=${twin.elevation}.`;
          }
        }
      } else if (tacticalEl) {
        tacticalEl.textContent = `Schieramento: ${
          hoveredTile.deploymentTeam ?? 'Zona Neutrale Contesa'
        }`;
      }
    } else {
      const hoveredUnit = getUnitAt(showcaseUnits, hoveredCoord);
      const selected = showcaseUnits.find((u) => u.id === selectedShowcaseUnitId) ?? null;

      if (hoveredUnit && tacticalEl) {
        const blockPrev =
          selected && hoveredUnit.team !== selected.team
            ? previewBlock(showcaseUnits, selected, hoveredUnit)
            : null;
        tacticalEl.innerHTML =
          `<strong>${hoveredUnit.name}</strong> (${hoveredUnit.role}) · ` +
          `HP ${hoveredUnit.stats.hp}/${hoveredUnit.stats.maxHp} · MOV ${hoveredUnit.stats.mov} · FOR ${hoveredUnit.stats.for} · AGI ${hoveredUnit.stats.agi} · ARM ${hoveredUnit.stats.arm}` +
          (hoveredUnit.isKnockedDown ? ' <span class="core-hud__badge badge--warn">ATTERRATO</span>' : '') +
          (hoveredUnit.hasFlag ? ' <span class="core-hud__badge badge--ok">PORTATORE</span>' : '') +
          (blockPrev?.valid
            ? ` · <span class="core-hud__badge badge--danger">Placcaggio: ${blockPrev.expectedDamage} Dmg / KD ${blockPrev.knockdownChancePercent}%</span>`
            : '');
      } else if (selected && tacticalEl) {
        const dodge = calculateDodgeChance(
          board,
          showcaseUnits,
          selected,
          selected.position,
          hoveredCoord,
        );
        tacticalEl.innerHTML = dodge.required
          ? `${selected.name} → Dodge in uscita: <span class="core-hud__badge badge--warn">${dodge.chancePercent}%</span> (${dodge.breakdown.join(', ')})`
          : `${selected.name}: movimento libero senza Tackle Zones su (${selected.position.x}, ${selected.position.z}).`;
      }
    }
  };

  const setMode = (nextMode: ExplorerMode): void => {
    mode = nextMode;
    for (const btn of modeButtons) {
      btn.classList.toggle('hud-btn--active', btn.dataset.mode === nextMode);
    }
    refreshModeHighlights();
  };

  // Eventi HUD
  gridButton?.addEventListener('click', () => {
    arenaView.toggleGrid();
  });

  for (const btn of modeButtons) {
    btn.addEventListener('click', () => {
      const targetMode = btn.dataset.mode as ExplorerMode | undefined;
      if (targetMode) setMode(targetMode);
    });
  }

  for (const btn of movButtons) {
    btn.addEventListener('click', () => {
      const nextMov = Number(btn.dataset.mov);
      if (!Number.isFinite(nextMov)) return;
      movBudget = nextMov;
      for (const b of movButtons) {
        b.classList.toggle('hud-btn--active', Number(b.dataset.mov) === movBudget);
      }
      refreshModeHighlights();
    });
  }

  const handleModeHotkeys = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '1') setMode('MOVE');
    if (event.key === '2') setMode('LOS');
    if (event.key === '3') setMode('ZONES');
    if (event.key === '4') setMode('UNITS');
  };
  window.addEventListener('keydown', handleModeHotkeys);

  const unsubGridToggle = arenaView.onGridToggle(syncGridButton);

  const unsubHover = raycaster.onHover((hit) => {
    if (!hit) {
      hoveredCoord = null;
      arenaView.setHoveredCoord(null);
      updateHoverFeedback();
      return;
    }

    const coord = arenaView.resolveHitCoord(hit.object, hit.point);
    hoveredCoord = coord;
    arenaView.setHoveredCoord(coord);
    updateHoverFeedback();
  });

  const unsubClick = raycaster.onClick((hit) => {
    const coord = arenaView.resolveHitCoord(hit.object, hit.point);
    if (!coord) return;
    const tile = getTile(board, coord);
    if (!tile || tile.hasPillar) return;

    if (mode === 'UNITS') {
      const clickedUnit = getUnitAt(showcaseUnits, coord);
      if (clickedUnit) {
        selectedShowcaseUnitId = clickedUnit.id;
        refreshModeHighlights();
        return;
      }

      const selected = showcaseUnits.find((u) => u.id === selectedShowcaseUnitId);
      const visual = selected ? unitVisuals.get(selected.id) : undefined;
      if (selected && visual && !selected.isKnockedDown) {
        const path = findPath(board, selected.position, coord, selected.stats.mov);
        if (path && path.path.length > 0) {
          const prevOrigin = { ...selected.position };
          const prevElev = selected.elevation;
          selected.position = { ...coord };
          selected.elevation = tile.elevation;
          visual.playMovePath(prevOrigin, prevElev, path.path, () => {
            refreshModeHighlights();
          });
        }
      }
      return;
    }

    originCoord = coord;
    refreshModeHighlights();
  });

  const unsubUpdate = sceneManager.onUpdate((dt, elapsed) => {
    arenaView.update(elapsed);
    for (const fv of flagVisuals) {
      fv.update(elapsed);
    }
    for (const uv of unitVisuals.values()) {
      uv.update(dt, elapsed);
    }
  });

  syncGridButton(arenaView.isGridVisible());
  refreshModeHighlights();
  sceneManager.start();

  return () => {
    window.removeEventListener('keydown', handleModeHotkeys);
    unsubGridToggle();
    unsubHover();
    unsubClick();
    unsubUpdate();
    for (const fv of flagVisuals) {
      fv.dispose();
    }
    for (const uv of unitVisuals.values()) {
      uv.dispose();
    }
    raycaster.dispose();
    arenaView.dispose();
    sceneManager.dispose();
    hud.remove();
  };
}

const cleanup = bootstrap();

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    cleanup();
  });
}
