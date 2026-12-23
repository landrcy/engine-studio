import * as THREE from 'three';

export interface EngineMaterials {
  castAlu: THREE.MeshStandardMaterial;
  machinedAlu: THREE.MeshStandardMaterial;
  crinkleRed: THREE.MeshStandardMaterial;
  billetSteel: THREE.MeshStandardMaterial;
  darkSteel: THREE.MeshStandardMaterial;
  honedIron: THREE.MeshStandardMaterial;
  exhaustMetal: THREE.MeshStandardMaterial;
  castIronDark: THREE.MeshStandardMaterial;
  copper: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  anodizedGold: THREE.MeshStandardMaterial;
  rubberBelt: THREE.MeshStandardMaterial;
  matteBlackPlastic: THREE.MeshStandardMaterial;
  cutawayRed: THREE.MeshStandardMaterial;
  valveCoverBadge: THREE.MeshStandardMaterial;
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
  const tex = loader.load(url);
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
  ctx.fillStyle = '#99181c';
  ctx.fillRect(0, 0, c.width, c.height);

  // Subtle recessed border
  ctx.strokeStyle = '#d9dee6';
  ctx.lineWidth = 6;
  ctx.strokeRect(18, 18, c.width - 36, c.height - 36);

  ctx.fillStyle = '#edf1f7';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 76px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('DOHC 16V TURBO', c.width / 2, c.height * 0.44);

  ctx.fillStyle = '#cfd6e0';
  ctx.font = '700 32px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText('2.0L INLINE-4 · FORGED INTERNAL SPEC', c.width / 2, c.height * 0.77);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createEngineMaterials(renderer: THREE.WebGLRenderer, maxAnisoOverride?: number): EngineMaterials {
  const loader = new THREE.TextureLoader();
  const maxAniso = maxAnisoOverride ?? renderer.capabilities.getMaxAnisotropy();

  const castDiff = loadTex(loader, './assets/textures/cast_alu_diff.jpg', true, 3, 3, maxAniso);
  const castNor = loadTex(loader, './assets/textures/cast_alu_nor.jpg', false, 3, 3, maxAniso);
  const castRough = loadTex(loader, './assets/textures/cast_alu_rough.jpg', false, 3, 3, maxAniso);

  const redDiff = loadTex(loader, './assets/textures/crinkle_red_diff.jpg', true, 4, 4, maxAniso);
  const redNor = loadTex(loader, './assets/textures/crinkle_red_nor.jpg', false, 4, 4, maxAniso);
  const redRough = loadTex(loader, './assets/textures/crinkle_red_rough.jpg', false, 4, 4, maxAniso);

  const exhDiff = loadTex(loader, './assets/textures/exhaust_diff.jpg', true, 2, 2, maxAniso);
  const exhNor = loadTex(loader, './assets/textures/exhaust_nor.jpg', false, 2, 2, maxAniso);
  const exhRough = loadTex(loader, './assets/textures/exhaust_rough.jpg', false, 2, 2, maxAniso);

  const bsDiff = loadTex(loader, './assets/textures/brushed_steel_diff.jpg', true, 2, 2, maxAniso);
  const bsNor = loadTex(loader, './assets/textures/brushed_steel_nor.jpg', false, 2, 2, maxAniso);
  const bsRough = loadTex(loader, './assets/textures/brushed_steel_rough.jpg', false, 2, 2, maxAniso);

  const castAlu = new THREE.MeshStandardMaterial({
    map: castDiff,
    normalMap: castNor,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: castRough,
    color: new THREE.Color(0xd5dae0),
    metalness: 0.86,
    roughness: 0.62,
  });

  const machinedAlu = new THREE.MeshStandardMaterial({
    map: bsDiff,
    normalMap: bsNor,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: bsRough,
    color: new THREE.Color(0xe6ebf2),
    metalness: 0.94,
    roughness: 0.22,
  });

  const crinkleRed = new THREE.MeshStandardMaterial({
    map: redDiff,
    normalMap: redNor,
    normalScale: new THREE.Vector2(1.55, 1.55),
    roughnessMap: redRough,
    color: new THREE.Color(0xd9262c),
    metalness: 0.14,
    roughness: 0.74,
  });

  const billetSteel = new THREE.MeshStandardMaterial({
    map: bsDiff,
    normalMap: bsNor,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: bsRough,
    color: new THREE.Color(0xc8d0da),
    metalness: 0.96,
    roughness: 0.22,
  });

  const darkSteel = new THREE.MeshStandardMaterial({
    map: bsDiff,
    normalMap: bsNor,
    normalScale: new THREE.Vector2(0.5, 0.5),
    color: new THREE.Color(0x4b515b),
    metalness: 0.90,
    roughness: 0.36,
  });

  const honedIron = new THREE.MeshStandardMaterial({
    map: bsDiff,
    normalMap: bsNor,
    normalScale: new THREE.Vector2(0.7, 0.7),
    color: new THREE.Color(0x88909c),
    metalness: 0.92,
    roughness: 0.26,
    side: THREE.DoubleSide,
  });

  const exhaustMetal = new THREE.MeshStandardMaterial({
    map: exhDiff,
    normalMap: exhNor,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: exhRough,
    color: new THREE.Color(0xebd8be),
    metalness: 0.92,
    roughness: 0.30,
  });

  const castIronDark = new THREE.MeshStandardMaterial({
    map: castDiff,
    normalMap: castNor,
    normalScale: new THREE.Vector2(1.35, 1.35),
    color: new THREE.Color(0x473f3a),
    metalness: 0.78,
    roughness: 0.68,
  });

  const copper = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xd27a42),
    metalness: 0.95,
    roughness: 0.26,
  });

  const brass = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xd4ad48),
    metalness: 0.94,
    roughness: 0.28,
  });

  const anodizedGold = new THREE.MeshStandardMaterial({
    map: bsDiff,
    color: new THREE.Color(0xc89a32),
    metalness: 0.88,
    roughness: 0.28,
  });

  const rubberBelt = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x1b1d22),
    metalness: 0.04,
    roughness: 0.88,
  });

  const matteBlackPlastic = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x21242b),
    metalness: 0.08,
    roughness: 0.56,
  });

  const cutawayRed = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xc22929),
    metalness: 0.15,
    roughness: 0.42,
  });

  const valveCoverBadge = new THREE.MeshStandardMaterial({
    map: makeBadgeTexture(),
    metalness: 0.35,
    roughness: 0.42,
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
    color: new THREE.Color(0x282d36),
    metalness: 0.3,
    roughness: 0.85,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });

  return {
    castAlu,
    machinedAlu,
    crinkleRed,
    billetSteel,
    darkSteel,
    honedIron,
    exhaustMetal,
    castIronDark,
    copper,
    brass,
    anodizedGold,
    rubberBelt,
    matteBlackPlastic,
    cutawayRed,
    valveCoverBadge,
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
