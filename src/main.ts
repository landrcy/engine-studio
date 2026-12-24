import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createEngineMaterials } from './engineMaterials';
import { EngineRig } from './engineBuilder';
import './styles.css';

const LAYER_INFO: Record<number, { badge: string; copy: string }> = {
  0: {
    badge: 'LAYER 01 · WRINKLE-RED DOHC VALVE COVER',
    copy: 'Sand-cast twin-cam cover in crimson wrinkle finish with machined cooling fins, twin AN-10 breather ports, billet oil cap, embossed DOHC 16V TURBO plaque, and 4 coil-on-plug ignition packs.',
  },
  1: {
    badge: 'LAYER 02 · DOHC 16V CYLINDER HEAD & VALVETRAIN',
    copy: 'Scalloped cast-aluminum head with 5 arched cam bridges, billet camshafts, 5-bolt anodized vernier cam gears, 16 moving poppet valves with coiled springs, and ribbed porcelain iridium spark plugs.',
  },
  2: {
    badge: 'LAYER 03 · SIAMESED CYLINDER BLOCK & RACE SUMP',
    copy: 'Contoured 4-barrel cast-aluminum open-deck block with X-braced webbing, brass freeze plugs, finned oil cooler sandwich plate, starter motor & solenoid, and stepped baffled finned oil pan.',
  },
  3: {
    badge: 'LAYER 04 · FORGED PISTONS, RINGS & H-BEAM RODS',
    copy: '4 machined forged aluminum pistons with triple compression/oil rings & valve reliefs oscillating via exact slider-crank kinematics in 1-3-4-2 order.',
  },
  4: {
    badge: 'LAYER 05 · BILLET CRANKSHAFT, FLYWHEEL & CLUTCH',
    copy: '180° flat-plane counterweighted billet steel crankshaft supported on 5 main bearing journals with rear starter ring gear flywheel and diaphragm clutch pressure plate.',
  },
  5: {
    badge: 'LAYER 06 · TIG 4-INTO-1 HEADER & SPIRAL TURBO',
    copy: 'TIG-welded mandrel-bent stainless runners feeding true Archimedean spiral hot turbine & cold compressor volutes, V-band 3" downpipe, spinning billet impeller, silicone coupler, and 44mm external wastegate.',
  },
  6: {
    badge: 'LAYER 07 · TAPERED INTAKE, FUEL RAIL & THROTTLE',
    copy: 'Ribbed tapered race intake plenum with anodized CNC fuel rail, 0–100 PSI liquid fuel gauge, pressure regulator, 4 injectors, and 70mm throttle body with live RPM-linked brass butterfly.',
  },
  7: {
    badge: 'LAYER 08 · SCULPTED TIMING DRIVE & ALTERNATOR',
    copy: 'Form-fitting sculpted front timing cover, thermostat radiator outlet, multi-groove CNC billet pulleys, spring-loaded tensioner, toothed timing belt, ribbed serpentine belt, and vented copper-stator alternator.',
  },
};

const DEFAULT_SPEC = {
  badge: '2.0L DOHC 16V TURBO SPEC',
  copy: 'Four-stroke inline-4 (1-3-4-2 firing order, 86 mm bore × 86 mm stroke) with live reciprocating pistons, timed 16-valve DOHC valvetrain, and spinning spiral turbocharger.',
};

type LightingMode = 'dark' | 'light' | 'blueprint';

function computeResponsiveFov(baseFov: number): number {
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  // Expand vertical FOV automatically on portrait mobile screens so the entire engine stays in frame!
  return aspect < 1.0 ? Math.min(60, baseFov / Math.pow(aspect, 0.56)) : baseFov;
}

async function init() {
  const canvas = document.getElementById('gl-canvas') as HTMLCanvasElement;
  const loaderOverlay = document.getElementById('loader-overlay') as HTMLDivElement;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  const gl = renderer.getContext();
  const dbgInfo = gl.getExtension('WEBGL_debug_renderer_info');
  const gpuRenderer = dbgInfo ? String(gl.getParameter(dbgInfo.UNMASKED_RENDERER_WEBGL) || '') : '';
  const isSoftwareGL = /SwiftShader|llvmpipe|Software|Basic Render/i.test(gpuRenderer);

  renderer.setPixelRatio(isSoftwareGL ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();

  const camera = new THREE.PerspectiveCamera(
    computeResponsiveFov(36),
    window.innerWidth / window.innerHeight,
    0.05,
    80
  );
  camera.position.set(-6.6, 3.25, 7.9);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.minDistance = 3.2;
  controls.maxDistance = 19.0;
  controls.enablePan = false;
  controls.target.set(window.innerWidth > 900 ? 0.62 : 0.0, 0.28, 0);

  // Instant synchronous studio softbox reflections (guarantees zero black metals on frame 1 & mobile GPUs!)
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const roomEnv = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = roomEnv.texture;
  scene.environmentIntensity = 1.25;

  // Upgrade seamlessly to real CC0 Studio HDRI reflections once loaded
  new RGBELoader().load(
    './assets/photo_studio_01_1k.hdr',
    (hdr) => {
      const env = pmrem.fromEquirectangular(hdr);
      scene.environment = env.texture;
      scene.environmentIntensity = 1.28;
      hdr.dispose();
      roomEnv.dispose();
    },
    undefined,
    () => {
      // Keep synchronous RoomEnvironment if HDR fails on restricted mobile GPU
    }
  );

  // 360-degree balanced studio lighting (Key + Cool Rim + Back-Right Fill + Warm Under-Bounce + Hemisphere)
  const keyLight = new THREE.DirectionalLight(0xfffaf2, 2.15);
  keyLight.position.set(-6.0, 8.0, 6.5);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(isSoftwareGL ? 512 : 1024, isSoftwareGL ? 512 : 1024);
  keyLight.shadow.camera.near = 1.0;
  keyLight.shadow.camera.far = 22.0;
  const d = 5.4;
  keyLight.shadow.camera.left = -d;
  keyLight.shadow.camera.right = d;
  keyLight.shadow.camera.top = d;
  keyLight.shadow.camera.bottom = -d;
  keyLight.shadow.bias = -0.0006;
  keyLight.shadow.normalBias = 0.025;
  keyLight.shadow.radius = isSoftwareGL ? 2.0 : 4.0;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xd8ebff, 1.55);
  rimLight.position.set(6.8, 4.5, -5.8);
  scene.add(rimLight);

  const fillLight = new THREE.DirectionalLight(0xffe9cc, 1.15);
  fillLight.position.set(-4.5, -1.8, -5.5);
  scene.add(fillLight);

  const hemiLight = new THREE.HemisphereLight(0xf8faff, 0x454e60, 0.85);
  scene.add(hemiLight);

  // Contact shadow floor + CAD reticle
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 24),
    new THREE.ShadowMaterial({ opacity: 0.30 })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = -1.72;
  shadowPlane.receiveShadow = true;
  scene.add(shadowPlane);

  const reticleRing = new THREE.Mesh(
    new THREE.RingGeometry(2.65, 2.74, 96),
    new THREE.MeshBasicMaterial({ color: 0x8fd9ff, transparent: true, opacity: 0.35, side: THREE.DoubleSide })
  );
  reticleRing.rotation.x = -Math.PI / 2;
  reticleRing.position.y = -1.70;
  reticleRing.visible = false;
  scene.add(reticleRing);

  const materials = createEngineMaterials(renderer, isSoftwareGL ? 1 : undefined);
  const rig = new EngineRig(materials);
  scene.add(rig.root);

  if (loaderOverlay) loaderOverlay.classList.add('hidden');

  const state = {
    explode: 0,
    targetExplode: 0,
    rpm: 950,
    cutaway: false,
    autoSpin: true,
    mode: 'dark' as LightingMode,
    activePreset: 'assembled',
    camLerp: false,
    camGoalPos: new THREE.Vector3(-6.6, 3.25, 7.9),
    camGoalTarget: new THREE.Vector3(window.innerWidth > 900 ? 0.62 : 0.0, 0.28, 0),
  };

  const layerVis = [true, true, true, true, true, true, true, true];
  let focusedLayer = -1;

  // DOM References
  const slExplode = document.getElementById('sl-explode') as HTMLInputElement;
  const slRpm = document.getElementById('sl-rpm') as HTMLInputElement;
  const valExplode = document.getElementById('val-explode')!;
  const valRpm = document.getElementById('val-rpm')!;
  const stateReadout = document.getElementById('state-readout')!;

  const btnDark = document.getElementById('btn-dark')!;
  const btnLight = document.getElementById('btn-light')!;
  const btnBlueprint = document.getElementById('btn-blueprint')!;
  const btnCutaway = document.getElementById('btn-cutaway')!;
  const btnSpin = document.getElementById('btn-spin')!;
  const btnInspectorToggle = document.getElementById('btn-inspector-toggle')!;
  const btnReset = document.getElementById('btn-reset')!;
  const inspector = document.getElementById('inspector')!;
  const btnClearFocus = document.getElementById('btn-clear-focus') as HTMLButtonElement;
  const detailBadge = document.getElementById('detail-badge')!;
  const detailCopy = document.getElementById('detail-copy')!;

  const presetButtons: Record<string, HTMLElement> = {
    assembled: document.getElementById('btn-assembled')!,
    cutaway: document.getElementById('btn-preset-cutaway')!,
    valvetrain: document.getElementById('btn-valvetrain')!,
    turbo: document.getElementById('btn-turbo')!,
    explode: document.getElementById('btn-explode')!,
  };

  if (window.innerWidth <= 740) {
    inspector.classList.add('collapsed');
    btnInspectorToggle.classList.remove('active');
  }

  function getOffsetX() {
    return !inspector.classList.contains('collapsed') && window.innerWidth > 900 ? 0.42 : 0.0;
  }

  function animateCamera(pos: [number, number, number], target: [number, number, number]) {
    state.camGoalPos.set(pos[0] + getOffsetX(), pos[1], pos[2]);
    state.camGoalTarget.set(target[0] + getOffsetX(), target[1], target[2]);
    state.camLerp = true;
  }

  controls.addEventListener('start', () => {
    state.camLerp = false;
    state.autoSpin = false;
    btnSpin.classList.remove('active');
  });

  function updateReadouts() {
    valExplode.textContent = Math.round(state.targetExplode * 100) + '%';
    valRpm.textContent = state.rpm === 0 ? '0 RPM' : `${state.rpm.toLocaleString()} RPM`;

    if (state.targetExplode > 0.35) {
      stateReadout.textContent = 'Exploded Assembly · 8 Mechanical Subsystems · Live 1-3-4-2 Kinematics';
    } else if (state.cutaway) {
      stateReadout.textContent = 'Running Cutaway · 4 Forged Pistons · 16 Animated Valves · Live Ignition Flash';
    } else {
      stateReadout.textContent = '2.0L DOHC 16V Turbo Inline-4 · Wrinkle-Red Cover · 4-into-1 Header · Billet Pulleys';
    }

    btnCutaway.classList.toggle('active', state.cutaway);
    for (const [k, el] of Object.entries(presetButtons)) {
      el.classList.toggle('active', state.activePreset === k);
    }
  }

  function syncLayerUI() {
    document.querySelectorAll<HTMLElement>('.layer-item').forEach((item) => {
      const id = Number(item.dataset.part);
      const on = layerVis[id];
      item.classList.toggle('hidden-layer', !on);
      const vb = item.querySelector('.vis-btn');
      if (vb) {
        vb.textContent = on ? 'On' : 'Off';
        vb.classList.toggle('off', !on);
      }
    });
  }

  function updateFocusUI() {
    document.querySelectorAll<HTMLElement>('.layer-item').forEach((item) => {
      const id = Number(item.dataset.part);
      item.classList.toggle('focused', id === focusedLayer);
    });
    btnClearFocus.hidden = focusedLayer < 0;
    const info = focusedLayer >= 0 ? LAYER_INFO[focusedLayer] : DEFAULT_SPEC;
    detailBadge.textContent = info.badge;
    detailCopy.textContent = info.copy;
  }

  function applyPreset(
    name: string,
    cfg: {
      explode: number;
      cutaway: boolean;
      rpm?: number;
      hideLayers?: number[];
      camPos: [number, number, number];
      camTarget: [number, number, number];
      autoSpin?: boolean;
    }
  ) {
    state.activePreset = name;
    state.targetExplode = cfg.explode;
    state.cutaway = cfg.cutaway;
    slExplode.value = String(Math.round(cfg.explode * 100));
    if (typeof cfg.rpm === 'number') {
      state.rpm = cfg.rpm;
      slRpm.value = String(cfg.rpm);
    }
    if (typeof cfg.autoSpin === 'boolean') {
      state.autoSpin = cfg.autoSpin;
      btnSpin.classList.toggle('active', state.autoSpin);
    }

    for (let i = 0; i < 8; i++) layerVis[i] = true;
    if (cfg.hideLayers) {
      for (const id of cfg.hideLayers) layerVis[id] = false;
    }
    rig.setCutaway(state.cutaway);
    rig.setLayerVisibility(layerVis);
    syncLayerUI();
    animateCamera(cfg.camPos, cfg.camTarget);
    updateReadouts();
  }

  presetButtons.assembled.addEventListener('click', () =>
    applyPreset('assembled', {
      explode: 0,
      cutaway: false,
      rpm: 950,
      camPos: [-6.5, 3.25, 7.8],
      camTarget: [0.35, 0.28, 0],
      autoSpin: true,
    })
  );

  presetButtons.cutaway.addEventListener('click', () =>
    applyPreset('cutaway', {
      explode: 0,
      cutaway: true,
      rpm: 1200,
      hideLayers: [0, 5],
      camPos: [-7.7, 2.35, 4.9],
      camTarget: [0.42, 0.58, 0.25],
      autoSpin: false,
    })
  );

  presetButtons.valvetrain.addEventListener('click', () =>
    applyPreset('valvetrain', {
      explode: 0,
      cutaway: true,
      rpm: 750,
      hideLayers: [0],
      camPos: [-4.9, 4.85, 5.4],
      camTarget: [0.35, 1.78, 0.30],
      autoSpin: false,
    })
  );

  presetButtons.turbo.addEventListener('click', () =>
    applyPreset('turbo', {
      explode: 0,
      cutaway: false,
      rpm: 3200,
      camPos: [-6.8, 2.0, 3.6],
      camTarget: [-0.85, 0.78, 0.1],
      autoSpin: false,
    })
  );

  presetButtons.explode.addEventListener('click', () =>
    applyPreset('explode', {
      explode: 0.96,
      cutaway: true,
      rpm: 1100,
      camPos: [-10.6, 5.3, 12.1],
      camTarget: [0.45, 0.35, 0.15],
      autoSpin: false,
    })
  );

  btnCutaway.addEventListener('click', () => {
    state.cutaway = !state.cutaway;
    state.activePreset = '';
    rig.setCutaway(state.cutaway);
    updateReadouts();
  });

  slExplode.addEventListener('input', () => {
    state.activePreset = '';
    state.targetExplode = Number(slExplode.value) / 100;
    updateReadouts();
  });

  slRpm.addEventListener('input', () => {
    state.rpm = Number(slRpm.value);
    updateReadouts();
  });

  function setMode(mode: LightingMode) {
    state.mode = mode;
    document.body.classList.remove('studio-dark', 'studio-light', 'blueprint-mode');
    document.body.classList.add(
      mode === 'dark' ? 'studio-dark' : mode === 'light' ? 'studio-light' : 'blueprint-mode'
    );
    btnDark.classList.toggle('active', mode === 'dark');
    btnLight.classList.toggle('active', mode === 'light');
    btnBlueprint.classList.toggle('active', mode === 'blueprint');
    rig.setBlueprint(mode === 'blueprint');
    reticleRing.visible = mode === 'blueprint';
    (shadowPlane.material as THREE.ShadowMaterial).opacity =
      mode === 'light' ? 0.16 : mode === 'dark' ? 0.34 : 0.0;
    scene.environmentIntensity = mode === 'light' ? 1.25 : 1.15;
  }

  btnDark.addEventListener('click', () => setMode('dark'));
  btnLight.addEventListener('click', () => setMode('light'));
  btnBlueprint.addEventListener('click', () => setMode('blueprint'));

  btnSpin.addEventListener('click', () => {
    state.autoSpin = !state.autoSpin;
    btnSpin.classList.toggle('active', state.autoSpin);
  });

  btnInspectorToggle.addEventListener('click', () => {
    const collapsed = inspector.classList.toggle('collapsed');
    btnInspectorToggle.classList.toggle('active', !collapsed);
  });

  btnReset.addEventListener('click', () => {
    focusedLayer = -1;
    rig.setFocusLayer(-1);
    updateFocusUI();
    applyPreset('assembled', {
      explode: 0,
      cutaway: false,
      rpm: 950,
      camPos: [-6.5, 3.25, 7.8],
      camTarget: [0.35, 0.28, 0],
      autoSpin: true,
    });
  });

  document.querySelectorAll<HTMLElement>('.layer-item').forEach((item) => {
    const id = Number(item.dataset.part);
    item.querySelector('.layer-main')!.addEventListener('click', () => {
      focusedLayer = focusedLayer === id ? -1 : id;
      if (focusedLayer >= 0 && !layerVis[focusedLayer]) {
        layerVis[focusedLayer] = true;
        rig.setLayerVisibility(layerVis);
        syncLayerUI();
      }
      if ((focusedLayer === 3 || focusedLayer === 4) && !state.cutaway && state.targetExplode < 0.2) {
        state.cutaway = true;
        rig.setCutaway(true);
        updateReadouts();
      }
      rig.setFocusLayer(focusedLayer);
      updateFocusUI();
    });
    item.querySelector('.vis-btn')!.addEventListener('click', (e) => {
      e.stopPropagation();
      layerVis[id] = !layerVis[id];
      if (!layerVis[id] && focusedLayer === id) {
        focusedLayer = -1;
        rig.setFocusLayer(-1);
        updateFocusUI();
      }
      rig.setLayerVisibility(layerVis);
      syncLayerUI();
    });
  });

  btnClearFocus.addEventListener('click', () => {
    focusedLayer = -1;
    for (let i = 0; i < 8; i++) layerVis[i] = true;
    rig.setLayerVisibility(layerVis);
    rig.setFocusLayer(-1);
    syncLayerUI();
    updateFocusUI();
  });

  canvas.addEventListener('dblclick', () => btnReset.click());
  window.addEventListener('keydown', (e) => {
    if (e.target && ['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)) return;
    if (e.code === 'Space') {
      e.preventDefault();
      btnSpin.click();
    }
  });

  window.addEventListener('resize', () => {
    camera.fov = computeResponsiveFov(36);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // Expose tiny telemetry/inspection helper
  (window as unknown as Record<string, unknown>).__engineStudio = {
    isSoftwareGL,
    gpuRenderer,
    getStats() {
      return {
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
      };
    },
  };

  syncLayerUI();
  updateFocusUI();
  updateReadouts();

  const clock = new THREE.Clock();
  function animate() {
    const dt = Math.min(clock.getDelta(), isSoftwareGL ? 0.14 : 0.05);

    const kMorph = 1 - Math.exp(-dt * 8.0);
    state.explode += (state.targetExplode - state.explode) * kMorph;
    rig.updateExplode(state.explode);
    rig.updateKinematics(dt, state.rpm);

    if (state.camLerp) {
      const kCam = 1 - Math.exp(-dt * 7.5);
      camera.position.lerp(state.camGoalPos, kCam);
      controls.target.lerp(state.camGoalTarget, kCam);
      if (
        camera.position.distanceTo(state.camGoalPos) < 0.03 &&
        controls.target.distanceTo(state.camGoalTarget) < 0.03
      ) {
        camera.position.copy(state.camGoalPos);
        controls.target.copy(state.camGoalTarget);
        state.camLerp = false;
      }
    } else if (state.autoSpin) {
      const offset = camera.position.clone().sub(controls.target);
      offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), dt * 0.24);
      camera.position.copy(controls.target).add(offset);
    }

    controls.update();
    renderer.render(scene, camera);

    if (isSoftwareGL) {
      window.setTimeout(() => requestAnimationFrame(animate), 115);
    } else {
      requestAnimationFrame(animate);
    }
  }
  requestAnimationFrame(animate);
}

init().catch((err) => console.error('Engine Studio failed:', err));
