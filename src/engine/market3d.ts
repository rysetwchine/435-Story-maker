import * as THREE from 'three';

/**
 * Deterministic 3D market staging pieces: the vendor's hero stall with a
 * mango/produce counter display and lightweight villager buyer rigs.
 * Everything is a pure function of time + inputs so preview and export match.
 */

export const STALL_COUNTER_TOP_Y = 1.09;

function makeStripedTexture(stripeA: string, stripeB: string, stripes = 8): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const sw = c.width / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? stripeA : stripeB;
    ctx.fillRect(i * sw, 0, sw, c.height);
    ctx.fillStyle = 'rgba(0,0,0,0.05)';
    ctx.fillRect(i * sw, 0, 2, c.height);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Plump golden mango geometry (lathe profile, slightly kidney-curved), centred on origin. */
export function createMangoGeometry(): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.052, 0.014),
    new THREE.Vector2(0.086, 0.055),
    new THREE.Vector2(0.1, 0.115),
    new THREE.Vector2(0.09, 0.175),
    new THREE.Vector2(0.056, 0.22),
    new THREE.Vector2(0.022, 0.243),
    new THREE.Vector2(0.0, 0.25),
  ];
  const geo = new THREE.LatheGeometry(pts, 18);
  geo.translate(0, -0.125, 0);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const t = y / 0.25 + 0.5; // 0 at bottom, 1 at top
    // Gentle curve toward one side + flatter depth so it reads as a mango, not a sphere.
    const bend = (t - 0.45) * (t - 0.45) * 0.09 - 0.016;
    pos.setXYZ(i, x * 0.95 + bend, y, z * 0.82);
  }
  geo.computeVertexNormals();
  return geo;
}

export interface HeroStallRig {
  group: THREE.Group;
  /** Three produce piles on the counter (index 0 = left, 2 = right/buyer side). */
  goodsGroups: THREE.Group[];
  coinBox: THREE.Group;
  dispose(): void;
}

/**
 * Vendor's own stall: wooden counter, four posts, striped awning roof kept
 * well above the vendor's head, three produce trays on the counter and a
 * little coin box. Origin at ground centre; vendor stands behind the counter.
 */
export function buildHeroStall(goodsColor = '#ffc21c'): HeroStallRig {
  const group = new THREE.Group();
  const disposables: Array<{ dispose(): void }> = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };
  const add = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    material: THREE.Material,
    x = 0,
    y = 0,
    z = 0
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const woodMat = trackMat(new THREE.MeshStandardMaterial({ color: '#9c6a38', roughness: 0.84 }));
  const lightWoodMat = trackMat(new THREE.MeshStandardMaterial({ color: '#b98147', roughness: 0.8 }));
  const topWoodMat = trackMat(new THREE.MeshStandardMaterial({ color: '#cf9a5c', roughness: 0.72 }));
  const darkWoodMat = trackMat(new THREE.MeshStandardMaterial({ color: '#6a4523', roughness: 0.88 }));
  const trayMat = trackMat(new THREE.MeshStandardMaterial({ color: '#c9995a', roughness: 0.86 }));
  const trayRimMat = trackMat(new THREE.MeshStandardMaterial({ color: '#93622f', roughness: 0.85 }));
  const awningTex = makeStripedTexture('#d94a45', '#fff4e0', 10);
  disposables.push(awningTex);
  const awningMat = trackMat(
    new THREE.MeshStandardMaterial({ map: awningTex, roughness: 0.8, side: THREE.DoubleSide })
  );
  const valanceTex = makeStripedTexture('#d94a45', '#fff4e0', 10);
  disposables.push(valanceTex);
  const valanceMat = trackMat(
    new THREE.MeshStandardMaterial({ map: valanceTex, roughness: 0.8, side: THREE.DoubleSide })
  );

  // ---- Counter body + top slab
  const counter = add(group, track(new THREE.BoxGeometry(2.16, 1.02, 0.72)), woodMat, 0, 0.51, -1.55);
  counter.castShadow = true;
  const topSlab = add(group, track(new THREE.BoxGeometry(2.3, 0.07, 0.86)), topWoodMat, 0, 1.055, -1.55);
  topSlab.castShadow = false;

  // Vertical front planks + rail for a hand-built palengke look
  for (let i = 0; i < 6; i++) {
    const px = -0.9 + i * 0.36;
    add(group, track(new THREE.BoxGeometry(0.3, 0.9, 0.03)), i % 2 === 0 ? lightWoodMat : woodMat, px, 0.53, -1.178);
  }
  add(group, track(new THREE.BoxGeometry(2.18, 0.09, 0.07)), darkWoodMat, 0, 0.955, -1.16);
  add(group, track(new THREE.BoxGeometry(2.18, 0.09, 0.07)), darkWoodMat, 0, 0.08, -1.16);

  // ---- Four posts (kept at the sides so they never cross the vendor's face)
  const postGeo = track(new THREE.CylinderGeometry(0.052, 0.06, 3.3, 10));
  for (const [px, pz] of [
    [-1.07, -0.98],
    [1.07, -0.98],
    [-1.07, -2.86],
    [1.07, -2.86],
  ]) {
    add(group, postGeo, darkWoodMat, px, 1.65, pz);
  }
  // Side rails at counter height
  add(group, track(new THREE.BoxGeometry(0.06, 0.08, 1.88)), darkWoodMat, -1.07, 1.06, -1.92);
  add(group, track(new THREE.BoxGeometry(0.06, 0.08, 1.88)), darkWoodMat, 1.07, 1.06, -1.92);

  // ---- Striped roof sloping up toward the back, well above the hat / emote zone
  const roof = add(group, track(new THREE.BoxGeometry(2.46, 0.06, 2.3)), awningMat, 0, 3.35, -1.92);
  roof.rotation.x = 0.155;
  roof.castShadow = false;
  // Scalloped front valance
  const valance = add(group, track(new THREE.BoxGeometry(2.46, 0.13, 0.035)), valanceMat, 0, 3.1, -0.8);
  valance.castShadow = false;
  // Little tassels hanging from the valance
  const tasselMat = trackMat(new THREE.MeshStandardMaterial({ color: '#f2c14e', roughness: 0.7 }));
  for (let i = 0; i < 7; i++) {
    const tx = -1.05 + i * 0.35;
    add(group, track(new THREE.SphereGeometry(0.032, 8, 6)), tasselMat, tx, 3.01, -0.79).castShadow = false;
  }

  // ---- Counter display trays (stay put) + mango piles (emptied per sale)
  const trayGeo = track(new THREE.CylinderGeometry(0.16, 0.135, 0.05, 18));
  const trayRimGeo = track(new THREE.TorusGeometry(0.158, 0.02, 8, 22));
  const trayXs = [-0.82, -0.46, -0.1];
  const mangoGeo = track(createMangoGeometry());
  const stemGeo = track(new THREE.CylinderGeometry(0.012, 0.015, 0.035, 6));
  const stemMat = trackMat(new THREE.MeshStandardMaterial({ color: '#5f8a2c', roughness: 0.8 }));
  const mangoMats = [
    trackMat(new THREE.MeshStandardMaterial({ color: '#ffc41f', roughness: 0.3, emissive: '#7a4a00', emissiveIntensity: 0.12 })),
    trackMat(new THREE.MeshStandardMaterial({ color: '#ffb515', roughness: 0.32, emissive: '#7a4200', emissiveIntensity: 0.12 })),
    trackMat(new THREE.MeshStandardMaterial({ color: '#ffd23c', roughness: 0.3, emissive: '#8a5a00', emissiveIntensity: 0.12 })),
  ];
  const genericMats = [
    trackMat(new THREE.MeshStandardMaterial({ color: goodsColor, roughness: 0.42 })),
    trackMat(new THREE.MeshStandardMaterial({ color: goodsColor, roughness: 0.5 })),
    trackMat(new THREE.MeshStandardMaterial({ color: goodsColor, roughness: 0.34 })),
  ];
  const isMango = /^#ff(c|b|d)/i.test(goodsColor);

  const goodsGroups: THREE.Group[] = [];
  trayXs.forEach((tx, gi) => {
    const tray = new THREE.Group();
    tray.position.set(tx, STALL_COUNTER_TOP_Y + 0.02, -1.5);
    group.add(tray);
    const dish = add(tray, trayGeo, trayMat, 0, 0, 0);
    dish.castShadow = false;
    const rim = add(tray, trayRimGeo, trayRimMat, 0, 0.026, 0);
    rim.rotation.x = Math.PI / 2;
    rim.castShadow = false;

    const pile = new THREE.Group();
    pile.position.set(tx, STALL_COUNTER_TOP_Y + 0.05, -1.5);
    group.add(pile);
    goodsGroups.push(pile);

    const spots: Array<[number, number, number, number, number]> = [
      [-0.002, 0.012, -0.062, 0.22, 0.4],
      [-0.078, 0.008, 0.03, -0.35, 1.7],
      [0.078, 0.008, 0.022, 0.32, 2.9],
      [0.006, 0.072, 0.006, 0.05, 1.1],
    ];
    spots.forEach(([sx, sy, sz, rz, ry], fi) => {
      if (isMango) {
        const mango = add(pile, mangoGeo, mangoMats[(fi + gi) % mangoMats.length], sx, sy + 0.012, sz);
        mango.scale.setScalar(0.92);
        mango.rotation.set(0.12, ry, Math.PI / 2 + rz);
        const stem = new THREE.Mesh(stemGeo, stemMat);
        stem.position.set(0, 0.145, 0);
        stem.castShadow = false;
        mango.add(stem);
      } else {
        const fruit = add(
          pile,
          track(new THREE.SphereGeometry(0.072, 12, 10)),
          genericMats[(fi + gi) % genericMats.length],
          sx,
          sy + 0.02,
          sz
        );
        fruit.scale.set(1.05, 0.92, 1);
      }
    });
  });

  // ---- Coin box on the buyer side of the counter
  const coinBox = new THREE.Group();
  coinBox.position.set(0.33, STALL_COUNTER_TOP_Y, -1.42);
  group.add(coinBox);
  add(coinBox, track(new THREE.BoxGeometry(0.2, 0.12, 0.17)), darkWoodMat, 0, 0.06, 0);
  add(coinBox, track(new THREE.BoxGeometry(0.215, 0.025, 0.185)), lightWoodMat, 0, 0.125, 0).castShadow = false;
  const slot = add(
    coinBox,
    track(new THREE.BoxGeometry(0.11, 0.012, 0.035)),
    trackMat(new THREE.MeshStandardMaterial({ color: '#1d140b', roughness: 0.9 })),
    0,
    0.14,
    0
  );
  slot.castShadow = false;

  // ---- Back crates / sack for depth behind the vendor
  const crateMat = trackMat(new THREE.MeshStandardMaterial({ color: '#b17f45', roughness: 0.86 }));
  add(group, track(new THREE.BoxGeometry(0.52, 0.42, 0.52)), crateMat, 0.82, 0.21, -2.55);
  add(group, track(new THREE.BoxGeometry(0.44, 0.36, 0.44)), lightWoodMat, 0.78, 0.6, -2.56).rotation.y = 0.3;
  add(
    group,
    track(new THREE.CapsuleGeometry(0.22, 0.3, 6, 12)),
    trackMat(new THREE.MeshStandardMaterial({ color: '#d8bf8c', roughness: 0.92 })),
    -0.86,
    0.32,
    -2.5
  );

  group.visible = false;
  return {
    group,
    goodsGroups,
    coinBox,
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}

// ---------------------------------------------------------------- buyers

export interface BuyerAnimState {
  time: number;
  walking: boolean;
  walkPhase: number;
  /** Right arm reaching forward (paying with coin). */
  reachR: number;
  /** Left arm reaching forward (receiving the goods). */
  reachL: number;
  /** Carrying the purchased bag while walking away. */
  carry: boolean;
}

export interface BuyerRig {
  group: THREE.Group;
  update(state: BuyerAnimState): void;
  dispose(): void;
}

interface BuyerVariant {
  skin: string;
  top: string;
  bottom: string;
  hair: string;
  hat: 'straw' | 'cap' | 'scarf';
  accent: string;
  female: boolean;
}

const BUYER_VARIANTS: BuyerVariant[] = [
  { skin: '#b57a4e', top: '#e0705a', bottom: '#5e7f4d', hair: '#2f2016', hat: 'straw', accent: '#f2c14e', female: true },
  { skin: '#8d5c3a', top: '#4f86b8', bottom: '#5b4a3a', hair: '#1f1712', hat: 'cap', accent: '#d7d7d0', female: false },
  { skin: '#c58e63', top: '#8b6bb0', bottom: '#6d4e78', hair: '#5d5d5d', hat: 'scarf', accent: '#f0a04b', female: true },
];

/** Lightweight stylised villager buyer (~2.25 units tall) with arm reach + walk cycle. */
export function createBuyerRig(variantIndex: number): BuyerRig {
  const v = BUYER_VARIANTS[Math.abs(variantIndex) % BUYER_VARIANTS.length];
  const disposables: Array<{ dispose(): void }> = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };
  const mat = (color: string, roughness = 0.72) =>
    trackMat(new THREE.MeshStandardMaterial({ color, roughness }));
  const add = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    material: THREE.Material,
    x = 0,
    y = 0,
    z = 0
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const skinMat = mat(v.skin, 0.6);
  const topMat = mat(v.top, 0.78);
  const bottomMat = mat(v.bottom, 0.82);
  const hairMat = mat(v.hair, 0.68);
  const accentMat = mat(v.accent, 0.72);
  const shoeMat = mat('#3c2c20', 0.7);
  const eyeMat = mat('#201711', 0.4);
  const whiteMat = mat('#f7f3e8', 0.5);

  const group = new THREE.Group();
  const bodyRoot = new THREE.Group();
  bodyRoot.position.y = 0.98;
  group.add(bodyRoot);

  // Legs (pivot at hips)
  const legL = new THREE.Group();
  const legR = new THREE.Group();
  legL.position.set(-0.13, -0.02, 0);
  legR.position.set(0.13, -0.02, 0);
  bodyRoot.add(legL, legR);
  const legGeo = track(new THREE.CylinderGeometry(0.082, 0.07, 0.9, 10));
  const shoeGeo = track(new THREE.BoxGeometry(0.15, 0.09, 0.26));
  for (const [leg, side] of [
    [legL, -1],
    [legR, 1],
  ] as Array<[THREE.Group, number]>) {
    add(leg, legGeo, bottomMat, 0, -0.47, 0);
    add(leg, shoeGeo, shoeMat, 0, -0.93, 0.055 + side * 0.004);
  }

  // Torso
  add(bodyRoot, track(new THREE.CylinderGeometry(0.24, 0.31, 0.62, 16)), topMat, 0, 0.33, 0);
  // Rounded shoulders + collar
  add(bodyRoot, track(new THREE.SphereGeometry(0.265, 16, 12)), topMat, 0, 0.615, 0).scale.set(1.06, 0.5, 0.86);
  const collar = add(bodyRoot, track(new THREE.TorusGeometry(0.135, 0.028, 8, 20)), accentMat, 0, 0.7, 0.01);
  collar.rotation.x = Math.PI / 2 - 0.1;
  collar.castShadow = false;
  // Sash / apron accent for colour variety
  if (v.female) {
    add(bodyRoot, track(new THREE.CylinderGeometry(0.285, 0.42, 0.6, 18)), bottomMat, 0, -0.2, 0);
    const hem = add(bodyRoot, track(new THREE.TorusGeometry(0.41, 0.028, 8, 22)), accentMat, 0, -0.48, 0);
    hem.rotation.x = Math.PI / 2;
    hem.castShadow = false;
  } else {
    add(bodyRoot, track(new THREE.BoxGeometry(0.07, 0.56, 0.05)), accentMat, 0.1, 0.36, 0.255).rotation.z = 0.35;
  }

  // Arms (single-pivot stylised limbs)
  const armL = new THREE.Group();
  const armR = new THREE.Group();
  armL.position.set(-0.275, 0.595, 0);
  armR.position.set(0.275, 0.595, 0);
  bodyRoot.add(armL, armR);
  const armGeo = track(new THREE.CylinderGeometry(0.062, 0.052, 0.44, 10));
  const handGeo = track(new THREE.SphereGeometry(0.076, 12, 10));
  for (const arm of [armL, armR]) {
    add(arm, armGeo, topMat, 0, -0.22, 0);
    add(arm, handGeo, skinMat, 0, -0.47, 0);
  }

  // Head
  const head = new THREE.Group();
  head.position.set(0, 0.96, 0);
  bodyRoot.add(head);
  add(head, track(new THREE.SphereGeometry(0.28, 24, 18)), skinMat, 0, 0, 0).scale.set(1, 1.03, 0.95);
  // Eyes + smile
  for (const side of [-1, 1]) {
    add(head, track(new THREE.SphereGeometry(0.034, 10, 8)), eyeMat, side * 0.1, 0.03, 0.255);
    const shine = add(head, track(new THREE.SphereGeometry(0.012, 6, 6)), whiteMat, side * 0.112, 0.045, 0.283);
    shine.castShadow = false;
  }
  const smile = add(head, track(new THREE.TorusGeometry(0.07, 0.018, 6, 14, Math.PI)), eyeMat, 0, -0.07, 0.252);
  smile.rotation.z = Math.PI;
  smile.castShadow = false;
  // Hair
  const hairCap = add(
    head,
    track(new THREE.SphereGeometry(0.295, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.55)),
    hairMat,
    0,
    0.03,
    -0.02
  );
  hairCap.rotation.x = -0.28;
  if (v.hat === 'straw') {
    const brim = add(head, track(new THREE.CylinderGeometry(0.44, 0.47, 0.035, 22)), mat('#e6c26a', 0.82), 0, 0.185, 0);
    brim.castShadow = true;
    add(head, track(new THREE.CylinderGeometry(0.19, 0.235, 0.16, 18)), mat('#dcb45a', 0.82), 0, 0.265, 0);
    const band = add(head, track(new THREE.TorusGeometry(0.215, 0.02, 6, 20)), accentMat, 0, 0.21, 0);
    band.rotation.x = Math.PI / 2;
    band.castShadow = false;
  } else if (v.hat === 'cap') {
    const crown = add(
      head,
      track(new THREE.SphereGeometry(0.3, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.5)),
      accentMat,
      0,
      0.06,
      0
    );
    crown.scale.set(1.02, 0.95, 1.02);
    const bill = add(head, track(new THREE.CylinderGeometry(0.24, 0.24, 0.03, 18, 1, false, 0, Math.PI)), accentMat, 0, 0.125, 0.2);
    bill.scale.set(1, 1, 1.15);
    bill.rotation.y = 0;
    bill.castShadow = false;
  } else {
    const scarf = add(
      head,
      track(new THREE.SphereGeometry(0.31, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.72)),
      topMat,
      0,
      0.02,
      -0.02
    );
    scarf.rotation.x = -0.32;
    add(head, track(new THREE.SphereGeometry(0.085, 10, 8)), topMat, 0.2, 0.06, -0.22);
  }

  group.scale.setScalar(0.94);

  const update = (s: BuyerAnimState) => {
    const sw = Math.sin(s.walkPhase);
    const cw = Math.cos(s.walkPhase);
    if (s.walking) {
      bodyRoot.position.y = 0.98 + Math.abs(sw) * 0.035;
      bodyRoot.rotation.x = 0.055;
      bodyRoot.rotation.z = sw * 0.028;
      legL.rotation.x = sw * 0.52;
      legR.rotation.x = -sw * 0.52;
      armL.rotation.x = -sw * 0.48;
      armR.rotation.x = sw * 0.48;
    } else {
      bodyRoot.position.y = 0.98 + Math.sin(s.time * 2.2) * 0.008;
      bodyRoot.rotation.x = 0;
      bodyRoot.rotation.z = 0;
      legL.rotation.x = 0;
      legR.rotation.x = 0;
      armL.rotation.x = 0;
      armR.rotation.x = 0;
    }
    // Right arm reaches out with the coin
    armR.rotation.x = THREE.MathUtils.lerp(armR.rotation.x, -1.32, s.reachR);
    armR.rotation.z = -0.12 * s.reachR;
    // Left arm receives / carries the purchase
    const leftReach = Math.max(s.reachL * 1.22, s.carry ? 0.82 : 0);
    armL.rotation.x = THREE.MathUtils.lerp(armL.rotation.x, -leftReach, Math.min(1, Math.max(s.reachL, s.carry ? 1 : 0)));
    armL.rotation.z = 0.14 * (s.carry ? 1 : s.reachL);
    // Gentle head life
    head.rotation.x = Math.sin(s.time * 1.8) * 0.03 + (s.walking ? -0.03 : 0.02);
    head.rotation.y = s.walking ? 0 : Math.sin(s.time * 1.3) * 0.07;
    void cw;
  };

  return {
    group,
    update,
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}

/** Small kraft paper bag with two golden mangoes peeking out (buyer's purchase). */
export function buildPurchaseBag(goodsColor = '#ffc21c'): { group: THREE.Group; dispose(): void } {
  const group = new THREE.Group();
  const disposables: Array<{ dispose(): void }> = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };
  const bagMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#c8965a', roughness: 0.88, side: THREE.DoubleSide })
  );
  const bagFoldMat = trackMat(new THREE.MeshStandardMaterial({ color: '#a97a43', roughness: 0.9 }));
  const mangoMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#ffc21c', roughness: 0.3, emissive: '#7a4a00', emissiveIntensity: 0.12 })
  );
  const genericMat = trackMat(new THREE.MeshStandardMaterial({ color: goodsColor, roughness: 0.42 }));
  const isMango = /^#ff(c|b|d)/i.test(goodsColor);

  const bag = new THREE.Mesh(track(new THREE.CylinderGeometry(0.13, 0.11, 0.28, 12, 1, true)), bagMat);
  bag.position.y = 0;
  bag.castShadow = true;
  group.add(bag);
  const bottom = new THREE.Mesh(track(new THREE.CircleGeometry(0.11, 12)), bagFoldMat);
  bottom.rotation.x = -Math.PI / 2;
  bottom.position.y = -0.14;
  group.add(bottom);
  // Folded top cuff
  const cuff = new THREE.Mesh(track(new THREE.TorusGeometry(0.13, 0.02, 6, 16)), bagFoldMat);
  cuff.rotation.x = Math.PI / 2;
  cuff.position.y = 0.14;
  group.add(cuff);

  const mangoGeo = track(createMangoGeometry());
  if (isMango) {
    for (const [mx, mz, rz] of [
      [-0.045, 0.01, 0.5],
      [0.05, -0.01, -0.45],
    ] as Array<[number, number, number]>) {
      const m = new THREE.Mesh(mangoGeo, mangoMat);
      m.position.set(mx, 0.19, mz);
      m.scale.setScalar(0.5);
      m.rotation.set(0.1, mx * 9, rz);
      group.add(m);
    }
  } else {
    const m = new THREE.Mesh(track(new THREE.SphereGeometry(0.07, 10, 8)), genericMat);
    m.position.set(0, 0.17, 0);
    group.add(m);
  }
  group.visible = false;
  return { group, dispose: () => disposables.forEach((d) => d.dispose()) };
}

/** Golden payment coin mesh. */
export function buildCoinMesh(): { mesh: THREE.Mesh; dispose(): void } {
  const geo = new THREE.CylinderGeometry(0.058, 0.058, 0.018, 18);
  const mat = new THREE.MeshStandardMaterial({
    color: '#ffd23f',
    roughness: 0.28,
    metalness: 0.78,
    emissive: '#7a5200',
    emissiveIntensity: 0.25,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = Math.PI / 2;
  mesh.visible = false;
  return {
    mesh,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}
