"""Fit server/correction.json: a six-weight correction on top of the trained judge.

The judge was trained on survey answers, so it misses fair links players make and accepts
sound-alikes and filler. This fits a logistic regression on refereed pairs
(judged_pairs.json) plus random pairs, then maps its score onto the judge's probability
scale. GENEROSITY sets how often random pairs pass each level compared with the bare judge: the
correction catches most unfair answers, which leaves room to accept more fair ones.

    .venv/bin/python scripts/fit_correction.py artifacts/trained
"""
import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from server.nlp import CORRECTION, AssociationModel  # noqa: E402

LEVELS = ("lenient", "normal", "strict")
GENEROSITY = float(sys.argv[2]) if len(sys.argv) > 2 else 1.5
model = AssociationModel(sys.argv[1] if len(sys.argv) > 1 else ROOT / "artifacts/trained")
data = json.loads((ROOT / "scripts/judged_pairs.json").read_text())
trained_pairs = np.load(Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "artifacts/trained") / "known_pairs.npy")
attested = {(int(a), int(b)) for a, b in trained_pairs}
rng = np.random.default_rng(0)
common = model.play_idx[model.play_idx < 8000]


def novel(pairs):
    """Index pairs the model knows both words of but has no recorded link for."""
    top = model.trained
    ids = [(model.index.get(a, top), model.index.get(b, top)) for a, b in pairs]
    return [(i, j) for i, j in ids if i != j and max(i, j) < top and not {(i, j), (j, i)} & attested]


def random_pairs(n):
    return novel([(model.words[a], model.words[b]) for a, b in rng.choice(common, (n, 2))])


def features(pairs):
    rows = []
    for i, j in pairs:
        js = np.array([j])
        rows.append(model.features(i, js, model._pair_prob(np.array([i]), js))[0])
    return np.array(rows)


def before(F):
    return 1 / (1 + np.exp(-F[:, 0])) - model.hub_beta * F[:, 4]


fair, unfair, rand = (features(p) for p in (novel(data["fair_train"]), novel(data["unfair_train"]), random_pairs(20_000)))
X = np.vstack([fair, unfair, rand])
y = np.r_[np.ones(len(fair)), np.zeros(len(unfair) + len(rand))]
w = np.r_[np.full(len(fair), 1 / len(fair)), np.full(len(unfair), 0.4 / len(unfair)), np.full(len(rand), 0.6 / len(rand))]
mu, sd = X.mean(0), X.std(0)
Z = np.c_[(X - mu) / sd, np.ones(len(X))]
beta = np.zeros(Z.shape[1])
for _ in range(30):  # Newton steps on the weighted, lightly regularised log loss
    p = 1 / (1 + np.exp(-Z @ beta))
    beta -= np.linalg.solve((Z * (w * p * (1 - p))[:, None]).T @ Z + 1e-3 * np.eye(len(beta)),
                            Z.T @ (w * (p - y)) + 1e-3 * beta)
weights = beta[:-1] / sd
bias = float(beta[-1] - weights @ mu)
score = lambda F: F @ weights + bias  # noqa: E731

s, old = score(rand), before(rand)
cuts = [float(np.quantile(s, 1 - GENEROSITY * (old >= model.threshold(v)).mean())) for v in LEVELS]
curve = [[cuts[0] - 6, *cuts, cuts[2] + 4], [0.01, *(model.threshold(v) for v in LEVELS), 0.99]]
assert curve[0] == sorted(curve[0])

test = {"fair rejected": (features(novel(data["fair_test"])), np.less),
        "unfair accepted": (features(novel(data["unfair_test"])), np.greater_equal),
        "random accepted": (features(random_pairs(20_000)), np.greater_equal)}
report = {}
for name, (F, bad) in test.items():
    for k, v in enumerate(LEVELS):
        report[f"{name}, {v}"] = [round(float(bad(before(F), model.threshold(v)).mean()), 3),
                                  round(float(bad(score(F), cuts[k]).mean()), 3)]
        print(f"{name:16} {v:8} before {report[f'{name}, {v}'][0]:.1%}  after {report[f'{name}, {v}'][1]:.1%}")
CORRECTION.write_text(json.dumps({
    "model": model.meta["version"], "features": ["judge logit", "cosine", "a then b", "b then a", "hubness b", "hubness a"],
    "weights": weights.round(5).tolist(), "bias": round(bias, 5), "curve": np.round(curve, 6).tolist(),
    "unseen_pairs_before_after": report}, indent=1) + "\n")
