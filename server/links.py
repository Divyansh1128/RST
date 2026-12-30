"""Two small corrections to the trained judge, applied when the model loads.

pairs.txt lists fair pairs it wrongly rejects. Word families let a pair pass when a close
form of either word is an attested association: "weapon - nuclear" is, so "weapons -
nuclear" should be too.
"""
from __future__ import annotations

from collections import defaultdict
from pathlib import Path

import numpy as np

PAIRS = Path(__file__).with_name("pairs.txt")
MIN_COS = 0.4  # shared spelling is not enough: "organ" and "organism" must also mean alike
SUFFIXES = sorted(
    "ation ition ization isation ational ative ing ings ed er ers or ors ion ions ive al ally ly "
    "ment ments ness ful fully less able ible ance ence ant ent ity ty ic ical ist ists ism ous "
    "y e es s th ship hood".split(), key=len, reverse=True)


def load_pairs(path: Path = PAIRS) -> list[tuple[str, str]]:
    pairs = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            word, _, others = line.partition(":")
            pairs += [(word.strip(), w) for w in others.split()]
    return pairs


def stems(w: str) -> set[str]:
    out = {w}
    for s in SUFFIXES:
        if w.endswith(s) and len(w) - len(s) >= 4:
            base = w[: -len(s)]
            out.add(base)
            if base[-1] == "i":
                out.add(base[:-1] + "y")
            if base[-1] == "e" or (len(base) > 4 and base[-1] == base[-2]):
                out.add(base[:-1])
    if w[-1] in "ey" and len(w) > 4:
        out.add(w[:-1])
    return out


def word_families(words: list[str], ids: np.ndarray, E: np.ndarray) -> dict[int, list[int]]:
    """Word index -> indices of its close forms, for the words in `ids`."""
    by_stem = defaultdict(list)
    ids = [int(i) for i in ids]
    of = {i: stems(words[i]) for i in ids}
    for i in ids:
        for s in of[i]:
            by_stem[s].append(i)
    out = {}
    for i in ids:
        near = sorted({j for s in of[i] for j in by_stem[s]} - {i})
        if near:
            near = [j for j, c in zip(near, E[near] @ E[i]) if c >= MIN_COS]
        if near:
            out[i] = near
    return out
