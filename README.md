# RST: The Last Carriage

**Play: https://rst-word-game.onrender.com** (free hosting, so the first load after a quiet
spell can take up to a minute)

A multiplayer word game played on the roof of a moving train. Every accepted word jumps your
passenger one coach forward. A miss costs a life: while you have lives left the wind catches you
and drops you back on the same coach, and the last miss throws you off. Coaches crossed are for
show; the winner is decided by the rules below.

Players take turns saying a word **related to the previous word**. The catch: the word may
**not start with R, S or T**, and no word can be used twice (`cat` and `cats` count as the
same word). Fail, repeat, or run out of time and you lose a life; the last player standing wins.
Every accepted word shortens the clock by 4%, so even perfect players eventually crack.

* **Banned letters are the host's choice**: classic R S T, or any three letters (presets: Easy
  X Y Z, Vowels A E I, Brutal C P S, Random). The lobby shows how many common words a set
  blocks, from ~0.4% (X Y Z) to ~30% (C P S); R S T blocks ~23%.
* **Teams**: switch the room to Teams and pick 2-4 teams (Ink, Ember, Moss, Tide), any split up
  to 7 players. Drag player cards between team columns (the host can move anyone, players move
  themselves; on touch screens drag by the grip, or tap it to cycle teams). Lives are
  either per player (default: a player with none left sits out while teammates play on) or one pool
  shared by the team, the host's choice. Turns go round-robin over the teams still alive and each
  team rotates through its members still in, so a 1-player team gets as many turns as a 4-player team. Last team standing wins, or
  the team with most points if the host ends early.
* **Scoring**: 10 points per accepted word + up to 5 for answering fast. The host can end the
  game at any time; the leader on points wins (ties: lives left, then fewer misses). If the
  game is played out, the last player standing wins.

* Online rooms with a 5-letter code (2–7 players), invite links, reconnect on refresh
* AI players at five levels: **Rookie, Casual, Sharp, Pro, Grandmaster**
  (Grandmaster deliberately plays words whose best answers start with a banned letter)
* A trained neural association model judges every move and powers the bots
* It knows 255 famous people, by surname or full name
* 3D scene in the browser, with a 2D version for devices without WebGL 2, reduced-motion
  support, and graphics and volume settings

## Run locally

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
RST_ARTIFACTS=artifacts/trained .venv/bin/uvicorn server.app:app --port 8000
# open http://localhost:8000
```

The trained model is in the repo. Run the tests with `.venv/bin/pip install pytest` and
`.venv/bin/python -m pytest tests`.

## The model

Training runs in Google Colab: open `notebooks/RST_train_association_model.ipynb`, choose a
GPU runtime, **Run all**. It downloads the data, trains, evaluates against a raw-GloVe baseline,
and downloads `rst_artifacts.zip`. Then:

```bash
mkdir -p artifacts/trained && unzip rst_artifacts.zip -d artifacts/trained
.venv/bin/python scripts/compute_hubness.py artifacts/trained   # ~1.5 min, see below
ln -sfn trained artifacts/current
```

`compute_hubness.py` fixes a known weakness of embedding judges: very common words
("film", "school", "man") look related to everything, so a player could spam them. It
measures each word's hubness (share of random cues it gets accepted against), picks a
penalty on a recall/false-accept tradeoff curve, and saves `hub.npy`. On the v1 model it
cut hub-word false accepts from 15.4% to 10.3% for 2.9 points of novel-pair recall;
attested associations are unaffected.

Then run `notebooks/RST_evaluate_bots.ipynb` (CPU is fine; upload the same zip). It runs the
exact serving code, lets you query the judge, and simulates bot-vs-bot games to report each AI
level's success rate and a head-to-head win-rate matrix.

Both notebooks are generated: edit `notebooks/build_notebook.py` / `build_eval_notebook.py`
and re-run them rather than editing the `.ipynb` by hand.

Architecture (see `docs/agents/astra_research_report.md` for the research behind it):

* GloVe-initialised word embeddings, fine-tuned with a drift penalty
* encoder MLP → normalised association space `z`
* **judge**: MLP over `[z_a·z_b, |z_a−z_b|, cos(e_a,e_b)]`, Platt-calibrated; thresholds for
  Lenient / Normal / Strict picked on validation false-accept rates
* **player**: directional retrieval `q(a)·k(b)` trained with multi-positive InfoNCE on human
  cue→response data; bots sample from this ranking according to their skill level

Data: USF Free Association Norms, Edinburgh Associative Thesaurus, ConceptNet 5 (CC BY-SA 4.0),
WordNet, wordfreq (CC BY-SA 4.0), GloVe (PDDL). Split 80/10/10 **by cue**, so test cues are
never seen in training.

Serving is numpy-only (`server/nlp.py`): about 20 ms per bot move on a laptop CPU.

`scripts/build_baseline.py` builds untrained GloVe-cosine artifacts, used both as a dev fallback
and as the baseline the trained model is compared against.

### Teaching it without retraining

The server reads two plain-text files at startup. Edit one, restart, done.

* `server/pairs.txt`: about 2,170 fair pairs the judge used to get wrong, one line per word, such as
  `inspire: idol mentor`. They work in both directions and on every judge level. It also adds 81
  words the model never saw (samosa, rakhi, selfie, emoji): a new word joins once it has three
  known words on its line.
* `server/people.txt`: famous people and the words that go with them. Full names work too:
  "Lionel Messi" plays as "messi". A name the model never saw gets the average vector of its words.

On Lenient and Normal, a pair also passes when a close form of it is a known association:
"weapons, nuclear" because of "weapon, nuclear". Sound-alikes ("soap, soup") and filler words
("egg, place") only pass when the judge is very sure (`server/links.py`).

### Correcting the judge

`server/correction.json` is a six-weight logistic correction on top of the neural judge. It weighs
the judge's own score with word similarity, how readily people say one word after the other, and how
prone each word is to seem related to everything. It is fitted on `scripts/judged_pairs.json`:
fair and deliberately unfair pairs written by several language models, not by people. On pairs kept
out of fitting, counting only pairs with no recorded link:

| | Lenient | Normal | Strict |
|---|---|---|---|
| fair pairs rejected | 38% → 24% | 53% → 38% | 68% → 57% |
| unfair pairs accepted | 24% → 8% | 10% → 2% | 5% → 0% |
| random pairs accepted | 8% → 12% | 3% → 5% | 1% → 1% |

Most pairs players type do have a recorded link and pass outright, so rejections in play are much
rarer than the first row. The correction only applies to the model version it was fitted for. After
retraining, run `.venv/bin/python scripts/fit_correction.py artifacts/trained`; a second number
sets how generous the judge is (default 1.5).

## Layout

```
server/   FastAPI + WebSocket rooms
  app.py, game.py      connections; rules, turns, scoring
  bots.py              AI players
  nlp.py               the judge and word search
  links.py, pairs.txt  word families, extra fair pairs, new words, sound-alike check
  correction.json      fitted correction to the judge
  people.py, .txt      famous people
web/      the site — plain HTML/CSS/JS modules, no build step
  assets/app.js        screens, HUD, input
  assets/net.js        room socket, reconnection
  assets/director.js   server state -> animations (the only link between rules and stage)
  assets/audio.js      all sound, synthesised with Web Audio
  assets/stage/        3D scene: stage (camera, quality), world, train, character, motion;
                       flat.js is the 2D fallback without WebGL 2 (preview it with /?flat)
  assets/vendor/       Three.js r170 (MIT)
notebooks/ Colab training notebook (+ its generator script)
scripts/  hubness, judge correction, and the pairs it is fitted on
tests/    pytest for the rules and the judge
```

## Deploy

Any host that supports WebSockets (Render, Railway, Fly.io…) can run the `Dockerfile`.
Rooms live in memory, so run a single instance.
