import * as THREE from 'three';

export interface EngineMaterials {
  castAlu: THREE.MeshStandardMaterial;
  castAluOpen: THREE.MeshStandardMaterial;
  machinedAlu: THREE.MeshStandardMaterial;
  machinedAluOpen: THREE.MeshStandardMaterial;
  crinkleRed: THREE.MeshStandardMaterial;
  billetSteel: THREE.MeshStandardMaterial;
  darkSteel: THREE.MeshStandardMaterial;
  honedIron: THREE.MeshStandardMaterial;
  exhaustMetal: THREE.MeshStandardMaterial;
  tigWeldGold: THREE.MeshStandardMaterial;
  castIronDark: THREE.MeshStandardMaterial;
  copper: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  anodizedGold: THREE.MeshStandardMaterial;
  anodizedBlue: THREE.MeshStandardMaterial;
  anodizedRed: THREE.MeshStandardMaterial;
  siliconeHose: THREE.MeshStandardMaterial;
  porcelainWhite: THREE.MeshStandardMaterial;
  rubberBelt: THREE.MeshStandardMaterial;
  matteBlackPlastic: THREE.MeshStandardMaterial;
  cutawayRed: THREE.MeshStandardMaterial;
  valveCoverBadge: THREE.MeshStandardMaterial;
  fuelGaugeFace: THREE.MeshStandardMaterial;
  blueprint: THREE.ShaderMaterial;
  setFocusLayer: (layerId: number, meshesByLayer: Map<number, THREE.Mesh[]>) => void;
}

function loadTex(
  loader: THREE.TextureLoader,
  url: string,
  srgb: boolean,
  repeatX: number,
  repeatY: number,
  maxAniso: number
): THREE.Texture {
  const tex = loader.load(
    url,
    (loaded) => {
      loaded.needsUpdate = true;
    },
    undefined,
    () => {
      // Automatic 1-shot cache-busting retry if a mobile Service Worker or network hiccup dropped the first fetch
      const sep = url.includes('?') ? '&' : '?';
      loader.load(
        `${url}${sep}t=${Date.now()}`,
        (retried) => {
          tex.image = retried.image;
          tex.needsUpdate = true;
        }
      );
    }
  );
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.min(8, maxAniso);
  return tex;
}

function makeBadgeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#a31b20';
  ctx.fillRect(0, 0, c.width, c.height);

  // Machined hairline brushed border
  ctx.strokeStyle = '#e8edf5';
  ctx.lineWidth = 8;
  ctx.strokeRect(16, 16, c.width - 32, c.height - 32);

  // Subtle horizontal CNC machining lines
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  for (let y = 26; y < c.height - 26; y += 6) {
    ctx.fillRect(24, y, c.width - 48, 2);
  }

  ctx.fillStyle = '#f5f8fc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 84px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('DOHC 16V TURBO', c.width / 2, c.height * 0.42);

  ctx.fillStyle = '#dce3ee';
  ctx.font = '700 32px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText('2.0L INLINE-4 · FORGED BILLET SPEC', c.width / 2, c.height * 0.77);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeFuelGaugeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f2f4f7';
  ctx.beginPath();
  ctx.arc(128, 128, 124, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#1b2029';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(128, 128, 114, 0, Math.PI * 2);
  ctx.stroke();

  // PSI scale ticks (0..100 PSI)
  for (let i = 0; i <= 20; i++) {
    const a = Math.PI * 0.75 + (i / 20) * Math.PI * 1.5;
    const major = i % 4 === 0;
    const r0 = major ? 80 : 92;
    const r1 = 106;
    ctx.strokeStyle = i >= 16 ? '#c62828' : '#181c22';
    ctx.lineWidth = major ? 4 : 2;
    ctx.beginPath();
    ctx.moveTo(128 + Math.cos(a) * r0, 128 + Math.sin(a) * r0);
    ctx.lineTo(128 + Math.cos(a) * r1, 128 + Math.sin(a) * r1);
    ctx.stroke();
  }

  ctx.fillStyle = '#181c22';
  ctx.font = '800 26px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.fillText('PSI', 128, 198);
  ctx.font = '700 18px ui-monospace, monospace';
  ctx.fillText('FUEL', 128, 86);

  // Red indicator needle pointing to ~58 PSI
  const na = Math.PI * 0.75 + 0.58 * Math.PI * 1.5;
  ctx.strokeStyle = '#d32f2f';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(128, 128);
  ctx.lineTo(128 + Math.cos(na) * 86, 128 + Math.sin(na) * 86);
  ctx.stroke();

  ctx.fillStyle = '#1b2029';
  ctx.beginPath();
  ctx.arc(128, 128, 11, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRibbedBeltTextures(): { diff: THREE.CanvasTexture; nor: THREE.CanvasTexture } {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#262a33';
  ctx.fillRect(0, 0, 256, 256);
  // Crisp high-contrast cross-ribbed timing/serpentine teeth texture
  for (let x = 0; x < 256; x += 16) {
    ctx.fillStyle = '#474f60';
    ctx.fillRect(x, 0, 7, 256);
    ctx.fillStyle = '#14171d';
    ctx.fillRect(x + 7, 0, 5, 256);
  }
  // Woven kevlar backing grain
  ctx.fillStyle = 'rgba(210,220,235,0.12)';
  for (let y = 0; y < 256; y += 16) {
    ctx.fillRect(0, y, 256, 3);
  }
  const diff = new THREE.CanvasTexture(c);
  diff.colorSpace = THREE.SRGBColorSpace;
  diff.wrapS = THREE.RepeatWrapping;
  diff.wrapT = THREE.RepeatWrapping;
  diff.repeat.set(18, 1);

  const nc = document.createElement('canvas');
  nc.width = 256;
  nc.height = 256;
  const nctx = nc.getContext('2d')!;
  nctx.fillStyle = 'rgb(128,128,255)';
  nctx.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 16) {
    nctx.fillStyle = 'rgb(220,128,210)';
    nctx.fillRect(x, 0, 3, 256);
    nctx.fillStyle = 'rgb(36,128,210)';
    nctx.fillRect(x + 6, 0, 3, 256);
  }
  const nor = new THREE.CanvasTexture(nc);
  nor.colorSpace = THREE.NoColorSpace;
  nor.wrapS = THREE.RepeatWrapping;
  nor.wrapT = THREE.RepeatWrapping;
  nor.repeat.set(18, 1);
  return { diff, nor };
}

export function createEngineMaterials(
  renderer: THREE.WebGLRenderer,
  maxAnisoOverride?: number
): EngineMaterials {
  const loader = new THREE.TextureLoader();
  loader.setCrossOrigin('anonymous');
  const maxAniso = maxAnisoOverride ?? renderer.capabilities.getMaxAnisotropy();

  const castDiff = loadTex(loader, './assets/textures/cast_alu_diff.jpg?v=3', true, 2, 2, maxAniso);
  const castNor = loadTex(loader, './assets/textures/cast_alu_nor.jpg?v=3', false, 2, 2, maxAniso);
  const castRough = loadTex(loader, './assets/textures/cast_alu_rough.jpg?v=3', false, 2, 2, maxAniso);

  const redDiff = loadTex(loader, './assets/textures/crinkle_red_diff.jpg?v=3', true, 2.5, 2.5, maxAniso);
  const redNor = loadTex(loader, './assets/textures/crinkle_red_nor.jpg?v=3', false, 2.5, 2.5, maxAniso);
  const redRough = loadTex(loader, './assets/textures/crinkle_red_rough.jpg?v=3', false, 2.5, 2.5, maxAniso);

  const exhDiff = loadTex(loader, './assets/textures/exhaust_diff.jpg?v=3', true, 2, 2, maxAniso);
  const exhNor = loadTex(loader, './assets/textures/exhaust_nor.jpg?v=3', false, 2, 2, maxAniso);
  const exhRough = loadTex(loader, './assets/textures/exhaust_rough.jpg?v=3', false, 2, 2, maxAniso);

  const bsDiff = loadTex(loader, './assets/textures/brushed_steel_diff.jpg?v=3', true, 2, 2, maxAniso);
  const bsNor = loadTex(loader, './assets/textures/brushed_steel_nor.jpg?v=3', false, 2, 2, maxAniso);
  const bsRough = loadTex(loader, './assets/textures/brushed_steel_rough.jpg?v=3', false, 2, 2, maxAniso);

  const honedDiff = loadTex(loader, './assets/textures/honed_crosshatch_diff.jpg?v=3', true, 3, 2, maxAniso);
  const honedNor = loadTex(loader, './assets/textures/honed_crosshatch_nor.jpg?v=3', false, 3, 2, maxAniso);
  const honedRough = loadTex(loader, './assets/textures/honed_crosshatch_rough.jpg?v=3', false, 3, 2, maxAniso);

  const cncDiff = loadTex(loader, './assets/textures/cnc_radial_diff.jpg?v=3', true, 1, 1, maxAniso);
  const cncNor = loadTex(loader, './assets/textures/cnc_radial_nor.jpg?v=3', false, 1, 1, maxAniso);
  const cncRough = loadTex(loader, './assets/textures/cnc_radial_rough.jpg?v=3', false, 1, 1, maxAniso);

  const ironDiff = loadTex(loader, './assets/textures/cast_iron_diff.jpg?v=3', true, 2, 2, maxAniso);
  const ironNor = loadTex(loader, './assets/textures/cast_iron_nor.jpg?v=3', false, 2, 2, maxAniso);
  const ironRough = loadTex(loader, './assets/textures/cast_iron_rough.jpg?v=3', false, 2, 2, maxAniso);

  const silDiff = loadTex(loader, './assets/textures/silicone_ply_diff.jpg?v=3', true, 2, 2, maxAniso);
  const silNor = loadTex(loader, './assets/textures/silicone_ply_nor.jpg?v=3', false, 2, 2, maxAniso);

  const copDiff = loadTex(loader, './assets/textures/copper_coil_diff.jpg?v=3', true, 2, 2, maxAniso);
  const copNor = loadTex(loader, './assets/textures/copper_coil_nor.jpg?v=3', false, 2, 2, maxAniso);

  const plaDiff = loadTex(loader, './assets/textures/plastic_stipple_diff.jpg?v=3', true, 3, 3, maxAniso);
  const plaNor = loadTex(loader, './assets/textures/plastic_stipple_nor.jpg?v=3', false, 3, 3, maxAniso);

  const beltMaps = makeRibbedBeltTextures();

  // Balanced metalness (<= 0.84) guarantees zero pitch-black shadows on mobile GPUs.
  // Closed solid castings use FrontSide for fast 2x less fragment overdraw; genuinely open hollow
  // sleeves/bores use honedIron and machinedAluOpen with DoubleSide so no angle ever sees through!
  const castAlu = new THREE.MeshStandardMaterial({
    map: castDiff,
    normalMap: castNor,
    normalScale: new THREE.Vector2(1.75, 1.75),
    roughnessMap: castRough,
    color: new THREE.Color(0xe6ebf2),
    metalness: 0.68,
    roughness: 0.60,
  });

  const castAluOpen = castAlu.clone();
  castAluOpen.side = THREE.DoubleSide;

  const machinedAlu = new THREE.MeshStandardMaterial({
    map: cncDiff,
    normalMap: cncNor,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: cncRough,
    color: new THREE.Color(0xf2f6fc),
    metalness: 0.82,
    roughness: 0.28,
  });

  const machinedAluOpen = machinedAlu.clone();
  machinedAluOpen.side = THREE.DoubleSide;

  // Color = white so the high-contrast crimson wrinkle-paint pebble map isn't flattened by double red tinting!
  const crinkleRed = new THREE.MeshStandardMaterial({
    map: redDiff,
    normalMap: redNor,
    normalScale: new THREE.Vector2(2.35, 2.35),
    roughnessMap: redRough,
    color: new THREE.Color(0xffffff),
    metalness: 0.14,
    roughness: 0.74,
  });

  const billetSteel = new THREE.MeshStandardMaterial({
    map: bsDiff,
    normalMap: bsNor,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: bsRough,
    color: new THREE.Color(0xdce4ee),
    metalness: 0.84,
    roughness: 0.28,
  });

  const darkSteel = new THREE.MeshStandardMaterial({
    map: cncDiff,
    normalMap: cncNor,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: cncRough,
    color: new THREE.Color(0x747e8c),
    metalness: 0.76,
    roughness: 0.40,
  });

  // Authentic 45-degree plateau-honed steel cylinder sleeves!
  const honedIron = new THREE.MeshStandardMaterial({
    map: honedDiff,
    normalMap: honedNor,
    normalScale: new THREE.Vector2(1.45, 1.45),
    roughnessMap: honedRough,
    color: new THREE.Color(0xc2ccd8),
    metalness: 0.80,
    roughness: 0.34,
    side: THREE.DoubleSide,
  });

  const exhaustMetal = new THREE.MeshStandardMaterial({
    map: exhDiff,
    normalMap: exhNor,
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughnessMap: exhRough,
    color: new THREE.Color(0xffffff),
    metalness: 0.82,
    roughness: 0.32,
  });

  const tigWeldGold = new THREE.MeshStandardMaterial({
    map: exhDiff,
    normalMap: exhNor,
    normalScale: new THREE.Vector2(1.6, 1.6),
    color: new THREE.Color(0xe5ba78),
    metalness: 0.80,
    roughness: 0.36,
  });

  const castIronDark = new THREE.MeshStandardMaterial({
    map: ironDiff,
    normalMap: ironNor,
    normalScale: new THREE.Vector2(2.1, 2.1),
    roughnessMap: ironRough,
    color: new THREE.Color(0xd8cfc8),
    metalness: 0.56,
    roughness: 0.72,
    side: THREE.DoubleSide,
  });

  const copper = new THREE.MeshStandardMaterial({
    map: copDiff,
    normalMap: copNor,
    normalScale: new THREE.Vector2(1.6, 1.6),
    color: new THREE.Color(0xffffff),
    metalness: 0.82,
    roughness: 0.28,
  });

  const brass = new THREE.MeshStandardMaterial({
    map: cncDiff,
    normalMap: cncNor,
    normalScale: new THREE.Vector2(0.85, 0.85),
    color: new THREE.Color(0xe6bf58),
    metalness: 0.82,
    roughness: 0.28,
  });

  const anodizedGold = new THREE.MeshStandardMaterial({
    map: cncDiff,
    normalMap: cncNor,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: cncRough,
    color: new THREE.Color(0xe4b03c),
    metalness: 0.78,
    roughness: 0.28,
  });

  const anodizedBlue = new THREE.MeshStandardMaterial({
    map: cncDiff,
    normalMap: cncNor,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: cncRough,
    color: new THREE.Color(0x2d7ce2),
    metalness: 0.74,
    roughness: 0.28,
  });

  const anodizedRed = new THREE.MeshStandardMaterial({
    map: cncDiff,
    normalMap: cncNor,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: cncRough,
    color: new THREE.Color(0xde2c38),
    metalness: 0.74,
    roughness: 0.28,
  });

  const siliconeHose = new THREE.MeshStandardMaterial({
    map: silDiff,
    normalMap: silNor,
    normalScale: new THREE.Vector2(1.35, 1.35),
    color: new THREE.Color(0xffffff),
    metalness: 0.08,
    roughness: 0.38,
  });

  const porcelainWhite = new THREE.MeshStandardMaterial({
    map: bsDiff,
    color: new THREE.Color(0xf4f6fa),
    metalness: 0.04,
    roughness: 0.22,
  });

  const rubberBelt = new THREE.MeshStandardMaterial({
    map: beltMaps.diff,
    normalMap: beltMaps.nor,
    normalScale: new THREE.Vector2(1.6, 1.6),
    color: new THREE.Color(0xd2d8e2),
    metalness: 0.08,
    roughness: 0.78,
  });

  const matteBlackPlastic = new THREE.MeshStandardMaterial({
    map: plaDiff,
    normalMap: plaNor,
    normalScale: new THREE.Vector2(1.3, 1.3),
    color: new THREE.Color(0xbec6d4),
    metalness: 0.14,
    roughness: 0.54,
  });

  const cutawayRed = new THREE.MeshStandardMaterial({
    map: castDiff,
    normalMap: castNor,
    normalScale: new THREE.Vector2(0.85, 0.85),
    color: new THREE.Color(0xdc3232),
    metalness: 0.18,
    roughness: 0.42,
  });

  const valveCoverBadge = new THREE.MeshStandardMaterial({
    map: makeBadgeTexture(),
    metalness: 0.32,
    roughness: 0.38,
  });

  const fuelGaugeFace = new THREE.MeshStandardMaterial({
    map: makeFuelGaugeTexture(),
    metalness: 0.08,
    roughness: 0.24,
  });

  const blueprint = new THREE.ShaderMaterial({
    uniforms: {
      uColorBase: { value: new THREE.Color(0x093566) },
      uColorEdge: { value: new THREE.Color(0x9ce3ff) },
    },
    vertexShader: `
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uColorBase;
      uniform vec3 uColorEdge;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vWorldPos;
      void main() {
        vec3 N = normalize(gl_FrontFacing ? vNormalW : -vNormalW);
        vec3 V = normalize(vViewDir);
        float ndv = max(dot(N, V), 0.0);
        float rim = pow(max(1.0 - ndv, 0.0001), 2.0);
        float grid = smoothstep(0.95, 0.99, abs(sin(vWorldPos.y * 22.0))) * 0.14;
        vec3 col = mix(uColorBase, uColorEdge, clamp(0.16 + rim * 0.85 + grid, 0.0, 1.0));
        gl_FragColor = vec4(col, 0.92);
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
  });

  const dimMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x3a4252),
    metalness: 0.25,
    roughness: 0.80,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  return {
    castAlu,
    castAluOpen,
    machinedAlu,
    machinedAluOpen,
    crinkleRed,
    billetSteel,
    darkSteel,
    honedIron,
    exhaustMetal,
    tigWeldGold,
    castIronDark,
    copper,
    brass,
    anodizedGold,
    anodizedBlue,
    anodizedRed,
    siliconeHose,
    porcelainWhite,
    rubberBelt,
    matteBlackPlastic,
    cutawayRed,
    valveCoverBadge,
    fuelGaugeFace,
    blueprint,
    setFocusLayer(layerId: number, meshesByLayer: Map<number, THREE.Mesh[]>) {
      meshesByLayer.forEach((meshes, id) => {
        for (const m of meshes) {
          if (!m.userData.baseMat) m.userData.baseMat = m.material;
          if (layerId < 0 || id === layerId) {
            m.material = m.userData.baseMat;
          } else {
            m.material = dimMat;
          }
        }
      });
    },
  };
}
