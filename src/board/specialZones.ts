import * as THREE from 'three';
import type { GridCoord, SpecialZoneType, TileData } from '../types/game';
import { ARENA_COLORS, BOARD_HEIGHT, BOARD_WIDTH } from './constants';
import { getTile } from './mapGenerator';

export interface SpecialZoneSpec {
  type: SpecialZoneType;
  label: string;
  shortTag: string;
  description: string;
  colorHex: number;
  movBonus?: number;
  maxTriggersPerTurn?: number;
  jumpRange?: number;
  maxJumpElevationDelta?: number;
  directDamage?: number;
  healHp?: number;
  cooldownReduction?: number;
}

export const SPECIAL_ZONE_SPECS: Record<SpecialZoneType, SpecialZoneSpec> = {
  ROLLER_BOOST: {
    type: 'ROLLER_BOOST',
    label: 'Roller-Boost Pad',
    shortTag: '+2 MOV',
    description: 'Pedana direzionale neon: conferisce +2 MOV alla prima attivazione sul pad nel turno.',
    colorHex: ARENA_COLORS.playerNeon,
    movBonus: 2,
    maxTriggersPerTurn: 1,
  },
  WARP_CONDUIT: {
    type: 'WARP_CONDUIT',
    label: 'Warp Conduit',
    shortTag: 'WARP',
    description: 'Coppia di portali collegati: teletrasporto istantaneo sulla casella gemella.',
    colorHex: ARENA_COLORS.arcaneViolet,
  },
  JUMP_PAD: {
    type: 'JUMP_PAD',
    label: 'Jump Pad Gravitazionale',
    shortTag: 'BALZO 3',
    description: 'Catapulta gravitazionale: balzo fino a 3 caselle ignorando ostacoli bassi e dislivelli fino a +2.',
    colorHex: ARENA_COLORS.emeraldNeon,
    jumpRange: 3,
    maxJumpElevationDelta: 2,
  },
  PLASMA_HAZARD: {
    type: 'PLASMA_HAZARD',
    label: 'Plasma Hazard',
    shortTag: '-3 HP',
    description: 'Griglia instabile al plasma: infligge 3 danni diretti a chi vi entra o vi viene spinto.',
    colorHex: ARENA_COLORS.plasmaOrange,
    directDamage: 3,
  },
  ARCANE_NODE: {
    type: 'ARCANE_NODE',
    label: 'Arcane Nano-Node',
    shortTag: '+2 HP / -1 CD',
    description: 'Nodo runico rigenerativo: cura +2 HP e riduce di 1 turno i cooldown a fine turno.',
    colorHex: 0x38f9d7,
    healHp: 2,
    cooldownReduction: 1,
  },
};

export function coordKey(coord: GridCoord): string {
  return `${coord.x},${coord.z}`;
}

export function parseCoordKey(key: string): GridCoord {
  const [rawX, rawZ] = key.split(',');
  return {
    x: Number(rawX),
    z: Number(rawZ),
  };
}

/** Restituisce la casella gemella collegata a un `WARP_CONDUIT`. */
export function findWarpTwin(board: TileData[][], coord: GridCoord): TileData | null {
  const source = getTile(board, coord);
  if (!source || source.specialZone !== 'WARP_CONDUIT' || !source.warpPairId) {
    return null;
  }

  for (const row of board) {
    for (const candidate of row) {
      if (
        candidate.specialZone === 'WARP_CONDUIT' &&
        candidate.warpPairId === source.warpPairId &&
        (candidate.coord.x !== coord.x || candidate.coord.z !== coord.z)
      ) {
        return candidate;
      }
    }
  }
  return null;
}

/**
 * Verifica se il segmento 2D tra `from` e `to` interseca un pilastro intermedio
 * (che blocca anche una traiettoria di salto alta).
 */
function hasIntermediatePillarOnArc(
  board: TileData[][],
  from: GridCoord,
  to: GridCoord,
): boolean {
  const steps = Math.max(Math.abs(to.x - from.x), Math.abs(to.z - from.z)) * 3;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const sampleX = Math.floor(from.x + 0.5 + (to.x - from.x) * t);
    const sampleZ = Math.floor(from.z + 0.5 + (to.z - from.z) * t);
    if (
      (sampleX === from.x && sampleZ === from.z) ||
      (sampleX === to.x && sampleZ === to.z)
    ) {
      continue;
    }
    const tile = getTile(board, { x: sampleX, z: sampleZ });
    if (tile?.hasPillar) {
      return true;
    }
  }
  return false;
}

/**
 * Calcola le caselle di atterraggio valide da un `JUMP_PAD`:
 * raggio fino a 3 caselle, ignorando ostacoli bassi e unità lungo l'arco,
 * con salita massima `+2` (qualsiasi discesa ammessa).
 */
export function getJumpPadTargets(
  board: TileData[][],
  padCoord: GridCoord,
  occupiedCoords?: ReadonlySet<string>,
): GridCoord[] {
  const padTile = getTile(board, padCoord);
  if (!padTile || padTile.specialZone !== 'JUMP_PAD' || padTile.hasPillar) {
    return [];
  }

  const maxRange = SPECIAL_ZONE_SPECS.JUMP_PAD.jumpRange ?? 3;
  const maxClimb = SPECIAL_ZONE_SPECS.JUMP_PAD.maxJumpElevationDelta ?? 2;
  const maxEuclideanSq = maxRange * maxRange + 1.05; // include (dx=3, dz=1)
  const targets: GridCoord[] = [];

  for (let dz = -maxRange; dz <= maxRange; dz++) {
    for (let dx = -maxRange; dx <= maxRange; dx++) {
      if (dx === 0 && dz === 0) continue;
      if (dx * dx + dz * dz > maxEuclideanSq) continue;

      const nx = padCoord.x + dx;
      const nz = padCoord.z + dz;
      if (nx < 0 || nx >= BOARD_WIDTH || nz < 0 || nz >= BOARD_HEIGHT) continue;

      const targetCoord: GridCoord = { x: nx, z: nz };
      const targetTile = getTile(board, targetCoord);
      if (!targetTile || targetTile.hasPillar) continue;
      if (targetTile.elevation - padTile.elevation > maxClimb) continue;
      if (occupiedCoords?.has(coordKey(targetCoord))) continue;
      if (hasIntermediatePillarOnArc(board, padCoord, targetCoord)) continue;

      targets.push(targetCoord);
    }
  }

  return targets;
}

/** Dati di runtime di una Zona Speciale per l'animazione procedurale. */
export interface SpecialZoneVisual {
  group: THREE.Group;
  update: (elapsedSeconds: number) => void;
}

/**
 * Crea la mesh 3D procedurale e l'animazione per ciascuna delle 5 Zone Speciali.
 */
export function createSpecialZoneVisual(type: SpecialZoneType): SpecialZoneVisual {
  switch (type) {
    case 'ROLLER_BOOST':
      return buildRollerBoostVisual();
    case 'WARP_CONDUIT':
      return buildWarpConduitVisual();
    case 'JUMP_PAD':
      return buildJumpPadVisual();
    case 'PLASMA_HAZARD':
      return buildPlasmaHazardVisual();
    case 'ARCANE_NODE':
      return buildArcaneNodeVisual();
  }
}

function buildRollerBoostVisual(): SpecialZoneVisual {
  const group = new THREE.Group();

  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(0.84, 0.03, 0.84),
    new THREE.MeshStandardMaterial({
      color: 0x0c192d,
      metalness: 0.75,
      roughness: 0.25,
    }),
  );
  frame.position.y = 0.015;
  group.add(frame);

  // Binari laterali neon
  const railGeo = new THREE.BoxGeometry(0.82, 0.04, 0.05);
  const railMat = new THREE.MeshStandardMaterial({
    color: ARENA_COLORS.playerNeon,
    emissive: ARENA_COLORS.playerNeon,
    emissiveIntensity: 1.4,
  });
  for (const offsetZ of [-0.36, 0.36]) {
    const rail = new THREE.Mesh(railGeo, railMat);
    rail.position.set(0, 0.025, offsetZ);
    group.add(rail);
  }

  // 3 coppie di chevron direzionali pulsanti lungo la corsia
  const chevrons: THREE.MeshStandardMaterial[] = [];
  const barGeo = new THREE.BoxGeometry(0.055, 0.02, 0.24);

  for (let i = 0; i < 3; i++) {
    const mat = new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.playerNeon,
      emissive: ARENA_COLORS.playerNeon,
      emissiveIntensity: 1.2,
      transparent: true,
      opacity: 0.9,
    });
    chevrons.push(mat);

    const xOffset = (i - 1) * 0.24;
    const upper = new THREE.Mesh(barGeo, mat);
    upper.position.set(xOffset, 0.042, -0.1);
    upper.rotation.y = Math.PI / 4;
    group.add(upper);

    const lower = new THREE.Mesh(barGeo, mat);
    lower.position.set(xOffset, 0.042, 0.1);
    lower.rotation.y = -Math.PI / 4;
    group.add(lower);
  }

  return {
    group,
    update: (elapsed) => {
      chevrons.forEach((mat, idx) => {
        const wave = 0.5 + 0.5 * Math.sin(elapsed * 6.5 - idx * 1.4);
        mat.emissiveIntensity = 0.55 + wave * 2.1;
      });
    },
  };
}

function buildWarpConduitVisual(): SpecialZoneVisual {
  const group = new THREE.Group();

  const plinth = new THREE.Mesh(
    new THREE.CylinderGeometry(0.38, 0.43, 0.04, 16),
    new THREE.MeshStandardMaterial({
      color: 0x16112b,
      metalness: 0.7,
      roughness: 0.28,
    }),
  );
  plinth.position.y = 0.02;
  group.add(plinth);

  const portalDiscMat = new THREE.MeshBasicMaterial({
    color: ARENA_COLORS.arcaneViolet,
    transparent: true,
    opacity: 0.45,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const portalDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.3, 24).rotateX(-Math.PI / 2),
    portalDiscMat,
  );
  portalDisc.position.y = 0.048;
  group.add(portalDisc);

  const outerRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.32, 0.032, 10, 28),
    new THREE.MeshStandardMaterial({
      color: ARENA_COLORS.arcaneViolet,
      emissive: ARENA_COLORS.arcaneViolet,
      emissiveIntensity: 1.8,
    }),
  );
  outerRing.rotation.x = Math.PI / 2;
  outerRing.position.y = 0.07;
  group.add(outerRing);

  const innerCrystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.11, 0),
    new THREE.MeshStandardMaterial({
      color: 0xe6b3ff,
      emissive: ARENA_COLORS.arcaneViolet,
      emissiveIntensity: 2.2,
      roughness: 0.15,
    }),
  );
  innerCrystal.position.y = 0.24;
  group.add(innerCrystal);

  return {
    group,
    update: (elapsed) => {
      innerCrystal.rotation.y = elapsed * 2.1;
      innerCrystal.rotation.x = Math.sin(elapsed * 1.4) * 0.35;
      innerCrystal.position.y = 0.23 + Math.sin(elapsed * 3.0) * 0.045;
      outerRing.rotation.z = elapsed * 0.9;
      portalDiscMat.opacity = 0.34 + 0.18 * Math.sin(elapsed * 4.2);
    },
  };
}

function buildJumpPadVisual(): SpecialZoneVisual {
  const group = new THREE.Group();

  const padBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.39, 0.44, 0.05, 8),
    new THREE.MeshStandardMaterial({
      color: 0x0e2324,
      metalness: 0.65,
      roughness: 0.3,
    }),
  );
  padBase.position.y = 0.025;
  group.add(padBase);

  const coreMat = new THREE.MeshStandardMaterial({
    color: ARENA_COLORS.emeraldNeon,
    emissive: ARENA_COLORS.emeraldNeon,
    emissiveIntensity: 1.7,
  });
  const coreDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.025, 8), coreMat);
  coreDisc.position.y = 0.055;
  group.add(coreDisc);

  const hoverRings: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number }[] = [];
  for (let i = 0; i < 2; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: ARENA_COLORS.emeraldNeon,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.22, 0.27, 8).rotateX(-Math.PI / 2),
      mat,
    );
    ring.position.y = 0.1;
    group.add(ring);
    hoverRings.push({ mesh: ring, mat, phase: i * 0.5 });
  }

  return {
    group,
    update: (elapsed) => {
      for (const item of hoverRings) {
        const progress = (elapsed * 0.9 + item.phase) % 1;
        item.mesh.position.y = 0.08 + progress * 0.34;
        item.mesh.scale.setScalar(1 - progress * 0.22);
        item.mat.opacity = (1 - progress) * 0.85;
      }
    },
  };
}

function buildPlasmaHazardVisual(): SpecialZoneVisual {
  const group = new THREE.Group();

  const plasmaPoolMat = new THREE.MeshStandardMaterial({
    color: ARENA_COLORS.plasmaOrange,
    emissive: ARENA_COLORS.plasmaOrange,
    emissiveIntensity: 1.65,
    roughness: 0.25,
  });
  const plasmaPool = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.02, 0.8), plasmaPoolMat);
  plasmaPool.position.y = 0.011;
  group.add(plasmaPool);

  // Griglia metallica protettiva instabile sopra il plasma (sfalsata in Y per evitare z-fighting agli incroci)
  const grateMat = new THREE.MeshStandardMaterial({
    color: 0x263145,
    metalness: 0.85,
    roughness: 0.28,
  });
  for (const offset of [-0.26, 0, 0.26]) {
    const barX = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.02, 0.06), grateMat);
    barX.position.set(0, 0.028, offset);
    group.add(barX);

    const barZ = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.02, 0.84), grateMat);
    barZ.position.set(offset, 0.04, 0);
    group.add(barZ);
  }

  // Borchie angolari di pericolo
  const hazardStudMat = new THREE.MeshStandardMaterial({
    color: ARENA_COLORS.amberWarn,
    emissive: ARENA_COLORS.amberWarn,
    emissiveIntensity: 1.2,
  });
  const studGeo = new THREE.BoxGeometry(0.08, 0.05, 0.08);
  for (const sx of [-0.38, 0.38]) {
    for (const sz of [-0.38, 0.38]) {
      const stud = new THREE.Mesh(studGeo, hazardStudMat);
      stud.position.set(sx, 0.035, sz);
      group.add(stud);
    }
  }

  return {
    group,
    update: (elapsed) => {
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 5.2);
      plasmaPoolMat.emissiveIntensity = 1.1 + pulse * 1.4;
      hazardStudMat.emissiveIntensity = 0.6 + (1 - pulse) * 1.3;
    },
  };
}

function buildArcaneNodeVisual(): SpecialZoneVisual {
  const group = new THREE.Group();

  const baseHex = new THREE.Mesh(
    new THREE.CylinderGeometry(0.38, 0.43, 0.045, 6),
    new THREE.MeshStandardMaterial({
      color: 0x102236,
      metalness: 0.72,
      roughness: 0.25,
    }),
  );
  baseHex.position.y = 0.022;
  group.add(baseHex);

  const runeRingMat = new THREE.MeshStandardMaterial({
    color: 0x38f9d7,
    emissive: 0x38f9d7,
    emissiveIntensity: 1.6,
  });
  const runeRing = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.022, 8, 6), runeRingMat);
  runeRing.rotation.x = Math.PI / 2;
  runeRing.position.y = 0.055;
  group.add(runeRing);

  const nanoCore = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.12, 0),
    new THREE.MeshStandardMaterial({
      color: 0xa0fff0,
      emissive: 0x38f9d7,
      emissiveIntensity: 1.9,
      metalness: 0.4,
      roughness: 0.2,
    }),
  );
  nanoCore.position.y = 0.24;
  group.add(nanoCore);

  return {
    group,
    update: (elapsed) => {
      nanoCore.rotation.y = -elapsed * 1.5;
      nanoCore.rotation.z = elapsed * 0.8;
      nanoCore.position.y = 0.24 + Math.sin(elapsed * 2.5) * 0.04;
      runeRing.rotation.z = elapsed * 0.5;
      runeRingMat.emissiveIntensity = 1.2 + 0.6 * Math.sin(elapsed * 3.1);
    },
  };
}
