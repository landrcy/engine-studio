#!/usr/bin/env python3
"""
Build high-contrast seamless photographic & precision-machined PBR texture packs
(albedo, tangent-space OpenGL normal, roughness) for the 2.0L DOHC 16V Turbo Inline-4 Engine Studio:
  - cast_alu: high-contrast sand-cast aluminum with micro-pitting & subtle oil patina
  - crinkle_red: crisp crimson powder-coated wrinkle-finish pebble grain
  - exhaust: heat-cycled straw/bronze/violet-blue stainless steel patina
  - brushed_steel: directional machined billet steel streaks
  - honed_crosshatch: authentic 45-deg plateau-honed cylinder liner crosshatching
  - cnc_radial: concentric CNC lathe-turned billet metal rings (pulleys, cam gears, flywheel, pistons)
  - cast_iron: coarse dark heat-scaled cast iron for hot turbo turbine housing
  - silicone_ply: 4-ply woven fabric-imprint blue turbo silicone coupler
  - copper_coil: tightly wound enameled copper stator coil windings
  - plastic_stipple: stippled glass-filled automotive nylon for coil packs, sensors & filter
Also copies Poly Haven CC0 studio HDRI (photo_studio_01_1k.hdr).
"""
import math
import os
import random
import shutil
from PIL import Image, ImageEnhance, ImageFilter

ART_DIR = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/0660c3f6-ec87-40e8-84ff-77c829070fad"
HDRI_SRC = "/home/antigravity/landrcy/banana-studio/public/assets/photo_studio_01_1k.hdr"
OUT_DIR = "/home/antigravity/landrcy/engine-studio/public/assets"
TEX_DIR = os.path.join(OUT_DIR, "textures")
os.makedirs(TEX_DIR, exist_ok=True)


def make_seamless(img: Image.Image, margin_frac: float = 0.14) -> Image.Image:
    w, h = img.size
    px = img.load()
    mx = max(8, int(w * margin_frac))
    my = max(8, int(h * margin_frac))

    tmp = Image.new("RGB", (w, h))
    tpx = tmp.load()
    for y in range(h):
        for x in range(w):
            sx = (x + w // 2) % w
            d = min(x, w - 1 - x)
            if d < mx:
                t = 0.5 - 0.5 * math.cos(math.pi * (d / mx))
                c1, c2 = px[x, y], px[sx, y]
                tpx[x, y] = (
                    int(c2[0] * (1 - t) + c1[0] * t),
                    int(c2[1] * (1 - t) + c1[1] * t),
                    int(c2[2] * (1 - t) + c1[2] * t),
                )
            else:
                tpx[x, y] = px[x, y]

    out = Image.new("RGB", (w, h))
    opx = out.load()
    for y in range(h):
        sy = (y + h // 2) % h
        d = min(y, h - 1 - y)
        if d < my:
            t = 0.5 - 0.5 * math.cos(math.pi * (d / my))
            for x in range(w):
                c1, c2 = tpx[x, y], tpx[x, sy]
                opx[x, y] = (
                    int(c2[0] * (1 - t) + c1[0] * t),
                    int(c2[1] * (1 - t) + c1[1] * t),
                    int(c2[2] * (1 - t) + c1[2] * t),
                )
        else:
            for x in range(w):
                opx[x, y] = tpx[x, y]
    return out


def derive_normal_and_roughness(
    img: Image.Image,
    normal_strength: float,
    rough_min: float,
    rough_max: float,
    invert_rough: bool = False,
):
    w, h = img.size
    gray = img.convert("L")
    smooth = gray.filter(ImageFilter.GaussianBlur(radius=0.55))
    gpx = smooth.load()
    rpx_raw = gray.load()

    nor = Image.new("RGB", (w, h))
    npx = nor.load()
    rgh = Image.new("L", (w, h))
    rpx = rgh.load()

    rows = [[gpx[x, y] / 255.0 for x in range(w)] for y in range(h)]
    raw_rows = [[rpx_raw[x, y] / 255.0 for x in range(w)] for y in range(h)]

    for y in range(h):
        ym, yp = (y - 1) % h, (y + 1) % h
        rm, r0, rp = rows[ym], rows[y], rows[yp]
        rr0 = raw_rows[y]
        for x in range(w):
            xm, xp = (x - 1) % w, (x + 1) % w
            dx = (rm[xp] + 2.0 * r0[xp] + rp[xp]) - (rm[xm] + 2.0 * r0[xm] + rp[xm])
            dy = (rp[xm] + 2.0 * rp[x] + rp[xp]) - (rm[xm] + 2.0 * rm[x] + rm[xp])
            nx = -dx * normal_strength
            ny = dy * normal_strength
            nz = 1.0
            inv = 1.0 / math.sqrt(nx * nx + ny * ny + nz * nz)
            npx[x, y] = (
                max(0, min(255, int((nx * inv * 0.5 + 0.5) * 255.0))),
                max(0, min(255, int((ny * inv * 0.5 + 0.5) * 255.0))),
                max(0, min(255, int((nz * inv * 0.5 + 0.5) * 255.0))),
            )
            lum = (1.0 - rr0[x]) if invert_rough else rr0[x]
            val = rough_min + (rough_max - rough_min) * max(0.0, min(1.0, lum))
            rpx[x, y] = max(0, min(255, int(val * 255.0)))
    return nor, rgh


def build_brushed_steel(size=512):
    """High-contrast directional CNC-machined brushed steel streaks."""
    rng = random.Random(42)
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        row_base = 188 + int(rng.gauss(0, 24))
        row_streak = rng.uniform(0.0, math.tau)
        band = int(math.sin(y * 0.19) * 10)
        for x in range(size):
            v = row_base + band + int(math.sin(x * 0.05 + row_streak) * 10 + rng.gauss(0, 5))
            v = max(108, min(246, v))
            px[x, y] = (v, min(255, v + 2), min(255, v + 5))
    img = img.filter(ImageFilter.GaussianBlur(radius=0.3))
    nor, rgh = derive_normal_and_roughness(img, normal_strength=2.2, rough_min=0.14, rough_max=0.38, invert_rough=True)
    return img, nor, rgh


def build_honed_crosshatch(size=512):
    """Authentic 45-degree plateau-honed steel cylinder bore crosshatching."""
    rng = random.Random(101)
    img = Image.new("RGB", (size, size))
    px = img.load()
    # Precompute 1D groove profiles along u = (x + y) and v = (x - y)
    prof_a = [int(rng.gauss(0, 18) + math.sin(i * 0.72) * 14) for i in range(size)]
    prof_b = [int(rng.gauss(0, 18) + math.sin(i * 0.78 + 1.1) * 14) for i in range(size)]
    for y in range(size):
        for x in range(size):
            a = prof_a[(x + y) % size]
            b = prof_b[(x - y) % size]
            v = 166 + (a + b) // 2 + int(rng.gauss(0, 5))
            v = max(84, min(232, v))
            px[x, y] = (v, min(255, v + 3), min(255, v + 8))
    nor, rgh = derive_normal_and_roughness(img, normal_strength=2.6, rough_min=0.18, rough_max=0.44, invert_rough=True)
    return img, nor, rgh


def build_cnc_radial(size=512):
    """Concentric lathe-turned CNC billet machining grooves (for pulleys, gears, flywheel, pistons)."""
    rng = random.Random(77)
    half = size / 2.0
    max_r = int(half * 1.45) + 4
    ring_val = [194 + int(math.sin(r * 1.65) * 18 + rng.gauss(0, 12)) for r in range(max_r)]
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        dy = y - half
        for x in range(size):
            dx = x - half
            r = math.hypot(dx, dy)
            ang = math.atan2(dy, dx)
            ri = min(max_r - 1, int(r))
            aniso = int(math.cos(ang * 2.0 - 0.6) * 18)
            v = ring_val[ri] + aniso + int(rng.gauss(0, 3))
            v = max(112, min(248, v))
            px[x, y] = (v, v, min(255, v + 3))
    nor, rgh = derive_normal_and_roughness(img, normal_strength=2.4, rough_min=0.14, rough_max=0.36, invert_rough=True)
    return img, nor, rgh


def build_cast_iron(cast_src: Image.Image):
    """Coarse dark heat-scaled cast iron for turbo exhaust turbine housing."""
    base = cast_src.resize((512, 512), Image.Resampling.LANCZOS)
    base = ImageEnhance.Contrast(base).enhance(1.65)
    px = base.load()
    out = Image.new("RGB", (512, 512))
    opx = out.load()
    rng = random.Random(55)
    for y in range(512):
        for x in range(512):
            r, g, b = px[x, y]
            lum = (r + g + b) / 3.0
            warm = (math.sin(x * 0.037) * math.cos(y * 0.041) + 1.0) * 0.5
            rr = int(lum * 0.62 + warm * 24 + rng.gauss(0, 4))
            gg = int(lum * 0.53 + warm * 14 + rng.gauss(0, 4))
            bb = int(lum * 0.47 + warm * 6 + rng.gauss(0, 4))
            opx[x, y] = (max(36, min(168, rr)), max(32, min(152, gg)), max(30, min(142, bb)))
    nor, rgh = derive_normal_and_roughness(out, normal_strength=3.8, rough_min=0.52, rough_max=0.86, invert_rough=True)
    return out, nor, rgh


def build_silicone_ply(size=512):
    """4-ply reinforced woven fabric-imprint racing blue silicone hose texture."""
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        for x in range(size):
            w1 = math.sin((x + y) * 0.42)
            w2 = math.sin((x - y) * 0.42)
            weave = (w1 * w2) * 16 + math.sin(y * 0.16) * 5
            r = max(14, min(90, int(30 + weave * 0.7)))
            g = max(55, min(155, int(96 + weave * 1.1)))
            b = max(135, min(240, int(196 + weave * 1.3)))
            px[x, y] = (r, g, b)
    nor, _ = derive_normal_and_roughness(img, normal_strength=2.2, rough_min=0.28, rough_max=0.45, invert_rough=True)
    return img, nor


def build_copper_coil(size=512):
    """Tightly wound enameled copper alternator stator coil windings."""
    rng = random.Random(33)
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        wire_phase = (y % 12) / 12.0
        wire_cyl = math.sin(wire_phase * math.pi)
        jitter = rng.uniform(-0.06, 0.06)
        for x in range(size):
            shine = max(0.22, min(1.0, wire_cyl + jitter + math.sin(x * 0.05) * 0.08))
            r = int(80 + 165 * shine)
            g = int(34 + 102 * shine)
            b = int(14 + 52 * shine)
            px[x, y] = (min(255, r), min(255, g), min(255, b))
    nor, _ = derive_normal_and_roughness(img, normal_strength=3.0, rough_min=0.18, rough_max=0.42, invert_rough=True)
    return img, nor


def build_plastic_stipple(size=512):
    """Stippled glass-filled nylon automotive texture for coil packs, sensors, oil filter."""
    rng = random.Random(88)
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        for x in range(size):
            v = 68 + int(rng.gauss(0, 14) + math.sin(x * 0.31) * math.cos(y * 0.29) * 8)
            v = max(38, min(115, v))
            px[x, y] = (v, v + 3, v + 8)
    img = img.filter(ImageFilter.GaussianBlur(radius=0.45))
    nor, _ = derive_normal_and_roughness(img, normal_strength=2.4, rough_min=0.42, rough_max=0.72, invert_rough=True)
    return img, nor


def main():
    shutil.copy2(HDRI_SRC, os.path.join(OUT_DIR, "photo_studio_01_1k.hdr"))

    # 1. Sand-Cast Aluminum — boosted crisp pitting + subtle mechanical oil patina
    cast_raw = Image.open(os.path.join(ART_DIR, "cast_aluminum_macro_1798000359805.jpg")).convert("RGB").resize((1024, 1024), Image.Resampling.LANCZOS)
    cast_s = make_seamless(cast_raw, 0.14)
    cast_s = ImageEnhance.Contrast(cast_s).enhance(1.52)
    cast_s = ImageEnhance.Sharpness(cast_s).enhance(1.45)
    # Add subtle large-scale aluminum casting mottling so big flat faces never read uniform
    cpx = cast_s.load()
    for y in range(1024):
        for x in range(1024):
            r, g, b = cpx[x, y]
            mottle = 1.0 + 0.08 * math.sin(x * math.tau / 512.0 + math.cos(y * math.tau / 512.0))
            cpx[x, y] = (
                max(55, min(245, int(r * mottle))),
                max(56, min(246, int(g * mottle))),
                max(58, min(248, int(b * mottle))),
            )
    cnor, crgh = derive_normal_and_roughness(cast_s, 3.6, 0.34, 0.68, True)
    cast_s.save(os.path.join(TEX_DIR, "cast_alu_diff.jpg"), quality=92)
    cnor.save(os.path.join(TEX_DIR, "cast_alu_nor.jpg"), quality=90)
    crgh.save(os.path.join(TEX_DIR, "cast_alu_rough.jpg"), quality=88)

    # 2. Crinkle-Red Powder-Coat Valve Cover — rich unmistakable pebble texture & dark valleys
    red_raw = Image.open(os.path.join(ART_DIR, "crinkle_red_macro_1798000354746.jpg")).convert("RGB").resize((1024, 1024), Image.Resampling.LANCZOS)
    red_s = make_seamless(red_raw, 0.14)
    red_s = ImageEnhance.Brightness(red_s).enhance(1.18)
    red_s = ImageEnhance.Contrast(red_s).enhance(1.58)
    red_s = ImageEnhance.Sharpness(red_s).enhance(1.55)
    rnor, rrgh = derive_normal_and_roughness(red_s, 4.4, 0.48, 0.88, True)
    red_s.save(os.path.join(TEX_DIR, "crinkle_red_diff.jpg"), quality=92)
    rnor.save(os.path.join(TEX_DIR, "crinkle_red_nor.jpg"), quality=90)
    rrgh.save(os.path.join(TEX_DIR, "crinkle_red_rough.jpg"), quality=88)

    # 3. Heat-Tinted Stainless Exhaust Headers — rich gold/bronze/violet-blue thermal gradient
    exh_raw = Image.open(os.path.join(ART_DIR, "heat_exhaust_macro_1798000357600.jpg")).convert("RGB").resize((1024, 1024), Image.Resampling.LANCZOS)
    exh_s = make_seamless(exh_raw, 0.14)
    exh_s = ImageEnhance.Contrast(exh_s).enhance(1.42)
    exh_s = ImageEnhance.Color(exh_s).enhance(1.22)
    exh_s = ImageEnhance.Sharpness(exh_s).enhance(1.35)
    enor, ergh = derive_normal_and_roughness(exh_s, 2.8, 0.18, 0.48, True)
    exh_s.save(os.path.join(TEX_DIR, "exhaust_diff.jpg"), quality=92)
    enor.save(os.path.join(TEX_DIR, "exhaust_nor.jpg"), quality=90)
    ergh.save(os.path.join(TEX_DIR, "exhaust_rough.jpg"), quality=88)

    # 4. Brushed Steel, Honed Crosshatch, CNC Radial, Cast Iron, Silicone, Copper Coil, Stippled Plastic
    for name, fn in [
        ("brushed_steel", lambda: build_brushed_steel(512)),
        ("honed_crosshatch", lambda: build_honed_crosshatch(512)),
        ("cnc_radial", lambda: build_cnc_radial(512)),
        ("cast_iron", lambda: build_cast_iron(cast_s)),
    ]:
        d, n, r = fn()
        d.save(os.path.join(TEX_DIR, f"{name}_diff.jpg"), quality=92)
        n.save(os.path.join(TEX_DIR, f"{name}_nor.jpg"), quality=90)
        r.save(os.path.join(TEX_DIR, f"{name}_rough.jpg"), quality=88)

    for name, fn in [
        ("silicone_ply", lambda: build_silicone_ply(512)),
        ("copper_coil", lambda: build_copper_coil(512)),
        ("plastic_stipple", lambda: build_plastic_stipple(512)),
    ]:
        d, n = fn()
        d.save(os.path.join(TEX_DIR, f"{name}_diff.jpg"), quality=92)
        n.save(os.path.join(TEX_DIR, f"{name}_nor.jpg"), quality=90)

    print("Built all 10 high-contrast Engine Studio PBR texture packs in", TEX_DIR)


if __name__ == "__main__":
    main()
