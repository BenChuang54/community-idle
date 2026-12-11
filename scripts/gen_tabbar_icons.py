#!/usr/bin/env python3
"""Generate M1 tabBar icons (81x81 PNG, supersampled 4x for smooth edges)."""
from PIL import Image, ImageDraw
import os

OUT = "miniprogram/assets/tabbar"
os.makedirs(OUT, exist_ok=True)

S = 81          # final size
SS = 4          # supersample factor
W = S * SS      # working size

GREY = (125, 126, 128, 255)
GREEN = (7, 193, 96, 255)
TRANSPARENT = (0, 0, 0, 0)


def canvas():
    return Image.new("RGBA", (W, W), TRANSPARENT)


def save(img, name):
    img = img.resize((S, S), Image.LANCZOS)
    img.save(os.path.join(OUT, name))
    print("wrote", name)


def home(color):
    img = canvas()
    d = ImageDraw.Draw(img)
    # roof: triangle
    d.polygon([(W * 0.5, W * 0.10), (W * 0.08, W * 0.48), (W * 0.92, W * 0.48)], fill=color)
    # body
    d.rounded_rectangle([W * 0.16, W * 0.42, W * 0.84, W * 0.90], radius=W * 0.05, fill=color)
    # door cutout
    d.rounded_rectangle([W * 0.40, W * 0.60, W * 0.60, W * 0.90], radius=W * 0.04, fill=TRANSPARENT)
    return img


def publish(color):
    img = canvas()
    d = ImageDraw.Draw(img)
    # circle with plus cutout
    d.ellipse([W * 0.08, W * 0.08, W * 0.92, W * 0.92], fill=color)
    t = W * 0.10  # plus bar thickness
    d.rounded_rectangle([W * 0.5 - t / 2, W * 0.26, W * 0.5 + t / 2, W * 0.74], radius=t / 2, fill=TRANSPARENT)
    d.rounded_rectangle([W * 0.26, W * 0.5 - t / 2, W * 0.74, W * 0.5 + t / 2], radius=t / 2, fill=TRANSPARENT)
    return img


def messages(color):
    img = canvas()
    d = ImageDraw.Draw(img)
    # chat bubble body
    d.rounded_rectangle([W * 0.08, W * 0.16, W * 0.92, W * 0.68], radius=W * 0.16, fill=color)
    # tail
    d.polygon([(W * 0.22, W * 0.62), (W * 0.34, W * 0.62), (W * 0.20, W * 0.84)], fill=color)
    # three dots cutout
    r = W * 0.055
    cy = W * 0.42
    for cx in (0.32, 0.5, 0.68):
        d.ellipse([W * cx - r, cy - r, W * cx + r, cy + r], fill=TRANSPARENT)
    return img


def profile(color):
    img = canvas()
    d = ImageDraw.Draw(img)
    # head
    d.ellipse([W * 0.32, W * 0.10, W * 0.68, W * 0.46], fill=color)
    # shoulders
    d.pieslice([W * 0.14, W * 0.52, W * 0.86, W * 1.24], 180, 360, fill=color)
    return img


ICONS = {
    "home": home,
    "publish": publish,
    "messages": messages,
    "profile": profile,
}

for name, fn in ICONS.items():
    save(fn(GREY), f"{name}.png")
    save(fn(GREEN), f"{name}-active.png")

print("done")
