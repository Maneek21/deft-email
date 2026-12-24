"""Makes the pictures smaller: at most 256 colours each. The 150 colours used most stay exact, so every surface, line and
chip keeps its own; a rare one, as in the edge of a letter, takes the nearest that is kept, a small step away."""
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from PIL import Image


def small(path):
    pixels = np.asarray(Image.open(path).convert('RGB'))
    packed = (pixels[..., 0].astype(np.uint32) << 16) | (pixels[..., 1].astype(np.uint32) << 8) | pixels[..., 2]
    codes, back, count = np.unique(packed, return_inverse=True, return_counts=True)
    colours = np.stack([codes >> 16, (codes >> 8) & 255, codes & 255], axis=1).astype(np.int16)
    order, step = np.argsort(-count), 8
    exact = [int(i) for i in order[:150]]
    start = np.min([np.abs(colours - colours[i]).max(axis=1) for i in exact], axis=0)
    while True:
        far, kept = start.copy(), list(exact)
        for i in order:
            if far[i] <= step:
                continue
            kept.append(i)
            if len(kept) > 256:
                break
            far = np.minimum(far, np.abs(colours - colours[i]).max(axis=1))
        if len(kept) <= 256:
            break
        step += 2
    palette = colours[kept]
    nearest = np.concatenate([np.abs(colours[s:s + 4000, None] - palette[None]).sum(axis=2).argmin(axis=1) for s in range(0, len(colours), 4000)])
    picture = Image.fromarray(nearest[back].reshape(packed.shape).astype(np.uint8), 'P')
    picture.putpalette(palette.astype(np.uint8).tobytes())
    picture.save(path, optimize=True)
    lost = np.abs(palette[nearest][back].reshape(pixels.shape) - pixels.astype(np.int16)).max(axis=2)
    return int(lost.max()), float((lost > 0).mean())


if __name__ == '__main__':
    with ProcessPoolExecutor(4) as workers:
        steps = list(workers.map(small, sys.argv[1:]))
    print(f'{len(steps)} pictures; at worst {max(one[1] for one in steps):.1%} of the pixels changed, none by more than {max(one[0] for one in steps)} of 255')
