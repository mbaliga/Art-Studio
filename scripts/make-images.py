#!/usr/bin/env python3
"""Straighten the seed photographs and write the two sizes the gallery loads.

    python3 scripts/make-images.py        (needs Pillow; only for the seed pictures)

seed/photos/NN.jpg are the untouched photographs. The corners below mark where each
painting ends in its photograph, as fractions of width and height, clockwise from the
top left. Nothing is retouched: the picture is only squared up and the table, mount or
wall around it is left out. Pictures added in the studio are resized in the browser.
"""
import json, pathlib
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
T = .003
FULL = [(T, T), (1-T, T), (1-T, 1-T), (T, 1-T)]
CORNERS = {
    2: [(0, 0), (1, .002), (1, .998), (0, .970)],
    3: [(.022, .024), (.880, .036), (1, .998), (.034, .998)],
    4: [(.008, .010), (.992, .008), (.992, .990), (.006, .990)],
    5: [(.010, .006), (.993, .020), (.990, .968), (.014, .955)],
    7: [(.006, .008), (.998, .014), (.998, .976), (.006, .980)],
    8: [(.002, .005), (.998, .005), (.998, .970), (.004, .982)],
    9: [(.010, .008), (.994, .006), (.994, .988), (.010, .986)],
    10: [(.026, .013), (.938, .015), (.950, .918), (.030, .918)],
    11: [(.006, .008), (.997, .008), (.997, .974), (.004, .972)],
    13: [(.014, .018), (.992, .018), (.992, .992), (.014, .992)],
    14: [(.004, .005), (.996, .005), (.974, .980), (.018, .982)],
    16: [(.020, .014), (.982, .016), (.946, .964), (.030, .964)],
    17: [(.004, .058), (.970, .068), (.976, .981), (.004, .972)],
}

def solve(m):
    n = len(m)
    for i in range(n):
        p = max(range(i, n), key=lambda r: abs(m[r][i])); m[i], m[p] = m[p], m[i]
        m[i] = [v / m[i][i] for v in m[i]]
        for r in range(n):
            if r != i: m[r] = [a - m[r][i] * b for a, b in zip(m[r], m[i])]
    return [row[-1] for row in m]

def straighten(im, quad):
    W, H = im.size
    q = [(x*W, y*H) for x, y in quad]
    d = lambda a, b: ((a[0]-b[0])**2 + (a[1]-b[1])**2) ** .5
    w = round((d(q[0], q[1]) + d(q[3], q[2])) / 2); h = round((d(q[0], q[3]) + d(q[1], q[2])) / 2)
    rows = []
    for (x, y), (u, v) in zip([(0, 0), (w, 0), (w, h), (0, h)], q):
        rows += [[x, y, 1, 0, 0, 0, -u*x, -u*y, u], [0, 0, 0, x, y, 1, -v*x, -v*y, v]]
    return im.transform((w, h), Image.Transform.PERSPECTIVE, solve(rows), Image.Resampling.BICUBIC)

out = {}
for p in sorted((ROOT/'seed/photos').glob('*.jpg')):
    n = int(p.stem)
    im = straighten(Image.open(p).convert('RGB'), CORNERS.get(n, FULL))
    small = im.copy(); small.thumbnail((520, 520), Image.Resampling.LANCZOS)
    im.save(ROOT/f'public/works/{p.stem}-l.webp', quality=84, method=6)
    small.save(ROOT/f'public/works/{p.stem}-s.webp', quality=78, method=6)
    tone = im.resize((1, 1), Image.Resampling.BOX).getpixel((0, 0))
    out[p.stem] = dict(px=im.size[0], py=im.size[1], tone='#%02x%02x%02x' % tone)
(ROOT/'seed/images.json').write_text(json.dumps(out, indent=1) + '\n')
