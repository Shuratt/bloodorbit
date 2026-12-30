import * as THREE from 'three';
import type { ElevationLevel, GridCoord, TeamId, TileData } from '../types/game';
import { getProceduralTextures } from '../entities/ProceduralTextures';
import {
  ARENA_COLORS,
  BOARD_HEIGHT,
  BOARD_WIDTH,
  ELEVATION_STEP_HEIGHT,
  PILLAR_WORLD_HEIGHT,
} from './constants';
import { getTileSurfaceY } from './mapGenerator';
import { worldToGrid, gridToWorld } from './worldCoords';
import type { PathStep } from './pathfinding';
import { createSpecialZoneVisual } from './specialZones';
import { StadiumFrame } from './StadiumFrame';
import {
  ArenaOverlays,
  type DisplacementPreviewEntry,
  type TectonicPreviewData,
  type TileHighlightCategory,
} from './ArenaOverlays';

export type { TileHighlightCategory };

export interface ArenaViewOptions {
  /** Visibilità iniziale della griglia tattica (default: true). */
  initialGridVisible?: boolean;
  /** Abilita l'hotkey tastiera 'G' per attivare/disattivare la griglia (default: true). */
  bindGridHotkey?: boolean;
}

/**
 * Orchestratore 3D snello dell'arena BloodOrbit 16x10.
 * - Delega la cornice architettonica orbitale a `StadiumFrame`.
 * - Delega highlight, pathPreview, LoS e hover indicator a `ArenaOverlays`.
 * - Converte le geometrie statiche ripetute dei tile (h=0..3, tierBody, tierSeam,
 *   capPlate, runeInlay) in `THREE.InstancedMesh` con mapping `instanceId -> GridCoord`.
 */
export class ArenaView {
  public readonly root = new THREE.Group();
  public board: TileData[][];

  private readonly stadiumFrame: StadiumFrame;
  private readonly overlays: ArenaOverlays;
  private readonly pickTargets: THREE.Object3D[] = [];
  private readonly tilesGroup = new THREE.Group();
  private readonly gridOverlayGroup = new THREE.Group();

  private readonly animatedUpdaters: Array<(elapsed: number) => void> = [];
  private readonly gridToggleListeners = new Set<(visible: boolean) => void>();
  private readonly instancedTileMeshes: THREE.InstancedMesh[] = [];

  private gridVisible: boolean;
  private readonly bindGridHotkey: boolean;
  private disposed = false;

  // Risorse condivise da liberare una sola volta in dispose() (mai in refreshBoard())
  private readonly sharedGeometries = new Set<THREE.BufferGeometry>();
  private readonly sharedMaterials = new Set<THREE.Material>();

  private readonly basePlateGeo: THREE.BufferGeometry;
  private readonly tierBodyGeo: THREE.BufferGeometry;
  private readonly tierSeamGeo: THREE.BufferGeometry;
  private readonly capPlateGeo: THREE.BufferGeometry;
  private readonly runeInlayGeo: THREE.BufferGeometry;
  private readonly goalStripGeo: THREE.BufferGeometry;
  private readonly goalBarGeo: THREE.BufferGeometry;
  private readonly pillarPlinthLowGeo: THREE.BufferGeometry;
  private readonly pillarPlinthTopGeo: THREE.BufferGeometry;
  private readonly pillarShaftGeo: THREE.BufferGeometry;
  private readonly pillarRibGeo: THREE.BufferGeometry;
  private readonly pillarSlitGeo: THREE.BufferGeometry;
  private readonly pillarCapCollarGeo: THREE.BufferGeometry;
  private readonly pillarCapGeo: THREE.BufferGeometry;
  private readonly pedestalPlinthGeo: THREE.BufferGeometry;
  private readonly pedestalRingGeo: THREE.BufferGeometry;
  private readonly pedestalPoleGeo: THREE.BufferGeometry;
  private readonly pedestalCrestGeo: THREE.BufferGeometry;

  private readonly tierSideMat: THREE.MeshPhysicalMaterial;
  private readonly tierSeamMat: THREE.MeshStandardMaterial;
  private readonly runeInlayMat: THREE.MeshBasicMaterial;
  private readonly topMaterials: Record<ElevationLevel, THREE.MeshPhysicalMaterial>;
  private readonly rimMaterials: Record<ElevationLevel, THREE.MeshStandardMaterial>;
  private readonly pillarStoneMat: THREE.MeshPhysicalMaterial;
  private readonly pillarTrimMat: THREE.MeshPhysicalMaterial;
  private readonly pillarSlitMat: THREE.MeshStandardMaterial;
  private readonly goalStripMats: Record<TeamId, THREE.MeshBasicMaterial>;
  private readonly goalBarMats: Record<TeamId, THREE.MeshStandardMaterial>;
  private readonly pedestalPlinthMat: THREE.MeshStandardMaterial;
  private readonly pedestalPoleMat: THREE.MeshStandardMaterial;
  private readonly pedestalGlowMats: Record<TeamId, THREE.MeshStandardMaterial>;

  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpColor = new THREE.Color();

  constructor(board: TileData[][], options: ArenaViewOptions = {}) {
    this.board = board;
    this.root.name = 'bloodorbit-arena';
    this.gridVisible = options.initialGridVisible ?? true;
    this.bindGridHotkey = options.bindGridHotkey ?? true;

    const tex = getProceduralTextures();

    // Geometrie condivise per tutti i refresh della board
    const chamferCapShape = new THREE.Shape();
    const s = 0.44;
    const ch = 0.06;
    chamferCapShape.moveTo(-s + ch, -s);
    chamferCapShape.lineTo(s - ch, -s);
    chamferCapShape.lineTo(s, -s + ch);
    chamferCapShape.lineTo(s, s - ch);
    chamferCapShape.lineTo(s - ch, s);
    chamferCapShape.lineTo(-s + ch, s);
    chamferCapShape.lineTo(-s, s - ch);
    chamferCapShape.lineTo(-s, -s + ch);
    chamferCapShape.closePath();

    this.basePlateGeo = this.trackGeo(new THREE.BoxGeometry(0.95, 0.04, 0.95));
    this.tierBodyGeo = this.trackGeo(
      new THREE.BoxGeometry(0.93, ELEVATION_STEP_HEIGHT - 0.048, 0.93),
    );
    this.tierSeamGeo = this.trackGeo(new THREE.BoxGeometry(0.968, 0.032, 0.968));
    const capGeo = new THREE.ExtrudeGeometry(chamferCapShape, {
      depth: 0.036,
      bevelEnabled: true,
      bevelSegments: 2,
      bevelSize: 0.016,
      bevelThickness: 0.01,
    });
    capGeo.rotateX(Math.PI / 2);
    capGeo.translate(0, 0.018, 0);
    capGeo.computeVertexNormals();
    this.capPlateGeo = this.trackGeo(capGeo);

    this.runeInlayGeo = this.trackGeo(
      new THREE.RingGeometry(0.24, 0.295, 4).rotateX(-Math.PI / 2),
    );
    this.goalStripGeo = this.trackGeo(
      new THREE.PlaneGeometry(0.84, 0.84).rotateX(-Math.PI / 2),
    );
    this.goalBarGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.018, 0.88));

    const shaftHeight = PILLAR_WORLD_HEIGHT - 0.34;
    this.pillarPlinthLowGeo = this.trackGeo(
      new THREE.CylinderGeometry(0.46, 0.51, 0.09, 8).rotateY(Math.PI / 8),
    );
    this.pillarPlinthTopGeo = this.trackGeo(
      new THREE.CylinderGeometry(0.39, 0.45, 0.08, 8).rotateY(Math.PI / 8),
    );
    this.pillarShaftGeo = this.trackGeo(
      new THREE.CylinderGeometry(0.32, 0.38, shaftHeight, 8).rotateY(Math.PI / 8),
    );
    this.pillarRibGeo = this.trackGeo(new THREE.BoxGeometry(0.09, shaftHeight - 0.06, 0.09));
    this.pillarSlitGeo = this.trackGeo(new THREE.BoxGeometry(0.048, shaftHeight - 0.22, 0.048));
    this.pillarCapCollarGeo = this.trackGeo(
      new THREE.TorusGeometry(0.355, 0.025, 8, 8).rotateX(Math.PI / 2),
    );
    this.pillarCapGeo = this.trackGeo(
      new THREE.CylinderGeometry(0.45, 0.35, 0.15, 8).rotateY(Math.PI / 8),
    );

    this.pedestalPlinthGeo = this.trackGeo(new THREE.CylinderGeometry(0.36, 0.44, 0.12, 8));
    this.pedestalRingGeo = this.trackGeo(
      new THREE.TorusGeometry(0.31, 0.03, 10, 24).rotateX(Math.PI / 2),
    );
    this.pedestalPoleGeo = this.trackGeo(new THREE.CylinderGeometry(0.025, 0.032, 0.85, 8));
    this.pedestalCrestGeo = this.trackGeo(new THREE.OctahedronGeometry(0.16, 0));

    // Materiali condivisi
    this.tierSideMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: ARENA_COLORS.tierSideDark,
        metalness: 0.72,
        roughness: 0.58,
        bumpMap: tex.armorBump,
        bumpScale: 0.016,
        roughnessMap: tex.armorRoughness,
        clearcoat: 0.16,
      }),
    );
    this.tierSeamMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: ARENA_COLORS.tierSeamGlow,
        emissive: 0x3b8fff,
        emissiveMap: tex.arcaneEmissive,
        emissiveIntensity: 1.55,
        metalness: 0.35,
        roughness: 0.22,
      }),
    );
    this.runeInlayMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.62,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );

    this.topMaterials = {
      0: this.createTopMaterial(0),
      1: this.createTopMaterial(1),
      2: this.createTopMaterial(2),
      3: this.createTopMaterial(3),
    };
    this.rimMaterials = {
      0: this.createRimMaterial(0),
      1: this.createRimMaterial(1),
      2: this.createRimMaterial(2),
      3: this.createRimMaterial(3),
    };

    this.pillarStoneMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: ARENA_COLORS.pillarBody,
        metalness: 0.78,
        roughness: 0.52,
        bumpMap: tex.armorBump,
        bumpScale: 0.018,
        roughnessMap: tex.armorRoughness,
        clearcoat: 0.28,
      }),
    );
    this.pillarTrimMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x1e2c4a,
        metalness: 0.85,
        roughness: 0.44,
        bumpMap: tex.brushedBump,
        bumpScale: 0.01,
        roughnessMap: tex.brushedRoughness,
      }),
    );
    this.pillarSlitMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: ARENA_COLORS.pillarRune,
        emissive: ARENA_COLORS.pillarRune,
        emissiveMap: tex.arcaneEmissive,
        emissiveIntensity: 2.25,
      }),
    );

    this.goalStripMats = {
      PLAYER: this.trackMat(
        new THREE.MeshBasicMaterial({
          color: ARENA_COLORS.playerNeon,
          transparent: true,
          opacity: 0.14,
          side: THREE.DoubleSide,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        }),
      ),
      AI: this.trackMat(
        new THREE.MeshBasicMaterial({
          color: ARENA_COLORS.aiNeon,
          transparent: true,
          opacity: 0.14,
          side: THREE.DoubleSide,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        }),
      ),
    };
    this.goalBarMats = {
      PLAYER: this.trackMat(
        new THREE.MeshStandardMaterial({
          color: ARENA_COLORS.playerNeon,
          emissive: ARENA_COLORS.playerNeon,
          emissiveIntensity: 1.45,
        }),
      ),
      AI: this.trackMat(
        new THREE.MeshStandardMaterial({
          color: ARENA_COLORS.aiNeon,
          emissive: ARENA_COLORS.aiNeon,
          emissiveIntensity: 1.45,
        }),
      ),
    };

    this.pedestalPlinthMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x16223c,
        metalness: 0.78,
        roughness: 0.24,
      }),
    );
    this.pedestalPoleMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd0e3ff,
        metalness: 0.85,
        roughness: 0.2,
      }),
    );
    this.pedestalGlowMats = {
      PLAYER: this.trackMat(
        new THREE.MeshStandardMaterial({
          color: ARENA_COLORS.playerNeon,
          emissive: ARENA_COLORS.playerNeon,
          emissiveIntensity: 2.0,
          roughness: 0.18,
        }),
      ),
      AI: this.trackMat(
        new THREE.MeshStandardMaterial({
          color: ARENA_COLORS.aiNeon,
          emissive: ARENA_COLORS.aiNeon,
          emissiveIntensity: 2.0,
          roughness: 0.18,
        }),
      ),
    };

    this.tilesGroup.name = 'arena-tiles';
    this.stadiumFrame = new StadiumFrame();
    this.overlays = new ArenaOverlays();

    this.buildDioramaChassis();
    this.buildTilesAndFeatures();
    this.buildTacticalGridOverlay();

    this.gridOverlayGroup.visible = this.gridVisible;
    this.root.add(this.stadiumFrame.root);
    this.root.add(this.tilesGroup);
    this.root.add(this.gridOverlayGroup);
    this.root.add(this.overlays.highlightsGroup);
    this.root.add(this.overlays.pathPreviewGroup);
    this.root.add(this.overlays.losPreviewGroup);
    this.root.add(this.overlays.displacementPreviewGroup);
    this.root.add(this.overlays.tectonicPreviewGroup);
    this.root.add(this.overlays.hoverGroup);

    if (this.bindGridHotkey) {
      window.addEventListener('keydown', this.handleKeyDown);
    }
  }

  /**
   * Rigenera i blocchi 3D dell'arena e la griglia tattica dopo modifiche dinamiche
   * (es. Tectonic Holo-Block, scadenza barriere o reset tra round) senza liberare
   * geometrie/materiali condivisi.
   */
  public refreshBoard(nextBoard?: TileData[][]): void {
    if (this.disposed) return;
    if (nextBoard) {
      this.board = nextBoard;
    }

    for (const im of this.instancedTileMeshes) {
      im.dispose();
    }
    this.instancedTileMeshes.length = 0;

    this.disposeGroupChildren(this.tilesGroup);
    this.disposeGroupChildren(this.gridOverlayGroup);
    this.pickTargets.length = 0;
    this.animatedUpdaters.length = 0;

    this.buildTilesAndFeatures();
    this.buildTacticalGridOverlay();
    this.overlays.rebuildAllHighlights(this.board);
    this.overlays.setHoveredCoord(this.board, this.overlays.getHoveredCoord());
  }

  public getRaycastTargets(): THREE.Object3D[] {
    return this.pickTargets;
  }

  /**
   * Risolve la coordinata griglia colpita da un raycast.
   * Gestisce sia `InstancedMesh` (`userData.instanceCoords[instanceId]`),
   * sia mesh singole (`userData.coord`), con fallback su proiezione mondo -> griglia.
   */
  public resolveHitCoord(
    hitObject: THREE.Object3D | null | undefined,
    hitPoint?: THREE.Vector3,
    instanceId?: number,
  ): GridCoord | null {
    if (hitObject && instanceId !== undefined) {
      const instanceCoords = hitObject.userData.instanceCoords as GridCoord[] | undefined;
      const mapped = instanceCoords?.[instanceId];
      if (mapped) {
        return { x: mapped.x, z: mapped.z };
      }
    }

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
    this.overlays.setHoveredCoord(this.board, coord);
  }

  public getHoveredCoord(): GridCoord | null {
    return this.overlays.getHoveredCoord();
  }

  public setHighlights(category: TileHighlightCategory, coords: GridCoord[]): void {
    this.overlays.setHighlights(this.board, category, coords);
  }

  public clearHighlights(category?: TileHighlightCategory): void {
    this.overlays.clearHighlights(category);
  }

  public setPathPreview(origin: GridCoord | null, steps: PathStep[] | null): void {
    this.overlays.setPathPreview(this.board, origin, steps);
  }

  public setLineOfSightPreview(
    from: GridCoord | null,
    to: GridCoord | null,
    clear: boolean,
  ): void {
    this.overlays.setLineOfSightPreview(this.board, from, to, clear);
  }

  public setDisplacementPreviews(entries: DisplacementPreviewEntry[] | null): void {
    this.overlays.setDisplacementPreviews(this.board, entries);
  }

  public setTectonicPreview(preview: TectonicPreviewData | null): void {
    this.overlays.setTectonicPreview(this.board, preview);
  }

  public update(elapsedSeconds: number): void {
    this.stadiumFrame.update(elapsedSeconds);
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
    this.animatedUpdaters.length = 0;
    this.pickTargets.length = 0;

    for (const im of this.instancedTileMeshes) {
      im.dispose();
    }
    this.instancedTileMeshes.length = 0;

    this.disposeGroupChildren(this.tilesGroup);
    this.disposeGroupChildren(this.gridOverlayGroup);
    this.stadiumFrame.dispose();
    this.overlays.dispose();

    const chassis = this.root.getObjectByName('diorama-chassis');
    if (chassis) {
      chassis.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          if (!this.sharedGeometries.has(obj.geometry)) obj.geometry.dispose();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (!this.sharedMaterials.has(m)) m.dispose();
          }
        }
      });
    }

    for (const geo of this.sharedGeometries) {
      geo.dispose();
    }
    for (const mat of this.sharedMaterials) {
      mat.dispose();
    }
    this.sharedGeometries.clear();
    this.sharedMaterials.clear();
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.sharedGeometries.add(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.sharedMaterials.add(mat);
    return mat;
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
    const tex = getProceduralTextures();

    const deckGeo = new THREE.BoxGeometry(BOARD_WIDTH + 0.78, 0.26, BOARD_HEIGHT + 0.78);
    const deckMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b1324,
      metalness: 0.8,
      roughness: 0.56,
      bumpMap: tex.armorBump,
      bumpScale: 0.014,
      roughnessMap: tex.armorRoughness,
      clearcoat: 0.25,
    });
    const deckMesh = new THREE.Mesh(deckGeo, deckMat);
    deckMesh.position.y = -0.15;
    deckMesh.receiveShadow = true;
    chassisGroup.add(deckMesh);

    const underHullGeo = new THREE.BoxGeometry(BOARD_WIDTH - 0.5, 0.46, BOARD_HEIGHT - 0.5);
    const underHullMat = new THREE.MeshPhysicalMaterial({
      color: ARENA_COLORS.chassisDark,
      metalness: 0.84,
      roughness: 0.54,
      bumpMap: tex.brushedBump,
      bumpScale: 0.01,
      roughnessMap: tex.brushedRoughness,
    });
    const underHull = new THREE.Mesh(underHullGeo, underHullMat);
    underHull.position.y = -0.5;
    chassisGroup.add(underHull);

    const coreBandGeo = new THREE.BoxGeometry(BOARD_WIDTH + 0.52, 0.06, BOARD_HEIGHT + 0.52);
    const coreBandMat = new THREE.MeshStandardMaterial({
      color: 0x164a85,
      emissive: 0x2a88e0,
      emissiveMap: tex.arcaneEmissive,
      emissiveIntensity: 1.65,
      metalness: 0.4,
      roughness: 0.25,
    });
    const coreBand = new THREE.Mesh(coreBandGeo, coreBandMat);
    coreBand.position.y = -0.29;
    chassisGroup.add(coreBand);

    const halfW = BOARD_WIDTH / 2;
    const halfH = BOARD_HEIGHT / 2;

    const endRailGeo = this.trackGeo(
      new THREE.BoxGeometry(0.15, 0.16, BOARD_HEIGHT + 0.82),
    );
    const cyanEndRail = new THREE.Mesh(
      endRailGeo,
      new THREE.MeshStandardMaterial({
        color: ARENA_COLORS.playerNeon,
        emissive: ARENA_COLORS.playerNeon,
        emissiveIntensity: 2.25,
      }),
    );
    cyanEndRail.position.set(-halfW - 0.39, -0.02, 0);
    chassisGroup.add(cyanEndRail);

    const crimsonEndRail = new THREE.Mesh(
      endRailGeo,
      new THREE.MeshStandardMaterial({
        color: ARENA_COLORS.aiNeon,
        emissive: ARENA_COLORS.aiNeon,
        emissiveIntensity: 2.25,
      }),
    );
    crimsonEndRail.position.set(halfW + 0.39, -0.02, 0);
    chassisGroup.add(crimsonEndRail);

    const halfSideRailGeo = this.trackGeo(new THREE.BoxGeometry(halfW + 0.32, 0.1, 0.12));
    const cyanSideMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: ARENA_COLORS.playerNeon,
        emissive: ARENA_COLORS.playerNeon,
        emissiveIntensity: 1.9,
      }),
    );
    const crimsonSideMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: ARENA_COLORS.aiNeon,
        emissive: ARENA_COLORS.aiNeon,
        emissiveIntensity: 1.9,
      }),
    );

    for (const zSide of [-halfH - 0.37, halfH + 0.37]) {
      const leftSide = new THREE.Mesh(halfSideRailGeo, cyanSideMat);
      leftSide.position.set(-halfW / 2 - 0.16, -0.03, zSide);
      chassisGroup.add(leftSide);

      const rightSide = new THREE.Mesh(halfSideRailGeo, crimsonSideMat);
      rightSide.position.set(halfW / 2 + 0.16, -0.03, zSide);
      chassisGroup.add(rightSide);
    }

    const midLineGeo = new THREE.BoxGeometry(0.055, 0.012, BOARD_HEIGHT + 0.2);
    const midLineMat = new THREE.MeshStandardMaterial({
      color: 0xaad4ff,
      emissive: 0x4da6ff,
      emissiveIntensity: 1.75,
    });
    const midLine = new THREE.Mesh(midLineGeo, midLineMat);
    midLine.position.set(0, 0.004, 0);
    chassisGroup.add(midLine);

    const finGeo = this.trackGeo(new THREE.BoxGeometry(0.54, 0.68, 0.54));
    const finMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x111e38,
        metalness: 0.82,
        roughness: 0.5,
        bumpMap: tex.armorBump,
        bumpScale: 0.014,
        roughnessMap: tex.armorRoughness,
      }),
    );
    const finGlowGeo = this.trackGeo(new THREE.BoxGeometry(0.24, 0.08, 0.24));
    const finCyanGlowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: ARENA_COLORS.playerNeon,
        emissive: ARENA_COLORS.playerNeon,
        emissiveIntensity: 2.3,
      }),
    );
    const finCrimsonGlowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: ARENA_COLORS.aiNeon,
        emissive: ARENA_COLORS.aiNeon,
        emissiveIntensity: 2.3,
      }),
    );
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const fin = new THREE.Mesh(finGeo, finMat);
        fin.position.set(sx * (halfW + 0.32), -0.38, sz * (halfH + 0.32));
        chassisGroup.add(fin);

        const finGlow = new THREE.Mesh(
          finGlowGeo,
          sx < 0 ? finCyanGlowMat : finCrimsonGlowMat,
        );
        finGlow.position.set(sx * (halfW + 0.32), -0.74, sz * (halfH + 0.32));
        chassisGroup.add(finGlow);
      }
    }

    this.root.add(chassisGroup);
  }

  private buildTilesAndFeatures(): void {
    const baseEntries: Array<{ coord: GridCoord; matrix: THREE.Matrix4 }> = [];
    const tierBodyMatrices: THREE.Matrix4[] = [];
    const innerSeamMatrices: THREE.Matrix4[] = [];
    const rimSeamMatrices: Record<1 | 2 | 3, THREE.Matrix4[]> = { 1: [], 2: [], 3: [] };
    const capEntries: Record<1 | 2 | 3, Array<{ coord: GridCoord; matrix: THREE.Matrix4 }>> = {
      1: [],
      2: [],
      3: [],
    };
    const runeEntries: Array<{ color: number; matrix: THREE.Matrix4 }> = [];
    const rotYQuarter = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      Math.PI / 4,
    );
    const unitScale = new THREE.Vector3(1, 1, 1);

    for (const row of this.board) {
      for (const tile of row) {
        const worldPos = gridToWorld(tile.coord, 0, 0);
        const surfaceY = getTileSurfaceY(tile.elevation);

        if (tile.elevation === 0) {
          this.tmpMatrix.makeTranslation(worldPos.x, -0.02, worldPos.z);
          baseEntries.push({ coord: tile.coord, matrix: this.tmpMatrix.clone() });
        } else {
          for (let tier = 1; tier <= tile.elevation; tier++) {
            const tierBottom = (tier - 1) * ELEVATION_STEP_HEIGHT;

            this.tmpMatrix.makeTranslation(
              worldPos.x,
              tierBottom + (ELEVATION_STEP_HEIGHT - 0.048) / 2,
              worldPos.z,
            );
            tierBodyMatrices.push(this.tmpMatrix.clone());

            this.tmpMatrix.makeTranslation(
              worldPos.x,
              tierBottom + ELEVATION_STEP_HEIGHT - 0.036,
              worldPos.z,
            );
            if (tier === tile.elevation) {
              rimSeamMatrices[tile.elevation].push(this.tmpMatrix.clone());
            } else {
              innerSeamMatrices.push(this.tmpMatrix.clone());
            }
          }

          this.tmpMatrix.makeTranslation(worldPos.x, surfaceY - 0.028, worldPos.z);
          capEntries[tile.elevation].push({
            coord: tile.coord,
            matrix: this.tmpMatrix.clone(),
          });
        }

        if (
          tile.elevation >= 2 &&
          !tile.hasPillar &&
          !tile.specialZone &&
          !tile.flagBaseTeam
        ) {
          const mat = new THREE.Matrix4().compose(
            new THREE.Vector3(worldPos.x, surfaceY + 0.008, worldPos.z),
            rotYQuarter,
            unitScale,
          );
          runeEntries.push({
            color: ARENA_COLORS.elevationRim[tile.elevation],
            matrix: mat,
          });
        }

        // Feature singole (Goal Zone, Piedistalli, Pilastri, Zone Speciali)
        if (
          (tile.goalTeam && !tile.flagBaseTeam) ||
          tile.flagBaseTeam ||
          tile.hasPillar ||
          tile.specialZone
        ) {
          const tileGroup = new THREE.Group();
          tileGroup.position.set(worldPos.x, 0, worldPos.z);

          if (tile.goalTeam && !tile.flagBaseTeam) {
            this.attachGoalZoneAccent(tileGroup, tile.goalTeam, surfaceY);
          }

          if (tile.flagBaseTeam) {
            this.attachFlagPedestal(tileGroup, tile.flagBaseTeam, surfaceY);
          }

          if (tile.hasPillar) {
            const { shaft, cap } = this.attachPillar(tileGroup, tile, surfaceY);
            this.pickTargets.push(shaft, cap);
          }

          if (tile.specialZone && !tile.hasPillar) {
            const visual = createSpecialZoneVisual(tile.specialZone);
            visual.group.position.y = surfaceY;
            tileGroup.add(visual.group);
            this.animatedUpdaters.push(visual.update);
          }

          this.tilesGroup.add(tileGroup);
        }
      }
    }

    // Istanziazione batch di tutti i bucket tile
    if (baseEntries.length > 0) {
      const baseMesh = new THREE.InstancedMesh(
        this.basePlateGeo,
        this.topMaterials[0],
        baseEntries.length,
      );
      baseMesh.receiveShadow = true;
      baseMesh.userData.instanceCoords = baseEntries.map((e) => e.coord);
      for (let i = 0; i < baseEntries.length; i++) {
        baseMesh.setMatrixAt(i, baseEntries[i]!.matrix);
      }
      baseMesh.instanceMatrix.needsUpdate = true;
      baseMesh.computeBoundingSphere();
      this.tilesGroup.add(baseMesh);
      this.instancedTileMeshes.push(baseMesh);
      this.pickTargets.push(baseMesh);
    }

    if (tierBodyMatrices.length > 0) {
      const bodyMesh = new THREE.InstancedMesh(
        this.tierBodyGeo,
        this.tierSideMat,
        tierBodyMatrices.length,
      );
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      for (let i = 0; i < tierBodyMatrices.length; i++) {
        bodyMesh.setMatrixAt(i, tierBodyMatrices[i]!);
      }
      bodyMesh.instanceMatrix.needsUpdate = true;
      bodyMesh.computeBoundingSphere();
      this.tilesGroup.add(bodyMesh);
      this.instancedTileMeshes.push(bodyMesh);
    }

    if (innerSeamMatrices.length > 0) {
      const seamMesh = new THREE.InstancedMesh(
        this.tierSeamGeo,
        this.tierSeamMat,
        innerSeamMatrices.length,
      );
      seamMesh.receiveShadow = true;
      for (let i = 0; i < innerSeamMatrices.length; i++) {
        seamMesh.setMatrixAt(i, innerSeamMatrices[i]!);
      }
      seamMesh.instanceMatrix.needsUpdate = true;
      seamMesh.computeBoundingSphere();
      this.tilesGroup.add(seamMesh);
      this.instancedTileMeshes.push(seamMesh);
    }

    for (const elev of [1, 2, 3] as const) {
      const rims = rimSeamMatrices[elev];
      if (rims.length > 0) {
        const rimMesh = new THREE.InstancedMesh(
          this.tierSeamGeo,
          this.rimMaterials[elev],
          rims.length,
        );
        rimMesh.receiveShadow = true;
        for (let i = 0; i < rims.length; i++) {
          rimMesh.setMatrixAt(i, rims[i]!);
        }
        rimMesh.instanceMatrix.needsUpdate = true;
        rimMesh.computeBoundingSphere();
        this.tilesGroup.add(rimMesh);
        this.instancedTileMeshes.push(rimMesh);
      }

      const caps = capEntries[elev];
      if (caps.length > 0) {
        const capMesh = new THREE.InstancedMesh(
          this.capPlateGeo,
          this.topMaterials[elev],
          caps.length,
        );
        capMesh.castShadow = true;
        capMesh.receiveShadow = true;
        capMesh.userData.instanceCoords = caps.map((c) => c.coord);
        for (let i = 0; i < caps.length; i++) {
          capMesh.setMatrixAt(i, caps[i]!.matrix);
        }
        capMesh.instanceMatrix.needsUpdate = true;
        capMesh.computeBoundingSphere();
        this.tilesGroup.add(capMesh);
        this.instancedTileMeshes.push(capMesh);
        this.pickTargets.push(capMesh);
      }
    }

    if (runeEntries.length > 0) {
      const runeMesh = new THREE.InstancedMesh(
        this.runeInlayGeo,
        this.runeInlayMat,
        runeEntries.length,
      );
      for (let i = 0; i < runeEntries.length; i++) {
        const entry = runeEntries[i]!;
        runeMesh.setMatrixAt(i, entry.matrix);
        this.tmpColor.setHex(entry.color);
        runeMesh.setColorAt(i, this.tmpColor);
      }
      runeMesh.instanceMatrix.needsUpdate = true;
      if (runeMesh.instanceColor) {
        runeMesh.instanceColor.needsUpdate = true;
      }
      runeMesh.computeBoundingSphere();
      this.tilesGroup.add(runeMesh);
      this.instancedTileMeshes.push(runeMesh);
    }
  }

  private createTopMaterial(elevation: ElevationLevel): THREE.MeshPhysicalMaterial {
    const tex = getProceduralTextures();
    return this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: ARENA_COLORS.elevationTop[elevation],
        metalness: 0.44 + elevation * 0.06,
        roughness: 0.72 - elevation * 0.05,
        bumpMap: tex.arenaDeckBump,
        bumpScale: 0.015,
        roughnessMap: tex.arenaDeckRoughness,
        clearcoat: 0.14 + elevation * 0.06,
        clearcoatRoughness: 0.42,
      }),
    );
  }

  private createRimMaterial(elevation: ElevationLevel): THREE.MeshStandardMaterial {
    const tex = getProceduralTextures();
    return this.trackMat(
      new THREE.MeshStandardMaterial({
        color: ARENA_COLORS.elevationRim[elevation],
        emissive: ARENA_COLORS.elevationRim[elevation],
        emissiveMap: tex.arcaneEmissive,
        emissiveIntensity: 1.15 + elevation * 0.25,
        metalness: 0.4,
        roughness: 0.25,
      }),
    );
  }

  private attachGoalZoneAccent(
    tileGroup: THREE.Group,
    team: TeamId,
    surfaceY: number,
  ): void {
    const fill = new THREE.Mesh(this.goalStripGeo, this.goalStripMats[team]);
    fill.position.y = surfaceY + 0.008;
    tileGroup.add(fill);

    const bar = new THREE.Mesh(this.goalBarGeo, this.goalBarMats[team]);
    bar.position.set(team === 'PLAYER' ? -0.4 : 0.4, surfaceY + 0.014, 0);
    tileGroup.add(bar);
  }

  private attachFlagPedestal(
    tileGroup: THREE.Group,
    team: TeamId,
    surfaceY: number,
  ): void {
    const glowMat = this.pedestalGlowMats[team];

    const plinth = new THREE.Mesh(this.pedestalPlinthGeo, this.pedestalPlinthMat);
    plinth.position.y = surfaceY + 0.06;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    tileGroup.add(plinth);

    const beaconRing = new THREE.Mesh(this.pedestalRingGeo, glowMat);
    beaconRing.position.y = surfaceY + 0.13;
    tileGroup.add(beaconRing);

    const pole = new THREE.Mesh(this.pedestalPoleGeo, this.pedestalPoleMat);
    pole.position.y = surfaceY + 0.54;
    pole.castShadow = true;
    tileGroup.add(pole);

    const flagCrest = new THREE.Mesh(this.pedestalCrestGeo, glowMat);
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
  ): { shaft: THREE.Mesh; cap: THREE.Mesh } {
    const pillarGroup = new THREE.Group();
    pillarGroup.position.y = surfaceY;

    const plinthLow = new THREE.Mesh(this.pillarPlinthLowGeo, this.pillarTrimMat);
    plinthLow.position.y = 0.045;
    plinthLow.castShadow = true;
    plinthLow.receiveShadow = true;
    pillarGroup.add(plinthLow);

    const plinthTop = new THREE.Mesh(this.pillarPlinthTopGeo, this.pillarStoneMat);
    plinthTop.position.y = 0.13;
    plinthTop.castShadow = true;
    plinthTop.receiveShadow = true;
    pillarGroup.add(plinthTop);

    const shaftHeight = PILLAR_WORLD_HEIGHT - 0.34;
    const shaft = new THREE.Mesh(this.pillarShaftGeo, this.pillarStoneMat);
    shaft.position.y = 0.17 + shaftHeight / 2;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    shaft.userData.coord = tile.coord;
    pillarGroup.add(shaft);

    for (let i = 0; i < 4; i++) {
      const ang = (i * Math.PI) / 2 + Math.PI / 4;
      const rx = Math.cos(ang) * 0.33;
      const rz = Math.sin(ang) * 0.33;
      const rib = new THREE.Mesh(this.pillarRibGeo, this.pillarTrimMat);
      rib.position.set(rx * 0.94, 0.17 + shaftHeight / 2, rz * 0.94);
      rib.rotation.y = -ang;
      pillarGroup.add(rib);

      const slit = new THREE.Mesh(this.pillarSlitGeo, this.pillarSlitMat);
      slit.position.set(rx * 1.04, 0.17 + shaftHeight / 2, rz * 1.04);
      slit.rotation.y = -ang;
      pillarGroup.add(slit);
    }

    const capCollar = new THREE.Mesh(this.pillarCapCollarGeo, this.pillarSlitMat);
    capCollar.position.y = PILLAR_WORLD_HEIGHT - 0.17;
    pillarGroup.add(capCollar);

    const cap = new THREE.Mesh(this.pillarCapGeo, this.pillarTrimMat);
    cap.position.y = PILLAR_WORLD_HEIGHT - 0.075;
    cap.castShadow = true;
    cap.userData.coord = tile.coord;
    pillarGroup.add(cap);

    tileGroup.add(pillarGroup);
    return { shaft, cap };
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

  private disposeGroupChildren(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children[0]!;
      group.remove(child);
      child.traverse((obj) => {
        if (
          obj instanceof THREE.Mesh ||
          obj instanceof THREE.Line ||
          obj instanceof THREE.LineSegments ||
          obj instanceof THREE.Points
        ) {
          if (!this.sharedGeometries.has(obj.geometry)) {
            obj.geometry.dispose();
          }
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (!this.sharedMaterials.has(m)) {
              m.dispose();
            }
          }
        }
      });
    }
  }
}
