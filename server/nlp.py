"""Serve the trained association model with numpy only (no torch at runtime).

Artifact directory layout (produced by notebooks/RST_train_association_model.ipynb):

  meta.json    {"version", "judge": "mlp" | "cosine", "platt": [a, b],
                "thresholds": {"lenient","normal","strict"}, "metrics": {...}}
  vocab.json   {"words": [...], "lemma": {word: lemma}, "playable": [0/1 per word],
                "seeds": [...]}
  emb.npy      float16 [N, d]  fine-tuned word embeddings (L2-normalised)
  z.npy        float16 [N, Z]  judge space          (optional; defaults to emb)
  q.npy, k.npy float16 [N, Z]  directional player space: score(a->b) = q[a].k[b]
  judge.npz    MLP over [z_a*z_b, |z_a-z_b|, cos(e_a,e_b)]: W1, b1, W2, b2, W3, b3,
               plus optional w_cos: logit = mlp(x) + w_cos * cos(e_a, e_b)
  known_pairs.npy  (optional) int32 [M, 2] attested human/ConceptNet associations;
               these are accepted outright, the neural judge decides everything else.
  hub.npy      (optional) float16 [N] hubness from scripts/compute_hubness.py; a novel
               pair scores p - meta.hub.beta * hub[word] so generic words can't be spammed.

The judge is symmetric. Its probability is sigmoid(platt_a * logit + platt_b);
the cosine fallback (baseline artifacts) is sigmoid(a * cos + b) with a, b = platt.
"""
from __future__ import annotations

import json
import random
from functools import lru_cache
from pathlib import Path

import numpy as np

from .links import (ALIKE_MIN, FILLER, FILLER_MIN, load_pairs, new_words, sounds_alike,
                    word_families)
from .people import Person, link_pairs, load_people, name_vectors

DEFAULT_BANNED = "rst"  # rooms can pick any three letters; this is the classic set
# Averaged vectors sit close to everything. This brings unlisted links with an added name back
# to the random-pair acceptance that ordinary words have on Normal.
NEW_NAME_PENALTY = 0.1
FAMILY_PROB = 0.65  # a close form of the pair is attested: enough for Normal, not for Strict
DOUBTFUL_PROB = 0.3  # filler or a sound-alike the judge isn't sure about
CORRECTION = Path(__file__).with_name("correction.json")
KNOWN_PAIR_PROB = 0.95  # attested associations pass even the strict threshold


def _sigmoid(x):
    return 1.0 / (1.0 + np.exp(-x))


class AssociationModel:
    def __init__(self, artifact_dir: str | Path):
        d = Path(artifact_dir)
        self.meta = json.loads((d / "meta.json").read_text())
        vocab = json.loads((d / "vocab.json").read_text())
        self.words: list[str] = vocab["words"]
        self.index = {w: i for i, w in enumerate(self.words)}
        people, pairs = load_people(), load_pairs()
        names = {p.name for p in people}
        people += [Person(w, w, links, []) for w, links in new_words(pairs, self.index).items() if w not in names]
        unseen = [p for p in people if p.name not in self.index]
        known_words = dict(self.index)  # vectors for new names are built from trained words only
        self.trained = len(self.words)  # rows from here on are added names
        for p in unseen:
            self.index[p.name] = len(self.words)
            self.words.append(p.name)
        self.full_names = {a: p.name for p in people for a in p.aliases}
        self.people = {p.name: p for p in people}
        self.lemma: dict[str, str] = vocab.get("lemma", {})
        self.playable = np.asarray(vocab.get("playable", [1] * len(self.words)), dtype=bool)
        # AI players answer names but don't bring up the added ones themselves.
        self.playable = np.concatenate([self.playable, np.zeros(len(unseen), dtype=bool)])
        self.seeds = [w for w in vocab.get("seeds", []) if w in self.index
                      and self.lemma.get(w, w) == w]  # "hat", not "hats"

        def read(name: str) -> np.ndarray:
            M = np.load(d / name)
            if unseen:
                M = np.concatenate([M, name_vectors(M, unseen, known_words)])
            return M.astype(np.float32)

        self.E = read("emb.npy")
        load = lambda name: read(name) if (d / name).exists() else self.E
        self.Z, self.Q, self.K = load("z.npy"), load("q.npy"), load("k.npy")
        self.first = np.array([ord(w[0]) - 97 for w in self.words], dtype=np.int8)  # a=0 .. z=25
        self.judge = None
        if self.meta.get("judge") == "mlp" and (d / "judge.npz").exists():
            self.judge = dict(np.load(d / "judge.npz"))
        # Retrieval only ever returns playable words, so search just those rows.
        self.play_idx = np.flatnonzero(self.playable)
        self.K_play = np.ascontiguousarray(self.K[self.play_idx])
        # Search needs only the playable rows; the correction reads single rows, so half precision will do.
        self.K = self.K.astype(np.float16)
        self.play_first = self.first[self.play_idx]
        # Share of common playable words each letter starts (for the lobby difficulty meter).
        common = self.play_idx[self.play_idx < 10_000]
        self.letter_share = np.bincount(self.first[common], minlength=26)[:26] / max(1, len(common))
        # Known pairs as sorted int64 keys a*N+b (both directions) for vectorised lookup.
        n = len(self.words)
        listed = [(self.index[a], self.index[b]) for a, b in pairs if a in self.index and b in self.index]
        self.listed = set(listed) | {(b, a) for a, b in listed}
        kp = np.concatenate([link_pairs(people, self.index), np.array(listed, dtype=np.int64).reshape(-1, 2)])
        if (d / "known_pairs.npy").exists():
            kp = np.concatenate([np.load(d / "known_pairs.npy").astype(np.int64), kp])
        self.known = np.unique(np.concatenate([kp[:, 0] * n + kp[:, 1], kp[:, 1] * n + kp[:, 0]]))
        common = self.play_idx[self.play_idx < min(20_000, self.trained)]
        self.family = word_families(self.words, common, self.E)
        self.hub = np.load(d / "hub.npy").astype(np.float32) if (d / "hub.npy").exists() else None
        if self.hub is not None:
            self.hub = np.concatenate([self.hub, np.full(len(unseen), np.median(self.hub), np.float32)])
        self.hub_beta = float(self.meta.get("hub", {}).get("beta", 0.0))
        self.platt = self.meta.get("platt") or self.meta.get("cosine_calib", [8.0, -3.0])
        self._thr = self.meta["thresholds"]
        # Fitted for one set of artifacts by scripts/fit_correction.py; ignored for any other.
        fix = json.loads(CORRECTION.read_text()) if CORRECTION.exists() else {}
        self.fix = fix if fix.get("model") == self.meta.get("version") else None

    # ------------------------------------------------------------ lexicon
    def in_vocab(self, w: str) -> bool:
        return w in self.index

    def normalize(self, w: str) -> str:
        return self.lemma.get(w, w)

    def resolve(self, text: str) -> str:
        """A listed person's full name or nickname -> the word the game uses for them."""
        text = " ".join(text.replace(".", " ").split())
        return self.full_names.get(text, text)

    def threshold(self, strictness: str) -> float:
        return float(self._thr.get(strictness, self._thr["normal"]))

    def _banned_codes(self, banned: str) -> np.ndarray:
        return np.array([ord(c) - 97 for c in banned], dtype=np.int8)

    def banned_share(self, banned: str) -> float:
        """Share of common playable words that start with one of `banned`."""
        return float(self.letter_share[self._banned_codes(banned)].sum())

    def random_seed_word(self, banned: str = DEFAULT_BANNED) -> str:
        pool = [w for w in self.seeds if w[0] not in banned]
        if pool:
            return random.choice(pool)
        idx = self.play_idx[:3000]
        idx = idx[~np.isin(self.first[idx], self._banned_codes(banned))]
        return self.words[int(random.choice(idx))]

    # ------------------------------------------------------------- scoring
    def _score(self, i: int, js: np.ndarray) -> np.ndarray:
        """Game score for prev word i -> each candidate j: attested pairs pass outright,
        novel pairs pay a hubness penalty for the played word."""
        js = np.asarray(js)
        raw = self._pair_prob(np.full(len(js), i), js)
        if self.fix:
            p = np.interp(self.features(i, js, raw) @ self.fix["weights"] + self.fix["bias"], *self.fix["curve"])
        elif self.hub is not None:
            p = np.clip(raw - self.hub_beta * self.hub[js], 0.0, 1.0)
        else:
            p = raw
        p = np.where((i >= self.trained) | (js >= self.trained), np.maximum(p - NEW_NAME_PENALTY, 0.0), p)
        p = np.where(self._family_known(i, js), np.maximum(p, FAMILY_PROB), p)
        known = self._is_known(i, js)
        p = np.where(known, np.maximum(p, KNOWN_PAIR_PROB), p)
        doubtful = [n for n, j in enumerate(js) if self._doubtful(int(i), int(j), raw[n], known[n])]
        p[doubtful] = np.minimum(p[doubtful], DOUBTFUL_PROB)
        return p

    def features(self, i: int, js: np.ndarray, raw: np.ndarray) -> np.ndarray:
        """[n, 6] evidence for i -> each j: the judge, meaning, how readily people say one
        after the other (both ways), and how prone each word is to seem related to everything."""
        p = np.clip(raw, 1e-4, 1 - 1e-4)
        return np.stack([np.log(p / (1 - p)), self.E[js] @ self.E[i],
                         self.K[js].astype(np.float32) @ self.Q[i], self.Q[js] @ self.K[i].astype(np.float32),
                         self.hub[js], np.full(len(js), self.hub[i])], axis=1)

    def _doubtful(self, i: int, j: int, raw: float, known: bool) -> bool:
        """Filler words and sound-alikes only pass when the judge itself is sure."""
        a, b = self.words[i], self.words[j]
        if raw >= FILLER_MIN or (i, j) in self.listed or (i < self.trained) != (j < self.trained):
            return False
        return b in FILLER or (raw < ALIKE_MIN[int(known)] and sounds_alike(a, b)
                               and j not in self.family.get(i, ()))

    def _family_known(self, i: int, js: np.ndarray) -> np.ndarray:
        """Is the pair attested with a close form of one of the two words?"""
        hit = np.zeros(len(js), dtype=bool)
        for a in self.family.get(int(i), ()):
            hit |= self._is_known(a, js)
        forms = [(n, b) for n, j in enumerate(js) for b in self.family.get(int(j), ())]
        if forms:
            at, bs = np.array(forms).T
            hit[at[self._is_known(i, bs)]] = True
        return hit

    def _is_known(self, i: int, js: np.ndarray) -> np.ndarray:
        if not len(self.known):
            return np.zeros(len(js), dtype=bool)
        keys = i * len(self.words) + np.asarray(js, dtype=np.int64)
        pos = np.minimum(np.searchsorted(self.known, keys), len(self.known) - 1)
        return self.known[pos] == keys

    def _pair_prob(self, ia: np.ndarray, ib: np.ndarray) -> np.ndarray:
        """Index arrays [n] -> [n] judge probabilities."""
        a, b = self.platt
        cos = np.sum(self.E[ia] * self.E[ib], axis=1, keepdims=True)
        if self.judge is None:
            return _sigmoid(a * cos[:, 0] + b)
        J, za, zb = self.judge, self.Z[ia], self.Z[ib]
        x = np.concatenate([za * zb, np.abs(za - zb), cos], axis=1)
        h = np.maximum(0, x @ J["W1"] + J["b1"])
        h = np.maximum(0, h @ J["W2"] + J["b2"])
        logit = (h @ J["W3"] + J["b3"])[:, 0]
        if "w_cos" in J:
            logit = logit + float(J["w_cos"].reshape(-1)[0]) * cos[:, 0]
        return _sigmoid(a * logit + b)

    @lru_cache(maxsize=50_000)
    def relatedness(self, a: str, b: str) -> float:
        if a not in self.index or b not in self.index:
            return 0.0
        if self.normalize(a) == self.normalize(b):
            return 0.0
        return float(self._score(self.index[a], np.array([self.index[b]]))[0])

    def candidates(self, prev: str, exclude: set[str] = frozenset(), k: int = 50,
                   allow_forbidden: bool = False, retrieve: int = 200,
                   banned: str = DEFAULT_BANNED) -> list[tuple[str, float]]:
        """Top-k playable next words for `prev`, in the order a person would think of
        them (player head), each with its judge probability."""
        if prev not in self.index:
            return []
        i = self.index[prev]
        sims = self.K_play @ self.Q[i]
        if not allow_forbidden:
            sims[np.isin(self.play_first, self._banned_codes(banned))] = -np.inf
        retrieve = min(retrieve, len(sims) - 1)
        top = np.argpartition(-sims, retrieve)[:retrieve]
        top = top[np.isfinite(sims[top])]
        top = self.play_idx[top[np.argsort(-sims[top])]]
        top = top[top != i]
        if prev in self.people:  # after a name, think of what the person is known for first
            p = self.people[prev]
            told = [self.index[w] for w in p.own + p.shared if w in self.index and w != prev]
            told = [j for j in told if self.playable[j] and (allow_forbidden or self.words[j][0] not in banned)]
            top = np.array(list(dict.fromkeys(told + top.tolist())), dtype=np.int64)
        probs = self._score(i, top)
        prev_norm = self.normalize(prev)
        out, seen = [], set()
        for j, pr in zip(top, probs):
            w = self.words[int(j)]
            n = self.normalize(w)
            if n in exclude or n in seen or n == prev_norm or prev_norm in w or w in prev:
                continue
            seen.add(n)
            out.append((w, float(pr)))
            if len(out) >= k:
                break
        return out

    def forbidden_pressure_many(self, words: list[str], used: set[str], k: int = 20,
                                banned: str = DEFAULT_BANNED) -> np.ndarray:
        """For each word, the share of its k most natural follow-ups (player head) that the
        next player cannot use: banned initial letter or already played. One matmul."""
        idx = np.array([self.index[w] for w in words])
        sims = self.K_play @ self.Q[idx].T                      # [P, n]
        top = np.argpartition(-sims, k + 4, axis=0)[: k + 4]    # a few spare for self/lemma hits
        out = np.zeros(len(words))
        for c, i in enumerate(idx):
            col = top[:, c][np.argsort(-sims[top[:, c], c])]
            norm_i = self.normalize(self.words[i])
            picks = [self.words[j] for j in self.play_idx[col]
                     if self.normalize(self.words[j]) != norm_i][:k]
            out[c] = sum(w[0] in banned or self.normalize(w) in used for w in picks) / max(1, len(picks))
        return out

    def forbidden_pressure(self, w: str, used: set[str], k: int = 20,
                           banned: str = DEFAULT_BANNED) -> float:
        return float(self.forbidden_pressure_many([w], used, k, banned)[0])
