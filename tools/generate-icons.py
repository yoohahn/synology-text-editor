#!/usr/bin/env python3
"""Generate the TextEditor icons.

Requires Pillow (PIL). The generated PNG files are committed to the repository,
so building the package does not require Pillow. Run with:

    make icons    # installs Pillow into a local .venv first

Outputs:
    package/ui/images/icon_{16,24,32,48,64,72,256}.png
    assets/package/PACKAGE_ICON.PNG       (64x64)
    assets/package/PACKAGE_ICON_256.PNG   (256x256)
    assets/package/icon_512.png           (512x512)
"""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
UI_IMAGES = ROOT / "package" / "ui" / "images"
SPK_ASSETS = ROOT / "assets" / "package"

S = 1024  # master size


def lerp(a: int, b: int, t: float) -> int:
    return round(a + (b - a) * t)


def rounded_mask(size: int, radius: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return mask


def vertical_gradient(size: int, top: tuple[int, int, int], bottom: tuple[int, int, int]) -> Image.Image:
    grad = Image.new("RGBA", (size, size))
    px = grad.load()
    for y in range(size):
        t = y / (size - 1)
        color = (lerp(top[0], bottom[0], t), lerp(top[1], bottom[1], t), lerp(top[2], bottom[2], t), 255)
        for x in range(size):
            px[x, y] = color
    return grad


def build_master() -> Image.Image:
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))

    # Background: rounded square with a vertical blue gradient.
    bg = vertical_gradient(S, (46, 154, 255), (12, 62, 148))
    # Soft radial glow near the top-left.
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((-260, -360, 760, 620), fill=(120, 205, 255, 95))
    glow = glow.filter(ImageFilter.GaussianBlur(120))
    bg.alpha_composite(glow)
    bg.putalpha(rounded_mask(S, 224))
    img.alpha_composite(bg)

    # Subtle inner rim.
    rim = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    rd = ImageDraw.Draw(rim)
    rd.rounded_rectangle((16, 16, S - 17, S - 17), radius=210, outline=(255, 255, 255, 46), width=10)
    img.alpha_composite(rim)

    # Document shadow.
    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle((280, 190, 742, 852), radius=44, fill=(4, 24, 64, 120))
    shadow = shadow.filter(ImageFilter.GaussianBlur(34))
    img.alpha_composite(shadow)

    # Document sheet with folded top-right corner.
    sheet = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(sheet)
    left, top, right, bottom = 262, 160, 716, 830
    fold = 128
    sheet_pts = [
        (left + 40, top),
        (right - fold, top),
        (right, top + fold),
        (right, bottom - 40),
        (right - 40, bottom),
        (left + 40, bottom),
        (left, bottom - 40),
        (left, top + 40),
    ]
    d.polygon(sheet_pts, fill=(248, 251, 255, 255))
    # Round the main corners a little by overlaying a rounded rect for the body.
    body = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    bd = ImageDraw.Draw(body)
    bd.rounded_rectangle((left, top, right - fold + 24, bottom), radius=40, fill=(248, 251, 255, 255))
    body_mask = Image.new("L", (S, S), 0)
    bmd = ImageDraw.Draw(body_mask)
    bmd.rounded_rectangle((left, top, right - fold + 24, bottom), radius=40, fill=255)
    # Clip the body so it does not cover the folded corner cut-out.
    cut = Image.new("L", (S, S), 255)
    cd = ImageDraw.Draw(cut)
    cd.polygon([(right - fold + 8, top - 1), (right + 1, top + fold - 8), (right - fold + 8, top + fold - 8)], fill=0)
    combined = Image.new("L", (S, S), 0)
    combined.paste(body_mask, (0, 0), cut)
    sheet.paste(body, (0, 0), combined)
    img.alpha_composite(sheet)

    # Folded corner flap.
    flap = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    fd = ImageDraw.Draw(flap)
    fd.polygon(
        [(right - fold, top), (right, top + fold), (right - fold, top + fold)],
        fill=(187, 214, 244, 255),
    )
    fd.line([(right - fold, top), (right, top + fold)], fill=(150, 188, 232, 255), width=6)
    img.alpha_composite(flap)

    # Text lines on the sheet.
    lines = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ld = ImageDraw.Draw(lines)
    x0, x1 = left + 64, right - fold - 6
    y = top + 118
    rows = [
        (x1 - 12, (36, 110, 214, 255), 28),
        (x0 + 196, (133, 162, 204, 255), 22),
        (x1 - 70, (133, 162, 204, 255), 22),
        (x0 + 268, (133, 162, 204, 255), 22),
        (x1 - 130, (133, 162, 204, 255), 22),
        (x1 - 200, (165, 188, 222, 255), 22),
    ]
    for end_x, color, height in rows:
        ld.rounded_rectangle((x0, y, end_x, y + height), radius=height // 2, fill=color)
        y += 70
    img.alpha_composite(lines)

    # Pencil lying diagonally across the lower-right corner.
    pencil = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    pd = ImageDraw.Draw(pencil)
    # Draw a vertical pencil centered on the canvas, then rotate it.
    cx = S // 2
    pw = 92  # half width
    top_y, tip_start, body_end = 120, 690, 790
    # Body.
    pd.rounded_rectangle((cx - pw, top_y, cx + pw, body_end), radius=30, fill=(255, 190, 46, 255))
    pd.rectangle((cx - pw, top_y + 40, cx - pw + 36, body_end - 30), fill=(255, 216, 112, 255))
    pd.rectangle((cx + pw - 40, top_y + 40, cx + pw, body_end - 30), fill=(226, 142, 20, 255))
    # Eraser + ferrule at the top.
    pd.rounded_rectangle((cx - pw, top_y, cx + pw, top_y + 112), radius=28, fill=(255, 122, 132, 255))
    pd.rectangle((cx - pw, top_y + 112, cx + pw, top_y + 176), fill=(210, 220, 234, 255))
    pd.line([(cx - pw, top_y + 144), (cx + pw, top_y + 144)], fill=(168, 182, 201, 255), width=10)
    # Wooden cone and graphite tip.
    pd.polygon([(cx - pw, body_end), (cx + pw, body_end), (cx, tip_start + 232)], fill=(255, 224, 178, 255))
    pd.polygon([(cx - 30, tip_start + 156), (cx + 30, tip_start + 156), (cx, tip_start + 232)], fill=(38, 48, 66, 255))
    # Small sheen on the body.
    pd.line([(cx - 44, top_y + 220), (cx - 44, body_end - 70)], fill=(255, 236, 170, 235), width=18)

    pencil = pencil.rotate(-42, resample=Image.Resampling.BICUBIC, center=(S / 2, S / 2))
    # Move the pencil to the lower-right part of the document.
    shifted = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    shifted.alpha_composite(pencil, (int(S * 0.17), int(S * 0.2)))
    # Pencil shadow.
    ps = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ps.alpha_composite(shifted)
    alpha = ps.getchannel("A").filter(ImageFilter.GaussianBlur(18))
    shadow_layer = Image.new("RGBA", (S, S), (4, 24, 64, 0))
    shadow_layer.putalpha(alpha.point(lambda v: int(v * 0.32)))
    img.alpha_composite(shadow_layer, (10, 18))
    img.alpha_composite(shifted)

    return img


def main() -> None:
    master = build_master()
    UI_IMAGES.mkdir(parents=True, exist_ok=True)
    SPK_ASSETS.mkdir(parents=True, exist_ok=True)

    sizes = [16, 24, 32, 48, 64, 72, 256]
    for size in sizes:
        resized = master.resize((size, size), Image.Resampling.LANCZOS)
        resized.save(UI_IMAGES / f"icon_{size}.png", format="PNG", optimize=True)
        print(f"wrote {UI_IMAGES / f'icon_{size}.png'}")

    master.resize((64, 64), Image.Resampling.LANCZOS).save(SPK_ASSETS / "PACKAGE_ICON.PNG", format="PNG", optimize=True)
    master.resize((256, 256), Image.Resampling.LANCZOS).save(SPK_ASSETS / "PACKAGE_ICON_256.PNG", format="PNG", optimize=True)
    master.resize((512, 512), Image.Resampling.LANCZOS).save(SPK_ASSETS / "icon_512.png", format="PNG", optimize=True)
    print(f"wrote {SPK_ASSETS / 'PACKAGE_ICON.PNG'}")
    print(f"wrote {SPK_ASSETS / 'PACKAGE_ICON_256.PNG'}")


if __name__ == "__main__":
    main()
