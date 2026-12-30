import * as THREE from 'three';
import type { TeamId } from '../../types/game';
import {
  type ArticulatedRig,
  attachLayeredPauldron,
  buildSculptedHelm,
  createArticulatedSkeleton,
  createAthleteMaterials,
  createBeveledPlate,
  createSplineLathePart,
  createTubePart,
  enableRigShadows,
  trackGeo,
} from './types';

/**
 * 4. Kaelen "Volt" Syr (`striker_kaelen_volt`)
 * Neon-Elf Striker: postura da speed-skater protesa in avanti,
 * pattini inline al plasma, lame tonfa e sciarpa cyber-weave a moto secondario.
 */
export function buildKaelenVoltRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0x86a3c7,
      polymerHex: 0x202d44,
      secondaryHex: 0xcbd6e6,
      secondaryMetalness: 0.24,
      secondaryRoughness: 0.44,
      secondaryClearcoat: 0.72,
      fabricHex: 0x123d3d,
      accentHex: 0x00ffa3,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.4,
      hipSpread: 0.105,
      legRadius: 0.044,
      legLength: 0.43,
      torsoHeight: 0.36,
      torsoRadius: 0.112,
      shoulderWidth: 0.19,
      shoulderY: 0.31,
      armRadius: 0.036,
      armLength: 0.33,
      headY: 0.42,
      tassetScale: 0.85,
      pelvisRotY: 0.24,
      torsoRotX: 0.24,
      torsoRotY: -0.28,
      headRotX: -0.18,
      headRotY: 0.18,
      leftArmRotX: -0.68,
      leftArmRotZ: -0.2,
      leftElbowRotX: -0.78,
      rightArmRotX: 0.32,
      rightArmRotZ: 0.24,
      rightElbowRotX: -0.58,
      leftLegRotX: -0.34,
      leftLegRotZ: -0.06,
      leftKneeRotX: 0.44,
      rightLegRotX: 0.28,
      rightLegRotZ: 0.06,
      rightKneeRotX: 0.24,
    },
    m,
    geoms,
  );

  const skateBladeGeo = createBeveledPlate(
    [
      [-0.022, 0],
      [0.022, 0],
      [0.028, -0.044],
      [-0.028, -0.044],
    ],
    0.29,
    0.005,
    0.005,
    geoms,
  );
  for (const knee of [rig.leftKnee, rig.rightKnee]) {
    const skate = new THREE.Mesh(skateBladeGeo, m.blade);
    skate.position.set(0, -0.22, 0.03);
    knee.add(skate);
  }

  const cuirassGeo = createBeveledPlate(
    [
      [-0.145, 0.145],
      [0.145, 0.145],
      [0.088, -0.115],
      [0, -0.145],
      [-0.088, -0.115],
    ],
    0.11,
    0.013,
    0.013,
    geoms,
  );
  const cuirass = new THREE.Mesh(cuirassGeo, m.secondary);
  cuirass.position.set(0, 0.22, 0.042);
  rig.torso.add(cuirass);

  const coreStrip = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.028, 0.18, 0.024), geoms),
    m.teamNeon,
  );
  coreStrip.position.set(0, 0.22, 0.102);
  rig.torso.add(coreStrip);

  for (const [side, arm, elbow] of [
    [-1, rig.leftArm, rig.leftElbow],
    [1, rig.rightArm, rig.rightElbow],
  ] as const) {
    attachLayeredPauldron(arm, side, 0.88, m.secondary, m.titanium, m.teamNeon, geoms);

    const bladeGeo = createBeveledPlate(
      [
        [0, 0.026],
        [0.24, 0.016],
        [0.32, 0],
        [0.02, -0.024],
      ],
      0.016,
      0.004,
      0.004,
      geoms,
    );
    const blade = new THREE.Mesh(bladeGeo, m.blade);
    blade.position.set(side * 0.042, -0.09, -0.02);
    blade.rotation.y = Math.PI / 2;
    blade.rotation.z = -0.32;
    elbow.add(blade);
  }

  const wingletGeo = createBeveledPlate(
    [
      [0, 0],
      [0.24, 0.12],
      [0.19, 0.175],
      [0, 0.06],
    ],
    0.02,
    0.005,
    0.005,
    geoms,
  );
  for (const side of [-1, 1] as const) {
    const w = new THREE.Mesh(wingletGeo, m.secondary);
    w.position.set(side * 0.06, 0.04, -0.02);
    w.rotation.y = side * -0.45;
    w.scale.x = side;
    rig.dorsalRig.add(w);
  }

  const scarfGroup = new THREE.Group();
  scarfGroup.position.set(0, 0.08, 0.02);
  scarfGroup.add(
    new THREE.Mesh(
      createTubePart(
        [
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0.06, -0.02, -0.15),
          new THREE.Vector3(-0.04, -0.09, -0.32),
          new THREE.Vector3(0.03, -0.18, -0.48),
        ],
        0.03,
        14,
        7,
        geoms,
      ),
      m.fabric,
    ),
    new THREE.Mesh(
      createTubePart(
        [
          new THREE.Vector3(0, 0.015, -0.02),
          new THREE.Vector3(0.06, -0.005, -0.15),
          new THREE.Vector3(-0.04, -0.075, -0.32),
          new THREE.Vector3(0.03, -0.165, -0.48),
        ],
        0.009,
        12,
        5,
        geoms,
      ),
      m.accent,
    ),
  );
  rig.dorsalRig.add(scarfGroup);

  buildSculptedHelm(
    rig.head,
    {
      width: 0.088,
      height: 0.195,
      depth: 0.105,
      shellMat: m.secondary,
      browMat: m.titanium,
      visorMat: m.visor,
    },
    geoms,
  );

  const earFinGeo = createBeveledPlate(
    [
      [0, 0],
      [0.02, 0.05],
      [-0.18, 0.115],
      [-0.13, 0.032],
    ],
    0.014,
    0.004,
    0.004,
    geoms,
  );
  for (const side of [-1, 1] as const) {
    const ear = new THREE.Mesh(earFinGeo, m.teamNeon);
    ear.position.set(side * 0.078, 0.105, -0.01);
    ear.rotation.y = side < 0 ? Math.PI / 2 - 0.24 : -Math.PI / 2 + 0.24;
    rig.head.add(ear);
  }

  rig.ambientUpdaters.push((elapsed, isMoving) => {
    const freq = isMoving ? 10.5 : 4.2;
    const amp = isMoving ? 0.28 : 0.14;
    scarfGroup.rotation.y = Math.sin(elapsed * freq) * amp;
    scarfGroup.rotation.x = (isMoving ? 0.22 : 0) + Math.cos(elapsed * (freq * 0.8)) * 0.08;
  });

  enableRigShadows(rig.pelvis);
  return rig;
}

/**
 * 5. Lyra "Glitch" Vane (`striker_lyra_glitch`)
 * Neon-Elf Holo-Infiltrator: postura stealth avvitata da assassina,
 * cappuccio cyber-weave sagomato, doppio mantello spettrale e pugnali al plasma.
 */
export function buildLyraGlitchRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0x919db8,
      polymerHex: 0x201e36,
      fabricHex: 0x2c1b4d,
      secondaryHex: 0x864ee0,
      secondaryMetalness: 0.45,
      secondaryRoughness: 0.46,
      secondaryClearcoat: 0.58,
      accentHex: 0xc975ff,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.39,
      hipSpread: 0.098,
      legRadius: 0.042,
      legLength: 0.42,
      torsoHeight: 0.34,
      torsoRadius: 0.106,
      shoulderWidth: 0.18,
      shoulderY: 0.3,
      armRadius: 0.034,
      armLength: 0.32,
      headY: 0.4,
      tassetScale: 0.9,
      pelvisRotY: -0.32,
      torsoRotX: 0.2,
      torsoRotY: 0.35,
      headRotX: -0.14,
      headRotY: -0.16,
      leftArmRotX: -0.5,
      leftArmRotZ: -0.28,
      leftElbowRotX: -0.66,
      rightArmRotX: -0.22,
      rightArmRotZ: 0.28,
      rightElbowRotX: -0.88,
      leftLegRotX: -0.3,
      leftLegRotZ: -0.05,
      leftKneeRotX: 0.42,
      rightLegRotX: 0.2,
      rightLegRotZ: 0.06,
      rightKneeRotX: 0.26,
    },
    m,
    geoms,
  );

  const hoverRingGeo = trackGeo(new THREE.TorusGeometry(0.064, 0.011, 8, 16), geoms);
  for (const knee of [rig.leftKnee, rig.rightKnee]) {
    const ring = new THREE.Mesh(hoverRingGeo, m.accent);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, -0.18, 0.01);
    knee.add(ring);
  }

  const stealthChestGeo = createBeveledPlate(
    [
      [-0.13, 0.135],
      [0.13, 0.135],
      [0.09, -0.11],
      [-0.072, -0.135],
    ],
    0.1,
    0.012,
    0.012,
    geoms,
  );
  const stealthChest = new THREE.Mesh(stealthChestGeo, m.titanium);
  stealthChest.position.set(0, 0.2, 0.04);
  rig.torso.add(stealthChest);

  for (const [side, arm, elbow] of [
    [-1, rig.leftArm, rig.leftElbow],
    [1, rig.rightArm, rig.rightElbow],
  ] as const) {
    attachLayeredPauldron(arm, side, 0.82, m.secondary, m.chrome, m.accent, geoms);

    const daggerGeo = createBeveledPlate(
      [
        [0, 0.022],
        [0.19, 0.035],
        [0.29, -0.022],
        [0.02, -0.022],
      ],
      0.014,
      0.004,
      0.004,
      geoms,
    );
    const dagger = new THREE.Mesh(daggerGeo, m.blade);
    dagger.position.set(side * 0.024, -0.15, 0.055);
    dagger.rotation.y = Math.PI / 2;
    dagger.rotation.z = side < 0 ? -0.45 : -0.82;
    elbow.add(dagger);
  }

  const cloakGroup = new THREE.Group();
  rig.dorsalRig.add(cloakGroup);

  const cloakPrisms: THREE.Mesh[] = [];
  const prismGeo = trackGeo(new THREE.OctahedronGeometry(0.046, 0), geoms);
  for (const side of [-1, 1] as const) {
    cloakGroup.add(
      new THREE.Mesh(
        createTubePart(
          [
            new THREE.Vector3(side * 0.06, 0.06, 0),
            new THREE.Vector3(side * 0.14, 0.0, -0.14),
            new THREE.Vector3(side * 0.19, -0.16, -0.27),
            new THREE.Vector3(side * 0.16, -0.34, -0.36),
          ],
          0.034,
          14,
          6,
          geoms,
        ),
        m.fabric,
      ),
      new THREE.Mesh(
        createTubePart(
          [
            new THREE.Vector3(side * 0.06, 0.05, -0.015),
            new THREE.Vector3(side * 0.16, -0.02, -0.16),
            new THREE.Vector3(side * 0.21, -0.18, -0.29),
            new THREE.Vector3(side * 0.18, -0.34, -0.38),
          ],
          0.012,
          12,
          5,
          geoms,
        ),
        m.holoGlow,
      ),
    );

    const prism = new THREE.Mesh(prismGeo, m.accent);
    prism.position.set(side * 0.23, 0.14, -0.08);
    rig.dorsalRig.add(prism);
    cloakPrisms.push(prism);
  }

  const cowlGeo = createSplineLathePart(
    [
      [0.095, -0.02],
      [0.118, 0.05],
      [0.115, 0.14],
      [0.082, 0.21],
      [0.008, 0.24],
    ],
    8,
    10,
    geoms,
  );
  const cowl = new THREE.Mesh(cowlGeo, m.fabric);
  cowl.scale.set(1.02, 1.0, 1.18);
  cowl.position.set(0, 0.0, -0.025);
  rig.head.add(cowl);

  const maskGeo = createSplineLathePart(
    [
      [0.005, 0.0],
      [0.072, 0.02],
      [0.082, 0.095],
      [0.056, 0.165],
      [0.004, 0.18],
    ],
    7,
    10,
    geoms,
  );
  const mask = new THREE.Mesh(maskGeo, m.chrome);
  mask.position.set(0, 0, 0.032);
  rig.head.add(mask);

  const eyeSlitGeo = trackGeo(new THREE.BoxGeometry(0.048, 0.019, 0.028), geoms);
  for (const side of [-1, 1] as const) {
    const slit = new THREE.Mesh(eyeSlitGeo, m.visor);
    slit.position.set(side * 0.034, 0.096, 0.104);
    slit.rotation.z = side * -0.24;
    rig.head.add(slit);
  }

  rig.ambientUpdaters.push((elapsed, isMoving) => {
    cloakGroup.rotation.x = (isMoving ? 0.18 : 0.02) + Math.sin(elapsed * 3.4) * 0.06;
    cloakGroup.rotation.y = Math.sin(elapsed * 2.2) * 0.08;
    cloakPrisms.forEach((p, idx) => {
      p.rotation.y = elapsed * (idx === 0 ? 2.4 : -2.4);
      p.position.y = 0.14 + Math.sin(elapsed * 3.8 + idx * Math.PI) * 0.038;
    });
  });

  enableRigShadows(rig.pelvis);
  return rig;
}

/**
 * 6. Freya "Apex" Wing (`blitzer_freya_apex`)
 * Valkyrie Jet-Blitzer: postura aerea slanciata, jetpack multi-lama articolato,
 * elmo alato con visore a chevron e glaive al plasma.
 */
export function buildFreyaApexRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0x90a8c7,
      polymerHex: 0x222c42,
      secondaryHex: 0xd0d8e6,
      secondaryMetalness: 0.28,
      secondaryRoughness: 0.42,
      secondaryClearcoat: 0.78,
      accentHex: 0xff458a,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.44,
      hipSpread: 0.102,
      legRadius: 0.045,
      legLength: 0.43,
      torsoHeight: 0.36,
      torsoRadius: 0.116,
      shoulderWidth: 0.2,
      shoulderY: 0.31,
      armRadius: 0.038,
      armLength: 0.33,
      headY: 0.42,
      tassetScale: 0.96,
      pelvisRotY: 0.16,
      torsoRotX: 0.16,
      torsoRotY: -0.18,
      headRotX: -0.12,
      headRotY: 0.12,
      leftArmRotX: -0.18,
      leftArmRotZ: -0.34,
      leftElbowRotX: -0.5,
      rightArmRotX: -0.44,
      rightArmRotZ: 0.2,
      rightElbowRotX: -0.62,
      leftLegRotX: -0.16,
      leftLegRotZ: -0.05,
      leftKneeRotX: 0.28,
      rightLegRotX: 0.22,
      rightLegRotZ: 0.05,
      rightKneeRotX: 0.32,
    },
    m,
    geoms,
  );

  const breastplateGeo = createBeveledPlate(
    [
      [-0.15, 0.145],
      [0.15, 0.145],
      [0.095, -0.12],
      [0, -0.155],
      [-0.095, -0.12],
    ],
    0.118,
    0.015,
    0.015,
    geoms,
  );
  const breastplate = new THREE.Mesh(breastplateGeo, m.secondary);
  breastplate.position.set(0, 0.215, 0.046);
  rig.torso.add(breastplate);

  const flightCore = new THREE.Mesh(
    trackGeo(new THREE.OctahedronGeometry(0.046, 0), geoms),
    m.teamNeon,
  );
  flightCore.position.set(0, 0.22, 0.12);
  rig.torso.add(flightCore);

  attachLayeredPauldron(rig.leftArm, -1, 0.96, m.secondary, m.chrome, m.accent, geoms);
  attachLayeredPauldron(rig.rightArm, 1, 0.96, m.secondary, m.chrome, m.accent, geoms);

  rig.dorsalRig.add(
    new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.19, 0.22, 0.1), geoms), m.titanium),
  );

  const featherBladeGeo = createBeveledPlate(
    [
      [0, 0],
      [0.36, 0.12],
      [0.44, 0.045],
      [0.05, -0.05],
    ],
    0.02,
    0.005,
    0.005,
    geoms,
  );
  const thrusterConeGeo = trackGeo(new THREE.ConeGeometry(0.044, 0.15, 10), geoms);

  const wingGroups: THREE.Group[] = [];
  for (const side of [-1, 1] as const) {
    const wg = new THREE.Group();
    wg.position.set(side * 0.092, 0.06, -0.04);
    wg.rotation.y = side * -0.24;

    const topBlade = new THREE.Mesh(featherBladeGeo, m.secondary);
    topBlade.scale.x = side;
    topBlade.rotation.z = side * 0.34;
    wg.add(topBlade);

    const midBlade = new THREE.Mesh(featherBladeGeo, m.blade);
    midBlade.scale.set(side * 0.84, 0.78, 0.8);
    midBlade.position.set(side * 0.02, -0.07, -0.012);
    midBlade.rotation.z = side * 0.12;
    wg.add(midBlade);

    const lowBlade = new THREE.Mesh(featherBladeGeo, m.chrome);
    lowBlade.scale.set(side * 0.62, 0.65, 0.8);
    lowBlade.position.set(side * 0.02, -0.14, -0.02);
    lowBlade.rotation.z = side * -0.08;
    wg.add(lowBlade);

    const thruster = new THREE.Mesh(thrusterConeGeo, m.accent);
    thruster.position.set(side * 0.02, -0.16, -0.03);
    thruster.rotation.x = Math.PI;
    wg.add(thruster);

    rig.dorsalRig.add(wg);
    wingGroups.push(wg);
  }

  const glaivePoleGeo = createSplineLathePart(
    [
      [0.014, -0.18],
      [0.02, 0.0],
      [0.018, 0.32],
      [0.024, 0.44],
    ],
    6,
    8,
    geoms,
  );
  const glaivePole = new THREE.Mesh(glaivePoleGeo, m.titanium);
  glaivePole.position.set(0.02, 0, 0.06);
  glaivePole.rotation.x = Math.PI / 2 - 0.15;
  rig.weaponOrRig.add(glaivePole);

  const glaiveHeadGeo = createBeveledPlate(
    [
      [0, 0],
      [0.058, 0.13],
      [0, 0.31],
      [-0.044, 0.13],
    ],
    0.016,
    0.004,
    0.004,
    geoms,
  );
  const glaiveHead = new THREE.Mesh(glaiveHeadGeo, m.blade);
  glaiveHead.position.set(0.02, 0.08, 0.48);
  glaiveHead.rotation.x = Math.PI / 2 - 0.15;
  rig.weaponOrRig.add(glaiveHead);

  buildSculptedHelm(
    rig.head,
    {
      width: 0.09,
      height: 0.195,
      depth: 0.105,
      shellMat: m.secondary,
      browMat: m.chrome,
      visorMat: m.visor,
    },
    geoms,
  );

  const earWingGeo = createBeveledPlate(
    [
      [0, 0],
      [0.01, 0.06],
      [-0.16, 0.155],
      [-0.1, 0.032],
    ],
    0.014,
    0.004,
    0.004,
    geoms,
  );
  for (const side of [-1, 1] as const) {
    const ew = new THREE.Mesh(earWingGeo, m.chrome);
    ew.position.set(side * 0.088, 0.115, 0);
    ew.rotation.y = side < 0 ? Math.PI / 2 - 0.25 : -Math.PI / 2 + 0.25;
    rig.head.add(ew);
  }

  rig.ambientUpdaters.push((elapsed, isMoving) => {
    const flap = Math.sin(elapsed * (isMoving ? 10 : 4.2)) * (isMoving ? 0.14 : 0.08);
    wingGroups[0]!.rotation.y = 0.24 + flap;
    wingGroups[1]!.rotation.y = -0.24 - flap;
  });

  enableRigShadows(rig.pelvis);
  return rig;
}

/**
 * 7. Astrid "Nova" Kestrel (`blitzer_astrid_nova`)
 * Valkyrie Solar Lancer: postura regale con Lancia Fotonica elicoidale,
 * aureola solare radiale a 6 alette, gorgiera dorata e mantello asimmetrico in tessuto tecnico.
 */
export function buildAstridNovaRig(
  team: TeamId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[],
): ArticulatedRig {
  const m = createAthleteMaterials(
    team,
    {
      titaniumHex: 0xa4b3ca,
      polymerHex: 0x242e48,
      fabricHex: 0x3b2640,
      secondaryHex: 0xd9aa3e,
      secondaryMetalness: 0.9,
      secondaryRoughness: 0.46,
      secondaryClearcoat: 0.48,
      accentHex: 0xffc83d,
    },
    mats,
  );

  const rig = createArticulatedSkeleton(
    {
      pelvisY: 0.43,
      hipSpread: 0.106,
      legRadius: 0.046,
      legLength: 0.44,
      torsoHeight: 0.37,
      torsoRadius: 0.122,
      shoulderWidth: 0.21,
      shoulderY: 0.32,
      armRadius: 0.039,
      armLength: 0.34,
      headY: 0.43,
      tassetScale: 1.08,
      pelvisRotY: -0.18,
      torsoRotX: 0.06,
      torsoRotY: 0.22,
      headRotX: -0.04,
      headRotY: -0.14,
      leftArmRotX: -0.16,
      leftArmRotZ: -0.26,
      leftElbowRotX: -0.46,
      rightArmRotX: -0.48,
      rightArmRotZ: 0.2,
      rightElbowRotX: -0.68,
      leftLegRotX: -0.18,
      leftLegRotZ: -0.05,
      leftKneeRotX: 0.22,
      rightLegRotX: 0.12,
      rightLegRotZ: 0.05,
      rightKneeRotX: 0.16,
    },
    m,
    geoms,
  );

  const solarChestGeo = createBeveledPlate(
    [
      [-0.16, 0.155],
      [0.16, 0.155],
      [0.105, -0.13],
      [0, -0.175],
      [-0.105, -0.13],
    ],
    0.128,
    0.015,
    0.015,
    geoms,
  );
  const solarChest = new THREE.Mesh(solarChestGeo, m.titanium);
  solarChest.position.set(0, 0.22, 0.048);
  rig.torso.add(solarChest);

  const gorget = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.118, 0.022, 8, 16), geoms),
    m.secondary,
  );
  gorget.rotation.x = Math.PI / 2 - 0.15;
  gorget.position.set(0, 0.355, 0.01);
  rig.torso.add(gorget);

  attachLayeredPauldron(rig.leftArm, -1, 1.04, m.secondary, m.titanium, m.accent, geoms);
  attachLayeredPauldron(rig.rightArm, 1, 1.04, m.secondary, m.titanium, m.accent, geoms);

  const haloRing = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.22, 0.02, 8, 24), geoms),
    m.secondary,
  );
  haloRing.position.set(0, 0.08, -0.06);
  rig.dorsalRig.add(haloRing);

  const solarVaneGeo = createBeveledPlate(
    [
      [-0.026, 0],
      [0.026, 0],
      [0.015, 0.26],
      [-0.015, 0.26],
    ],
    0.016,
    0.004,
    0.004,
    geoms,
  );
  const haloFan = new THREE.Group();
  haloFan.position.set(0, 0.08, -0.07);
  for (let i = 0; i < 6; i++) {
    const angle = -Math.PI * 0.65 + (i / 5) * Math.PI * 1.3;
    const vane = new THREE.Mesh(solarVaneGeo, i % 2 === 0 ? m.blade : m.accent);
    vane.position.set(Math.sin(angle) * 0.18, Math.cos(angle) * 0.18, 0);
    vane.rotation.z = -angle;
    haloFan.add(vane);
  }
  rig.dorsalRig.add(haloFan);

  const capeGroup = new THREE.Group();
  capeGroup.position.set(-0.08, 0.06, -0.02);
  capeGroup.add(
    new THREE.Mesh(
      createTubePart(
        [
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(-0.08, -0.15, -0.14),
          new THREE.Vector3(-0.14, -0.36, -0.24),
        ],
        0.044,
        12,
        6,
        geoms,
      ),
      m.fabric,
    ),
  );
  rig.dorsalRig.add(capeGroup);

  const lanceShaftGeo = createSplineLathePart(
    [
      [0.014, -0.22],
      [0.036, 0],
      [0.028, 0.36],
      [0.012, 0.72],
    ],
    8,
    10,
    geoms,
  );
  const lanceShaft = new THREE.Mesh(lanceShaftGeo, m.secondary);
  lanceShaft.position.set(0.02, 0, 0.04);
  lanceShaft.rotation.x = Math.PI / 2 - 0.14;
  rig.weaponOrRig.add(lanceShaft);

  const helixPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const ang = t * Math.PI * 4;
    helixPts.push(new THREE.Vector3(Math.cos(ang) * 0.038, t * 0.48, Math.sin(ang) * 0.038));
  }
  const helix = new THREE.Mesh(createTubePart(helixPts, 0.01, 16, 6, geoms), m.blade);
  helix.position.set(0.02, 0.02, 0.12);
  helix.rotation.x = Math.PI / 2 - 0.14;
  rig.weaponOrRig.add(helix);

  const lanceTip = new THREE.Mesh(
    trackGeo(new THREE.OctahedronGeometry(0.052, 0), geoms),
    m.blade,
  );
  lanceTip.scale.set(0.82, 2.0, 0.82);
  lanceTip.position.set(0.02, 0.11, 0.74);
  lanceTip.rotation.x = Math.PI / 2 - 0.14;
  rig.weaponOrRig.add(lanceTip);

  buildSculptedHelm(
    rig.head,
    {
      width: 0.094,
      height: 0.2,
      depth: 0.108,
      shellMat: m.titanium,
      browMat: m.secondary,
      visorMat: m.visor,
    },
    geoms,
  );

  const crestGeo = createBeveledPlate(
    [
      [-0.018, 0],
      [0.068, 0.09],
      [0.022, 0.185],
      [-0.135, 0.125],
      [-0.088, 0],
    ],
    0.02,
    0.005,
    0.005,
    geoms,
  );
  const crest = new THREE.Mesh(crestGeo, m.blade);
  crest.position.set(0, 0.165, -0.01);
  crest.rotation.y = Math.PI / 2;
  rig.head.add(crest);

  rig.ambientUpdaters.push((elapsed, isMoving) => {
    haloFan.rotation.z = Math.sin(elapsed * 1.8) * 0.14;
    lanceTip.rotation.y = elapsed * 3.5;
    capeGroup.rotation.x = (isMoving ? 0.24 : 0.04) + Math.sin(elapsed * 3.0) * 0.07;
  });

  enableRigShadows(rig.pelvis);
  return rig;
}
