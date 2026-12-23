import * as THREE from 'three';
import type { ElevationLevel, GridCoord, TeamId, TileData } from '../types/game';
import {
  ARENA_COLORS,
  BOARD_HEIGHT,
  BOARD_WIDTH,
  ELEVATION_STEP_HEIGHT,
  LOS_UNIT_EYE_ELEVATION,
  PILLAR_WORLD_HEIGHT,
  TILE_SIZE,
} from './constants';
import { getTile, getTileSurfaceY, gridToWorld, worldToGrid } from './mapGenerator';
import type { PathStep } from './pathfinding';
import { coordKey, createSpecialZoneVisual, parseCoordKey } from './specialZones';

export type TileHighlightCategory =
  | 'MOVE'
  | 'MOVE_FALL'
  | 'ATTACK'
  | 'PASS'
  | 'DEPLOY'
  | 'JUMP'
  | 'WARP'
  | 'ORIGIN'
  | 'TARGET';

export interface ArenaViewOptions {
  /** Visibilità iniziale della griglia tattica (default: true). */
  initialGridVisible?: boolean;
  /** Abilita l'hotkey tastiera 'G' per attivare/disattivare la griglia (default: true). */
  bindGridHotkey?: boolean;
}

const HIGHLIGHT_STYLES: Record<
  TileHighlightCategory,
  { color: number; opacity: number; yLift: number }
> = {
  MOVE: { color: ARENA_COLORS.playerNeon, opacity: 0.34, yLift: 0.022 },
  MOVE_FALL: { color: ARENA_COLORS.amberWarn, opacity: 0.42, yLift: 0.024 },
  ATTACK: { color: ARENA_COLORS.aiNeon, opacity: 0.44, yLift: 0.026 },
  PASS: { color: 0xffd54f, opacity: 0.46, yLift: 0.027 },
  DEPLOY: { color: 0x4b93ff, opacity: 0.34, yLift: 0.021 },
  JUMP: { color: ARENA_COLORS.emeraldNeon, opacity: 0.44, yLift: 0.025 },
  WARP: { color: ARENA_COLORS.arcaneViolet, opacity: 0.44, yLift: 0.025 },
  ORIGIN: { color: 0xffffff, opacity: 0.48, yLift: 0.029 },
  TARGET: { color: ARENA_COLORS.amberWarn, opacity: 0.5, yLift: 0.031 },
};

/**
 * Renderer 3D modulare dell'arena BloodOrbit 16x10.
 * Costruisce il diorama sospeso cyber-arcano, i blocchi stratificati (h = 0..3),
 * i pilastri, i piedistalli bandiera, le 5 zone speciali animate, la griglia tattica
 * toggleabile (tasto G / API pubblica) e gli overlay cromatici indipendenti dalla griglia.
 */
export class ArenaView {
  public readonly root = new THREE.Group();
  public board: TileData[][];

  private readonly pickTargets: THREE.Object3D[] = [];
  private readonly tilesGroup = new THREE.Group();
  private readonly gridOverlayGroup = new THREE.Group();
  private readonly highlightsGroup = new THREE.Group();
  private readonly pathPreviewGroup = new THREE.Group();
  private readonly losPreviewGroup = new THREE.Group();
  private readonly hoverGroup = new THREE.Group();

  private readonly animatedUpdaters: Array<(elapsed: number) => void> = [];
  private readonly highlightEntries = new Map<TileHighlightCategory, Set<string>>();
  private readonly gridToggleListeners = new Set<(visible: boolean) => void>();

  private readonly hoverBorderMat: THREE.LineBasicMaterial;
  private readonly hoverFillMat: THREE.MeshBasicMaterial;
  private hoverCoord: GridCoord | null = null;
  private gridVisible: boolean;
  private readonly bindGridHotkey: boolean;
  private disposed = false;

  // Risorse condivise da liberare in dispose()
  private readonly sharedGeometries: THREE.BufferGeometry[] = [];
  private readonly sharedMaterials: THREE.Material[] = [];

  constructor(board: TileData[][], options: ArenaViewOptions = {}) {
    this.board = board;
    this.root.name = 'bloodorbit-arena';
    this.gridVisible = options.initialGridVisible ?? true;
    this.bindGridHotkey = options.bindGridHotkey ?? true;

    this.hoverFillMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -6,
    });
    this.hoverBorderMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
    });
    this.sharedMaterials.push(this.hoverFillMat, this.hoverBorderMat);

    this.tilesGroup.name = 'arena-tiles';
    this.buildDioramaChassis();
    this.buildTilesAndFeatures();
    this.buildTacticalGridOverlay();
    this.buildHoverIndicator();

    this.gridOverlayGroup.visible = this.gridVisible;
    this.root.add(this.tilesGroup);
    this.root.add(this.gridOverlayGroup);
    this.root.add(this.highlightsGroup);
    this.root.add(this.pathPreviewGroup);
    this.root.add(this.losPreviewGroup);
    this.root.add(this.hoverGroup);

    if (this.bindGridHotkey) {
      window.addEventListener('keydown', this.handleKeyDown);
    }
  }

  /**
   * Rigenera i blocchi 3D dell'arena e la griglia tattica dopo modifiche dinamiche
   * (es. Tectonic Holo-Block, scadenza barriere o reset tra round).
   */
  public refreshBoard(nextBoard?: TileData[][]): void {
    if (this.disposed) return;
    if (nextBoard) {
      this.board = nextBoard;
    }

    this.disposeGroupChildren(this.tilesGroup);
    this.disposeGroupChildren(this.gridOverlayGroup);
    this.pickTargets.length = 0;
    this.animatedUpdaters.length = 0;

    this.buildTilesAndFeatures();
    this.buildTacticalGridOverlay();
    this.rebuildHighlightMeshes();
    this.setHoveredCoord(this.hoverCoord);
  }

  public getRaycastTargets(): THREE.Object3D[] {
    return this.pickTargets;
  }

  /**
   * Risolve la coordinata griglia colpita da un raycast.
   * Legge prima `userData.coord` del blocco 3D colpito (accurato a qualsiasi elevazione),
   * con fallback su proiezione mondo -> griglia.
   */
  public resolveHitCoord(
    hitObject: THREE.Object3D | null | undefined,
    hitPoint?: THREE.Vector3,
  ): GridCoord | null {
    let cursor: THREE.Object3D | null | undefined = hitObject;
    while (cursor) {
      const coord = cursor.userData.coord as GridCoord | undefined;
      if (coord) {
        return { x: coord.x, z: coord.z };
      }
      cursor = cursor.parent;
    }
    return hitPoint ? worldToGrid(hitPoint) : null;
  }

  /** Imposta la visibilità della griglia tattica (metodo pubblico per HUD). */
  public setGridVisible(visible: boolean): void {
    if (this.gridVisible === visible) return;
    this.gridVisible = visible;
    this.gridOverlayGroup.visible = visible;
    for (const listener of this.gridToggleListeners) {
      listener(visible);
    }
  }

  public isGridVisible(): boolean {
    return this.gridVisible;
  }

  /** Alterna visibilità della griglia tattica e restituisce il nuovo stato. */
  public toggleGrid(): boolean {
    this.setGridVisible(!this.gridVisible);
    return this.gridVisible;
  }

  public onGridToggle(listener: (visible: boolean) => void): () => void {
    this.gridToggleListeners.add(listener);
    return () => {
      this.gridToggleListeners.delete(listener);
    };
  }

  public setHoveredCoord(coord: GridCoord | null): void {
    this.hoverCoord = coord ? { ...coord } : null;
    if (!coord) {
      this.hoverGroup.visible = false;
      return;
    }

    const tile = getTile(this.board, coord);
    if (!tile) {
      this.hoverGroup.visible = false;
      return;
    }

    const specialLift = tile.specialZone && !tile.hasPillar ? 0.036 : 0;
    const y = tile.hasPillar
      ? getTileSurfaceY(tile.elevation) + PILLAR_WORLD_HEIGHT + 0.028
      : getTileSurfaceY(tile.elevation) + 0.034 + specialLift;
    const pos = gridToWorld(coord, 0, y);
    this.hoverGroup.position.copy(pos);

    if (tile.hasPillar) {
      this.hoverFillMat.color.setHex(ARENA_COLORS.aiNeon);
      this.hoverBorderMat.color.setHex(ARENA_COLORS.aiNeon);
    } else if (tile.specialZone === 'PLASMA_HAZARD') {
      this.hoverFillMat.color.setHex(ARENA_COLORS.plasmaOrange);
      this.hoverBorderMat.color.setHex(ARENA_COLORS.amberWarn);
    } else {
      this.hoverFillMat.color.setHex(ARENA_COLORS.playerNeon);
      this.hoverBorderMat.color.setHex(0xffffff);
    }

    this.hoverGroup.visible = true;
  }

  public getHoveredCoord(): GridCoord | null {
    return this.hoverCoord ? { ...this.hoverCoord } : null;
  }

  /**
   * Evidenzia un insieme di caselle con una categoria semantica cromatica.
   * Rimane visibile anche quando la griglia tattica è nascosta.
   */
  public setHighlights(category: TileHighlightCategory, coords: GridCoord[]): void {
    const keySet = new Set<string>();
    for (const c of coords) {
      if (getTile(this.board, c)) {
        keySet.add(coordKey(c));
      }
    }
    if (keySet.size === 0) {
      this.highlightEntries.delete(category);
    } else {
      this.highlightEntries.set(category, keySet);
    }
    this.rebuildHighlightMeshes();
  }

  public clearHighlights(category?: TileHighlightCategory): void {
    if (category) {
      this.highlightEntries.delete(category);
    } else {
      this.highlightEntries.clear();
    }
    this.rebuildHighlightMeshes();
  }

  /** Mostra il percorso 3D A* calcolato sopra i dislivelli dell'arena. */
  public setPathPreview(origin: GridCoord | null, steps: PathStep[] | null): void {
    this.disposeGroupChildren(this.pathPreviewGroup);

    if (!origin || !steps || steps.length === 0) {
      this.pathPreviewGroup.visible = false;
      return;
    }

    const originTile = getTile(this.board, origin);
    if (!originTile) {
      this.pathPreviewGroup.visible = false;
      return;
    }

    this.pathPreviewGroup.visible = true;
    const points: THREE.Vector3[] = [
      gridToWorld(origin, originTile.elevation, 0.16),
    ];

    let prevElev = originTile.elevation;
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]!;
      const p = gridToWorld(step.coord, step.elevation, 0.16);

      if (step.moveKind === 'JUMP_PAD') {
        const prevPoint = points[points.length - 1]!;
        const mid = prevPoint.clone().lerp(p, 0.5);
        mid.y = Math.max(prevPoint.y, p.y) + 0.72;
        this.addPathSegment(prevPoint, mid, ARENA_COLORS.emeraldNeon);
        this.addPathSegment(mid, p, ARENA_COLORS.emeraldNeon);
      } else if (step.moveKind === 'WARP_CONDUIT') {
        const prevPoint = points[points.length - 1]!;
        const liftA = prevPoint.clone().add(new THREE.Vector3(0, 0.45, 0));
        const liftB = p.clone().add(new THREE.Vector3(0, 0.45, 0));
        this.addPathSegment(prevPoint, liftA, ARENA_COLORS.arcaneViolet);
        this.addPathSegment(liftA, liftB, ARENA_COLORS.arcaneViolet);
        this.addPathSegment(liftB, p, ARENA_COLORS.arcaneViolet);
      } else {
        const prevPoint = points[points.length - 1]!;
        const segmentColor = step.triggersFallRisk
          ? ARENA_COLORS.amberWarn
          : step.specialZoneTriggered === 'PLASMA_HAZARD'
            ? ARENA_COLORS.plasmaOrange
            : step.elevation > prevElev
              ? 0x70f8ff
              : ARENA_COLORS.playerNeon;
        this.addPathSegment(prevPoint, p, segmentColor);
      }

      // Marker nodo lungo il percorso
      const nodeColor = step.triggersFallRisk
        ? ARENA_COLORS.amberWarn
        : step.moveKind === 'WARP_CONDUIT'
          ? ARENA_COLORS.arcaneViolet
          : step.moveKind === 'JUMP_PAD'
            ? ARENA_COLORS.emeraldNeon
            : i === steps.length - 1
              ? 0xffffff
              : ARENA_COLORS.playerNeon;

      const nodeGeo = new THREE.SphereGeometry(
        i === steps.length - 1 ? 0.08 : 0.06,
        10,
        10,
      );
      const nodeMat = new THREE.MeshBasicMaterial({ color: nodeColor });
      const node = new THREE.Mesh(nodeGeo, nodeMat);
      node.position.copy(p);
      this.pathPreviewGroup.add(node);

      if (i === steps.length - 1) {
        const prevPoint = points[points.length - 1]!;
        const dir = p.clone().sub(prevPoint);
        if (dir.lengthSq() > 1e-5) {
          dir.normalize();
          const arrowGeo = new THREE.ConeGeometry(0.13, 0.28, 12);
          const arrowMat = new THREE.MeshBasicMaterial({ color: nodeColor });
          const arrow = new THREE.Mesh(arrowGeo, arrowMat);
          arrow.position.copy(p).addScaledVector(dir, 0.1);
          arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
          this.pathPreviewGroup.add(arrow);
        }
      }

      points.push(p);
      prevElev = step.elevation;
    }
  }

  /** Visualizza il raggio 3D di Linea di Vista tra due caselle. */
  public setLineOfSightPreview(
    from: GridCoord | null,
    to: GridCoord | null,
    clear: boolean,
  ): void {
    this.disposeGroupChildren(this.losPreviewGroup);

    if (!from || !to) {
      this.losPreviewGroup.visible = false;
      return;
    }

    const fromTile = getTile(this.board, from);
    const toTile = getTile(this.board, to);
    if (!fromTile || !toTile) {
      this.losPreviewGroup.visible = false;
      return;
    }

    const pFrom = gridToWorld(
      from,
      fromTile.elevation,
      LOS_UNIT_EYE_ELEVATION * ELEVATION_STEP_HEIGHT,
    );
    const pTo = gridToWorld(
      to,
      toTile.elevation,
      LOS_UNIT_EYE_ELEVATION * ELEVATION_STEP_HEIGHT,
    );

    const color = clear ? ARENA_COLORS.emeraldNeon : ARENA_COLORS.aiNeon;
    this.addLineToGroup(this.losPreviewGroup, pFrom, pTo, color, 0.92);

    const markerGeo = new THREE.SphereGeometry(0.08, 10, 10);
    const markerMat = new THREE.MeshBasicMaterial({ color });
    for (const point of [pFrom, pTo]) {
      const m = new THREE.Mesh(markerGeo.clone(), markerMat.clone());
      m.position.copy(point);
      this.losPreviewGroup.add(m);
    }
    markerGeo.dispose();
    markerMat.dispose();

    this.losPreviewGroup.visible = true;
  }

  /** Aggiorna animazioni procedurali di zone speciali e piedistalli. */
  public update(elapsedSeconds: number): void {
    for (const fn of this.animatedUpdaters) {
      fn(elapsedSeconds);
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.bindGridHotkey) {
      window.removeEventListener('keydown', this.handleKeyDown);
    }

    this.gridToggleListeners.clear();
    this.highlightEntries.clear();
    this.disposeGroupChildren(this.highlightsGroup);
    this.disposeGroupChildren(this.pathPreviewGroup);
    this.disposeGroupChildren(this.losPreviewGroup);

    for (const geo of this.sharedGeometries) {
      geo.dispose();
    }
    for (const mat of this.sharedMaterials) {
      mat.dispose();
    }

    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments || obj instanceof THREE.Line) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }

    if (event.key === 'g' || event.key === 'G') {
      this.toggleGrid();
    }
  };

  private buildDioramaChassis(): void {
    const chassisGroup = new THREE.Group();
    chassisGroup.name = 'diorama-chassis';

    // Piattaforma principale cyber-metallica
    const deckGeo = new THREE.BoxGeometry(BOARD_WIDTH + 0.72, 0.24, BOARD_HEIGHT + 0.72);
    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x0b1324,
      metalness: 0.74,
      roughness: 0.34,
    });
    const deckMesh = new THREE.Mesh(deckGeo, deckMat);
    deckMesh.position.y = -0.14;
    deckMesh.receiveShadow = true;
    chassisGroup.add(deckMesh);

    // Chiglia inferiore smussata del diorama sospeso
    const underHullGeo = new THREE.BoxGeometry(BOARD_WIDTH - 0.6, 0.42, BOARD_HEIGHT - 0.6);
    const underHullMat = new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.chassisDark,
      metalness: 0.8,
      roughness: 0.38,
    });
    const underHull = new THREE.Mesh(underHullGeo, underHullMat);
    underHull.position.y = -0.47;
    chassisGroup.add(underHull);

    // Fascia runica luminosa sotto-bordo lungo tutto il perimetro sospeso
    const coreBandGeo = new THREE.BoxGeometry(BOARD_WIDTH + 0.46, 0.055, BOARD_HEIGHT + 0.46);
    const coreBandMat = new THREE.MeshStandardMaterial({
      color: 0x163f6e,
      emissive: 0x1f6fb8,
      emissiveIntensity: 0.85,
      metalness: 0.5,
      roughness: 0.25,
    });
    const coreBand = new THREE.Mesh(coreBandGeo, coreBandMat);
    coreBand.position.y = -0.27;
    chassisGroup.add(coreBand);

    // Bordi laterali Ciano (PLAYER, x < 0) e Cremisi (AI, x > 0) lungo i fianchi lunghi e corti
    const halfW = BOARD_WIDTH / 2;
    const halfH = BOARD_HEIGHT / 2;

    const endRailGeo = new THREE.BoxGeometry(0.14, 0.16, BOARD_HEIGHT + 0.76);
    const cyanEndRail = new THREE.Mesh(
      endRailGeo,
      new THREE.MeshStandardMaterial({
        color: ARENA_COLORS.playerNeon,
        emissive: ARENA_COLORS.playerNeon,
        emissiveIntensity: 1.65,
      }),
    );
    cyanEndRail.position.set(-halfW - 0.36, -0.02, 0);
    chassisGroup.add(cyanEndRail);

    const crimsonEndRail = new THREE.Mesh(
      endRailGeo,
      new THREE.MeshStandardMaterial({
        color: ARENA_COLORS.aiNeon,
        emissive: ARENA_COLORS.aiNeon,
        emissiveIntensity: 1.65,
      }),
    );
    crimsonEndRail.position.set(halfW + 0.36, -0.02, 0);
    chassisGroup.add(crimsonEndRail);

    // Bordi laterali Nord/Sud divisi a metà tra PLAYER (Ciano) e AI (Cremisi)
    const halfSideRailGeo = new THREE.BoxGeometry(halfW + 0.28, 0.1, 0.12);
    const cyanSideMat = new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.playerNeon,
      emissive: ARENA_COLORS.playerNeon,
      emissiveIntensity: 1.15,
    });
    const crimsonSideMat = new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.aiNeon,
      emissive: ARENA_COLORS.aiNeon,
      emissiveIntensity: 1.15,
    });

    for (const zSide of [-halfH - 0.34, halfH + 0.34]) {
      const leftSide = new THREE.Mesh(halfSideRailGeo, cyanSideMat);
      leftSide.position.set(-halfW / 2 - 0.15, -0.03, zSide);
      chassisGroup.add(leftSide);

      const rightSide = new THREE.Mesh(halfSideRailGeo, crimsonSideMat);
      rightSide.position.set(halfW / 2 + 0.15, -0.03, zSide);
      chassisGroup.add(rightSide);
    }

    // Linea mediana centrale (metà campo) sottile luminosa
    const midLineGeo = new THREE.BoxGeometry(0.05, 0.012, BOARD_HEIGHT + 0.2);
    const midLineMat = new THREE.MeshStandardMaterial({
      color: 0xaad4ff,
      emissive: 0x4da6ff,
      emissiveIntensity: 0.75,
    });
    const midLine = new THREE.Mesh(midLineGeo, midLineMat);
    midLine.position.set(0, 0.004, 0);
    chassisGroup.add(midLine);

    // Stabilizzatori runici ai 4 angoli del diorama sospeso
    const finGeo = new THREE.BoxGeometry(0.45, 0.56, 0.45);
    const finMat = new THREE.MeshStandardMaterial({
      color: 0x111e38,
      metalness: 0.75,
      roughness: 0.3,
    });
    const finGlowGeo = new THREE.BoxGeometry(0.22, 0.08, 0.22);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const fin = new THREE.Mesh(finGeo, finMat);
        fin.position.set(sx * (halfW + 0.26), -0.34, sz * (halfH + 0.26));
        chassisGroup.add(fin);

        const glowMat = new THREE.MeshStandardMaterial({
          color: sx < 0 ? ARENA_COLORS.playerNeon : ARENA_COLORS.aiNeon,
          emissive: sx < 0 ? ARENA_COLORS.playerNeon : ARENA_COLORS.aiNeon,
          emissiveIntensity: 1.5,
        });
        const finGlow = new THREE.Mesh(finGlowGeo, glowMat);
        finGlow.position.set(sx * (halfW + 0.26), -0.64, sz * (halfH + 0.26));
        chassisGroup.add(finGlow);
      }
    }

    this.root.add(chassisGroup);
  }

  private buildTilesAndFeatures(): void {
    const tilesGroup = this.tilesGroup;

    // Geometrie riutilizzate per i blocchi stratificati stile Santorini cyber-arcano
    const basePlateGeo = new THREE.BoxGeometry(0.95, 0.04, 0.95);
    const tierBodyGeo = new THREE.BoxGeometry(0.94, ELEVATION_STEP_HEIGHT - 0.04, 0.94);
    const tierSeamGeo = new THREE.BoxGeometry(0.97, 0.032, 0.97);
    const capPlateGeo = new THREE.BoxGeometry(0.92, 0.044, 0.92);
    const runeInlayGeo = new THREE.RingGeometry(0.24, 0.285, 4).rotateX(-Math.PI / 2);

    this.sharedGeometries.push(
      basePlateGeo,
      tierBodyGeo,
      tierSeamGeo,
      capPlateGeo,
      runeInlayGeo,
    );

    const tierSideMat = new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.tierSideDark,
      metalness: 0.62,
      roughness: 0.42,
    });
    const tierSeamMat = new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.tierSeamGlow,
      emissive: 0x2665a8,
      emissiveIntensity: 0.72,
      metalness: 0.4,
      roughness: 0.25,
    });
    this.sharedMaterials.push(tierSideMat, tierSeamMat);

    const topMaterials: Record<ElevationLevel, THREE.MeshStandardMaterial> = {
      0: this.createTopMaterial(0),
      1: this.createTopMaterial(1),
      2: this.createTopMaterial(2),
      3: this.createTopMaterial(3),
    };
    const rimMaterials: Record<ElevationLevel, THREE.MeshStandardMaterial> = {
      0: this.createRimMaterial(0),
      1: this.createRimMaterial(1),
      2: this.createRimMaterial(2),
      3: this.createRimMaterial(3),
    };

    for (const row of this.board) {
      for (const tile of row) {
        const tileGroup = new THREE.Group();
        const worldPos = gridToWorld(tile.coord, 0, 0);
        tileGroup.position.set(worldPos.x, 0, worldPos.z);

        // 1. Piastra base o strati impilati h = 0..3
        if (tile.elevation === 0) {
          const plate = new THREE.Mesh(basePlateGeo, topMaterials[0]);
          plate.position.y = -0.02;
          plate.receiveShadow = true;
          plate.userData.coord = tile.coord;
          tileGroup.add(plate);
          this.pickTargets.push(plate);
        } else {
          for (let tier = 1; tier <= tile.elevation; tier++) {
            const tierBottom = (tier - 1) * ELEVATION_STEP_HEIGHT;

            const body = new THREE.Mesh(tierBodyGeo, tierSideMat);
            body.position.y = tierBottom + (ELEVATION_STEP_HEIGHT - 0.04) / 2;
            body.castShadow = true;
            body.receiveShadow = true;
            tileGroup.add(body);

            const seam = new THREE.Mesh(
              tierSeamGeo,
              tier === tile.elevation ? rimMaterials[tile.elevation] : tierSeamMat,
            );
            // Posizionato leggermente sotto la quota superiore del cap per evitare z-fighting coplanare
            seam.position.y = tierBottom + ELEVATION_STEP_HEIGHT - 0.03;
            seam.receiveShadow = true;
            tileGroup.add(seam);
          }

          const cap = new THREE.Mesh(capPlateGeo, topMaterials[tile.elevation]);
          cap.position.y = getTileSurfaceY(tile.elevation) - 0.022;
          cap.castShadow = true;
          cap.receiveShadow = true;
          cap.userData.coord = tile.coord;
          tileGroup.add(cap);
          this.pickTargets.push(cap);
        }

        const surfaceY = getTileSurfaceY(tile.elevation);

        // 2. Sottile intarsio runico su blocchi elevati senza zona speciale o pilastro
        if (
          tile.elevation >= 2 &&
          !tile.hasPillar &&
          !tile.specialZone &&
          !tile.flagBaseTeam
        ) {
          const runeMat = new THREE.MeshBasicMaterial({
            color: ARENA_COLORS.elevationRim[tile.elevation],
            transparent: true,
            opacity: 0.42,
            side: THREE.DoubleSide,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -1,
            polygonOffsetUnits: -1,
          });
          const rune = new THREE.Mesh(runeInlayGeo, runeMat);
          rune.position.y = surfaceY + 0.008;
          rune.rotation.y = Math.PI / 4;
          tileGroup.add(rune);
        }

        // 3. Strisce Goal Zone (Endzone x = 0 / x = 15)
        if (tile.goalTeam && !tile.flagBaseTeam) {
          this.attachGoalZoneAccent(tileGroup, tile.goalTeam, surfaceY);
        }

        // 4. Piedistallo Base Bandiera
        if (tile.flagBaseTeam) {
          this.attachFlagPedestal(tileGroup, tile.flagBaseTeam, surfaceY);
        }

        // 5. Pilastro invalicabile (blocca movimento e LoS)
        if (tile.hasPillar) {
          const pillarHitMesh = this.attachPillar(tileGroup, tile, surfaceY);
          this.pickTargets.push(pillarHitMesh);
        }

        // 6. Zone Speciali procedurali animate
        if (tile.specialZone && !tile.hasPillar) {
          const visual = createSpecialZoneVisual(tile.specialZone);
          visual.group.position.y = surfaceY;
          tileGroup.add(visual.group);
          this.animatedUpdaters.push(visual.update);
        }

        tilesGroup.add(tileGroup);
      }
    }
  }

  private createTopMaterial(elevation: ElevationLevel): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.elevationTop[elevation],
      metalness: 0.42 + elevation * 0.06,
      roughness: 0.56 - elevation * 0.06,
    });
    this.sharedMaterials.push(mat);
    return mat;
  }

  private createRimMaterial(elevation: ElevationLevel): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.elevationRim[elevation],
      emissive: ARENA_COLORS.elevationRim[elevation],
      emissiveIntensity: 0.65 + elevation * 0.18,
      metalness: 0.45,
      roughness: 0.25,
    });
    this.sharedMaterials.push(mat);
    return mat;
  }

  private attachGoalZoneAccent(
    tileGroup: THREE.Group,
    team: TeamId,
    surfaceY: number,
  ): void {
    const color = team === 'PLAYER' ? ARENA_COLORS.playerNeon : ARENA_COLORS.aiNeon;
    const stripGeo = new THREE.PlaneGeometry(0.84, 0.84).rotateX(-Math.PI / 2);
    const stripMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const fill = new THREE.Mesh(stripGeo, stripMat);
    fill.position.y = surfaceY + 0.008;
    tileGroup.add(fill);

    const barGeo = new THREE.BoxGeometry(0.08, 0.018, 0.88);
    const barMat = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 1.45,
    });
    const bar = new THREE.Mesh(barGeo, barMat);
    bar.position.set(team === 'PLAYER' ? -0.4 : 0.4, surfaceY + 0.014, 0);
    tileGroup.add(bar);
  }

  private attachFlagPedestal(
    tileGroup: THREE.Group,
    team: TeamId,
    surfaceY: number,
  ): void {
    const color = team === 'PLAYER' ? ARENA_COLORS.playerNeon : ARENA_COLORS.aiNeon;

    const plinth = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36, 0.44, 0.12, 8),
      new THREE.MeshStandardMaterial({
        color: 0x16223c,
        metalness: 0.78,
        roughness: 0.24,
      }),
    );
    plinth.position.y = surfaceY + 0.06;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    tileGroup.add(plinth);

    const beaconRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.31, 0.03, 10, 24),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 1.9,
      }),
    );
    beaconRing.rotation.x = Math.PI / 2;
    beaconRing.position.y = surfaceY + 0.13;
    tileGroup.add(beaconRing);

    // Sottile asta + ologramma bandiera al piedistallo
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.032, 0.85, 8),
      new THREE.MeshStandardMaterial({
        color: 0xd0e3ff,
        metalness: 0.85,
        roughness: 0.2,
      }),
    );
    pole.position.y = surfaceY + 0.54;
    pole.castShadow = true;
    tileGroup.add(pole);

    const crestMat = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 2.1,
      roughness: 0.15,
    });
    const flagCrest = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), crestMat);
    flagCrest.position.y = surfaceY + 0.92;
    flagCrest.scale.set(0.85, 1.35, 0.85);
    tileGroup.add(flagCrest);

    this.animatedUpdaters.push((elapsed) => {
      flagCrest.rotation.y = elapsed * 1.4;
      flagCrest.position.y = surfaceY + 0.92 + Math.sin(elapsed * 2.4) * 0.04;
    });
  }

  private attachPillar(
    tileGroup: THREE.Group,
    tile: TileData,
    surfaceY: number,
  ): THREE.Mesh {
    const pillarGroup = new THREE.Group();
    pillarGroup.position.y = surfaceY;

    const plinth = new THREE.Mesh(
      new THREE.BoxGeometry(0.84, 0.14, 0.84),
      new THREE.MeshStandardMaterial({
        color: 0x18233b,
        metalness: 0.72,
        roughness: 0.32,
      }),
    );
    plinth.position.y = 0.07;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    pillarGroup.add(plinth);

    const shaftHeight = PILLAR_WORLD_HEIGHT - 0.22;
    const shaft = new THREE.Mesh(
      new THREE.BoxGeometry(0.64, shaftHeight, 0.64),
      new THREE.MeshStandardMaterial({
        color: ARENA_COLORS.pillarBody,
        metalness: 0.75,
        roughness: 0.3,
      }),
    );
    shaft.position.y = 0.14 + shaftHeight / 2;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    shaft.userData.coord = tile.coord;
    pillarGroup.add(shaft);

    // Intarsi runici verticali sui 4 spigoli del monolite
    const slitMat = new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.pillarRune,
      emissive: ARENA_COLORS.pillarRune,
      emissiveIntensity: 1.35,
    });
    const slitGeo = new THREE.BoxGeometry(0.05, shaftHeight - 0.2, 0.05);
    for (const sx of [-0.31, 0.31]) {
      for (const sz of [-0.31, 0.31]) {
        const slit = new THREE.Mesh(slitGeo, slitMat);
        slit.position.set(sx, 0.14 + shaftHeight / 2, sz);
        pillarGroup.add(slit);
      }
    }

    const cap = new THREE.Mesh(
      new THREE.BoxGeometry(0.76, 0.12, 0.76),
      new THREE.MeshStandardMaterial({
        color: 0x1d2b4a,
        emissive: 0x10284e,
        emissiveIntensity: 0.6,
        metalness: 0.7,
        roughness: 0.28,
      }),
    );
    cap.position.y = PILLAR_WORLD_HEIGHT - 0.04;
    cap.castShadow = true;
    cap.userData.coord = tile.coord;
    pillarGroup.add(cap);

    tileGroup.add(pillarGroup);
    return shaft;
  }

  private buildTacticalGridOverlay(): void {
    this.gridOverlayGroup.name = 'tactical-grid-overlay';
    const positions: number[] = [];
    const half = 0.492;

    for (const row of this.board) {
      for (const tile of row) {
        const center = gridToWorld(tile.coord, tile.elevation, 0.014);
        const y = center.y;
        const x0 = center.x - half;
        const x1 = center.x + half;
        const z0 = center.z - half;
        const z1 = center.z + half;

        positions.push(
          x0, y, z0, x1, y, z0,
          x1, y, z0, x1, y, z1,
          x1, y, z1, x0, y, z1,
          x0, y, z1, x0, y, z0,
        );
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const mat = new THREE.LineBasicMaterial({
      color: ARENA_COLORS.gridLine,
      transparent: true,
      opacity: 0.68,
    });

    this.gridOverlayGroup.add(new THREE.LineSegments(geo, mat));
  }

  private buildHoverIndicator(): void {
    this.hoverGroup.name = 'tile-hover-indicator';
    this.hoverGroup.visible = false;

    const fill = new THREE.Mesh(
      new THREE.PlaneGeometry(0.9 * TILE_SIZE, 0.9 * TILE_SIZE).rotateX(-Math.PI / 2),
      this.hoverFillMat,
    );
    fill.renderOrder = 4;
    this.hoverGroup.add(fill);

    const h = 0.47;
    const borderGeo = new THREE.BufferGeometry();
    borderGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          -h, 0.004, -h, h, 0.004, -h,
          h, 0.004, -h, h, 0.004, h,
          h, 0.004, h, -h, 0.004, h,
          -h, 0.004, h, -h, 0.004, -h,
        ],
        3,
      ),
    );
    const border = new THREE.LineSegments(borderGeo, this.hoverBorderMat);
    this.hoverGroup.add(border);
  }

  private rebuildHighlightMeshes(): void {
    this.disposeGroupChildren(this.highlightsGroup);

    const order: TileHighlightCategory[] = [
      'DEPLOY',
      'MOVE',
      'JUMP',
      'WARP',
      'MOVE_FALL',
      'PASS',
      'ATTACK',
      'TARGET',
      'ORIGIN',
    ];

    const planeGeo = new THREE.PlaneGeometry(0.88, 0.88).rotateX(-Math.PI / 2);

    for (let catIdx = 0; catIdx < order.length; catIdx++) {
      const category = order[catIdx]!;
      const coordsSet = this.highlightEntries.get(category);
      if (!coordsSet || coordsSet.size === 0) continue;

      const style = HIGHLIGHT_STYLES[category];
      const fillMat = new THREE.MeshBasicMaterial({
        color: style.color,
        transparent: true,
        opacity: style.opacity,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2 - catIdx,
        polygonOffsetUnits: -2 - catIdx,
      });
      const borderMat = new THREE.LineBasicMaterial({
        color: style.color,
        transparent: true,
        opacity: Math.min(1, style.opacity + 0.5),
      });

      const h = 0.44;
      const borderGeo = new THREE.BufferGeometry();
      borderGeo.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(
          [
            -h, 0.003, -h, h, 0.003, -h,
            h, 0.003, -h, h, 0.003, h,
            h, 0.003, h, -h, 0.003, h,
            -h, 0.003, h, -h, 0.003, -h,
          ],
          3,
        ),
      );

      for (const key of coordsSet) {
        const coord = parseCoordKey(key);
        const tile = getTile(this.board, coord);
        if (!tile) continue;

        const specialLift = tile.specialZone && !tile.hasPillar ? 0.036 : 0;
        const worldPos = gridToWorld(tile.coord, tile.elevation, style.yLift + specialLift);
        const fill = new THREE.Mesh(planeGeo.clone(), fillMat.clone());
        fill.position.copy(worldPos);
        fill.renderOrder = 2;
        this.highlightsGroup.add(fill);

        const border = new THREE.LineSegments(borderGeo.clone(), borderMat.clone());
        border.position.copy(worldPos);
        border.renderOrder = 3;
        this.highlightsGroup.add(border);
      }

      fillMat.dispose();
      borderMat.dispose();
      borderGeo.dispose();
    }

    planeGeo.dispose();
  }

  private addPathSegment(start: THREE.Vector3, end: THREE.Vector3, color: number): void {
    this.addLineToGroup(this.pathPreviewGroup, start, end, color, 0.95);
  }

  private addLineToGroup(
    group: THREE.Group,
    start: THREE.Vector3,
    end: THREE.Vector3,
    color: number,
    opacity: number,
  ): void {
    const geo = new THREE.BufferGeometry().setFromPoints([start, end]);
    const mat = new THREE.LineBasicMaterial({
      color,
      transparent: opacity < 1,
      opacity,
    });
    group.add(new THREE.Line(geo, mat));
  }

  private disposeGroupChildren(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children[0]!;
      group.remove(child);
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material.dispose();
          }
        }
      });
    }
  }
}
