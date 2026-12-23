import * as THREE from 'three';
import type { TeamId } from '../../types/game';
import {
  type ArticulatedRig,
  createArticulatedSkeleton,
  createAthleteMaterials,
  createBeveledPlate,
  createLathePart,
  createTubePart,
  enableRigShadows,
  trackGeo,
} from './types';

/**
 * 4. Kaelen "Volt" Syr (`striker_kaelen_volt`)
 * Neon-Elf Striker: ceramica bianca aerodinamica + cromo,
 * pattini inline neon, lame tonfa ai polsi e doppi alettoni/sciarpa scia olografica.
 */
export function buildKaelenVoltRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0x9eb8db,
      polymerHex: 0x29374f,
      secondaryHex: 0xeaf0f8, // Bianco ceramico
      secondaryMetalness: 0.22,
      secondaryRoughness: 0.26,
      accentHex: 0x00ffa3,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.42,
      hipSpread: 0.1,
      legRadius: 0.044,
      legLength: 0.42,
      torsoHeight: 0.34,
      torsoRadius: 0.11,
      shoulderWidth: 0.185,
      shoulderY: 0.3,
      armRadius: 0.036,
      armLength: 0.32,
      headY: 0.4,
      torsoRotX: 0.14,
      leftArmRotX: -0.25,
      leftArmRotZ: -0.14,
      rightArmRotX: -0.35,
      rightArmRotZ: 0.14,
    },
    m,
    geoms,
  );

  // Pattini Blink-Skate luminosi sotto entrambi i piedi
  const skateBladeGeo = createBeveledPlate(
    [
      [-0.025, 0],
      [0.025, 0],
      [0.032, -0.045],
      [-0.032, -0.045],
    ],
    0.26,
    0.006,
    0.006,
    geoms,
  );
  for (const leg of [rig.leftLeg, rig.rightLeg]) {
    const skate = new THREE.Mesh(skateBladeGeo, m.teamNeon);
    skate.position.set(0, -0.39, 0.03);
    leg.add(skate);
  }

  // Corpetto aero-ceramico a V
  const cuirassGeo = createBeveledPlate(
    [
      [-0.14, 0.14],
      [0.14, 0.14],
      [0.08, -0.12],
      [-0.08, -0.12],
    ],
    0.11,
    0.014,
    0.014,
    geoms,
  );
  const cuirass = new THREE.Mesh(cuirassGeo, m.secondary);
  cuirass.position.set(0, 0.19, 0.04);
  rig.torso.add(cuirass);

  // Lame energia tonfa sui due avambracci
  const bladeGeo = createBeveledPlate(
    [
      [0, 0.025],
      [0.24, 0.015],
      [0.3, 0],
      [0.02, -0.025],
    ],
    0.018,
    0.005,
    0.005,
    geoms,
  );
  for (const [side, arm] of [
    [-1, rig.leftArm],
    [1, rig.rightArm],
  ] as const) {
    const blade = new THREE.Mesh(bladeGeo, m.teamNeon);
    blade.position.set(side * 0.045, -0.24, -0.02);
    blade.rotation.y = Math.PI / 2;
    blade.rotation.z = -0.3;
    arm.add(blade);
  }

  // Rig dorsale: alettoni aero + sciarpa tubolare scia velocità
  const wingletGeo = createBeveledPlate(
    [
      [0, 0],
      [0.22, 0.12],
      [0.18, 0.17],
      [0, 0.06],
    ],
    0.022,
    0.006,
    0.006,
    geoms,
  );
  for (const side of [-1, 1] as const) {
    const w = new THREE.Mesh(wingletGeo, m.secondary);
    w.position.set(side * 0.06, 0.04, -0.02);
    w.rotation.y = side * -0.45;
    w.scale.x = side;
    rig.dorsalRig.add(w);
  }

  const scarfGeo = createTubePart(
    [
      new THREE.Vector3(0, 0.08, 0.02),
      new THREE.Vector3(0.05, 0.06, -0.14),
      new THREE.Vector3(-0.04, 0.0, -0.3),
      new THREE.Vector3(0.03, -0.08, -0.44),
    ],
    0.028,
    14,
    7,
    geoms,
  );
  const scarf = new THREE.Mesh(scarfGeo, m.accent);
  rig.dorsalRig.add(scarf);

  // Elmo aero Elfico con pinne auricolari slanciate
  const headGeo = createLathePart(
    [
      [0, -0.02],
      [0.085, 0.02],
      [0.095, 0.09],
      [0.065, 0.18],
      [0, 0.2],
    ],
    14,
    geoms,
  );
  const headMesh = new THREE.Mesh(headGeo, m.secondary);
  rig.head.add(headMesh);

  const visorGeo = createBeveledPlate(
    [
      [-0.075, 0.02],
      [0.075, 0.02],
      [0.055, -0.022],
      [-0.055, -0.022],
    ],
    0.06,
    0.006,
    0.006,
    geoms,
  );
  const visor = new THREE.Mesh(visorGeo, m.teamNeon);
  visor.position.set(0, 0.09, 0.07);
  rig.head.add(visor);

  const earFinGeo = createBeveledPlate(
    [
      [0, 0],
      [0.02, 0.05],
      [-0.16, 0.11],
      [-0.12, 0.03],
    ],
    0.015,
    0.004,
    0.004,
    geoms,
  );
  for (const side of [-1, 1] as const) {
    const ear = new THREE.Mesh(earFinGeo, m.teamNeon);
    ear.position.set(side * 0.075, 0.1, -0.01);
    ear.rotation.y = side < 0 ? Math.PI / 2 - 0.22 : -Math.PI / 2 + 0.22;
    rig.head.add(ear);
  }

  rig.ambientUpdaters.push((elapsed, isMoving) => {
    const freq = isMoving ? 9.5 : 4.2;
    scarf.rotation.y = Math.sin(elapsed * freq) * 0.18;
    scarf.rotation.x = Math.cos(elapsed * (freq * 0.8)) * 0.09;
  });

  enableRigShadows(rig.pelvis);
  return rig;
}

/**
 * 5. Lyra "Glitch" Vane (`striker_lyra_glitch`)
 * Neon-Elf Holo-Infiltrator: argento satinato + viola arcano olografico,
 * cappuccio/maschera liscia con fessure glitch, doppio mantello spettrale e pugnali di fase.
 */
export function buildLyraGlitchRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0xaab4cf,
      polymerHex: 0x28273e,
      secondaryHex: 0x9b5cff, // Viola arcano olografico
      secondaryMetalness: 0.45,
      secondaryRoughness: 0.24,
      accentHex: 0xc975ff,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.41,
      hipSpread: 0.095,
      legRadius: 0.042,
      legLength: 0.41,
      torsoHeight: 0.33,
      torsoRadius: 0.105,
      shoulderWidth: 0.175,
      shoulderY: 0.29,
      armRadius: 0.034,
      armLength: 0.31,
      headY: 0.39,
      torsoRotX: 0.1,
      leftArmRotX: -0.3,
      leftArmRotZ: -0.18,
      rightArmRotX: -0.4,
      rightArmRotZ: 0.18,
    },
    m,
    geoms,
  );

  // Anelli antigravitazionali Feather-Step alle caviglie
  const hoverRingGeo = trackGeo(new THREE.TorusGeometry(0.062, 0.012, 8, 16), geoms);
  for (const leg of [rig.leftLeg, rig.rightLeg]) {
    const ring = new THREE.Mesh(hoverRingGeo, m.accent);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, -0.35, 0.01);
    leg.add(ring);
  }

  // Corpetto asimmetrico infiltratore + nodi holo-emettitori
  const stealthChestGeo = createBeveledPlate(
    [
      [-0.125, 0.13],
      [0.125, 0.13],
      [0.085, -0.11],
      [-0.07, -0.13],
    ],
    0.1,
    0.012,
    0.012,
    geoms,
  );
  const stealthChest = new THREE.Mesh(stealthChestGeo, m.titanium);
  stealthChest.position.set(0, 0.18, 0.04);
  rig.torso.add(stealthChest);

  // Pugnali di fase curvi su entrambe le mani
  const daggerGeo = createBeveledPlate(
    [
      [0, 0.02],
      [0.18, 0.03],
      [0.27, -0.02],
      [0.02, -0.02],
    ],
    0.016,
    0.005,
    0.005,
    geoms,
  );
  for (const [side, arm] of [
    [-1, rig.leftArm],
    [1, rig.rightArm],
  ] as const) {
    const dagger = new THREE.Mesh(daggerGeo, m.teamNeon);
    dagger.position.set(side * 0.02, -0.29, 0.05);
    dagger.rotation.y = Math.PI / 2;
    dagger.rotation.z = -0.65;
    arm.add(dagger);
  }

  // Rig dorsale: doppio mantello olografico spettrale + prismi esca orbitanti
  const cloakPrisms: THREE.Mesh[] = [];
  const prismGeo = trackGeo(new THREE.OctahedronGeometry(0.045, 0), geoms);
  for (const side of [-1, 1] as const) {
    const ribbonGeo = createTubePart(
      [
        new THREE.Vector3(side * 0.06, 0.06, 0),
        new THREE.Vector3(side * 0.14, 0.0, -0.14),
        new THREE.Vector3(side * 0.18, -0.16, -0.26),
        new THREE.Vector3(side * 0.15, -0.32, -0.34),
      ],
      0.032,
      14,
      6,
      geoms,
    );
    const ribbon = new THREE.Mesh(ribbonGeo, m.holoGlow);
    rig.dorsalRig.add(ribbon);

    const prism = new THREE.Mesh(prismGeo, m.accent);
    prism.position.set(side * 0.22, 0.14, -0.08);
    rig.dorsalRig.add(prism);
    cloakPrisms.push(prism);
  }

  // Testa con cappuccio tech e maschera olografica liscia
  const cowlGeo = createBeveledPlate(
    [
      [-0.1, -0.02],
      [0.1, -0.02],
      [0.095, 0.16],
      [0, 0.22],
      [-0.095, 0.16],
    ],
    0.16,
    0.015,
    0.015,
    geoms,
  );
  const cowl = new THREE.Mesh(cowlGeo, m.secondary);
  cowl.position.set(0, 0.02, -0.01);
  rig.head.add(cowl);

  const maskGeo = createLathePart(
    [
      [0, 0],
      [0.075, 0.02],
      [0.082, 0.09],
      [0.055, 0.16],
      [0, 0.175],
    ],
    12,
    geoms,
  );
  const mask = new THREE.Mesh(maskGeo, m.chrome);
  mask.position.set(0, 0, 0.025);
  rig.head.add(mask);

  const eyeSlitGeo = trackGeo(new THREE.BoxGeometry(0.045, 0.018, 0.03), geoms);
  for (const side of [-1, 1] as const) {
    const slit = new THREE.Mesh(eyeSlitGeo, m.teamNeon);
    slit.position.set(side * 0.034, 0.095, 0.098);
    slit.rotation.z = side * -0.22;
    rig.head.add(slit);
  }

  rig.ambientUpdaters.push((elapsed) => {
    cloakPrisms.forEach((p, idx) => {
      p.rotation.y = elapsed * (idx === 0 ? 2.4 : -2.4);
      p.position.y = 0.14 + Math.sin(elapsed * 3.8 + idx * Math.PI) * 0.035;
    });
  });

  enableRigShadows(rig.pelvis);
  return rig;
}

/**
 * 6. Freya "Apex" Wing (`blitzer_freya_apex`)
 * Valkyrie Jet-Blitzer: ceramica bianca + oro spazzolato,
 * jetpack a grandi ali spiegate da intercettatore, elmo alato e glaive da picchiata.
 */
export function buildFreyaApexRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0xadc2df,
      polymerHex: 0x2a354d,
      secondaryHex: 0xf0f4fa, // Ceramica bianca Valkyrie
      secondaryMetalness: 0.25,
      secondaryRoughness: 0.24,
      accentHex: 0xff458a,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.43,
      hipSpread: 0.1,
      legRadius: 0.045,
      legLength: 0.42,
      torsoHeight: 0.34,
      torsoRadius: 0.115,
      shoulderWidth: 0.195,
      shoulderY: 0.3,
      armRadius: 0.038,
      armLength: 0.32,
      headY: 0.4,
      torsoRotX: 0.08,
      leftArmRotX: -0.2,
      leftArmRotZ: -0.16,
      rightArmRotX: -0.32,
      rightArmRotZ: 0.16,
    },
    m,
    geoms,
  );

  // Corazza pettorale scolpita + inserto oro
  const breastplateGeo = createBeveledPlate(
    [
      [-0.145, 0.14],
      [0.145, 0.14],
      [0.09, -0.12],
      [0, -0.15],
      [-0.09, -0.12],
    ],
    0.12,
    0.015,
    0.015,
    geoms,
  );
  const breastplate = new THREE.Mesh(breastplateGeo, m.secondary);
  breastplate.position.set(0, 0.19, 0.045);
  rig.torso.add(breastplate);

  const flightCoreGeo = trackGeo(new THREE.OctahedronGeometry(0.045, 0), geoms);
  const flightCore = new THREE.Mesh(flightCoreGeo, m.teamNeon);
  flightCore.position.set(0, 0.2, 0.125);
  rig.torso.add(flightCore);

  // Jetpack a grandi ali a V multi-lama
  const wingPackGeo = trackGeo(new THREE.BoxGeometry(0.18, 0.2, 0.1), geoms);
  const wingPack = new THREE.Mesh(wingPackGeo, m.titanium);
  rig.dorsalRig.add(wingPack);

  const featherBladeGeo = createBeveledPlate(
    [
      [0, 0],
      [0.34, 0.11],
      [0.42, 0.05],
      [0.05, -0.05],
    ],
    0.022,
    0.006,
    0.006,
    geoms,
  );
  const thrusterConeGeo = trackGeo(new THREE.ConeGeometry(0.042, 0.13, 10), geoms);

  const wingGroups: THREE.Group[] = [];
  for (const side of [-1, 1] as const) {
    const wg = new THREE.Group();
    wg.position.set(side * 0.09, 0.06, -0.04);
    wg.rotation.y = side * -0.26;

    const mainBlade = new THREE.Mesh(featherBladeGeo, m.secondary);
    mainBlade.scale.x = side;
    mainBlade.rotation.z = side * 0.28;
    wg.add(mainBlade);

    const subBlade = new THREE.Mesh(featherBladeGeo, m.teamNeon);
    subBlade.scale.set(side * 0.78, 0.75, 0.8);
    subBlade.position.set(side * 0.02, -0.07, -0.01);
    subBlade.rotation.z = side * 0.08;
    wg.add(subBlade);

    const thruster = new THREE.Mesh(thrusterConeGeo, m.accent);
    thruster.position.set(side * 0.02, -0.14, -0.03);
    thruster.rotation.x = Math.PI;
    wg.add(thruster);

    rig.dorsalRig.add(wg);
    wingGroups.push(wg);
  }

  // Glaive da intercettazione sul braccio destro (`weaponOrRig`)
  const glaivePoleGeo = trackGeo(new THREE.CylinderGeometry(0.018, 0.02, 0.62, 8), geoms);
  const glaivePole = new THREE.Mesh(glaivePoleGeo, m.titanium);
  glaivePole.position.set(0.02, -0.28, 0.16);
  glaivePole.rotation.x = Math.PI / 2 - 0.2;
  rig.weaponOrRig.add(glaivePole);

  const glaiveHeadGeo = createBeveledPlate(
    [
      [0, 0],
      [0.055, 0.12],
      [0, 0.28],
      [-0.04, 0.12],
    ],
    0.018,
    0.005,
    0.005,
    geoms,
  );
  const glaiveHead = new THREE.Mesh(glaiveHeadGeo, m.teamNeon);
  glaiveHead.position.set(0.02, -0.2, 0.44);
  glaiveHead.rotation.x = Math.PI / 2 - 0.2;
  rig.weaponOrRig.add(glaiveHead);

  // Elmo Valkyrie alato
  const helmGeo = createLathePart(
    [
      [0, -0.02],
      [0.09, 0.02],
      [0.1, 0.1],
      [0.07, 0.18],
      [0, 0.2],
    ],
    14,
    geoms,
  );
  const helm = new THREE.Mesh(helmGeo, m.secondary);
  rig.head.add(helm);

  const visorGeo = trackGeo(new THREE.BoxGeometry(0.13, 0.032, 0.05), geoms);
  const visor = new THREE.Mesh(visorGeo, m.teamNeon);
  visor.position.set(0, 0.09, 0.085);
  rig.head.add(visor);

  const earWingGeo = createBeveledPlate(
    [
      [0, 0],
      [0.01, 0.06],
      [-0.14, 0.14],
      [-0.09, 0.03],
    ],
    0.014,
    0.004,
    0.004,
    geoms,
  );
  for (const side of [-1, 1] as const) {
    const ew = new THREE.Mesh(earWingGeo, m.chrome);
    ew.position.set(side * 0.085, 0.11, 0);
    ew.rotation.y = side < 0 ? Math.PI / 2 - 0.25 : -Math.PI / 2 + 0.25;
    rig.head.add(ew);
  }

  rig.ambientUpdaters.push((elapsed, isMoving) => {
    const flap = Math.sin(elapsed * (isMoving ? 10 : 4.2)) * 0.08;
    wingGroups[0]!.rotation.y = 0.26 + flap;
    wingGroups[1]!.rotation.y = -0.26 - flap;
  });

  enableRigShadows(rig.pelvis);
  return rig;
}

/**
 * 7. Astrid "Nova" Kestrel (`blitzer_astrid_nova`)
 * Valkyrie Solar Lancer: oro solare + titanio chiaro,
 * aureola radiale a 6 alette solari posteriori, cresta al plasma sull'elmo e lunga Lancia Fotonica.
 */
export function buildAstridNovaRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0xc2d0e6,
      polymerHex: 0x2c3650,
      secondaryHex: 0xf2c14e, // Oro solare
      secondaryMetalness: 0.88,
      secondaryRoughness: 0.18,
      accentHex: 0xffc83d,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.44,
      hipSpread: 0.105,
      legRadius: 0.046,
      legLength: 0.44,
      torsoHeight: 0.35,
      torsoRadius: 0.12,
      shoulderWidth: 0.205,
      shoulderY: 0.31,
      armRadius: 0.039,
      armLength: 0.33,
      headY: 0.41,
      torsoRotX: 0.04,
      leftArmRotX: -0.24,
      leftArmRotZ: -0.14,
      rightArmRotX: -0.34,
      rightArmRotZ: 0.14,
    },
    m,
    geoms,
  );

  // Corazza Solar Knight con gorgiera dorata
  const solarChestGeo = createBeveledPlate(
    [
      [-0.155, 0.15],
      [0.155, 0.15],
      [0.1, -0.13],
      [0, -0.17],
      [-0.1, -0.13],
    ],
    0.13,
    0.016,
    0.016,
    geoms,
  );
  const solarChest = new THREE.Mesh(solarChestGeo, m.titanium);
  solarChest.position.set(0, 0.195, 0.045);
  rig.torso.add(solarChest);

  const gorgetGeo = trackGeo(new THREE.TorusGeometry(0.115, 0.022, 8, 16), geoms);
  const gorget = new THREE.Mesh(gorgetGeo, m.secondary);
  gorget.rotation.x = Math.PI / 2 - 0.15;
  gorget.position.set(0, 0.33, 0.01);
  rig.torso.add(gorget);

  // Rig dorsale: Anello Solare + 6 alette radiali (netta differenza da Freya!)
  const haloRingGeo = trackGeo(new THREE.TorusGeometry(0.21, 0.02, 8, 24), geoms);
  const haloRing = new THREE.Mesh(haloRingGeo, m.secondary);
  haloRing.position.set(0, 0.08, -0.06);
  rig.dorsalRig.add(haloRing);

  const solarVaneGeo = createBeveledPlate(
    [
      [-0.025, 0],
      [0.025, 0],
      [0.015, 0.24],
      [-0.015, 0.24],
    ],
    0.018,
    0.005,
    0.005,
    geoms,
  );
  const haloFan = new THREE.Group();
  haloFan.position.set(0, 0.08, -0.07);
  for (let i = 0; i < 6; i++) {
    const angle = -Math.PI * 0.65 + (i / 5) * Math.PI * 1.3;
    const vane = new THREE.Mesh(solarVaneGeo, i % 2 === 0 ? m.teamNeon : m.accent);
    vane.position.set(Math.sin(angle) * 0.18, Math.cos(angle) * 0.18, 0);
    vane.rotation.z = -angle;
    haloFan.add(vane);
  }
  rig.dorsalRig.add(haloFan);

  // Mantello asimmetrico Tailwind sulla spalla sinistra
  const capeGeo = createTubePart(
    [
      new THREE.Vector3(-0.02, 0.02, -0.02),
      new THREE.Vector3(-0.1, -0.14, -0.12),
      new THREE.Vector3(-0.16, -0.34, -0.18),
    ],
    0.036,
    10,
    6,
    geoms,
  );
  const cape = new THREE.Mesh(capeGeo, m.accent);
  rig.leftArm.add(cape);

  // Lancia Fotonica lunga con spirale energetica e punta ottaedrica (`weaponOrRig`)
  const lanceShaftGeo = createLathePart(
    [
      [0.014, -0.2],
      [0.036, 0],
      [0.028, 0.36],
      [0.012, 0.68],
    ],
    10,
    geoms,
  );
  const lanceShaft = new THREE.Mesh(lanceShaftGeo, m.secondary);
  lanceShaft.position.set(0.02, -0.28, 0.05);
  lanceShaft.rotation.x = Math.PI / 2 - 0.18;
  rig.weaponOrRig.add(lanceShaft);

  const helixPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const ang = t * Math.PI * 4;
    helixPts.push(new THREE.Vector3(Math.cos(ang) * 0.038, t * 0.45, Math.sin(ang) * 0.038));
  }
  const helixGeo = createTubePart(helixPts, 0.01, 16, 6, geoms);
  const helix = new THREE.Mesh(helixGeo, m.teamNeon);
  helix.position.set(0.02, -0.27, 0.12);
  helix.rotation.x = Math.PI / 2 - 0.18;
  rig.weaponOrRig.add(helix);

  const lanceTipGeo = trackGeo(new THREE.OctahedronGeometry(0.048, 0), geoms);
  const lanceTip = new THREE.Mesh(lanceTipGeo, m.teamNeon);
  lanceTip.scale.set(0.8, 1.9, 0.8);
  lanceTip.position.set(0.02, -0.15, 0.72);
  lanceTip.rotation.x = Math.PI / 2 - 0.18;
  rig.weaponOrRig.add(lanceTip);

  // Elmo coronato con alta cresta al plasma
  const helmGeo = createLathePart(
    [
      [0, -0.02],
      [0.092, 0.02],
      [0.102, 0.1],
      [0.075, 0.18],
      [0, 0.2],
    ],
    14,
    geoms,
  );
  const helm = new THREE.Mesh(helmGeo, m.titanium);
  rig.head.add(helm);

  const crestGeo = createBeveledPlate(
    [
      [-0.015, 0],
      [0.06, 0.08],
      [0.02, 0.17],
      [-0.12, 0.12],
      [-0.08, 0],
    ],
    0.02,
    0.005,
    0.005,
    geoms,
  );
  const crest = new THREE.Mesh(crestGeo, m.teamNeon);
  crest.position.set(0, 0.16, -0.01);
  crest.rotation.y = Math.PI / 2;
  rig.head.add(crest);

  const visorGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.032, 0.05), geoms);
  const visor = new THREE.Mesh(visorGeo, m.teamNeon);
  visor.position.set(0, 0.095, 0.088);
  rig.head.add(visor);

  rig.ambientUpdaters.push((elapsed) => {
    haloFan.rotation.z = Math.sin(elapsed * 1.8) * 0.12;
    lanceTip.rotation.y = elapsed * 3.5;
  });

  enableRigShadows(rig.pelvis);
  return rig;
}
