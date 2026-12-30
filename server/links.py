"""Small corrections to the trained judge, applied when the model loads.

pairs.txt lists fair pairs it wrongly rejects, and can teach it new words. Word families let a pair pass when a close
form of either word is an attested association: "weapon - nuclear" is, so "weapons -
nuclear" should be too. Going the other way, sound-alikes ("soap - soup") and filler words
("egg - place") need a much surer judge, because the survey data behind the model is full of them.
"""
from __future__ import annotations

from collections import defaultdict
from difflib import SequenceMatcher
from pathlib import Path

import numpy as np

PAIRS = Path(__file__).with_name("pairs.txt")
MIN_COS = 0.4  # shared spelling is not enough: "organ" and "organism" must also mean alike
SUFFIXES = sorted(
    "ation ition ization isation ational ative ing ings ed er ers or ors ion ions ive al ally ly "
    "ment ments ness ful fully less able ible ance ence ant ent ity ty ic ical ist ists ism ous "
    "y e es s th ship hood".split(), key=len, reverse=True)


FILLER = frozenset("thing things stuff something make makes good nice place places people".split())
FILLER_MIN = 0.85          # judge probability a filler word needs, attested or not
ALIKE_RATIO = 0.65         # spelling similarity that counts as a sound-alike (same first letter)
ALIKE_MIN = (0.85, 0.68)   # probability a sound-alike needs: novel pair, attested pair
NEW_WORD_LINKS = 3         # an unknown word in pairs.txt joins the game with this many known links


def sounds_alike(a: str, b: str) -> bool:
    return a[0] == b[0] and SequenceMatcher(None, a, b).ratio() >= ALIKE_RATIO


def new_words(pairs: list[tuple[str, str]], index: dict[str, int]) -> dict[str, list[str]]:
    """Words in pairs.txt the model has never seen, with the known words they go with."""
    links = defaultdict(list)
    for a, b in pairs:
        for new, known in ((a, b), (b, a)):
            if new not in index and known in index:
                links[new].append(known)
    return {w: ls for w, ls in links.items() if len(ls) >= NEW_WORD_LINKS}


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
