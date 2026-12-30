"""Famous people, added on top of the trained model when it loads.

The model learned from everyday word associations, so it barely knows names. people.txt
lists well-known people with the words that go with them. Those pairs count as attested
associations. A name the model has never seen gets the average vector of its words, so the
neural judge can still weigh up links nobody wrote down.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

PEOPLE = Path(__file__).with_name("people.txt")


@dataclass
class Person:
    name: str
    group: str
    own: list[str]                                    # words for this person
    shared: list[str]                                 # words for the whole group
    aliases: list[str] = field(default_factory=list)  # "tom cruise", "srk"


def load_people(path: Path = PEOPLE) -> list[Person]:
    people, group, shared = [], "", []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("["):
            group, _, words = line[1:].partition("]")
            shared = words.split()
            continue
        names, _, words = line.partition(":")
        name, *aliases = [n.strip() for n in names.split(";")]
        people.append(Person(name, group, words.split(), shared, aliases))
    return people


def link_pairs(people: list[Person], index: dict[str, int]) -> np.ndarray:
    """[M, 2] word indices: each person with their words and with the rest of their group."""
    pairs, groups = [], {}
    for p in people:
        pairs += [(index[p.name], index[w]) for w in p.own + p.shared if w in index and w != p.name]
        groups.setdefault(p.group, []).append(index[p.name])
    for ids in groups.values():
        pairs += [(a, b) for i, a in enumerate(ids) for b in ids[i + 1:]]
    return np.array(pairs, dtype=np.int64).reshape(-1, 2)


def name_vectors(M: np.ndarray, people: list[Person], index: dict[str, int]) -> np.ndarray:
    """One unit row per person: their own words count double the group's."""
    rows = []
    for p in people:
        own, shared = ([index[w] for w in ws if w in index] for ws in (p.own, p.shared))
        v = M[own + own + shared].astype(np.float32).mean(axis=0)
        rows.append(v / max(1e-6, float(np.linalg.norm(v))))
    return np.array(rows, dtype=M.dtype)
