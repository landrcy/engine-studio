#!/usr/bin/env python3
"""
Build 1024x1024 seamless photographic PBR texture packs (albedo, tangent-space OpenGL normal, roughness)
for the 2.0L DOHC 16V Turbo Inline-4 Engine Studio:
  - cast_alu: sand-cast aluminum block, cylinder head, intake plenum, oil pan
  - crinkle_red: wrinkle-finish crimson powder-coated DOHC valve cover
  - exhaust: heat-cycled bronze/violet stainless steel exhaust header patina
  - brushed_steel: directional machined billet steel / honed cylinder bore texture
Also copies Poly Haven CC0 studio HDRI (photo_studio_01_1k.hdr).
"""
import math
import os
import random
import shutil
from PIL import Image, ImageFilter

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
    smooth = gray.filter(ImageFilter.GaussianBlur(radius=0.6))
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
    """High-precision CNC-turned / brushed steel streaks for billet crankshaft, pistons, and pulleys."""
    rng = random.Random(42)
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        row_base = 198 + int(rng.gauss(0, 13))
        row_streak = rng.uniform(0.0, math.tau)
        for x in range(size):
            v = row_base + int(math.sin(x * 0.04 + row_streak) * 6 + rng.gauss(0, 3))
            v = max(135, min(242, v))
            px[x, y] = (v, v, min(255, v + 3))
    img = img.filter(ImageFilter.GaussianBlur(radius=0.35))
    nor, rgh = derive_normal_and_roughness(img, normal_strength=1.2, rough_min=0.14, rough_max=0.34, invert_rough=True)
    return img, nor, rgh


def main():
    shutil.copy2(HDRI_SRC, os.path.join(OUT_DIR, "photo_studio_01_1k.hdr"))

    packs = [
        ("cast_alu", "cast_aluminum_macro_1798000359805.jpg", 2.2, 0.36, 0.62, True),
        ("crinkle_red", "crinkle_red_macro_1798000354746.jpg", 3.4, 0.55, 0.85, True),
        ("exhaust", "heat_exhaust_macro_1798000357600.jpg", 1.8, 0.20, 0.48, True),
    ]
    for prefix, fname, nstr, rmin, rmax, inv in packs:
        src = Image.open(os.path.join(ART_DIR, fname)).convert("RGB").resize((1024, 1024), Image.Resampling.LANCZOS)
        seamless = make_seamless(src, 0.14)
        nor, rgh = derive_normal_and_roughness(seamless, nstr, rmin, rmax, inv)
        seamless.save(os.path.join(TEX_DIR, f"{prefix}_diff.jpg"), quality=90)
        nor.save(os.path.join(TEX_DIR, f"{prefix}_nor.jpg"), quality=90)
        rgh.save(os.path.join(TEX_DIR, f"{prefix}_rough.jpg"), quality=88)
        print(f"Built {prefix} PBR pack (1024x1024).")

    bs_diff, bs_nor, bs_rgh = build_brushed_steel(512)
    bs_diff.save(os.path.join(TEX_DIR, "brushed_steel_diff.jpg"), quality=92)
    bs_nor.save(os.path.join(TEX_DIR, "brushed_steel_nor.jpg"), quality=90)
    bs_rgh.save(os.path.join(TEX_DIR, "brushed_steel_rough.jpg"), quality=88)
    print("Built brushed_steel PBR pack (512x512).")


if __name__ == "__main__":
    main()
