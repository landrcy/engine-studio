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
  for (const obj of toRemove) obj.parent?.remove(obj);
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

/**
 * True parametric Archimedean spiral turbocharger snail volute (expanding orbital + tube radii around 360 deg!)
 * Oriented in the XY plane (around Z axis) so compressor inlet / turbine outlet aligns along Z.
 */
function makeSpiralVoluteGeometry(
  orbitStart: number,
  orbitEnd: number,
  tubeStart: number,
  tubeEnd: number,
  arcAngle: number,
  uSegs = 36,
  vSegs = 14
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iu = 0; iu <= uSegs; iu++) {
    const u = iu / uSegs;
    const theta = u * arcAngle;
    const R = orbitStart + (orbitEnd - orbitStart) * u;
    const r = tubeStart + (tubeEnd - tubeStart) * Math.pow(u, 0.85);
    const cx = Math.cos(theta) * R;
    const cy = Math.sin(theta) * R;
    const radialX = Math.cos(theta);
    const radialY = Math.sin(theta);

    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs;
      const phi = v * Math.PI * 2;
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      const px = cx + radialX * (r * cp);
      const py = cy + radialY * (r * cp);
      const pz = r * sp * 0.92;
      positions.push(px, py, pz);
      uvs.push(u * 2, v);
    }
  }

  const row = vSegs + 1;
  for (let iu = 0; iu < uSegs; iu++) {
    for (let iv = 0; iv < vSegs; iv++) {
      const a = iu * row + iv;
      const b = (iu + 1) * row + iv;
      const c = (iu + 1) * row + (iv + 1);
      const d = iu * row + (iv + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

export class EngineRig {
  public readonly root = new THREE.Group();
  private materials: EngineMaterials;

  // 8 independently explodable & inspectable mechanical assemblies + 22 sub-part separation groups (30+ separating parts!)
  private layers: THREE.Group[] = [];
  private oilPanGroup = new THREE.Group();
  private blockSolidGroup = new THREE.Group();
  private blockCutawayGroup = new THREE.Group();
  private headSolidGroup = new THREE.Group();
  private valvetrainGroup = new THREE.Group();
  private standGroup = new THREE.Group();

  // Granular sub-assembly groups for dramatic CAD multi-part separation
  private coilPacksGroup = new THREE.Group();
  private oilCapGroup = new THREE.Group();
  private headGasketGroup = new THREE.Group();
  private sparkPlugsGroup = new THREE.Group();
  private oilFilterGroup = new THREE.Group();
  private starterMotorGroup = new THREE.Group();
  private flywheelSpinGroup = new THREE.Group();
  private exhaustHeaderGroup = new THREE.Group();
  private turboTurbineGroup = new THREE.Group();
  private turboCompressorGroup = new THREE.Group();
  private wastegateGroup = new THREE.Group();
  private fuelRailGroup = new THREE.Group();
  private throttleBodyGroup = new THREE.Group();
  private beltsGroup = new THREE.Group();
  private alternatorGroup = new THREE.Group();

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

    // Merge static sibling meshes per material inside every rigid sub-assembly for fast rendering + 30+ separating parts!
    mergeGroupByMaterial(this.layers[0], [this.coilPacksGroup, this.oilCapGroup]);
    mergeGroupByMaterial(this.coilPacksGroup);
    mergeGroupByMaterial(this.oilCapGroup);
    mergeGroupByMaterial(this.layers[1], [this.headSolidGroup, this.headGasketGroup, this.sparkPlugsGroup, this.exhaustCamSpin, this.intakeCamSpin, this.valvetrainGroup]);
    mergeGroupByMaterial(this.headSolidGroup);
    mergeGroupByMaterial(this.headGasketGroup);
    mergeGroupByMaterial(this.sparkPlugsGroup);
    mergeGroupByMaterial(this.exhaustCamSpin);
    mergeGroupByMaterial(this.intakeCamSpin);
    mergeGroupByMaterial(this.blockSolidGroup, [this.oilFilterGroup, this.starterMotorGroup]);
    mergeGroupByMaterial(this.oilFilterGroup);
    mergeGroupByMaterial(this.starterMotorGroup);
    mergeGroupByMaterial(this.blockCutawayGroup);
    for (const cyl of this.cylinders) {
      mergeGroupByMaterial(cyl.pistonGroup);
      mergeGroupByMaterial(cyl.rodGroup);
      for (const v of cyl.intakeValves) mergeGroupByMaterial(v);
      for (const v of cyl.exhaustValves) mergeGroupByMaterial(v);
    }
    mergeGroupByMaterial(this.crankSpinGroup);
    mergeGroupByMaterial(this.flywheelSpinGroup);
    mergeGroupByMaterial(this.layers[5], [this.exhaustHeaderGroup, this.turboTurbineGroup, this.turboCompressorGroup, this.wastegateGroup, this.turboWheelSpin]);
    mergeGroupByMaterial(this.exhaustHeaderGroup);
    mergeGroupByMaterial(this.turboTurbineGroup);
    mergeGroupByMaterial(this.turboCompressorGroup);
    mergeGroupByMaterial(this.wastegateGroup);
    mergeGroupByMaterial(this.turboWheelSpin);
    mergeGroupByMaterial(this.layers[6], [this.fuelRailGroup, this.throttleBodyGroup, this.throttlePlate]);
    mergeGroupByMaterial(this.fuelRailGroup);
    mergeGroupByMaterial(this.throttleBodyGroup, [this.throttlePlate]);
    mergeGroupByMaterial(this.layers[7], [this.beltsGroup, this.alternatorGroup, this.crankPulleySpin, this.waterPulleySpin, this.altPulleySpin]);
    mergeGroupByMaterial(this.beltsGroup);
    mergeGroupByMaterial(this.alternatorGroup);
    mergeGroupByMaterial(this.crankPulleySpin);
    mergeGroupByMaterial(this.waterPulleySpin);
    mergeGroupByMaterial(this.altPulleySpin);
    mergeGroupByMaterial(this.oilPanGroup);
    mergeGroupByMaterial(this.standGroup);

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
    this.updateKinematics(0, 950);
  }

  private addBolt(
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    r = 0.044,
    h = 0.038,
    rotX = 0,
    rotZ = 0,
    headMat: THREE.Material = this.materials.machinedAlu
  ) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.set(rotX, 0, rotZ);
    const head = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 6), headMat);
    const washer = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 1.42, r * 1.42, h * 0.28, 10),
      this.materials.darkSteel
    );
    washer.position.y = -h * 0.45;
    g.add(head, washer);
    parent.add(g);
  }

  /** Realistic anodized hex AN fitting (blue nut + red swivel collar) */
  private addAnFitting(parent: THREE.Object3D, x: number, y: number, z: number, rotX = 0, rotZ = 0, scale = 1) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.set(rotX, 0, rotZ);
    const hex = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055 * scale, 0.055 * scale, 0.075 * scale, 6),
      this.materials.anodizedBlue
    );
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.046 * scale, 0.046 * scale, 0.055 * scale, 8),
      this.materials.anodizedRed
    );
    collar.position.y = 0.055 * scale;
    g.add(hex, collar);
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

    const bore = new THREE.Path();
    bore.absarc(0, 0, radius * 0.22, 0, Math.PI * 2, true);
    shape.holes.push(bore);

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
      bevelThickness: 0.011,
      bevelSize: 0.009,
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

  /** Multi-groove CNC machined billet pulley with recessed hub and lightening holes */
  private addGroovedPulley(
    parent: THREE.Group,
    outerR: number,
    thickness: number,
    hubMat: THREE.Material,
    boltCount = 6
  ) {
    // 3 stepped V-groove flanges
    for (const dz of [-thickness * 0.34, 0, thickness * 0.34]) {
      const rib = new THREE.Mesh(
        new THREE.CylinderGeometry(outerR, outerR, thickness * 0.22, 32),
        this.materials.machinedAlu
      );
      rib.rotation.x = Math.PI / 2;
      rib.position.z = dz;
      parent.add(rib);
    }
    // Inner grooved core
    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(outerR * 0.92, outerR * 0.92, thickness * 0.95, 32),
      this.materials.darkSteel
    );
    core.rotation.x = Math.PI / 2;
    // Recessed face dish
    const dish = new THREE.Mesh(
      new THREE.CylinderGeometry(outerR * 0.74, outerR * 0.74, thickness * 1.04, 28),
      hubMat
    );
    dish.rotation.x = Math.PI / 2;
    // Center flanged hex bolt
    const centerHex = new THREE.Mesh(
      new THREE.CylinderGeometry(outerR * 0.22, outerR * 0.22, thickness * 1.32, 6),
      this.materials.billetSteel
    );
    centerHex.rotation.x = Math.PI / 2;
    parent.add(core, dish, centerHex);

    for (let i = 0; i < boltCount; i++) {
      const a = (i / boltCount) * Math.PI * 2;
      const b = new THREE.Mesh(
        new THREE.CylinderGeometry(outerR * 0.09, outerR * 0.09, thickness * 1.12, 10),
        this.materials.machinedAlu
      );
      b.rotation.x = Math.PI / 2;
      b.position.set(Math.cos(a) * outerR * 0.50, Math.sin(a) * outerR * 0.50, 0.01);
      parent.add(b);
    }
  }

  // ── LAYER 0: WRINKLE-RED DOHC VALVE COVER, FINS, AN-10 BREATHERS & COIL-ON-PLUG PACKS ──
  private buildValveCover(): void {
    const g = this.layers[0];
    const baseY = 2.08;

    const shape = new THREE.Shape();
    shape.moveTo(-0.84, 0.0);
    shape.lineTo(-0.84, 0.14);
    shape.lineTo(-0.76, 0.45);
    shape.quadraticCurveTo(-0.69, 0.56, -0.52, 0.56);
    shape.lineTo(-0.25, 0.56);
    shape.lineTo(-0.20, 0.43); // Spark plug central valley
    shape.lineTo(0.20, 0.43);
    shape.lineTo(0.25, 0.56);
    shape.lineTo(0.52, 0.56);
    shape.quadraticCurveTo(0.69, 0.56, 0.76, 0.45);
    shape.lineTo(0.84, 0.14);
    shape.lineTo(0.84, 0.0);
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
    {
      const uv = coverGeom.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * 0.38, uv.getY(i) * 0.38);
      }
      uv.needsUpdate = true;
    }
    g.add(new THREE.Mesh(coverGeom, this.materials.crinkleRed));

    // Machined gasket perimeter flange & rubber seal bead
    const flange = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.055, len + 0.12), this.materials.machinedAlu);
    flange.position.set(0, baseY, -0.08);
    const rubberSeal = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.025, len + 0.14), this.materials.matteBlackPlastic);
    rubberSeal.position.set(0, baseY - 0.032, -0.08);
    g.add(flange, rubberSeal);

    // 4 Machined Longitudinal Heat-Dissipation Fins along Intake Cam Hump (+X)
    for (let f = 0; f < 4; f++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.032, 2.30), this.materials.machinedAlu);
      fin.position.set(0.32 + f * 0.085, baseY + 0.61, -0.45);
      g.add(fin);
    }

    // Embossed DOHC 16V TURBO machined plaque sitting proud on exhaust cam hump (-X)
    const badgeBezel = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.028, 2.34), this.materials.machinedAlu);
    badgeBezel.position.set(-0.44, baseY + 0.608, -0.08);
    const badge = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.018, 0.32), this.materials.valveCoverBadge);
    badge.position.set(-0.44, baseY + 0.624, -0.08);
    badge.rotation.y = -Math.PI / 2;
    g.add(badgeBezel, badge);

    // CNC Finned Billet Oil Filler Cap (knurled hex rim — separates cleanly above valve cover!)
    const oilNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 0.15, 24), this.materials.darkSteel);
    oilNeck.position.set(0.46, baseY + 0.64, 1.30);
    g.add(oilNeck);
    const oilCap = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.08, 12), this.materials.machinedAlu);
    oilCap.position.set(0.46, baseY + 0.72, 1.30);
    const oilGrip = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.05, 0.09), this.materials.anodizedRed);
    oilGrip.position.set(0.46, baseY + 0.77, 1.30);
    this.oilCapGroup.add(oilCap, oilGrip);
    g.add(this.oilCapGroup);

    // Twin AN-10 Crankcase Catch-Can Breather Fittings on front-exhaust corner
    this.addAnFitting(g, -0.84, baseY + 0.32, 1.48, 0, Math.PI / 2, 1.15);
    this.addAnFitting(g, -0.84, baseY + 0.32, 1.16, 0, Math.PI / 2, 1.15);

    // 4 Multi-Part Coil-on-Plug Ignition Packs + individual connectors + corrugated loom (lift off cover on Explode!)
    for (const cz of CYL_Z) {
      const coilBody = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.16, 0.32), this.materials.matteBlackPlastic);
      coilBody.position.set(0, baseY + 0.51, cz);
      const coilTop = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.10, 0.05, 16), this.materials.anodizedRed);
      coilTop.position.set(-0.02, baseY + 0.60, cz);
      const coilPlug = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.10, 0.14), this.materials.darkSteel);
      coilPlug.position.set(0.16, baseY + 0.52, cz);
      const wireLead = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.14, 8), this.materials.anodizedBlue);
      wireLead.rotation.z = Math.PI / 2;
      wireLead.position.set(0.22, baseY + 0.52, cz);
      this.coilPacksGroup.add(coilBody, coilTop, coilPlug, wireLead);
      this.addBolt(this.coilPacksGroup, -0.10, baseY + 0.59, cz + 0.12, 0.028, 0.025);
    }

    const loom = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 3.55, 10), this.materials.matteBlackPlastic);
    loom.rotation.x = Math.PI / 2;
    loom.position.set(0.24, baseY + 0.52, -0.05);
    this.coilPacksGroup.add(loom);
    g.add(this.coilPacksGroup);

    // 12 Stainless Valve Cover Acorn Bolts with black grommets
    for (const bz of [-1.72, -1.04, -0.36, 0.36, 1.04, 1.72]) {
      this.addBolt(g, -0.76, baseY + 0.54, bz, 0.044, 0.045);
      this.addBolt(g, 0.76, baseY + 0.54, bz, 0.044, 0.045);
    }
  }

  // ── LAYER 1: SCULPTED DOHC 16V CYLINDER HEAD, VERNIER CAM GEARS & 16 VALVES ──
  private buildCylinderHead(): void {
    const g = this.layers[1];

    // Multi-Layer Steel (MLS) Copper Head Gasket + alignment dowel sleeves (separates halfway between head & block!)
    const gasket = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.034, 3.92), this.materials.copper);
    gasket.position.set(0, 1.565, 0);
    this.headGasketGroup.add(gasket);
    g.add(this.headGasketGroup);

    // Sculpted Cast Aluminum Head Body (with proud exhaust/intake runner port bosses!)
    const headBase = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.48, 3.86), this.materials.castAlu);
    headBase.position.set(0, 1.82, 0);
    this.headSolidGroup.add(headBase);

    for (const cz of CYL_Z) {
      // Sculpted external port castings & cooling fins along both sides of cylinder head
      for (const side of [-1, 1]) {
        const portBoss = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 0.18, 16), this.materials.castAlu);
        portBoss.rotation.z = Math.PI / 2;
        portBoss.position.set(side * 0.84, 1.82, cz);
        this.headSolidGroup.add(portBoss);
      }
    }
    // Rear Coolant Thermostat Outlet Housing (-Z end of head!)
    const rearWater = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.18, 0.34, 16), this.materials.castAlu);
    rearWater.rotation.x = Math.PI / 2;
    rearWater.position.set(0.28, 1.84, -2.06);
    const tempSensor = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.14, 6), this.materials.brass);
    tempSensor.position.set(0.28, 2.02, -2.08);
    this.headSolidGroup.add(rearWater, tempSensor);
    g.add(this.headSolidGroup);

    // Machined lower cylinder head deck (stays visible in Cutaway!)
    const headDeck = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.10, 3.90), this.materials.machinedAlu);
    headDeck.position.set(0, 1.62, 0);
    g.add(headDeck);

    // 5 Sculpted Arched Cam Bearing Journal Bridges + Oil Feed Bosses
    for (const tz of [-1.80, -0.94, 0, 0.94, 1.80]) {
      const bridgeShape = new THREE.Shape();
      bridgeShape.moveTo(-0.78, 0);
      bridgeShape.lineTo(-0.78, 0.36);
      bridgeShape.quadraticCurveTo(-0.40, 0.50, -0.18, 0.34);
      bridgeShape.lineTo(0.18, 0.34);
      bridgeShape.quadraticCurveTo(0.40, 0.50, 0.78, 0.36);
      bridgeShape.lineTo(0.78, 0);
      bridgeShape.closePath();
      const bGeom = new THREE.ExtrudeGeometry(bridgeShape, { depth: 0.13, bevelEnabled: false });
      bGeom.translate(0, 1.67, tz - 0.065);
      g.add(new THREE.Mesh(bGeom, this.materials.castAlu));

      this.addBolt(g, -0.62, 2.08, tz, 0.036, 0.035);
      this.addBolt(g, 0.0, 2.04, tz, 0.036, 0.035);
      this.addBolt(g, 0.62, 2.08, tz, 0.036, 0.035);
    }

    // Twin Overhead Billet Steel Camshafts + 5-Bolt Adjustable Vernier Cam Gears!
    const camY = 2.18;
    const camX = 0.40;
    this.exhaustCamSpin.position.set(-camX, camY, 0);
    this.intakeCamSpin.position.set(camX, camY, 0);
    g.add(this.exhaustCamSpin, this.intakeCamSpin);

    const buildCamShaft = (target: THREE.Group, isIntake: boolean) => {
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 4.18, 18), this.materials.billetSteel);
      shaft.rotation.x = Math.PI / 2;
      target.add(shaft);

      const lobeShape = new THREE.Shape();
      lobeShape.absarc(0, 0, 0.095, 0, Math.PI, false);
      lobeShape.quadraticCurveTo(-0.085, -0.19, 0, -0.21);
      lobeShape.quadraticCurveTo(0.085, -0.19, 0.095, 0);
      const lobeGeom = new THREE.ExtrudeGeometry(lobeShape, {
        depth: 0.075,
        bevelEnabled: true,
        bevelThickness: 0.008,
        bevelSize: 0.008,
        bevelSegments: 1,
      });
      lobeGeom.translate(0, 0, -0.0375);

      CYL_Z.forEach((cz, ci) => {
        const cycleOff = CYCLE_OFFSET[ci];
        const lobePhase = -(cycleOff * 0.5) + (isIntake ? -Math.PI * 0.72 : Math.PI * 0.72);
        for (const dz of [-0.16, 0.16]) {
          const lobe = new THREE.Mesh(lobeGeom, this.materials.machinedAlu);
          lobe.position.set(0, 0, cz + dz);
          lobe.rotation.z = lobePhase;
          target.add(lobe);
        }
      });

      // Adjustable Vernier Cam Sprocket (Anodized Gold Toothed Outer + Red 5-Bolt Vernier Hub!)
      const sprocket = this.makeGear(0.33, 0.09, 30, this.materials.anodizedGold, 5);
      sprocket.position.set(0, 0, 2.08);
      const vernierHub = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.105, 20), this.materials.anodizedRed);
      vernierHub.rotation.x = Math.PI / 2;
      vernierHub.position.set(0, 0, 2.09);
      const centerBolt = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.14, 6), this.materials.billetSteel);
      centerBolt.rotation.x = Math.PI / 2;
      centerBolt.position.set(0, 0, 2.12);
      target.add(sprocket, vernierHub, centerBolt);

      // 5 Stainless Vernier Timing Adjustment Bolts around hub
      for (let b = 0; b < 5; b++) {
        const a = (b / 5) * Math.PI * 2;
        const vb = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.125, 6), this.materials.machinedAlu);
        vb.rotation.x = Math.PI / 2;
        vb.position.set(Math.cos(a) * 0.135, Math.sin(a) * 0.135, 2.095);
        target.add(vb);
      }
    };

    buildCamShaft(this.exhaustCamSpin, false);
    buildCamShaft(this.intakeCamSpin, true);

    // 4 Detailed Ribbed White-Porcelain Iridium Spark Plugs (lift independently above cylinder head!)
    for (const cz of CYL_Z) {
      const hex = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.09, 6), this.materials.machinedAlu);
      hex.position.set(0, 1.98, cz);
      const ceramic = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.048, 0.24, 12), this.materials.porcelainWhite);
      ceramic.position.set(0, 2.14, cz);
      for (const ry of [2.08, 2.13, 2.18]) {
        const rib = new THREE.Mesh(new THREE.TorusGeometry(0.047, 0.009, 6, 14), this.materials.porcelainWhite);
        rib.rotation.x = Math.PI / 2;
        rib.position.set(0, ry, cz);
        this.sparkPlugsGroup.add(rib);
      }
      const term = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.06, 8), this.materials.brass);
      term.position.set(0, 2.28, cz);
      const electrode = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.015, 0.14, 8), this.materials.copper);
      electrode.position.set(0, 1.62, cz);
      this.sparkPlugsGroup.add(hex, ceramic, term, electrode);
    }
    g.add(this.sparkPlugsGroup);

    // 16 Poppet Valves + 16 Helical Coil Springs + Titanium Retainers + Finger Followers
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
        // Exhaust valve (-X)
        const evPivot = new THREE.Group();
        evPivot.position.set(-0.22, 1.76, cz + dz);
        evPivot.rotation.z = 0.28;
        const evMove = new THREE.Group();
        const evStem = new THREE.Mesh(stemGeom, this.materials.billetSteel);
        const evHead = new THREE.Mesh(headGeom, this.materials.exhaustMetal);
        evHead.position.y = -0.22;
        const evRet = new THREE.Mesh(retainerGeom, this.materials.anodizedGold);
        evRet.position.y = 0.20;
        const evBucket = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.088, 0.045, 12), this.materials.machinedAlu);
        evBucket.position.y = 0.23;
        evStem.userData.noShadow = true;
        evHead.userData.noShadow = true;
        evRet.userData.noShadow = true;
        evBucket.userData.noShadow = true;
        evMove.add(evStem, evHead, evRet, evBucket);
        const evSpring = new THREE.Mesh(springGeom, this.materials.darkSteel);
        evSpring.position.y = -0.07;
        evSpring.userData.noShadow = true;
        evPivot.add(evMove, evSpring);
        this.valvetrainGroup.add(evPivot);
        exhaustValves.push(evMove);
        exhaustSprings.push(evSpring);

        // Intake valve (+X)
        const ivPivot = new THREE.Group();
        ivPivot.position.set(0.22, 1.76, cz + dz);
        ivPivot.rotation.z = -0.28;
        const ivMove = new THREE.Group();
        const ivStem = new THREE.Mesh(stemGeom, this.materials.billetSteel);
        const ivHead = new THREE.Mesh(headGeom, this.materials.billetSteel);
        ivHead.position.y = -0.22;
        const ivRet = new THREE.Mesh(retainerGeom, this.materials.anodizedGold);
        ivRet.position.y = 0.20;
        const ivBucket = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.088, 0.045, 12), this.materials.machinedAlu);
        ivBucket.position.y = 0.23;
        ivStem.userData.noShadow = true;
        ivHead.userData.noShadow = true;
        ivRet.userData.noShadow = true;
        ivBucket.userData.noShadow = true;
        ivMove.add(ivStem, ivHead, ivRet, ivBucket);
        const ivSpring = new THREE.Mesh(springGeom, this.materials.darkSteel);
        ivSpring.position.y = -0.07;
        ivSpring.userData.noShadow = true;
        ivPivot.add(ivMove, ivSpring);
        this.valvetrainGroup.add(ivPivot);
        intakeValves.push(ivMove);
        intakeSprings.push(ivSpring);
      }

      // Live volumetric combustion plasma flash dome
      const flameMat = new THREE.MeshBasicMaterial({
        color: 0xffa028,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const flameMesh = new THREE.Mesh(new THREE.SphereGeometry(0.35, 14, 10), flameMat);
      flameMesh.scale.set(1.0, 0.44, 1.0);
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

  // ── LAYER 2: SCULPTED SIAMESED 4-CYLINDER BLOCK, CROSS-WEBBING, OIL COOLER & STARTER MOTOR ──
  private buildCylinderBlock(): void {
    const g = this.layers[2];

    // 4 Honed Cast-Iron Cylinder Sleeves
    for (const cz of CYL_Z) {
      const solidSleeve = new THREE.Mesh(
        new THREE.CylinderGeometry(0.42, 0.42, 1.38, 28, 1, true),
        this.materials.honedIron
      );
      solidSleeve.position.set(0, 0.88, cz);
      this.blockSolidGroup.add(solidSleeve);

      const cutSleeve = new THREE.Mesh(
        new THREE.CylinderGeometry(0.42, 0.42, 1.38, 28, 1, true, -Math.PI * 0.15, Math.PI * 1.28),
        this.materials.honedIron
      );
      cutSleeve.position.set(0, 0.88, cz);
      this.blockCutawayGroup.add(cutSleeve);

      // Siamesed Sculpted Water-Jacket Cylinder Barrel Bulges on BOTH exterior walls!
      const jacketBarrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.84, 0.86, 1.22, 22),
        this.materials.castAlu
      );
      jacketBarrel.scale.set(1.0, 1.0, 0.56);
      jacketBarrel.position.set(0, 0.94, cz);
      this.blockSolidGroup.add(jacketBarrel);
    }

    // Core block spine & top machined head-deck flange
    const coreBlock = new THREE.Mesh(new THREE.BoxGeometry(1.42, 1.22, 3.82), this.materials.castAlu);
    coreBlock.position.set(0, 0.94, 0);
    const topDeckFlange = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.08, 3.90), this.materials.machinedAlu);
    topDeckFlange.position.set(0, 1.52, 0);
    this.blockSolidGroup.add(coreBlock, topDeckFlange);

    // Flared Lower Crankcase Skirt with sculpted engine mount ears
    const skirtShape = new THREE.Shape();
    skirtShape.moveTo(-0.80, 0.34);
    skirtShape.lineTo(-0.98, -0.58);
    skirtShape.lineTo(0.98, -0.58);
    skirtShape.lineTo(0.80, 0.34);
    skirtShape.closePath();
    const skirtGeom = new THREE.ExtrudeGeometry(skirtShape, { depth: 3.86, bevelEnabled: false });
    skirtGeom.translate(0, 0, -1.93);
    this.blockSolidGroup.add(new THREE.Mesh(skirtGeom, this.materials.castAlu));

    // Rear Bellhousing Transmission Mounting Flange (-Z end of block!)
    const bellShape = new THREE.Shape();
    bellShape.absarc(0, CRANK_Y, 1.08, -Math.PI * 0.15, Math.PI * 1.15, false);
    bellShape.lineTo(-0.96, -0.62);
    bellShape.lineTo(0.96, -0.62);
    bellShape.closePath();
    const bellHole = new THREE.Path();
    bellHole.absarc(0, CRANK_Y, 0.86, 0, Math.PI * 2, true);
    bellShape.holes.push(bellHole);
    const bellGeom = new THREE.ExtrudeGeometry(bellShape, { depth: 0.12, bevelEnabled: false });
    bellGeom.translate(0, 0, -1.98);
    this.blockSolidGroup.add(new THREE.Mesh(bellGeom, this.materials.castAlu));

    // Cross-Hatch Cast Webbing Ribs, Brass Freeze Plugs, Engine Mount Brackets & Sensors!
    for (const side of [-1, 1]) {
      // Upper & lower horizontal structural stringers
      for (const ry of [0.34, -0.18]) {
        const hRib = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 3.74), this.materials.castAlu);
        hRib.position.set(side * 0.88, ry, 0);
        this.blockSolidGroup.add(hRib);
      }

      // Diagonal X-bracing reinforcing ribs along lower crankcase skirt!
      for (const bz of [-1.41, -0.47, 0.47, 1.41]) {
        const vRib = new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.42, 0.09), this.materials.castAlu);
        vRib.position.set(side * 0.86, 0.56, bz);
        this.blockSolidGroup.add(vRib);

        for (const tilt of [-0.52, 0.52]) {
          const xRib = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.86), this.materials.castAlu);
          xRib.position.set(side * 0.90, 0.06, bz * 0.72);
          xRib.rotation.x = tilt;
          this.blockSolidGroup.add(xRib);
        }

        // Brass Core Freeze Plugs recessed cleanly between barrels
        const freezePlug = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.045, 16), this.materials.brass);
        freezePlug.rotation.z = Math.PI / 2;
        freezePlug.position.set(side * 0.85, 1.04, bz);
        const freezeRim = new THREE.Mesh(new THREE.TorusGeometry(0.118, 0.016, 6, 16), this.materials.castAlu);
        freezeRim.rotation.y = Math.PI / 2;
        freezeRim.position.set(side * 0.86, 1.04, bz);
        this.blockSolidGroup.add(freezePlug, freezeRim);
      }

      // Cast Engine-Mount Boss Ears + Hex Bolts
      const mountBoss = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.28, 0.44), this.materials.castAlu);
      mountBoss.position.set(side * 0.98, -0.22, 0.08);
      this.blockSolidGroup.add(mountBoss);
      this.addBolt(this.blockSolidGroup, side * 1.11, -0.14, 0.22, 0.038, 0.04, 0, Math.PI / 2);
      this.addBolt(this.blockSolidGroup, side * 1.11, -0.30, -0.06, 0.038, 0.04, 0, Math.PI / 2);
    }

    // Finned Billet Oil Cooler Sandwich Plate + Spin-On Oil Filter + AN-8 Fittings (-X front side — separates outward!)
    const coolerMount = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.23, 0.18, 20), this.materials.machinedAlu);
    coolerMount.rotation.z = Math.PI / 2;
    coolerMount.position.set(-0.92, 0.08, 1.08);
    const oilFilter = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.40, 22), this.materials.darkSteel);
    oilFilter.rotation.z = Math.PI / 2;
    oilFilter.position.set(-1.19, 0.08, 1.08);
    const filterBand = new THREE.Mesh(new THREE.CylinderGeometry(0.184, 0.184, 0.09, 22), this.materials.anodizedGold);
    filterBand.rotation.z = Math.PI / 2;
    filterBand.position.set(-1.24, 0.08, 1.08);
    const filterFlute = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.18, 0.06, 12), this.materials.darkSteel);
    filterFlute.rotation.z = Math.PI / 2;
    filterFlute.position.set(-1.41, 0.08, 1.08);
    this.oilFilterGroup.add(coolerMount, oilFilter, filterBand, filterFlute);
    this.addAnFitting(this.oilFilterGroup, -0.94, 0.30, 1.18, 0, 0, 0.9);
    this.addAnFitting(this.oilFilterGroup, -0.94, -0.14, 1.18, Math.PI, 0, 0.9);

    // Oil Dipstick Tube + Bracket + Bright Anodized Yellow/Gold Pull Ring
    const dipTube = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.32, 10), this.materials.darkSteel);
    dipTube.rotation.z = 0.15;
    dipTube.position.set(-0.96, 0.72, 1.54);
    const dipHandle = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.024, 8, 18), this.materials.anodizedGold);
    dipHandle.position.set(-1.06, 1.44, 1.54);
    this.oilFilterGroup.add(dipTube, dipHandle);
    this.blockSolidGroup.add(this.oilFilterGroup);

    // Knock Sensor + Oil Pressure Sender (+X rear side)
    const knock = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.11, 14), this.materials.matteBlackPlastic);
    knock.rotation.z = Math.PI / 2;
    knock.position.set(0.92, 0.72, -0.45);
    const oilSend = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.18, 12), this.materials.brass);
    oilSend.rotation.z = Math.PI / 2;
    oilSend.position.set(0.94, 0.68, 0.50);
    this.blockSolidGroup.add(knock, oilSend);

    // High-Torque Starter Motor + Piggyback Solenoid Cylinder (+X lower rear bellhousing — separates cleanly!)
    const starterBody = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.20, 0.88, 18), this.materials.darkSteel);
    starterBody.rotation.x = Math.PI / 2;
    starterBody.position.set(1.06, -0.18, -1.24);
    const starterNose = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.20, 0.24, 16), this.materials.castAlu);
    starterNose.rotation.x = Math.PI / 2;
    starterNose.position.set(1.06, -0.18, -1.76);
    const solenoid = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.44, 14), this.materials.machinedAlu);
    solenoid.rotation.x = Math.PI / 2;
    solenoid.position.set(1.16, 0.06, -1.22);
    const copperTerm = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.09, 8), this.materials.copper);
    copperTerm.rotation.x = Math.PI / 2;
    copperTerm.position.set(1.16, 0.06, -0.96);
    this.starterMotorGroup.add(starterBody, starterNose, solenoid, copperTerm);
    this.blockSolidGroup.add(this.starterMotorGroup);

    // ── CUTAWAY BLOCK CASTING (With water jacket passages & red machined section edges!) ──
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.98, 3.86), this.materials.castAlu);
    backWall.position.set(0.58, 0.46, 0);
    this.blockCutawayGroup.add(backWall);

    for (const bz of [-1.88, 1.88]) {
      const bulkhead = new THREE.Mesh(new THREE.BoxGeometry(1.56, 2.02, 0.14), this.materials.castAlu);
      bulkhead.position.set(0, 0.46, bz);
      const cutEdge = new THREE.Mesh(new THREE.BoxGeometry(0.045, 1.88, 0.155), this.materials.cutawayRed);
      cutEdge.position.set(-0.78, 0.46, bz);
      this.blockCutawayGroup.add(bulkhead, cutEdge);
    }

    const topDeckRail = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.10, 3.86), this.materials.machinedAlu);
    topDeckRail.position.set(0.36, 1.52, 0);
    const cutTopEdge = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.115, 3.86), this.materials.cutawayRed);
    cutTopEdge.position.set(-0.08, 1.52, 0);
    this.blockCutawayGroup.add(topDeckRail, cutTopEdge);

    for (const mz of [-1.84, -0.94, 0.0, 0.94, 1.84]) {
      const saddle = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.44, 0.16), this.materials.darkSteel);
      saddle.position.set(0.18, -0.32, mz);
      this.blockCutawayGroup.add(saddle);
      this.addBolt(this.blockCutawayGroup, -0.30, -0.56, mz, 0.036, 0.04, Math.PI, 0);
      this.addBolt(this.blockCutawayGroup, 0.30, -0.56, mz, 0.036, 0.04, Math.PI, 0);
    }

    g.add(this.blockSolidGroup, this.blockCutawayGroup);
  }

  // ── LAYER 3: 4 FORGED ALUMINUM PISTONS, 3 RINGS & H-BEAM CONNECTING RODS ──
  private buildPistonsAndRods(): void {
    const g = this.layers[3];

    CYL_Z.forEach((cz, ci) => {
      const cyl = this.cylinders[ci];
      const pGrp = cyl.pistonGroup;
      pGrp.position.set(0, 0.9, cz);

      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.388, 0.388, 0.28, 28), this.materials.machinedAlu);
      crown.position.y = 0.08;
      // Solid lower skirt (closed inside so no angle sees through!)
      const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.382, 0.376, 0.22, 24), this.materials.castAlu);
      skirt.position.y = -0.14;
      pGrp.add(crown, skirt);

      // 3 Precision Piston Rings
      [0.175, 0.12, 0.065].forEach((ry, ri) => {
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.391, 0.015, 8, 28),
          ri === 2 ? this.materials.copper : this.materials.darkSteel
        );
        ring.rotation.x = Math.PI / 2;
        ring.position.y = ry;
        pGrp.add(ring);
      });

      // 4 Valve Relief Pockets + center dome bowl
      for (const vx of [-0.15, 0.15]) {
        for (const vz of [-0.14, 0.14]) {
          const pocket = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.088, 0.016, 12), this.materials.darkSteel);
          pocket.position.set(vx, 0.22, vz);
          pGrp.add(pocket);
        }
      }

      const wristPin = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.66, 16), this.materials.billetSteel);
      wristPin.rotation.x = Math.PI / 2;
      pGrp.add(wristPin);

      // Forged H-Beam Connecting Rod + ARP Cap Bolts + Tri-Metal Copper Shells
      const rGrp = cyl.rodGroup;
      rGrp.position.set(0, CRANK_Y, cz);

      const bigEnd = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.21, 22), this.materials.billetSteel);
      bigEnd.rotation.x = Math.PI / 2;
      const bigShell = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.175, 0.225, 18), this.materials.copper);
      bigShell.rotation.x = Math.PI / 2;
      rGrp.add(bigEnd, bigShell);

      for (const bx of [-0.26, 0.26]) {
        const boss = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.22, 0.16), this.materials.billetSteel);
        boss.position.set(bx, 0, 0);
        const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.36, 6), this.materials.anodizedGold);
        bolt.position.set(bx, -0.02, 0);
        rGrp.add(boss, bolt);
      }

      const web = new THREE.Mesh(new THREE.BoxGeometry(0.08, ROD_L - 0.28, 0.06), this.materials.darkSteel);
      web.position.y = ROD_L * 0.5;
      const flangeL = new THREE.Mesh(new THREE.BoxGeometry(0.048, ROD_L - 0.26, 0.155), this.materials.billetSteel);
      flangeL.position.set(-0.065, ROD_L * 0.5, 0);
      const flangeR = new THREE.Mesh(new THREE.BoxGeometry(0.048, ROD_L - 0.26, 0.155), this.materials.billetSteel);
      flangeR.position.set(0.065, ROD_L * 0.5, 0);
      rGrp.add(web, flangeL, flangeR);

      const smallEnd = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.135, 0.19, 18), this.materials.billetSteel);
      smallEnd.rotation.x = Math.PI / 2;
      smallEnd.position.y = ROD_L;
      const smallBush = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.205, 14), this.materials.brass);
      smallBush.rotation.x = Math.PI / 2;
      smallBush.position.y = ROD_L;
      rGrp.add(smallEnd, smallBush);

      g.add(pGrp, rGrp);
    });
  }

  // ── LAYER 4: COUNTERWEIGHTED BILLET CRANKSHAFT, TOOTHED FLYWHEEL & CLUTCH PRESSURE PLATE ──
  private buildCrankAndFlywheel(): void {
    const g = this.layers[4];
    this.crankSpinGroup.position.set(0, CRANK_Y, 0);
    g.add(this.crankSpinGroup);

    for (const mz of [-1.84, -0.94, 0.0, 0.94, 1.84]) {
      const mainJ = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.28, 22), this.materials.machinedAlu);
      mainJ.rotation.x = Math.PI / 2;
      mainJ.position.z = mz;
      this.crankSpinGroup.add(mainJ);
    }

    const frontSnout = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.55, 18), this.materials.billetSteel);
    frontSnout.rotation.x = Math.PI / 2;
    frontSnout.position.z = 2.02;
    this.crankSpinGroup.add(frontSnout);

    const webShape = new THREE.Shape();
    webShape.absarc(0, 0, 0.48, Math.PI * 0.72, Math.PI * 2.28, false);
    webShape.lineTo(0.19, CRANK_R + 0.14);
    webShape.absarc(0, CRANK_R, 0.19, 0, Math.PI, false);
    webShape.closePath();
    const webGeom = new THREE.ExtrudeGeometry(webShape, {
      depth: 0.11,
      bevelEnabled: true,
      bevelThickness: 0.014,
      bevelSize: 0.014,
      bevelSegments: 1,
    });
    webGeom.translate(0, 0, -0.055);

    CYL_Z.forEach((cz, ci) => {
      const phase = CRANK_PHASE[ci];
      const throwGrp = new THREE.Group();
      throwGrp.position.z = cz;
      throwGrp.rotation.z = phase;

      const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.27, 22), this.materials.machinedAlu);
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

    // Heavy Rear Billet Flywheel + Starter Ring Gear + Anodized Clutch Pressure Plate Fingers (-Z — pulls cleanly rearward!)
    this.flywheelSpinGroup.position.set(0, CRANK_Y, 0);
    g.add(this.flywheelSpinGroup);
    const fwZ = -2.14;
    const ringGear = this.makeGear(0.94, 0.12, 48, this.materials.darkSteel, 0);
    ringGear.position.z = fwZ;
    const fwDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 0.86, 0.16, 36), this.materials.billetSteel);
    fwDisc.rotation.x = Math.PI / 2;
    fwDisc.position.z = fwZ - 0.04;
    const pressureCover = new THREE.Mesh(new THREE.CylinderGeometry(0.70, 0.76, 0.12, 28), this.materials.anodizedRed);
    pressureCover.rotation.x = Math.PI / 2;
    pressureCover.position.z = fwZ - 0.15;
    const pilotHub = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.16, 20), this.materials.machinedAlu);
    pilotHub.rotation.x = Math.PI / 2;
    pilotHub.position.z = fwZ - 0.16;
    this.flywheelSpinGroup.add(ringGear, fwDisc, pressureCover, pilotHub);

    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const finger = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.26, 0.03), this.materials.darkSteel);
      finger.position.set(Math.cos(a) * 0.42, Math.sin(a) * 0.42, fwZ - 0.22);
      finger.rotation.z = a + Math.PI / 2;
      this.flywheelSpinGroup.add(finger);
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.08, 6), this.materials.anodizedGold);
      b.rotation.x = Math.PI / 2;
      b.position.set(Math.cos(a) * 0.18, Math.sin(a) * 0.18, fwZ - 0.24);
      this.flywheelSpinGroup.add(b);
    }
  }

  // ── LAYER 5: TIG-WELDED 4-INTO-1 HEADER, TRUE SPIRAL VOLUTE TURBO, DOWNPIPE & WASTEGATE (5 separating sub-parts!) ──
  private buildExhaustAndTurbo(): void {
    const g = this.layers[5];
    g.add(this.exhaustHeaderGroup, this.turboTurbineGroup, this.turboCompressorGroup, this.wastegateGroup);

    const flange = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.36, 3.68), this.materials.billetSteel);
    flange.position.set(-0.90, 1.82, 0);
    this.exhaustHeaderGroup.add(flange);
    for (const cz of CYL_Z) {
      this.addBolt(this.exhaustHeaderGroup, -0.96, 1.94, cz - 0.20, 0.036, 0.04, 0, Math.PI / 2, this.materials.copper);
      this.addBolt(this.exhaustHeaderGroup, -0.96, 1.70, cz + 0.20, 0.036, 0.04, 0, Math.PI / 2, this.materials.copper);
    }

    const collectorPos = new THREE.Vector3(-1.48, 0.68, -0.18);
    CYL_Z.forEach((cz, idx) => {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.92, 1.82, cz),
        new THREE.Vector3(-1.42 - (idx === 0 || idx === 3 ? 0.15 : 0.04), 1.62, cz * 0.88),
        new THREE.Vector3(-1.60, 1.18, cz * 0.42 - 0.06),
        new THREE.Vector3(collectorPos.x + (idx - 1.5) * 0.045, collectorPos.y + 0.10, collectorPos.z + (idx - 1.5) * 0.055),
      ]);
      this.exhaustHeaderGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 28, 0.128, 16, false), this.materials.exhaustMetal));

      for (const wt of [0.06, 0.42, 0.88]) {
        const pt = curve.getPoint(wt);
        const tan = curve.getTangent(wt);
        const weld = new THREE.Mesh(new THREE.TorusGeometry(0.132, 0.016, 6, 16), this.materials.tigWeldGold);
        weld.position.copy(pt);
        weld.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tan);
        this.exhaustHeaderGroup.add(weld);
      }
    });

    const t3Flange = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.10, 0.50), this.materials.exhaustMetal);
    t3Flange.position.set(collectorPos.x, collectorPos.y + 0.03, collectorPos.z);
    this.exhaustHeaderGroup.add(t3Flange);
    for (const bx of [-0.18, 0.18]) {
      for (const bz of [-0.19, 0.19]) {
        this.addBolt(this.exhaustHeaderGroup, collectorPos.x + bx, collectorPos.y + 0.10, collectorPos.z + bz, 0.03, 0.04);
      }
    }

    const turboY = 0.22;
    const turboX = -1.50;

    // 1. Hot-Side Cast-Iron Spiral Turbine Volute + Downpipe + CHRA (-Z separation!)
    const turbineSpiral = new THREE.Mesh(
      makeSpiralVoluteGeometry(0.20, 0.38, 0.09, 0.20, Math.PI * 2.05, 34, 14),
      this.materials.castIronDark
    );
    turbineSpiral.position.set(turboX, turboY, -0.22);
    turbineSpiral.rotation.z = Math.PI * 0.35;
    const turbineBack = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.28, 22), this.materials.castIronDark);
    turbineBack.rotation.x = Math.PI / 2;
    turbineBack.position.set(turboX, turboY, -0.22);

    const vband = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.032, 8, 24), this.materials.machinedAlu);
    vband.position.set(turboX, turboY, -0.40);
    const downpipeCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(turboX, turboY, -0.40),
      new THREE.Vector3(turboX - 0.04, turboY - 0.12, -0.96),
      new THREE.Vector3(turboX + 0.10, turboY - 0.68, -1.32),
    ]);
    const downpipe = new THREE.Mesh(new THREE.TubeGeometry(downpipeCurve, 22, 0.16, 16, false), this.materials.exhaustMetal);
    const o2Sensor = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.24, 8), this.materials.machinedAlu);
    o2Sensor.position.set(turboX - 0.08, turboY + 0.14, -0.88);
    o2Sensor.rotation.z = 0.45;
    const chra = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.20, 0.38, 20), this.materials.darkSteel);
    chra.rotation.x = Math.PI / 2;
    chra.position.set(turboX, turboY, 0.06);
    this.turboTurbineGroup.add(turbineSpiral, turbineBack, vband, downpipe, o2Sensor, chra);
    this.addAnFitting(this.turboTurbineGroup, turboX, turboY + 0.22, 0.06, 0, 0, 0.95);
    this.addAnFitting(this.turboTurbineGroup, turboX, turboY - 0.22, 0.06, Math.PI, 0, 1.1);

    const oilLine = new THREE.Mesh(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3([
          new THREE.Vector3(turboX, turboY + 0.25, 0.06),
          new THREE.Vector3(-1.32, 0.62, 0.48),
          new THREE.Vector3(-0.94, 0.34, 1.16),
        ]),
        20,
        0.026,
        8,
        false
      ),
      this.materials.machinedAlu
    );
    this.turboTurbineGroup.add(oilLine);

    // 2. Cold-Side Polished-Aluminum Spiral Compressor Volute + Charge Pipe (+Z separation!)
    const compZ = 0.40;
    const compSpiral = new THREE.Mesh(
      makeSpiralVoluteGeometry(0.23, 0.44, 0.11, 0.23, Math.PI * 2.08, 36, 16),
      this.materials.castAluOpen
    );
    compSpiral.position.set(turboX, turboY, compZ);
    compSpiral.rotation.z = -Math.PI * 0.25;

    const compBackplate = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.14, 24), this.materials.machinedAlu);
    compBackplate.rotation.x = Math.PI / 2;
    compBackplate.position.set(turboX, turboY, compZ - 0.14);

    const inletRim = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.23, 0.26, 26, 1, true), this.materials.machinedAluOpen);
    inletRim.rotation.x = Math.PI / 2;
    inletRim.position.set(turboX, turboY, compZ + 0.24);
    const inletLip = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.036, 10, 26), this.materials.machinedAlu);
    inletLip.position.set(turboX, turboY, compZ + 0.37);

    const chargeGrp = new THREE.Group();
    chargeGrp.position.set(turboX + 0.32, turboY + 0.38, compZ);
    chargeGrp.rotation.z = -0.35;
    const compOut = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.40, 18), this.materials.castAlu);
    const coupler = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.24, 18), this.materials.siliconeHose);
    coupler.position.y = 0.28;
    for (const cy of [0.21, 0.35]) {
      const clamp = new THREE.Mesh(new THREE.TorusGeometry(0.172, 0.015, 6, 18), this.materials.machinedAlu);
      clamp.rotation.x = Math.PI / 2;
      clamp.position.y = cy;
      chargeGrp.add(clamp);
    }
    const chargeStub = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.26, 16), this.materials.machinedAlu);
    chargeStub.position.y = 0.50;
    const chargeLip = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.014, 6, 16), this.materials.machinedAlu);
    chargeLip.rotation.x = Math.PI / 2;
    chargeLip.position.y = 0.62;
    chargeGrp.add(compOut, coupler, chargeStub, chargeLip);
    this.turboCompressorGroup.add(compSpiral, compBackplate, inletRim, inletLip, chargeGrp);

    // 3. Spinning 12-Blade CNC Billet Compressor Impeller Wheel (slides cleanly out of compressor shroud on Explode!)
    this.turboWheelSpin.position.set(turboX, turboY, compZ + 0.16);
    const noseCone = new THREE.Mesh(new THREE.ConeGeometry(0.068, 0.22, 14), this.materials.anodizedGold);
    noseCone.rotation.x = Math.PI / 2;
    noseCone.position.z = 0.06;
    const hubBack = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.05, 18), this.materials.darkSteel);
    hubBack.rotation.x = Math.PI / 2;
    hubBack.position.z = -0.04;
    this.turboWheelSpin.add(noseCone, hubBack);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.20, 0.12), this.materials.billetSteel);
      blade.position.set(Math.cos(a) * 0.115, Math.sin(a) * 0.115, 0);
      blade.rotation.z = a + 0.52;
      blade.rotation.y = 0.44;
      this.turboWheelSpin.add(blade);
    }
    g.add(this.turboWheelSpin);

    // 4. External 44mm Billet Wastegate + Screamer Pipe (separates radially outward!)
    const wgPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.34, 14), this.materials.exhaustMetal);
    wgPipe.rotation.z = Math.PI / 2 - 0.35;
    wgPipe.position.set(turboX - 0.32, turboY + 0.46, -0.20);
    const wgBody = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.12, 0.18, 16), this.materials.castIronDark);
    wgBody.position.set(turboX - 0.50, turboY + 0.62, -0.20);
    const wgCap = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.16, 0.22, 18), this.materials.anodizedRed);
    wgCap.position.set(turboX - 0.50, turboY + 0.80, -0.20);
    const wgTopNut = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.08, 6), this.materials.anodizedBlue);
    wgTopNut.position.set(turboX - 0.50, turboY + 0.94, -0.20);
    const screamer = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.62, 12), this.materials.exhaustMetal);
    screamer.rotation.z = 0.28;
    screamer.position.set(turboX - 0.62, turboY + 0.30, -0.20);
    this.wastegateGroup.add(wgPipe, wgBody, wgCap, wgTopNut, screamer);
  }

  // ── LAYER 6: SCULPTED TAPERED INTAKE PLENUM, ANODIZED FUEL RAIL, FUEL GAUGE & THROTTLE BODY (3 separating sub-parts!) ──
  private buildIntakeAndFuel(): void {
    const g = this.layers[6];
    g.add(this.fuelRailGroup, this.throttleBodyGroup);

    const flange = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.38, 3.64), this.materials.castAlu);
    flange.position.set(0.89, 1.84, 0);
    g.add(flange);

    for (const cz of CYL_Z) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.90, 1.84, cz),
        new THREE.Vector3(1.28, 2.04, cz),
        new THREE.Vector3(1.52, 2.18, cz * 0.96),
      ]);
      g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.148, 14, false), this.materials.castAlu));
      this.addBolt(g, 0.96, 1.96, cz + 0.18, 0.032, 0.035, 0, -Math.PI / 2);
    }

    const plenum = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.22, 3.45, 22), this.materials.castAlu);
    plenum.rotation.x = Math.PI / 2;
    plenum.position.set(1.56, 2.20, 0.05);
    const plenumBackCap = new THREE.Mesh(new THREE.SphereGeometry(0.22, 14, 12), this.materials.castAlu);
    plenumBackCap.position.set(1.56, 2.20, -1.67);
    g.add(plenum, plenumBackCap);

    for (const rz of [-1.25, -0.45, 0.35, 1.15]) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(0.28 + (rz + 1.4) * 0.02, 0.022, 6, 18), this.materials.castAlu);
      rib.position.set(1.56, 2.20, rz);
      g.add(rib);
    }

    // CNC Machined 70mm Throttle Body + Live Brass Butterfly (pulls cleanly forward off plenum!)
    const tbFlange = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.50, 0.09), this.materials.machinedAlu);
    tbFlange.position.set(1.56, 2.20, 1.82);
    for (const bx of [-0.18, 0.18]) {
      for (const by of [-0.18, 0.18]) {
        this.addBolt(this.throttleBodyGroup, 1.56 + bx, 2.20 + by, 1.88, 0.03, 0.04, Math.PI / 2, 0);
      }
    }
    const tbBore = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.34, 24, 1, true), this.materials.machinedAluOpen);
    tbBore.rotation.x = Math.PI / 2;
    tbBore.position.set(1.56, 2.20, 2.02);
    const tbLip = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.028, 8, 24), this.materials.machinedAlu);
    tbLip.position.set(1.56, 2.20, 2.19);
    const tpsPod = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.14, 12), this.materials.matteBlackPlastic);
    tpsPod.rotation.z = Math.PI / 2;
    tpsPod.position.set(1.86, 2.20, 2.00);
    const cableWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.045, 16), this.materials.anodizedGold);
    cableWheel.rotation.z = Math.PI / 2;
    cableWheel.position.set(1.26, 2.20, 2.00);

    this.throttlePlate = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.20, 0.022, 22), this.materials.brass);
    this.throttlePlate.rotation.x = Math.PI / 2;
    this.throttlePlate.position.set(1.56, 2.20, 2.02);
    this.throttleBodyGroup.add(tbFlange, tbBore, tbLip, tpsPod, cableWheel, this.throttlePlate);

    // Anodized-Red CNC Fuel Rail + Liquid PSI Gauge + FPR + 4 Injectors (lifts independently above intake runners!)
    const fuelRail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 3.44), this.materials.anodizedRed);
    fuelRail.position.set(1.13, 2.24, 0);
    this.fuelRailGroup.add(fuelRail);
    this.addAnFitting(this.fuelRailGroup, 1.13, 2.24, 1.76, Math.PI / 2, 0, 1.0);
    this.addAnFitting(this.fuelRailGroup, 1.13, 2.24, -1.76, -Math.PI / 2, 0, 1.0);

    const gaugeBody = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.08, 18), this.materials.machinedAlu);
    gaugeBody.position.set(1.13, 2.40, 1.38);
    const gaugeDial = new THREE.Mesh(new THREE.CircleGeometry(0.112, 18), this.materials.fuelGaugeFace);
    gaugeDial.rotation.x = -Math.PI / 2;
    gaugeDial.position.set(1.13, 2.442, 1.38);
    this.fuelRailGroup.add(gaugeBody, gaugeDial);

    const fpr = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.10, 0.22, 14), this.materials.anodizedBlue);
    fpr.position.set(1.18, 2.24, -1.96);
    this.fuelRailGroup.add(fpr);

    for (const cz of CYL_Z) {
      const inj = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.038, 0.30, 12), this.materials.matteBlackPlastic);
      inj.rotation.z = 0.25;
      inj.position.set(1.06, 2.06, cz);
      const injClip = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.065, 0.075), this.materials.anodizedBlue);
      injClip.position.set(1.10, 2.13, cz);
      const oRing = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.013, 6, 12), this.materials.anodizedGold);
      oRing.rotation.x = Math.PI / 2;
      oRing.position.set(1.09, 2.18, cz);
      this.fuelRailGroup.add(inj, injClip, oRing);
    }

    const fuelLine = new THREE.Mesh(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3([
          new THREE.Vector3(1.13, 2.24, 1.82),
          new THREE.Vector3(1.18, 2.02, 2.10),
          new THREE.Vector3(1.08, 1.46, 2.12),
        ]),
        16,
        0.03,
        8,
        false
      ),
      this.materials.billetSteel
    );
    this.fuelRailGroup.add(fuelLine);
  }

  // ── LAYER 7: SCULPTED FORM-FITTING TIMING COVER, GROOVED PULLEYS, BELTS & VENTED ALTERNATOR (6 separating sub-parts!) ──
  private buildTimingAndFront(): void {
    const g = this.layers[7];
    g.add(this.beltsGroup, this.alternatorGroup);
    const frontZ = 1.94;

    const tcShape = new THREE.Shape();
    tcShape.moveTo(-0.56, -0.78);
    tcShape.lineTo(0.56, -0.78);
    tcShape.quadraticCurveTo(0.76, -0.56, 0.68, -0.10);
    tcShape.lineTo(0.84, 1.62);
    tcShape.quadraticCurveTo(0.82, 1.90, 0.45, 1.90);
    tcShape.lineTo(-0.45, 1.90);
    tcShape.quadraticCurveTo(-0.82, 1.90, -0.84, 1.62);
    tcShape.lineTo(-0.68, -0.10);
    tcShape.quadraticCurveTo(-0.76, -0.56, -0.56, -0.78);
    tcShape.closePath();

    const tcGeom = new THREE.ExtrudeGeometry(tcShape, {
      depth: 0.16,
      bevelEnabled: true,
      bevelThickness: 0.025,
      bevelSize: 0.022,
      bevelSegments: 2,
    });
    tcGeom.translate(0, 0, frontZ - 0.06);
    {
      const uv = tcGeom.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * 0.52, uv.getY(i) * 0.52);
      }
      uv.needsUpdate = true;
    }
    g.add(new THREE.Mesh(tcGeom, this.materials.castAlu));

    for (const side of [-1, 1]) {
      const diagRib = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.50, 0.06), this.materials.castAlu);
      diagRib.position.set(side * 0.26, 0.72, frontZ + 0.12);
      diagRib.rotation.z = side * 0.18;
      g.add(diagRib);
    }
    const centerBoss = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.12, 20), this.materials.castAlu);
    centerBoss.rotation.x = Math.PI / 2;
    centerBoss.position.set(0, 0.56, frontZ + 0.10);
    g.add(centerBoss);

    const thermoGrp = new THREE.Group();
    thermoGrp.position.set(-0.74, 0.78, frontZ + 0.06);
    thermoGrp.rotation.z = 0.62;
    const thermoBase = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.12, 16), this.materials.castAlu);
    const thermoNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.28, 16), this.materials.machinedAlu);
    thermoNeck.position.y = 0.18;
    const thermoBead = new THREE.Mesh(new THREE.TorusGeometry(0.116, 0.014, 6, 16), this.materials.machinedAlu);
    thermoBead.rotation.x = Math.PI / 2;
    thermoBead.position.y = 0.30;
    thermoGrp.add(thermoBase, thermoNeck, thermoBead);
    g.add(thermoGrp);

    for (const [bx, by] of [
      [-0.52, -0.68], [0.52, -0.68], [-0.62, -0.18], [0.62, -0.18],
      [-0.66, 0.38], [0.66, 0.38], [-0.72, 0.96], [0.72, 0.96],
      [-0.76, 1.54], [0.76, 1.54], [-0.36, 1.82], [0.36, 1.82],
      [0.0, 0.56], [0.0, 1.24],
    ]) {
      this.addBolt(g, bx, by, frontZ + 0.13, 0.032, 0.03, Math.PI / 2, 0);
    }

    const beltZ = frontZ + 0.30;

    this.crankPulleySpin.position.set(0, CRANK_Y, beltZ);
    this.addGroovedPulley(this.crankPulleySpin, 0.46, 0.18, this.materials.darkSteel, 6);
    g.add(this.crankPulleySpin);

    const wpPos = new THREE.Vector2(1.06, -0.02);
    this.waterPulleySpin.position.set(wpPos.x, wpPos.y, beltZ);
    this.addGroovedPulley(this.waterPulleySpin, 0.32, 0.16, this.materials.anodizedBlue, 5);
    g.add(this.waterPulleySpin);

    // 3. Detailed Vented Alternator with Visible Copper Stator Coils (separates cleanly outward-forward!)
    const altPos = new THREE.Vector2(1.04, 1.06);
    const altFront = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.18, 22), this.materials.castAlu);
    altFront.rotation.x = Math.PI / 2;
    altFront.position.set(altPos.x, altPos.y, frontZ + 0.05);
    const altRear = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.34, 0.22, 22), this.materials.castAlu);
    altRear.rotation.x = Math.PI / 2;
    altRear.position.set(altPos.x, altPos.y, frontZ - 0.38);
    const copperCore = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.31, 0.28, 22), this.materials.copper);
    copperCore.rotation.x = Math.PI / 2;
    copperCore.position.set(altPos.x, altPos.y, frontZ - 0.16);
    const bPlusBoot = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.10, 10), this.materials.anodizedRed);
    bPlusBoot.rotation.x = Math.PI / 2;
    bPlusBoot.position.set(altPos.x + 0.20, altPos.y + 0.14, frontZ - 0.52);
    const altBracket = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.11, 0.08), this.materials.machinedAlu);
    altBracket.position.set(0.68, 1.24, frontZ + 0.08);
    altBracket.rotation.z = -0.35;
    this.alternatorGroup.add(altFront, altRear, copperCore, bPlusBoot, altBracket);

    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.08, 0.58), this.materials.castAlu);
      fin.position.set(altPos.x + Math.cos(a) * 0.36, altPos.y + Math.sin(a) * 0.36, frontZ - 0.16);
      fin.rotation.z = a;
      this.alternatorGroup.add(fin);
    }

    this.altPulleySpin.position.set(altPos.x, altPos.y, beltZ);
    this.addGroovedPulley(this.altPulleySpin, 0.19, 0.16, this.materials.darkSteel, 4);
    g.add(this.altPulleySpin);

    const tensArm = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.10, 0.08), this.materials.castAlu);
    tensArm.position.set(0.38, 0.56, beltZ - 0.12);
    tensArm.rotation.z = -0.15;
    const tensWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.15, 20), this.materials.anodizedGold);
    tensWheel.rotation.x = Math.PI / 2;
    tensWheel.position.set(0.52, 0.54, beltZ);
    this.beltsGroup.add(tensArm, tensWheel);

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
    const beltMesh = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(beltPts, true), 76, 0.046, 8, true),
      this.materials.rubberBelt
    );
    beltMesh.scale.set(1, 1, 1.9);
    beltMesh.position.z = beltZ * (1 - 1.9);
    this.beltsGroup.add(beltMesh);

    const chainZ = 2.08;
    const chainPts = [
      new THREE.Vector3(-0.19, CRANK_Y, chainZ),
      new THREE.Vector3(-0.68, 1.96, chainZ),
      new THREE.Vector3(-0.40, 2.51, chainZ),
      new THREE.Vector3(0.0, 2.51, chainZ),
      new THREE.Vector3(0.40, 2.51, chainZ),
      new THREE.Vector3(0.68, 1.96, chainZ),
      new THREE.Vector3(0.19, CRANK_Y, chainZ),
      new THREE.Vector3(0.0, CRANK_Y - 0.18, chainZ),
    ];
    const timingBelt = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(chainPts, true), 72, 0.036, 8, true),
      this.materials.rubberBelt
    );
    timingBelt.scale.set(1, 1, 1.65);
    timingBelt.position.z = chainZ * (1 - 1.65);
    this.beltsGroup.add(timingBelt);
  }

  // ── STEPPED FRONT-SHALLOW / REAR-DEEP BAFFLED FINNED RACE OIL PAN SUMP ──
  private buildOilPan(): void {
    const g = this.oilPanGroup;

    // Upper machined flange rail
    const flange = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.08, 3.90), this.materials.machinedAlu);
    flange.position.set(0, -0.62, 0);
    g.add(flange);

    // Real Stepped Race Oil Sump Side Profile (shallow front clearance + deep baffled rear pickup sump!)
    const sumpProfile = new THREE.Shape();
    sumpProfile.moveTo(-1.82, 0.0);
    sumpProfile.lineTo(-1.74, -0.66);
    sumpProfile.lineTo(0.28, -0.66);
    sumpProfile.lineTo(0.56, -0.34);
    sumpProfile.lineTo(1.78, -0.34);
    sumpProfile.lineTo(1.84, 0.0);
    sumpProfile.closePath();
    const sumpGeom = new THREE.ExtrudeGeometry(sumpProfile, {
      depth: 1.66,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.04,
      bevelSegments: 2,
    });
    // Rotate so profile X runs along Z, extrusion runs along X
    sumpGeom.rotateY(Math.PI / 2);
    sumpGeom.translate(-0.83, -0.65, 0);
    g.add(new THREE.Mesh(sumpGeom, this.materials.castAlu));

    // 11 Cast Under-Belly Cooling Fins along deep sump
    for (let i = -5; i <= 5; i++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.11, 2.02), this.materials.castAlu);
      fin.position.set(i * 0.145, -1.36, -0.74);
      g.add(fin);
    }

    // Anodized Blue Magnetic Oil Drain Plug + Brass Oil Temp Sensor Boss
    const drain = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.09, 6), this.materials.anodizedBlue);
    drain.rotation.z = Math.PI / 2;
    drain.position.set(-0.88, -1.16, -1.32);
    const oilTemp = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.09, 6), this.materials.brass);
    oilTemp.rotation.z = Math.PI / 2;
    oilTemp.position.set(-0.88, -1.16, -0.82);
    g.add(drain, oilTemp);

    for (let i = -4; i <= 4; i++) {
      this.addBolt(g, -0.92, -0.66, i * 0.44, 0.032, 0.03, Math.PI, 0);
      this.addBolt(g, 0.92, -0.66, i * 0.44, 0.032, 0.03, Math.PI, 0);
    }
  }

  // ── SLEEK POWDER-COATED TUBULAR STEEL ENGINE DISPLAY STAND ──
  private buildEngineStand(): void {
    const g = this.standGroup;
    const floorY = -1.66;
    const mat = this.materials.matteBlackPlastic;

    for (const sx of [-1.24, 1.24]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 3.54), mat);
      rail.position.set(sx, floorY, 0);
      g.add(rail);
    }
    for (const sz of [-1.52, 1.52]) {
      const cross = new THREE.Mesh(new THREE.BoxGeometry(2.58, 0.11, 0.11), mat);
      cross.position.set(0, floorY, sz);
      g.add(cross);
    }
    for (const sx of [-1.24, 1.24]) {
      for (const sz of [-1.18, 1.18]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.10, 1.36, 0.10), mat);
        post.position.set(sx, floorY + 0.68, sz);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.10, 0.10), mat);
        arm.position.set(sx * 0.80, floorY + 1.28, sz);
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
    this.root.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh;
        if (m.userData.isFlame) return;
        if (!m.userData.baseMat) m.userData.baseMat = m.material;
        m.material = on ? this.materials.blueprint : m.userData.baseMat;
      }
    });
    if (!on && this.focusedLayer >= 0) {
      this.materials.setFocusLayer(this.focusedLayer, this.meshesByLayer);
    }
    this.syncInternalVisibility();
  }

  public updateExplode(explodeAmt: number): void {
    const e = explodeAmt;
    this.explodeAmt = e;

    // Layer 0: Valve Cover + Coil Packs + Billet Oil Cap (3 parts!)
    this.layers[0].position.set(0, e * 1.62, 0);
    this.coilPacksGroup.position.set(0, e * 0.56, 0);
    this.oilCapGroup.position.set(0, e * 0.68, 0);

    // Layer 1: Cylinder Head + Copper Head Gasket + Spark Plugs + Dual Vernier Cams (5 parts!)
    this.layers[1].position.set(0, e * 0.72, 0);
    this.headGasketGroup.position.set(0, -e * 0.32, 0);
    this.sparkPlugsGroup.position.set(0, e * 0.54, 0);
    this.exhaustCamSpin.position.set(-0.40 - e * 0.24, 2.18 + e * 0.42, 0);
    this.intakeCamSpin.position.set(0.40 + e * 0.24, 2.18 + e * 0.42, 0);

    // Layer 2: Block Core (anchor) + Oil Filter/Cooler + Starter Motor + Stepped Oil Sump (4 parts!)
    this.layers[2].position.set(0, 0, 0);
    this.oilFilterGroup.position.set(-e * 0.66, -e * 0.05, e * 0.22);
    this.starterMotorGroup.position.set(e * 0.68, -e * 0.14, -e * 0.38);
    this.oilPanGroup.position.set(0, -e * 1.56, 0);

    // Layer 3: 4 Pistons & 4 H-Beam Rods (lift slightly above bores & stagger Z subtly — 8 parts!)
    this.layers[3].position.set(0, e * 0.24, 0);

    // Layer 4: Billet Crankshaft + Rear Flywheel/Clutch Pack (2 parts!)
    this.layers[4].position.set(0, -e * 0.88, 0);
    this.flywheelSpinGroup.position.set(0, CRANK_Y, -e * 0.88);

    // Layer 5: 4-into-1 TIG Header + Hot Turbine/Downpipe + Cold Compressor + Impeller + 44mm Wastegate (5 parts!)
    this.layers[5].position.set(-e * 1.25, e * 0.10, 0);
    this.exhaustHeaderGroup.position.set(0, e * 0.22, 0);
    this.turboTurbineGroup.position.set(-e * 0.48, -e * 0.08, -e * 0.48);
    this.turboCompressorGroup.position.set(-e * 0.54, 0, e * 0.50);
    this.turboWheelSpin.position.set(-1.50 - e * 0.54, 0.22, 0.56 + e * 0.78);
    this.wastegateGroup.position.set(-e * 0.88, e * 0.48, -e * 0.26);

    // Layer 6: Tapered Intake Plenum + Anodized Fuel Rail/Injectors + 70mm Throttle Body (3 parts!)
    this.layers[6].position.set(e * 1.32, e * 0.20, 0);
    this.fuelRailGroup.position.set(0, e * 0.58, 0);
    this.throttleBodyGroup.position.set(e * 0.18, 0, e * 0.66);

    // Layer 7: Sculpted Timing Cover + Belts/Tensioner + 3 CNC Pulleys + Vented Copper Alternator (6 parts!)
    this.layers[7].position.set(0, 0, e * 0.92);
    this.beltsGroup.position.set(0, 0, e * 0.48);
    this.alternatorGroup.position.set(e * 0.62, e * 0.24, e * 0.34);
    const beltZ = 2.24;
    this.crankPulleySpin.position.set(0, CRANK_Y, beltZ + e * 0.86);
    this.waterPulleySpin.position.set(1.06 + e * 0.18, -0.02, beltZ + e * 0.86);
    this.altPulleySpin.position.set(1.04 + e * 0.62, 1.06 + e * 0.24, beltZ + e * 0.82);

    this.standGroup.visible = e < 0.08;
    this.syncInternalVisibility();
  }

  public updateKinematics(dt: number, rpm: number): void {
    const visualRadPerSec = rpm <= 0 ? 0 : (rpm / 60) * 0.45 * Math.PI * 2;
    this.crankAngle = (this.crankAngle + dt * visualRadPerSec) % (Math.PI * 4);

    this.crankSpinGroup.rotation.z = -this.crankAngle;
    this.flywheelSpinGroup.rotation.z = -this.crankAngle;
    this.crankPulleySpin.rotation.z = -this.crankAngle;
    this.waterPulleySpin.rotation.z = -this.crankAngle * 1.35;
    this.altPulleySpin.rotation.z = -this.crankAngle * 2.4;
    this.intakeCamSpin.rotation.z = -this.crankAngle * 0.5;
    this.exhaustCamSpin.rotation.z = -this.crankAngle * 0.5;
    this.turboWheelSpin.rotation.z = -this.crankAngle * 5.2;

    if (this.throttlePlate) {
      const openFrac = Math.min(1, rpm / 6500);
      this.throttlePlate.rotation.y = openFrac * (Math.PI * 0.44);
    }

    const e = this.explodeAmt;
    for (let ci = 0; ci < 4; ci++) {
      const cyl = this.cylinders[ci];
      const theta = this.crankAngle + CRANK_PHASE[ci];
      const pinX = CRANK_R * Math.sin(theta);
      const pinY = CRANK_Y + CRANK_R * Math.cos(theta);
      const rodVertical = Math.sqrt(Math.max(0.01, ROD_L * ROD_L - pinX * pinX));
      const wristY = pinY + rodVertical;
      const rodTilt = Math.atan2(pinX, rodVertical);
      const zSpread = (ci - 1.5) * 0.16 * e;

      cyl.pistonGroup.position.set(0, wristY + e * 0.34, CYL_Z[ci] + zSpread);
      cyl.rodGroup.position.set(pinX, pinY - e * 0.14, CYL_Z[ci] + zSpread);
      cyl.rodGroup.rotation.z = rodTilt;

      const cycle = (this.crankAngle + CYCLE_OFFSET[ci]) % (Math.PI * 4);

      if (this.valvetrainGroup.visible) {
        const exLift = cycle > Math.PI && cycle < Math.PI * 2 ? Math.sin(cycle - Math.PI) * 0.12 : 0;
        for (const v of cyl.exhaustValves) v.position.y = -exLift;
        for (const sp of cyl.exhaustSprings) sp.scale.y = 1 - exLift * 2.1;

        const inLift = cycle > Math.PI * 2 && cycle < Math.PI * 3 ? Math.sin(cycle - Math.PI * 2) * 0.12 : 0;
        for (const v of cyl.intakeValves) v.position.y = -inLift;
        for (const sp of cyl.intakeSprings) sp.scale.y = 1 - inLift * 2.1;
      }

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
