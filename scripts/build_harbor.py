"""Bake an original coastal relief and emissive windows. Run with Pillow and numpy."""
from pathlib import Path
import random

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W, H = 4096, 256
rng = random.Random(918)
rand = rng.randint
noise = np.random.default_rng(351)
surface = Image.new("LA", (W, H))
lights = Image.new("RGB", (W, H))
d = ImageDraw.Draw(surface)
e = ImageDraw.Draw(lights)


def field(scale):
    grid = noise.normal(size=(H // scale + 1, W // scale + 1)).astype("f")
    return np.asarray(Image.fromarray(grid).resize((W, H), Image.Resampling.BICUBIC))


# Layered ridgelines, with a saddle behind the launch point.
y, x = np.mgrid[:H, :W]
relief = sum(field(s) * s ** .65 for s in (2, 4, 8, 16, 32, 64))
for layer in range(3):
    height = 116 - layer * 35 + 35 * np.sin(x / 151 + layer) + 18 * np.sin(x / 76)
    height -= 66 * np.exp(-((x - 2048) / 186) ** 2)
    ridge = height + relief * .68 + field(2) * 2
    shading = 58 + layer * 14 + np.gradient(relief, axis=1) * 5 + field(5) * 9
    mask = Image.fromarray(np.uint8((H - y < ridge) * 255))
    surface.paste(Image.fromarray(np.uint8(shading.clip(20, 145))), mask=mask)
    relief = np.roll(relief, 431, axis=1)


def lamp(x, y, size=2):
    color = rng.choice([(255, 188, 109), (230, 154, 83), (255, 224, 175), (163, 186, 210)])
    e.rectangle((x, y, x + size, y + 1), color)


def house(x, base, w, floors):
    top = base - floors * 8
    wall = rand(89, 169)
    d.rectangle((x, top, x + w, base), (wall, 255))
    e.rectangle((x, top, x + w, base), 'black')
    d.rectangle((x, top, x + w // 4, base), (wall // 2, 255))
    for j in range(floors):
        for i in range(3, w - 2, 6):
            a, b = x + i, top + j * 8 + 3
            d.rectangle((a, b, a + 2, b + 2), (36, 255))
            if rng.random() < .077:
                lamp(a, b, rand(1, 2))
    roof = [(x - 2, top), (x + 5, top - 6), (x + w - 4, top - 6), (x + w + 2, top)]
    d.polygon(roof, (rand(130, 202), 255))
    d.line(roof, (58, 255))
    e.polygon(roof, 'black')


for row in range(3):
    for a in range(0, W, 27):
        if rng.random() < .36 or abs(a - W / 2) < 62:
            continue
        house(a + rand(-9, 9), H - 5 - (2 - row) * rand(3, 13), rand(16, 39), rand(1, 4))

# Breakwater, navigation beacons and shoreline lamps.
d.rectangle((0, H - 6, W, H), (57, 255))
d.line((0, H - 6, W, H - 6), (153, 255))
for a in range(8, W, 61):
    a += rand(-20, 20)
    if rng.random() < .69:
        d.line((a, H - 6, a, H - 17), (86, 255))
        lamp(a, H - 17)
for a in (447, 1572, 2344, 3685):
    d.polygon([(a-8, H-6), (a-4, H-64), (a+4, H-64), (a+8, H-6)], (195, 255))
    d.rectangle((a-9, H-65, a+9, H-62), (64, 255))
    d.rectangle((a-5, H-75, a+5, H-66), (136, 255))
    d.polygon([(a-8, H-75), (a, H-81), (a+8, H-75)], (83, 255))
    e.rectangle((a-3, H-72, a+3, H-69), (255, 213, 151))

atlas = Image.new('RGBA', (W, H * 2))
atlas.paste(surface.convert('RGBA'), (0, 0))
glow = np.asarray(lights.filter(ImageFilter.GaussianBlur(4))) * 1.8
atlas.paste(Image.fromarray(np.uint8((np.asarray(lights) + glow).clip(0, 255))), (0, H))
atlas.save(Path(__file__).resolve().parents[1] / 'public/assets/harbor-coast.png')
