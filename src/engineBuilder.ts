import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { EngineMaterials } from './engineMaterials';

export const CYL_Z = [-1.41, -0.47, 0.47, 1.41] as const;
// Classic flat-plane 180-deg inline-4 crank throws (1-3-4-2 firing order over 720-deg 4-stroke cycle)
const CRANK_PHASE = [0, Math.PI, Math.PI, 0] as const;
// 4-stroke combustion TDC offsets in [0, 4*PI): Cyl 1=0, Cyl 3=PI, Cyl 4=2*PI, Cyl 2=3*PI
const CYCLE_OFFSET = [0, Math.PI * 3, Math.PI, Math.PI * 2] as const;

const CRANK_Y = -0.32;
const CRANK_R = 0.36;
const ROD_L = 1.18;

interface CylinderKinematics {
  pistonGroup: THREE.Group;
  rodGroup: THREE.Group;
  intakeValves: THREE.Group[];
  exhaustValves: THREE.Group[];
  intakeSprings: THREE.Mesh[];
  exhaustSprings: THREE.Mesh[];
  flameMesh: THREE.Mesh;
  flameMat: THREE.MeshBasicMaterial;
}

function normalizeForMerge(raw: THREE.BufferGeometry, matrix: THREE.Matrix4): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  g.applyMatrix4(matrix);
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  if (!g.attributes.uv) {
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  // Keep only the standard 3 attributes so mergeGeometries never fails on mismatched attributes
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      g.deleteAttribute(key);
    }
  }
  return g;
}

function mergeGroupByMaterial(group: THREE.Group, skipObjects: THREE.Object3D[] = []): void {
  const skipSet = new Set<THREE.Object3D>(skipObjects);
  group.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(group.matrixWorld).invert();

  const buckets = new Map<THREE.Material, { geoms: THREE.BufferGeometry[]; noShadow: boolean }>();
  const toRemove: THREE.Object3D[] = [];

  const isSkipped = (obj: THREE.Object3D): boolean => {
    let cur: THREE.Object3D | null = obj;
    while (cur && cur !== group) {
      if (skipSet.has(cur)) return true;
      cur = cur.parent;
    }
    return false;
  };

  group.traverse((obj) => {
    if (obj === group || isSkipped(obj)) return;
    if ((obj as THREE.Mesh).isMesh) {
      const m = obj as THREE.Mesh;
      if (m.userData.isFlame || Array.isArray(m.material)) return;
      const mat = m.material;
      const relMat = new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld);
      const norm = normalizeForMerge(m.geometry, relMat);
      let b = buckets.get(mat);
      if (!b) {
        b = { geoms: [], noShadow: Boolean(m.userData.noShadow) };
        buckets.set(mat, b);
      }
      b.geoms.push(norm);
      toRemove.push(m);
    }
  });

  if (toRemove.length === 0) return;

  for (const obj of toRemove) {
    obj.parent?.remove(obj);
  }
  // Prune empty non-skipped subgroups left behind (e.g. bolt groups)
  for (const child of [...group.children]) {
    if (!skipSet.has(child) && !(child as THREE.Mesh).isMesh && child.children.length === 0) {
      group.remove(child);
    }
  }

  for (const [mat, b] of buckets.entries()) {
    const merged = mergeGeometries(b.geoms, false);
    b.geoms.forEach((g) => g.dispose());
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    if (b.noShadow) mesh.userData.noShadow = true;
    group.add(mesh);
  }
}

export class EngineRig {
  public readonly root = new THREE.Group();
  private materials: EngineMaterials;

  // 8 independently explodable & inspectable mechanical assemblies
  private layers: THREE.Group[] = [];
  private oilPanGroup = new THREE.Group();
  private blockSolidGroup = new THREE.Group();
  private blockCutawayGroup = new THREE.Group();
  private headSolidGroup = new THREE.Group();
  private valvetrainGroup = new THREE.Group();
  private standGroup = new THREE.Group();

  // Animated sub-assemblies
  private crankSpinGroup = new THREE.Group();
  private intakeCamSpin = new THREE.Group();
  private exhaustCamSpin = new THREE.Group();
  private crankPulleySpin = new THREE.Group();
  private waterPulleySpin = new THREE.Group();
  private altPulleySpin = new THREE.Group();
  private turboWheelSpin = new THREE.Group();
  private throttlePlate!: THREE.Mesh;
  private cylinders: CylinderKinematics[] = [];

  private meshesByLayer = new Map<number, THREE.Mesh[]>();
  private layerVis = [true, true, true, true, true, true, true, true];
  private focusedLayer = -1;
  private blueprintOn = false;
  private cutawayOn = false;
  private explodeAmt = 0;
  private crankAngle = 0;

  constructor(materials: EngineMaterials) {
    this.materials = materials;
    for (let i = 0; i < 8; i++) {
      const g = new THREE.Group();
      this.layers.push(g);
      this.meshesByLayer.set(i, []);
      this.root.add(g);
    }
    this.root.add(this.oilPanGroup);
    this.root.add(this.standGroup);

    this.buildValveCover();        // Layer 0
    this.buildCylinderHead();      // Layer 1
    this.buildCylinderBlock();     // Layer 2
    this.buildPistonsAndRods();    // Layer 3
    this.buildCrankAndFlywheel();  // Layer 4
    this.buildExhaustAndTurbo();   // Layer 5
    this.buildIntakeAndFuel();     // Layer 6
    this.buildTimingAndFront();    // Layer 7
    this.buildOilPan();            // Attached cleanly below block/crank
    this.buildEngineStand();       // Sleek tubular display stand

    // Merge static sibling meshes by material to slash draw calls from ~260 down to ~50 for 60fps rendering
    mergeGroupByMaterial(this.layers[0]);
    mergeGroupByMaterial(this.layers[1], [this.headSolidGroup, this.exhaustCamSpin, this.intakeCamSpin, this.valvetrainGroup]);
    mergeGroupByMaterial(this.exhaustCamSpin);
    mergeGroupByMaterial(this.intakeCamSpin);
    mergeGroupByMaterial(this.blockSolidGroup);
    mergeGroupByMaterial(this.blockCutawayGroup);
    for (const cyl of this.cylinders) {
      mergeGroupByMaterial(cyl.pistonGroup);
      mergeGroupByMaterial(cyl.rodGroup);
      for (const v of cyl.intakeValves) mergeGroupByMaterial(v);
      for (const v of cyl.exhaustValves) mergeGroupByMaterial(v);
    }
    mergeGroupByMaterial(this.crankSpinGroup);
    mergeGroupByMaterial(this.layers[5], [this.turboWheelSpin]);
    mergeGroupByMaterial(this.turboWheelSpin);
    mergeGroupByMaterial(this.layers[6], [this.throttlePlate]);
    mergeGroupByMaterial(this.layers[7], [this.crankPulleySpin, this.waterPulleySpin, this.altPulleySpin]);
    mergeGroupByMaterial(this.crankPulleySpin);
    mergeGroupByMaterial(this.waterPulleySpin);
    mergeGroupByMaterial(this.altPulleySpin);
    mergeGroupByMaterial(this.oilPanGroup);
    mergeGroupByMaterial(this.standGroup);

    // Register meshes per layer for spotlighting & cast/receive shadows
    for (let i = 0; i < 8; i++) {
      const list = this.meshesByLayer.get(i)!;
      this.layers[i].traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          if (!m.userData.noShadow) {
            m.castShadow = true;
            m.receiveShadow = true;
          }
          if (!m.userData.isFlame) {
            m.userData.baseMat = m.material;
            list.push(m);
          }
        }
      });
    }
    this.oilPanGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.castShadow = true;
        m.receiveShadow = true;
        m.userData.baseMat = m.material;
        this.meshesByLayer.get(2)!.push(m);
      }
    });
    this.standGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });

    this.setCutaway(false);
    this.updateKinematics(0, 850);
  }

  private addBolt(parent: THREE.Object3D, x: number, y: number, z: number, r = 0.045, h = 0.04, rotX = 0, rotZ = 0) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.set(rotX, 0, rotZ);
    const head = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 6), this.materials.machinedAlu);
    const washer = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 1.38, r * 1.38, h * 0.3, 10),
      this.materials.darkSteel
    );
    washer.position.y = -h * 0.45;
    g.add(head, washer);
    parent.add(g);
  }

  private makeGear(radius: number, thickness: number, teeth: number, mat: THREE.Material, holes = 5): THREE.Mesh {
    const shape = new THREE.Shape();
    const outerR = radius;
    const innerR = radius * 0.87;
    const step = (Math.PI * 2) / teeth;
    for (let i = 0; i < teeth; i++) {
      const a0 = i * step;
      const a1 = a0 + step * 0.25;
      const a2 = a0 + step * 0.50;
      const a3 = a0 + step * 0.75;
      if (i === 0) shape.moveTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
      else shape.lineTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
      shape.lineTo(Math.cos(a1) * outerR, Math.sin(a1) * outerR);
      shape.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
      shape.lineTo(Math.cos(a3) * innerR, Math.sin(a3) * innerR);
    }
    shape.closePath();

    // Central bore
    const bore = new THREE.Path();
    bore.absarc(0, 0, radius * 0.22, 0, Math.PI * 2, true);
    shape.holes.push(bore);

    // Weight-reduction spokes
    if (holes > 0) {
      for (let h = 0; h < holes; h++) {
        const ha = (h / holes) * Math.PI * 2;
        const hp = new THREE.Path();
        hp.absarc(Math.cos(ha) * radius * 0.56, Math.sin(ha) * radius * 0.56, radius * 0.16, 0, Math.PI * 2, true);
        shape.holes.push(hp);
      }
    }

    const geom = new THREE.ExtrudeGeometry(shape, {
      depth: thickness,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.01,
      bevelSegments: 1,
    });
    geom.translate(0, 0, -thickness * 0.5);
    return new THREE.Mesh(geom, mat);
  }

  private makeHelicalSpring(radius: number, height: number, turns: number, wireR: number): THREE.BufferGeometry {
    const pts: THREE.Vector3[] = [];
    const steps = turns * 8;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const a = t * turns * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * radius, t * height, Math.sin(a) * radius));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    return new THREE.TubeGeometry(curve, steps, wireR, 5, false);
  }

  // ── LAYER 0: ICONIC WRINKLE-RED DOHC VALVE COVER & 4 COIL-ON-PLUG PACKS ──
  private buildValveCover(): void {
    const g = this.layers[0];
    const baseY = 2.08;

    // Sculpted twin-cam hump cross-section extruded along Z
    const shape = new THREE.Shape();
    shape.moveTo(-0.82, 0.0);
    shape.lineTo(-0.82, 0.14);
    shape.lineTo(-0.74, 0.44);
    shape.quadraticCurveTo(-0.68, 0.54, -0.52, 0.55);
    shape.lineTo(-0.26, 0.55);
    shape.lineTo(-0.20, 0.43); // Central spark-plug valley
    shape.lineTo(0.20, 0.43);
    shape.lineTo(0.26, 0.55);
    shape.lineTo(0.52, 0.55);
    shape.quadraticCurveTo(0.68, 0.54, 0.74, 0.44);
    shape.lineTo(0.82, 0.14);
    shape.lineTo(0.82, 0.0);
    shape.closePath();

    const len = 3.74;
    const coverGeom = new THREE.ExtrudeGeometry(shape, {
      depth: len,
      bevelEnabled: true,
      bevelThickness: 0.055,
      bevelSize: 0.045,
      bevelSegments: 4,
    });
    coverGeom.translate(0, baseY, -len * 0.5 - 0.08);
    const cover = new THREE.Mesh(coverGeom, this.materials.crinkleRed);
    g.add(cover);

    // Machined flange gasket lip along perimeter
    const flange = new THREE.Mesh(
      new THREE.BoxGeometry(1.70, 0.06, len + 0.10),
      this.materials.machinedAlu
    );
    flange.position.set(0, baseY, -0.08);
    g.add(flange);

    // Embossed DOHC 16V TURBO machined plaque sitting proud on exhaust cam hump
    const badgeBezel = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.024, 2.32),
      this.materials.machinedAlu
    );
    badgeBezel.position.set(-0.43, baseY + 0.598, -0.08);
    const badge = new THREE.Mesh(
      new THREE.BoxGeometry(2.26, 0.018, 0.31),
      this.materials.valveCoverBadge
    );
    badge.position.set(-0.43, baseY + 0.612, -0.08);
    badge.rotation.y = -Math.PI / 2;
    g.add(badgeBezel, badge);

    // Machined Billet Oil Filler Cap (front intake hump)
    const oilNeck = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.20, 0.14, 24),
      this.materials.darkSteel
    );
    oilNeck.position.set(0.45, baseY + 0.63, 1.32);
    const oilCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.21, 0.21, 0.08, 12),
      this.materials.machinedAlu
    );
    oilCap.position.set(0.45, baseY + 0.71, 1.32);
    g.add(oilNeck, oilCap);

    // 4 Black Coil-on-Plug Ignition Packs + wiring loom down the central valley
    for (const cz of CYL_Z) {
      const coilBody = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.16, 0.32),
        this.materials.matteBlackPlastic
      );
      coilBody.position.set(0, baseY + 0.50, cz);
      const coilPlug = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.11, 0.14),
        this.materials.darkSteel
      );
      coilPlug.position.set(0.14, baseY + 0.51, cz);
      const coilCap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.08, 0.04, 16),
        this.materials.crinkleRed
      );
      coilCap.position.set(-0.02, baseY + 0.585, cz);
      g.add(coilBody, coilPlug, coilCap);
      this.addBolt(g, -0.10, baseY + 0.58, cz + 0.12, 0.028, 0.025);
    }

    // Ignition coil harness rail
    const loom = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032, 0.032, 3.45, 10),
      this.materials.matteBlackPlastic
    );
    loom.rotation.x = Math.PI / 2;
    loom.position.set(0.21, baseY + 0.50, -0.05);
    g.add(loom);

    // 10 Stainless Valve Cover Acorn Bolts
    for (const bz of [-1.72, -0.86, 0, 0.86, 1.72]) {
      this.addBolt(g, -0.74, baseY + 0.54, bz, 0.045, 0.045);
      this.addBolt(g, 0.74, baseY + 0.54, bz, 0.045, 0.045);
    }
  }

  // ── LAYER 1: SAND-CAST DOHC CYLINDER HEAD, TWIN CAMSHAFTS & 16 ANIMATED VALVES ──
  private buildCylinderHead(): void {
    const g = this.layers[1];

    // Multi-Layer Steel (MLS) Copper/Steel Head Gasket at y = 1.56
    const gasket = new THREE.Mesh(
      new THREE.BoxGeometry(1.74, 0.03, 3.92),
      this.materials.copper
    );
    gasket.position.set(0, 1.565, 0);
    g.add(gasket);

    // Cast Aluminum Head Body (split between solid rear/sides and cutaway front!)
    const headBase = new THREE.Mesh(
      new THREE.BoxGeometry(1.70, 0.48, 3.90),
      this.materials.castAlu
    );
    headBase.position.set(0, 1.82, 0);
    this.headSolidGroup.add(headBase);
    g.add(this.headSolidGroup);

    // Cutaway structural head frame (visible in Cutaway mode so valvetrain shines cleanly!)
    const headDeck = new THREE.Mesh(
      new THREE.BoxGeometry(1.70, 0.10, 3.90),
      this.materials.machinedAlu
    );
    headDeck.position.set(0, 1.62, 0);
    g.add(headDeck);

    // Cam bearing towers (5 machined aluminum journal caps holding both camshafts!)
    for (const tz of [-1.82, -0.94, 0, 0.94, 1.82]) {
      const tower = new THREE.Mesh(
        new THREE.BoxGeometry(1.56, 0.42, 0.14),
        this.materials.castAlu
      );
      tower.position.set(0, 1.86, tz);
      g.add(tower);
      this.addBolt(g, -0.60, 2.09, tz, 0.036, 0.035);
      this.addBolt(g, 0.0, 2.09, tz, 0.036, 0.035);
      this.addBolt(g, 0.60, 2.09, tz, 0.036, 0.035);
    }

    // Twin Overhead Billet Steel Camshafts (Intake +X, Exhaust -X)
    const camY = 2.18;
    const camX = 0.40;
    this.exhaustCamSpin.position.set(-camX, camY, 0);
    this.intakeCamSpin.position.set(camX, camY, 0);
    g.add(this.exhaustCamSpin, this.intakeCamSpin);

    const buildCamShaft = (target: THREE.Group, isIntake: boolean) => {
      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.068, 0.068, 4.18, 20),
        this.materials.billetSteel
      );
      shaft.rotation.x = Math.PI / 2;
      target.add(shaft);

      // Egg-shaped cam lobe extruded cross-section
      const lobeShape = new THREE.Shape();
      lobeShape.absarc(0, 0, 0.095, 0, Math.PI, false);
      lobeShape.quadraticCurveTo(-0.085, -0.19, 0, -0.21);
      lobeShape.quadraticCurveTo(0.085, -0.19, 0.095, 0);
      const lobeGeom = new THREE.ExtrudeGeometry(lobeShape, {
        depth: 0.075,
        bevelEnabled: true,
        bevelThickness: 0.008,
        bevelSize: 0.008,
        bevelSegments: 2,
      });
      lobeGeom.translate(0, 0, -0.0375);

      CYL_Z.forEach((cz, ci) => {
        // Cam turns at half crank speed; time each cylinder's lobe nose cleanly to its intake or exhaust stroke
        const cycleOff = CYCLE_OFFSET[ci];
        const lobePhase = -(cycleOff * 0.5) + (isIntake ? -Math.PI * 0.72 : Math.PI * 0.72);
        for (const dz of [-0.16, 0.16]) {
          const lobe = new THREE.Mesh(lobeGeom, this.materials.machinedAlu);
          lobe.position.set(0, 0, cz + dz);
          lobe.rotation.z = lobePhase;
          target.add(lobe);
        }
      });

      // Toothed Anodized Billet Cam Sprocket at Front (+Z)
      const sprocket = this.makeGear(0.32, 0.09, 28, this.materials.anodizedGold, 5);
      sprocket.position.set(0, 0, 2.08);
      const centerBolt = new THREE.Mesh(
        new THREE.CylinderGeometry(0.075, 0.075, 0.13, 6),
        this.materials.darkSteel
      );
      centerBolt.rotation.x = Math.PI / 2;
      centerBolt.position.set(0, 0, 2.11);
      target.add(sprocket, centerBolt);
    };

    buildCamShaft(this.exhaustCamSpin, false);
    buildCamShaft(this.intakeCamSpin, true);

    // 4 Ceramic/Iridium Spark Plugs down cylinder centers
    for (const cz of CYL_Z) {
      const hex = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.09, 6), this.materials.machinedAlu);
      hex.position.set(0, 1.98, cz);
      const ceramic = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.048, 0.24, 14), this.materials.castAlu);
      ceramic.position.set(0, 2.14, cz);
      const electrode = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.015, 0.12, 10), this.materials.copper);
      electrode.position.set(0, 1.62, cz);
      g.add(hex, ceramic, electrode);
    }

    // Prepare 16 Poppet Valves + 16 Helical Springs (stored in valvetrainGroup + cylinders array)
    g.add(this.valvetrainGroup);
    const springGeom = this.makeHelicalSpring(0.068, 0.28, 6, 0.012);
    const stemGeom = new THREE.CylinderGeometry(0.016, 0.016, 0.44, 8);
    const headGeom = new THREE.CylinderGeometry(0.018, 0.115, 0.055, 14);
    const retainerGeom = new THREE.CylinderGeometry(0.085, 0.075, 0.032, 12);

    CYL_Z.forEach((cz) => {
      const intakeValves: THREE.Group[] = [];
      const exhaustValves: THREE.Group[] = [];
      const intakeSprings: THREE.Mesh[] = [];
      const exhaustSprings: THREE.Mesh[] = [];

      for (const dz of [-0.16, 0.16]) {
        // Exhaust valve (-X side, tilted outward)
        const evPivot = new THREE.Group();
        evPivot.position.set(-0.22, 1.76, cz + dz);
        evPivot.rotation.z = 0.28;
        const evMove = new THREE.Group();
        const evStem = new THREE.Mesh(stemGeom, this.materials.billetSteel);
        const evHead = new THREE.Mesh(headGeom, this.materials.exhaustMetal);
        evHead.position.y = -0.22;
        const evRet = new THREE.Mesh(retainerGeom, this.materials.anodizedGold);
        evRet.position.y = 0.20;
        evStem.userData.noShadow = true;
        evHead.userData.noShadow = true;
        evRet.userData.noShadow = true;
        evMove.add(evStem, evHead, evRet);
        const evSpring = new THREE.Mesh(springGeom, this.materials.darkSteel);
        evSpring.position.y = -0.07;
        evSpring.userData.noShadow = true;
        evPivot.add(evMove, evSpring);
        this.valvetrainGroup.add(evPivot);
        exhaustValves.push(evMove);
        exhaustSprings.push(evSpring);

        // Intake valve (+X side, tilted outward)
        const ivPivot = new THREE.Group();
        ivPivot.position.set(0.22, 1.76, cz + dz);
        ivPivot.rotation.z = -0.28;
        const ivMove = new THREE.Group();
        const ivStem = new THREE.Mesh(stemGeom, this.materials.billetSteel);
        const ivHead = new THREE.Mesh(headGeom, this.materials.billetSteel);
        ivHead.position.y = -0.22;
        const ivRet = new THREE.Mesh(retainerGeom, this.materials.anodizedGold);
        ivRet.position.y = 0.20;
        ivStem.userData.noShadow = true;
        ivHead.userData.noShadow = true;
        ivRet.userData.noShadow = true;
        ivMove.add(ivStem, ivHead, ivRet);
        const ivSpring = new THREE.Mesh(springGeom, this.materials.darkSteel);
        ivSpring.position.y = -0.07;
        ivSpring.userData.noShadow = true;
        ivPivot.add(ivMove, ivSpring);
        this.valvetrainGroup.add(ivPivot);
        intakeValves.push(ivMove);
        intakeSprings.push(ivSpring);
      }

      // Live volumetric combustion plasma flash dome (visible in Cutaway & Explode!)
      const flameMat = new THREE.MeshBasicMaterial({
        color: 0xff9b26,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const flameMesh = new THREE.Mesh(new THREE.SphereGeometry(0.34, 14, 10), flameMat);
      flameMesh.scale.set(1.0, 0.42, 1.0);
      flameMesh.position.set(0, 1.44, cz);
      flameMesh.userData.isFlame = true;
      flameMesh.userData.noShadow = true;
      this.layers[2].add(flameMesh);

      this.cylinders.push({
        pistonGroup: new THREE.Group(),
        rodGroup: new THREE.Group(),
        intakeValves,
        exhaustValves,
        intakeSprings,
        exhaustSprings,
        flameMesh,
        flameMat,
      });
    });
  }

  // ── LAYER 2: SAND-CAST ALUMINUM CYLINDER BLOCK + HONED IRON SLEEVES + CUTAWAY ──
  private buildCylinderBlock(): void {
    const g = this.layers[2];

    // 4 Honed Cast-Iron Cylinder Sleeves (full cylinder in Solid; rear 210-deg arc in Cutaway!)
    for (const cz of CYL_Z) {
      const solidSleeve = new THREE.Mesh(
        new THREE.CylinderGeometry(0.42, 0.42, 1.38, 32, 1, true),
        this.materials.honedIron
      );
      solidSleeve.position.set(0, 0.88, cz);
      this.blockSolidGroup.add(solidSleeve);

      // Cutaway open-front honed cylinder sleeve (215 deg back wall so pistons & rings gleam!)
      const cutSleeve = new THREE.Mesh(
        new THREE.CylinderGeometry(0.42, 0.42, 1.38, 28, 1, true, -Math.PI * 0.15, Math.PI * 1.28),
        this.materials.honedIron
      );
      cutSleeve.position.set(0, 0.88, cz);
      this.blockCutawayGroup.add(cutSleeve);
    }

    // Solid Engine Block Outer Casting (with realistic structural webbing & bosses!)
    const upperBlock = new THREE.Mesh(
      new THREE.BoxGeometry(1.56, 1.24, 3.86),
      this.materials.castAlu
    );
    upperBlock.position.set(0, 0.94, 0);
    this.blockSolidGroup.add(upperBlock);

    // Lower crankcase skirt flaring slightly wider around crankshaft throws
    const skirtShape = new THREE.Shape();
    skirtShape.moveTo(-0.78, 0.34);
    skirtShape.lineTo(-0.96, -0.58);
    skirtShape.lineTo(0.96, -0.58);
    skirtShape.lineTo(0.78, 0.34);
    skirtShape.closePath();
    const skirtGeom = new THREE.ExtrudeGeometry(skirtShape, { depth: 3.86, bevelEnabled: false });
    skirtGeom.translate(0, 0, -1.93);
    const skirtSolid = new THREE.Mesh(skirtGeom, this.materials.castAlu);
    this.blockSolidGroup.add(skirtSolid);

    // External Structural Webbing Ribs & Brass Core Freeze Plugs on both sides
    for (const side of [-1, 1]) {
      for (const rz of [-1.41, -0.47, 0.47, 1.41]) {
        const vRib = new THREE.Mesh(
          new THREE.BoxGeometry(0.08, 1.35, 0.10),
          this.materials.castAlu
        );
        vRib.position.set(side * 0.81, 0.64, rz);
        this.blockSolidGroup.add(vRib);

        const freezePlug = new THREE.Mesh(
          new THREE.CylinderGeometry(0.11, 0.11, 0.04, 18),
          this.materials.brass
        );
        freezePlug.rotation.z = Math.PI / 2;
        freezePlug.position.set(side * 0.79, 1.05, rz + 0.24 * (rz < 1 ? 1 : -1));
        this.blockSolidGroup.add(freezePlug);
      }
      // Horizontal reinforcement boss rib
      const hRib = new THREE.Mesh(
        new THREE.BoxGeometry(0.10, 0.11, 3.74),
        this.materials.castAlu
      );
      hRib.position.set(side * 0.82, 0.34, 0);
      this.blockSolidGroup.add(hRib);
    }

    // Spin-on performance oil filter canister + machined mount boss (-X front lower side)
    const oilMount = new THREE.Mesh(
      new THREE.CylinderGeometry(0.19, 0.21, 0.14, 18),
      this.materials.machinedAlu
    );
    oilMount.rotation.z = Math.PI / 2;
    oilMount.position.set(-0.88, 0.08, 1.08);
    const oilFilter = new THREE.Mesh(
      new THREE.CylinderGeometry(0.17, 0.17, 0.38, 20),
      this.materials.darkSteel
    );
    oilFilter.rotation.z = Math.PI / 2;
    oilFilter.position.set(-1.12, 0.08, 1.08);
    const oilBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.174, 0.174, 0.08, 20),
      this.materials.anodizedGold
    );
    oilBand.rotation.z = Math.PI / 2;
    oilBand.position.set(-1.16, 0.08, 1.08);
    this.blockSolidGroup.add(oilMount, oilFilter, oilBand);

    // Oil Dipstick tube & bright anodized yellow/gold finger pull ring
    const dipTube = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.025, 1.25, 10),
      this.materials.darkSteel
    );
    dipTube.rotation.z = 0.14;
    dipTube.position.set(-0.92, 0.72, 1.54);
    const dipRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.075, 0.022, 8, 18),
      this.materials.anodizedGold
    );
    dipRing.position.set(-1.01, 1.40, 1.54);
    this.blockSolidGroup.add(dipTube, dipRing);

    // ── CUTAWAY BLOCK CASTING (Rear wall + top/bottom decks + red machined cut faces!) ──
    const backWall = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 1.98, 3.86),
      this.materials.castAlu
    );
    backWall.position.set(0.58, 0.46, 0);
    this.blockCutawayGroup.add(backWall);

    // End bulkheads (front & rear) with red cutaway edges along -X face
    for (const bz of [-1.88, 1.88]) {
      const bulkhead = new THREE.Mesh(
        new THREE.BoxGeometry(1.56, 2.02, 0.14),
        this.materials.castAlu
      );
      bulkhead.position.set(0, 0.46, bz);
      const cutEdge = new THREE.Mesh(
        new THREE.BoxGeometry(0.04, 1.88, 0.15),
        this.materials.cutawayRed
      );
      cutEdge.position.set(-0.78, 0.46, bz);
      this.blockCutawayGroup.add(bulkhead, cutEdge);
    }

    // Top deck rail & red cutaway stripe
    const topDeckRail = new THREE.Mesh(
      new THREE.BoxGeometry(0.84, 0.10, 3.86),
      this.materials.machinedAlu
    );
    topDeckRail.position.set(0.36, 1.52, 0);
    const cutTopEdge = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.11, 3.86),
      this.materials.cutawayRed
    );
    cutTopEdge.position.set(-0.08, 1.52, 0);
    this.blockCutawayGroup.add(topDeckRail, cutTopEdge);

    // Main bearing bulkheads supporting the 5 crankshaft main journals
    for (const mz of [-1.84, -0.94, 0.0, 0.94, 1.84]) {
      const saddle = new THREE.Mesh(
        new THREE.BoxGeometry(1.12, 0.42, 0.15),
        this.materials.darkSteel
      );
      saddle.position.set(0.18, -0.32, mz);
      this.blockCutawayGroup.add(saddle);
    }

    g.add(this.blockSolidGroup, this.blockCutawayGroup);
  }

  // ── LAYER 3: 4 FORGED ALUMINUM PISTONS, 3 RINGS EACH & FORGED H-BEAM CONNECTING RODS ──
  private buildPistonsAndRods(): void {
    const g = this.layers[3];

    CYL_Z.forEach((cz, ci) => {
      const cyl = this.cylinders[ci];
      const pGrp = cyl.pistonGroup;
      pGrp.position.set(0, 0.9, cz);

      // Forged Piston Crown & Skirt
      const crown = new THREE.Mesh(
        new THREE.CylinderGeometry(0.388, 0.388, 0.28, 32),
        this.materials.machinedAlu
      );
      crown.position.y = 0.08;
      pGrp.add(crown);

      // Piston Lower Skirts (machined cut-away weight-saving profile)
      const skirt = new THREE.Mesh(
        new THREE.CylinderGeometry(0.382, 0.376, 0.22, 24, 1, true),
        this.materials.castAlu
      );
      skirt.position.y = -0.14;
      pGrp.add(skirt);

      // 3 Precision Piston Rings (2 compression rings + 1 bronze oil control ring)
      const ringYs = [0.175, 0.12, 0.065];
      ringYs.forEach((ry, ri) => {
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.391, 0.014, 8, 32),
          ri === 2 ? this.materials.copper : this.materials.darkSteel
        );
        ring.rotation.x = Math.PI / 2;
        ring.position.y = ry;
        pGrp.add(ring);
      });

      // 4 Valve Relief Pockets on Top of Piston Crown
      for (const vx of [-0.15, 0.15]) {
        for (const vz of [-0.14, 0.14]) {
          const pocket = new THREE.Mesh(
            new THREE.CylinderGeometry(0.085, 0.085, 0.014, 14),
            this.materials.darkSteel
          );
          pocket.position.set(vx, 0.22, vz);
          pGrp.add(pocket);
        }
      }

      // Wrist Pin (Gudgeon Pin) + Bronze Retainer Clips
      const wristPin = new THREE.Mesh(
        new THREE.CylinderGeometry(0.082, 0.082, 0.64, 18),
        this.materials.billetSteel
      );
      wristPin.rotation.x = Math.PI / 2;
      pGrp.add(wristPin);

      // ── FORGED H-BEAM CONNECTING ROD ──
      const rGrp = cyl.rodGroup;
      rGrp.position.set(0, CRANK_Y, cz);

      // Big-End Journal Collar + Split Rod Cap + 2 ARP Bolts
      const bigEnd = new THREE.Mesh(
        new THREE.CylinderGeometry(0.24, 0.24, 0.21, 24),
        this.materials.billetSteel
      );
      bigEnd.rotation.x = Math.PI / 2;
      const bigShell = new THREE.Mesh(
        new THREE.CylinderGeometry(0.175, 0.175, 0.22, 20),
        this.materials.copper
      );
      bigShell.rotation.x = Math.PI / 2;
      rGrp.add(bigEnd, bigShell);

      for (const bx of [-0.26, 0.26]) {
        const boss = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.22, 0.16), this.materials.billetSteel);
        boss.position.set(bx, 0, 0);
        const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.34, 6), this.materials.darkSteel);
        bolt.position.set(bx, -0.02, 0);
        rGrp.add(boss, bolt);
      }

      // H-Beam Forged Shank (center web + 2 side flanges!)
      const web = new THREE.Mesh(new THREE.BoxGeometry(0.08, ROD_L - 0.28, 0.06), this.materials.darkSteel);
      web.position.y = ROD_L * 0.5;
      const flangeL = new THREE.Mesh(new THREE.BoxGeometry(0.045, ROD_L - 0.26, 0.15), this.materials.billetSteel);
      flangeL.position.set(-0.065, ROD_L * 0.5, 0);
      const flangeR = new THREE.Mesh(new THREE.BoxGeometry(0.045, ROD_L - 0.26, 0.15), this.materials.billetSteel);
      flangeR.position.set(0.065, ROD_L * 0.5, 0);
      rGrp.add(web, flangeL, flangeR);

      // Small-End Wrist Pin Eye
      const smallEnd = new THREE.Mesh(
        new THREE.CylinderGeometry(0.135, 0.135, 0.19, 20),
        this.materials.billetSteel
      );
      smallEnd.rotation.x = Math.PI / 2;
      smallEnd.position.y = ROD_L;
      const smallBush = new THREE.Mesh(
        new THREE.CylinderGeometry(0.095, 0.095, 0.20, 16),
        this.materials.brass
      );
      smallBush.rotation.x = Math.PI / 2;
      smallBush.position.y = ROD_L;
      rGrp.add(smallEnd, smallBush);

      g.add(pGrp, rGrp);
    });
  }

  // ── LAYER 4: COUNTERWEIGHTED BILLET CRANKSHAFT & TOOTHED FLYWHEEL ──
  private buildCrankAndFlywheel(): void {
    const g = this.layers[4];
    this.crankSpinGroup.position.set(0, CRANK_Y, 0);
    g.add(this.crankSpinGroup);

    // 5 Main Bearing Journals along Z
    for (const mz of [-1.84, -0.94, 0.0, 0.94, 1.84]) {
      const mainJ = new THREE.Mesh(
        new THREE.CylinderGeometry(0.19, 0.19, 0.28, 24),
        this.materials.machinedAlu
      );
      mainJ.rotation.x = Math.PI / 2;
      mainJ.position.z = mz;
      this.crankSpinGroup.add(mainJ);
    }

    // Front snout & rear flywheel flange
    const frontSnout = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.14, 0.55, 20),
      this.materials.billetSteel
    );
    frontSnout.rotation.x = Math.PI / 2;
    frontSnout.position.z = 2.02;
    this.crankSpinGroup.add(frontSnout);

    // Sculpted Crank Web Counterweight Geometry
    const webShape = new THREE.Shape();
    webShape.absarc(0, 0, 0.48, Math.PI * 0.72, Math.PI * 2.28, false);
    webShape.lineTo(0.19, CRANK_R + 0.14);
    webShape.absarc(0, CRANK_R, 0.19, 0, Math.PI, false);
    webShape.closePath();
    const webGeom = new THREE.ExtrudeGeometry(webShape, {
      depth: 0.11,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.015,
      bevelSegments: 2,
    });
    webGeom.translate(0, 0, -0.055);

    // 4 Crankpin Throws & 8 Counterweight Webs
    CYL_Z.forEach((cz, ci) => {
      const phase = CRANK_PHASE[ci];
      const throwGrp = new THREE.Group();
      throwGrp.position.z = cz;
      throwGrp.rotation.z = phase;

      const pin = new THREE.Mesh(
        new THREE.CylinderGeometry(0.165, 0.165, 0.27, 24),
        this.materials.machinedAlu
      );
      pin.rotation.x = Math.PI / 2;
      pin.position.y = CRANK_R;
      throwGrp.add(pin);

      for (const wz of [-0.21, 0.21]) {
        const cw = new THREE.Mesh(webGeom, this.materials.darkSteel);
        cw.position.z = wz;
        throwGrp.add(cw);
      }
      this.crankSpinGroup.add(throwGrp);
    });

    // Heavy Rear Billet Flywheel + Starter Ring Gear + Clutch Friction Disc (-Z)
    const fwZ = -2.14;
    const ringGear = this.makeGear(0.92, 0.12, 48, this.materials.darkSteel, 0);
    ringGear.position.z = fwZ;
    const fwDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.84, 0.84, 0.16, 40),
      this.materials.billetSteel
    );
    fwDisc.rotation.x = Math.PI / 2;
    fwDisc.position.z = fwZ - 0.04;
    const clutchFace = new THREE.Mesh(
      new THREE.CylinderGeometry(0.68, 0.68, 0.04, 32),
      this.materials.machinedAlu
    );
    clutchFace.rotation.x = Math.PI / 2;
    clutchFace.position.z = fwZ - 0.12;
    this.crankSpinGroup.add(ringGear, fwDisc, clutchFace);

    // 8 Flywheel Crank Bolts
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.08, 6), this.materials.anodizedGold);
      b.rotation.x = Math.PI / 2;
      b.position.set(Math.cos(a) * 0.28, Math.sin(a) * 0.28, fwZ - 0.14);
      this.crankSpinGroup.add(b);
    }
  }

  // ── LAYER 5: 4-INTO-1 HEAT-BLUED STAINLESS EXHAUST HEADER & TURBOCHARGER SNAIL ──
  private buildExhaustAndTurbo(): void {
    const g = this.layers[5];

    // Laser-Cut Stainless Exhaust Head Flange + Copper Gaskets (-X side of head)
    const flange = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.36, 3.64),
      this.materials.billetSteel
    );
    flange.position.set(-0.88, 1.82, 0);
    g.add(flange);
    for (const cz of CYL_Z) {
      this.addBolt(g, -0.94, 1.94, cz - 0.20, 0.036, 0.04, 0, Math.PI / 2);
      this.addBolt(g, -0.94, 1.70, cz + 0.20, 0.036, 0.04, 0, Math.PI / 2);
    }

    // 4 Sweeping Equal-Length Mandrel-Bent Tubular Runners merging cleanly into T3 Collector!
    const collectorPos = new THREE.Vector3(-1.46, 0.66, -0.18);
    CYL_Z.forEach((cz, idx) => {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.90, 1.82, cz),
        new THREE.Vector3(-1.38 - (idx === 0 || idx === 3 ? 0.14 : 0.04), 1.62, cz * 0.88),
        new THREE.Vector3(-1.58, 1.18, cz * 0.42 - 0.06),
        new THREE.Vector3(collectorPos.x + (idx - 1.5) * 0.045, collectorPos.y + 0.12, collectorPos.z + (idx - 1.5) * 0.055),
      ]);
      const runner = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 28, 0.125, 16, false),
        this.materials.exhaustMetal
      );
      g.add(runner);
    });

    // T3 Collector Flange + Bolts
    const t3Flange = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.09, 0.48),
      this.materials.exhaustMetal
    );
    t3Flange.position.set(collectorPos.x, collectorPos.y + 0.04, collectorPos.z);
    g.add(t3Flange);

    // ── TURBOCHARGER ASSEMBLY (Hot Cast-Iron Turbine + CHRA + Cold Polished Aluminum Compressor Snail!) ──
    const turboY = 0.24;
    const turboX = -1.48;

    // Hot-Side Cast-Iron Turbine Volute (rear, -Z)
    const turbineSnail = new THREE.Mesh(
      new THREE.TorusGeometry(0.30, 0.17, 20, 32),
      this.materials.castIronDark
    );
    turbineSnail.rotation.y = Math.PI / 2;
    turbineSnail.position.set(turboX, turboY, -0.22);
    const turbineHub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, 0.34, 24),
      this.materials.castIronDark
    );
    turbineHub.rotation.x = Math.PI / 2;
    turbineHub.position.set(turboX, turboY, -0.22);
    g.add(turbineSnail, turbineHub);

    // Center Bearing Cartridge (CHRA) + Braided Stainless Oil Feed Line
    const chra = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.18, 0.36, 20),
      this.materials.darkSteel
    );
    chra.rotation.x = Math.PI / 2;
    chra.position.set(turboX, turboY, 0.06);
    g.add(chra);

    const oilLine = new THREE.Mesh(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3([
          new THREE.Vector3(turboX, turboY + 0.18, 0.06),
          new THREE.Vector3(-1.26, 0.62, 0.45),
          new THREE.Vector3(-0.82, 0.56, 0.88),
        ]),
        20,
        0.028,
        10,
        false
      ),
      this.materials.machinedAlu
    );
    g.add(oilLine);

    // Cold-Side Polished Aluminum Compressor Snail Volute (front, +Z)
    const compZ = 0.38;
    const compSnail = new THREE.Mesh(
      new THREE.TorusGeometry(0.34, 0.19, 20, 36),
      this.materials.castAlu
    );
    compSnail.rotation.y = Math.PI / 2;
    compSnail.position.set(turboX, turboY, compZ);

    // Open Machined Velocity-Stack Compressor Inlet Bell
    const inletRim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.26, 0.22, 0.24, 28, 1, true),
      this.materials.machinedAlu
    );
    inletRim.rotation.x = Math.PI / 2;
    inletRim.position.set(turboX, turboY, compZ + 0.24);
    const inletLip = new THREE.Mesh(
      new THREE.TorusGeometry(0.26, 0.032, 12, 28),
      this.materials.machinedAlu
    );
    inletLip.position.set(turboX, turboY, compZ + 0.36);

    // Compressor Outlet Charge Pipe Boss
    const compOut = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.15, 0.46, 20),
      this.materials.castAlu
    );
    compOut.rotation.z = -0.35;
    compOut.position.set(turboX + 0.26, turboY + 0.34, compZ);
    g.add(compSnail, inletRim, inletLip, compOut);

    // Spinning CNC Billet Compressor Impeller Wheel inside inlet bell!
    this.turboWheelSpin.position.set(turboX, turboY, compZ + 0.14);
    const noseCone = new THREE.Mesh(
      new THREE.ConeGeometry(0.065, 0.20, 16),
      this.materials.machinedAlu
    );
    noseCone.rotation.x = Math.PI / 2;
    noseCone.position.z = 0.06;
    this.turboWheelSpin.add(noseCone);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const blade = new THREE.Mesh(
        new THREE.BoxGeometry(0.014, 0.19, 0.12),
        this.materials.billetSteel
      );
      blade.position.set(Math.cos(a) * 0.11, Math.sin(a) * 0.11, 0);
      blade.rotation.z = a + 0.48;
      blade.rotation.y = 0.42;
      this.turboWheelSpin.add(blade);
    }
    g.add(this.turboWheelSpin);

    // External Billet Wastegate Valve (rear of turbine, matching reference!)
    const wgPipe = new THREE.Mesh(
      new THREE.CylinderGeometry(0.085, 0.085, 0.34, 16),
      this.materials.exhaustMetal
    );
    wgPipe.rotation.x = Math.PI / 2;
    wgPipe.position.set(turboX, turboY + 0.04, -0.58);
    const wgCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.19, 0.16, 0.22, 22),
      this.materials.machinedAlu
    );
    wgCap.rotation.x = Math.PI / 2;
    wgCap.position.set(turboX, turboY + 0.04, -0.82);
    g.add(wgPipe, wgCap);
  }

  // ── LAYER 6: CAST INTAKE MANIFOLD PLENUM, BILLET FUEL RAIL & THROTTLE BODY ──
  private buildIntakeAndFuel(): void {
    const g = this.layers[6];

    // Intake Head Flange (+X side)
    const flange = new THREE.Mesh(
      new THREE.BoxGeometry(0.09, 0.36, 3.60),
      this.materials.castAlu
    );
    flange.position.set(0.88, 1.84, 0);
    g.add(flange);

    // 4 Sweeping Cast Intake Runners -> Cylindrical Plenum Chamber
    for (const cz of CYL_Z) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.90, 1.84, cz),
        new THREE.Vector3(1.26, 2.04, cz),
        new THREE.Vector3(1.48, 2.18, cz * 0.96),
      ]);
      const runner = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 16, 0.14, 16, false),
        this.materials.castAlu
      );
      g.add(runner);
    }

    // Cast Intake Plenum Log
    const plenum = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.28, 3.10, 12, 24),
      this.materials.castAlu
    );
    plenum.rotation.x = Math.PI / 2;
    plenum.position.set(1.52, 2.20, 0.05);
    g.add(plenum);

    // Machined Throttle Body + Live Rotating Brass Butterfly Valve at Front (+Z)
    const tbFlange = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.46, 0.08),
      this.materials.machinedAlu
    );
    tbFlange.position.set(1.52, 2.20, 1.84);
    const tbBore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.21, 0.21, 0.32, 28, 1, true),
      this.materials.machinedAlu
    );
    tbBore.rotation.x = Math.PI / 2;
    tbBore.position.set(1.52, 2.20, 2.02);
    this.throttlePlate = new THREE.Mesh(
      new THREE.CylinderGeometry(0.195, 0.195, 0.02, 24),
      this.materials.brass
    );
    this.throttlePlate.rotation.x = Math.PI / 2;
    this.throttlePlate.position.set(1.52, 2.20, 2.02);
    g.add(tbFlange, tbBore, this.throttlePlate);

    // Billet Anodized Fuel Rail + 4 Fuel Injectors + Braided AN Feed Line
    const fuelRail = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 0.12, 3.40),
      this.materials.machinedAlu
    );
    fuelRail.position.set(1.12, 2.22, 0);
    g.add(fuelRail);

    for (const cz of CYL_Z) {
      const inj = new THREE.Mesh(
        new THREE.CylinderGeometry(0.048, 0.038, 0.28, 12),
        this.materials.matteBlackPlastic
      );
      inj.rotation.z = 0.25;
      inj.position.set(1.06, 2.06, cz);
      const oRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.045, 0.012, 8, 14),
        this.materials.crinkleRed
      );
      oRing.rotation.x = Math.PI / 2;
      oRing.position.set(1.09, 2.16, cz);
      g.add(inj, oRing);
    }

    const fuelLine = new THREE.Mesh(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3([
          new THREE.Vector3(1.12, 2.22, 1.72),
          new THREE.Vector3(1.18, 2.04, 2.05),
          new THREE.Vector3(1.10, 1.50, 2.08),
        ]),
        18,
        0.032,
        10,
        false
      ),
      this.materials.billetSteel
    );
    g.add(fuelLine);
  }

  // ── LAYER 7: FRONT TIMING COVER, BILLET PULLEYS, SERPENTINE BELT & ALTERNATOR ──
  private buildTimingAndFront(): void {
    const g = this.layers[7];
    const frontZ = 1.98;

    // Cast Aluminum Front Timing Chain Housing
    const frontCase = new THREE.Mesh(
      new THREE.BoxGeometry(1.44, 2.12, 0.16),
      this.materials.castAlu
    );
    frontCase.position.set(0, 0.72, frontZ);
    g.add(frontCase);

    for (const fy of [-0.20, 0.38, 0.96, 1.54]) {
      this.addBolt(g, -0.64, fy, frontZ + 0.09, 0.035, 0.03, Math.PI / 2, 0);
      this.addBolt(g, 0.64, fy, frontZ + 0.09, 0.035, 0.03, Math.PI / 2, 0);
    }

    // 1. Crankshaft Harmonic Balancer Pulley (centered at 0, CRANK_Y, frontZ + 0.24)
    const beltZ = frontZ + 0.26;
    this.crankPulleySpin.position.set(0, CRANK_Y, beltZ);
    const crankRim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.46, 0.46, 0.18, 36),
      this.materials.machinedAlu
    );
    crankRim.rotation.x = Math.PI / 2;
    const crankDish = new THREE.Mesh(
      new THREE.CylinderGeometry(0.35, 0.35, 0.19, 32),
      this.materials.darkSteel
    );
    crankDish.rotation.x = Math.PI / 2;
    const crankNut = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.24, 6),
      this.materials.billetSteel
    );
    crankNut.rotation.x = Math.PI / 2;
    this.crankPulleySpin.add(crankRim, crankDish, crankNut);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.20, 14), this.materials.machinedAlu);
      hole.rotation.x = Math.PI / 2;
      hole.position.set(Math.cos(a) * 0.24, Math.sin(a) * 0.24, 0.01);
      this.crankPulleySpin.add(hole);
    }
    g.add(this.crankPulleySpin);

    // 2. Water Pump / Idler Billet Pulley (+X side)
    const wpPos = new THREE.Vector2(1.06, -0.02);
    this.waterPulleySpin.position.set(wpPos.x, wpPos.y, beltZ);
    const wpRim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.32, 0.16, 32),
      this.materials.machinedAlu
    );
    wpRim.rotation.x = Math.PI / 2;
    const wpHub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.14, 0.20, 18),
      this.materials.darkSteel
    );
    wpHub.rotation.x = Math.PI / 2;
    this.waterPulleySpin.add(wpRim, wpHub);
    g.add(this.waterPulleySpin);

    // 3. Ribbed Cast-Aluminum Alternator + Visible Copper Stator Coils (+X upper front)
    const altPos = new THREE.Vector2(1.04, 1.06);
    const altBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36, 0.36, 0.62, 24),
      this.materials.castAlu
    );
    altBody.rotation.x = Math.PI / 2;
    altBody.position.set(altPos.x, altPos.y, frontZ - 0.16);
    const copperCore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.33, 0.33, 0.22, 24),
      this.materials.copper
    );
    copperCore.rotation.x = Math.PI / 2;
    copperCore.position.set(altPos.x, altPos.y, frontZ - 0.16);
    // Alternator cooling fins around casing
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.08, 0.56), this.materials.castAlu);
      fin.position.set(altPos.x + Math.cos(a) * 0.36, altPos.y + Math.sin(a) * 0.36, frontZ - 0.16);
      fin.rotation.z = a;
      g.add(fin);
    }
    this.altPulleySpin.position.set(altPos.x, altPos.y, beltZ);
    const altPulley = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.18, 0.16, 24),
      this.materials.darkSteel
    );
    altPulley.rotation.x = Math.PI / 2;
    this.altPulleySpin.add(altPulley);
    g.add(altBody, copperCore, this.altPulleySpin);

    // Tensioner Idler Wheel
    const tens = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.16, 0.15, 22),
      this.materials.matteBlackPlastic
    );
    tens.rotation.x = Math.PI / 2;
    tens.position.set(0.52, 0.54, beltZ);
    g.add(tens);

    // 4. Closed Ribbed Rubber Serpentine Belt wrapping cleanly around Crank, Water Pump & Alternator!
    const beltPts = [
      new THREE.Vector3(-0.46, CRANK_Y, beltZ),
      new THREE.Vector3(-0.18, CRANK_Y - 0.44, beltZ),
      new THREE.Vector3(0.45, CRANK_Y - 0.34, beltZ),
      new THREE.Vector3(wpPos.x + 0.14, wpPos.y - 0.31, beltZ),
      new THREE.Vector3(wpPos.x + 0.33, wpPos.y + 0.04, beltZ),
      new THREE.Vector3(altPos.x + 0.21, altPos.y + 0.02, beltZ),
      new THREE.Vector3(altPos.x - 0.04, altPos.y + 0.19, beltZ),
      new THREE.Vector3(0.48, 0.72, beltZ),
      new THREE.Vector3(-0.24, CRANK_Y + 0.40, beltZ),
    ];
    const beltCurve = new THREE.CatmullRomCurve3(beltPts, true);
    const beltMesh = new THREE.Mesh(
      new THREE.TubeGeometry(beltCurve, 80, 0.045, 8, true),
      this.materials.rubberBelt
    );
    beltMesh.scale.set(1, 1, 1.9);
    // Re-center Z scale around beltZ
    beltMesh.position.z = beltZ * (1 - 1.9);
    g.add(beltMesh);

    // 5. Internal Toothed Timing Chain Loop connecting Crank Snout to Dual Cam Sprockets!
    const chainZ = 2.08;
    const chainPts = [
      new THREE.Vector3(-0.19, CRANK_Y, chainZ),
      new THREE.Vector3(-0.66, 1.96, chainZ),
      new THREE.Vector3(-0.40, 2.50, chainZ),
      new THREE.Vector3(0.0, 2.50, chainZ),
      new THREE.Vector3(0.40, 2.50, chainZ),
      new THREE.Vector3(0.66, 1.96, chainZ),
      new THREE.Vector3(0.19, CRANK_Y, chainZ),
      new THREE.Vector3(0.0, CRANK_Y - 0.18, chainZ),
    ];
    const chainCurve = new THREE.CatmullRomCurve3(chainPts, true);
    const timingChain = new THREE.Mesh(
      new THREE.TubeGeometry(chainCurve, 72, 0.032, 8, true),
      this.materials.darkSteel
    );
    g.add(timingChain);
  }

  // ── FINNED CAST ALUMINUM OIL PAN SUMP ──
  private buildOilPan(): void {
    const g = this.oilPanGroup;

    // Upper mating flange
    const flange = new THREE.Mesh(
      new THREE.BoxGeometry(1.94, 0.08, 3.88),
      this.materials.castAlu
    );
    flange.position.set(0, -0.62, 0);
    g.add(flange);

    // Tapered Cast Sump Bowl
    const sump = new THREE.Mesh(
      new THREE.BoxGeometry(1.66, 0.56, 3.44),
      this.materials.castAlu
    );
    sump.position.set(0, -0.94, -0.06);
    g.add(sump);

    // 11 Cast Cooling Fins underneath sump belly
    for (let i = -5; i <= 5; i++) {
      const fin = new THREE.Mesh(
        new THREE.BoxGeometry(0.055, 0.11, 3.30),
        this.materials.castAlu
      );
      fin.position.set(i * 0.145, -1.24, -0.06);
      g.add(fin);
    }

    // Brass Magnetic Oil Drain Plug
    const drain = new THREE.Mesh(
      new THREE.CylinderGeometry(0.065, 0.065, 0.08, 6),
      this.materials.brass
    );
    drain.rotation.z = Math.PI / 2;
    drain.position.set(-0.85, -1.08, -1.24);
    g.add(drain);

    // Perimeter flange bolts
    for (let i = -4; i <= 4; i++) {
      this.addBolt(g, -0.90, -0.66, i * 0.44, 0.032, 0.03, Math.PI, 0);
      this.addBolt(g, 0.90, -0.66, i * 0.44, 0.032, 0.03, Math.PI, 0);
    }
  }

  // ── SLEEK MATTE-BLACK TUBULAR STEEL ENGINE DISPLAY STAND ──
  private buildEngineStand(): void {
    const g = this.standGroup;
    const floorY = -1.62;
    const mat = this.materials.matteBlackPlastic;

    // 2 Longitudinal base rails + 2 crossbars + 4 vertical uprights bolting to block mounts
    for (const sx of [-1.22, 1.22]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 3.50), mat);
      rail.position.set(sx, floorY, 0);
      g.add(rail);
    }
    for (const sz of [-1.52, 1.52]) {
      const cross = new THREE.Mesh(new THREE.BoxGeometry(2.54, 0.11, 0.11), mat);
      cross.position.set(0, floorY, sz);
      g.add(cross);
    }
    for (const sx of [-1.22, 1.22]) {
      for (const sz of [-1.18, 1.18]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.10, 1.32, 0.10), mat);
        post.position.set(sx, floorY + 0.66, sz);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.10, 0.10), mat);
        arm.position.set(sx * 0.80, floorY + 1.24, sz);
        g.add(post, arm);
      }
    }
  }

  private syncInternalVisibility(): void {
    const headExposed =
      this.cutawayOn ||
      !this.layerVis[0] ||
      this.explodeAmt > 0.03 ||
      this.focusedLayer === 1 ||
      this.blueprintOn;
    this.valvetrainGroup.visible = headExposed;

    const pistonsExposed =
      this.cutawayOn ||
      !this.layerVis[2] ||
      this.explodeAmt > 0.03 ||
      this.focusedLayer === 3 ||
      this.blueprintOn;
    this.layers[3].visible = this.layerVis[3] && pistonsExposed;
  }

  public setCutaway(on: boolean): void {
    this.cutawayOn = on;
    this.blockSolidGroup.visible = !on;
    this.blockCutawayGroup.visible = on;
    this.headSolidGroup.visible = !on;
    this.syncInternalVisibility();
  }

  public setLayerVisibility(vis: boolean[]): void {
    for (let i = 0; i < 8; i++) {
      this.layerVis[i] = vis[i];
      this.layers[i].visible = vis[i];
    }
    this.oilPanGroup.visible = vis[2];
    this.syncInternalVisibility();
  }

  public setFocusLayer(layerId: number): void {
    this.focusedLayer = layerId;
    if (!this.blueprintOn) {
      this.materials.setFocusLayer(layerId, this.meshesByLayer);
    }
    this.syncInternalVisibility();
  }

  public setBlueprint(on: boolean): void {
    this.blueprintOn = on;
    const apply = (obj: THREE.Object3D) => {
      obj.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const m = child as THREE.Mesh;
          if (m.userData.isFlame) return;
          if (!m.userData.baseMat) m.userData.baseMat = m.material;
          m.material = on ? this.materials.blueprint : m.userData.baseMat;
        }
      });
    };
    apply(this.root);
    if (!on && this.focusedLayer >= 0) {
      this.materials.setFocusLayer(this.focusedLayer, this.meshesByLayer);
    }
    this.syncInternalVisibility();
  }

  public updateExplode(explodeAmt: number): void {
    const e = explodeAmt;
    this.explodeAmt = e;
    // Clean radial & axial mechanical explosion
    this.layers[0].position.set(0, e * 1.48, 0);          // Valve Cover lifts high
    this.layers[1].position.set(0, e * 0.68, 0);          // DOHC Head & Valvetrain lifts
    this.layers[2].position.set(0, 0, 0);                 // Engine Block core anchor
    this.layers[3].position.set(0, e * 0.20, 0);          // Pistons & Rods hover slightly
    this.layers[4].position.set(0, -e * 0.85, 0);         // Crankshaft & Flywheel drops
    this.layers[5].position.set(-e * 1.42, e * 0.12, 0);  // Exhaust Headers & Turbo slide -X
    this.layers[6].position.set(e * 1.38, e * 0.24, 0);   // Intake Plenum & Fuel Rail slide +X
    this.layers[7].position.set(0, 0, e * 1.25);          // Front Timing Drive & Alternator slide +Z
    this.oilPanGroup.position.set(0, -e * 1.42, 0);       // Finned Oil Pan drops low
    this.standGroup.visible = e < 0.08;
    this.syncInternalVisibility();
  }

  public updateKinematics(dt: number, rpm: number): void {
    // Visual slow-mo scaled gently so high RPM stays smoothly readable without strobing at 60fps
    const visualRadPerSec = rpm <= 0 ? 0 : (rpm / 60) * 0.45 * Math.PI * 2;
    this.crankAngle = (this.crankAngle + dt * visualRadPerSec) % (Math.PI * 4);

    // 1. Crankshaft, pulleys, camshafts (1:2 ratio!), and turbo wheel (spins 6x faster!)
    this.crankSpinGroup.rotation.z = -this.crankAngle;
    this.crankPulleySpin.rotation.z = -this.crankAngle;
    this.waterPulleySpin.rotation.z = -this.crankAngle * 1.35;
    this.altPulleySpin.rotation.z = -this.crankAngle * 2.4;
    this.intakeCamSpin.rotation.z = -this.crankAngle * 0.5;
    this.exhaustCamSpin.rotation.z = -this.crankAngle * 0.5;
    this.turboWheelSpin.rotation.z = -this.crankAngle * 5.2;

    // Throttle butterfly opens wider with RPM
    if (this.throttlePlate) {
      const openFrac = Math.min(1, rpm / 6500);
      this.throttlePlate.rotation.y = openFrac * (Math.PI * 0.44);
    }

    // 2. Exact Slider-Crank Piston & Rod Motion + 4-Stroke Valves & Live 1-3-4-2 Spark Ignition!
    for (let ci = 0; ci < 4; ci++) {
      const cyl = this.cylinders[ci];
      const theta = this.crankAngle + CRANK_PHASE[ci];
      const pinX = CRANK_R * Math.sin(theta);
      const pinY = CRANK_Y + CRANK_R * Math.cos(theta);
      const rodVertical = Math.sqrt(Math.max(0.01, ROD_L * ROD_L - pinX * pinX));
      const wristY = pinY + rodVertical;
      const rodTilt = Math.atan2(pinX, rodVertical);

      cyl.pistonGroup.position.y = wristY;
      cyl.rodGroup.position.x = pinX;
      cyl.rodGroup.position.y = pinY;
      cyl.rodGroup.rotation.z = rodTilt;

      // 4-stroke cycle phase in [0, 4*PI):
      // 0..PI = Power, PI..2PI = Exhaust, 2PI..3PI = Intake, 3PI..4PI = Compression
      const cycle = (this.crankAngle + CYCLE_OFFSET[ci]) % (Math.PI * 4);

      if (this.valvetrainGroup.visible) {
        // Exhaust valve opens during PI..2PI
        const exLift = cycle > Math.PI && cycle < Math.PI * 2 ? Math.sin(cycle - Math.PI) * 0.12 : 0;
        for (const v of cyl.exhaustValves) v.position.y = -exLift;
        for (const sp of cyl.exhaustSprings) sp.scale.y = 1 - exLift * 2.1;

        // Intake valve opens during 2PI..3PI
        const inLift = cycle > Math.PI * 2 && cycle < Math.PI * 3 ? Math.sin(cycle - Math.PI * 2) * 0.12 : 0;
        for (const v of cyl.intakeValves) v.position.y = -inLift;
        for (const sp of cyl.intakeSprings) sp.scale.y = 1 - inLift * 2.1;
      }

      // Live Combustion Flame Flash near Power TDC (cycle in [0, 0.72]) when running & visible!
      const showFlash = rpm > 10 && (this.cutawayOn || this.explodeAmt > 0.08 || !this.layerVis[2] || !this.layerVis[0]);
      if (showFlash && cycle < 0.72) {
        const intensity = Math.sin((cycle / 0.72) * Math.PI);
        cyl.flameMat.opacity = intensity * 0.9;
        cyl.flameMesh.scale.set(0.85 + intensity * 0.25, 0.28 + intensity * 0.45, 0.85 + intensity * 0.25);
        cyl.flameMesh.position.y = Math.min(1.48, wristY + 0.28);
      } else {
        cyl.flameMat.opacity = 0;
      }
    }
  }
}
