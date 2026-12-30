# RST: The Last Carriage

A multiplayer word game played on the roof of a moving train: every accepted word jumps your
passenger one coach forward, every miss costs a life. The wind carries them back while lives remain; the last miss throws them off. Coaches crossed are for show and stats;
the winner is still decided by the rules below.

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
  (Grandmaster deliberately plays words whose best answers start with R/S/T)
* A trained neural association model judges every move and powers the bots

## Run locally

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
# put model artifacts in artifacts/current (see below), then:
.venv/bin/uvicorn server.app:app --port 8000
# open http://localhost:8000
```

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

Serving is numpy-only (`server/nlp.py`): ~2 ms per bot move on a laptop CPU.

`scripts/build_baseline.py` builds untrained GloVe-cosine artifacts, used both as a dev fallback
and as the baseline the trained model is compared against.

Famous names (footballers, cricketers, actors, musicians and so on) live in `server/people.txt`,
one line per person with the words that go with them. The server reads it at startup, so adding
someone needs a restart but no retraining. Full names work too: "Lionel Messi" plays as "messi".

## Layout

```
server/   FastAPI + WebSocket rooms (game.py rules, bots.py AI players, nlp.py model)
web/      the site — plain HTML/CSS/JS modules, no build step
  assets/app.js        screens, HUD, input
  assets/net.js        room socket, reconnection
  assets/director.js   server state -> animations (the only link between rules and stage)
  assets/audio.js      all sound, synthesised with Web Audio
  assets/stage/        3D scene: stage (camera, quality), world, train, character, motion;
                       flat.js is the 2D fallback without WebGL 2 (preview it with /?flat)
  assets/vendor/       Three.js r170 (MIT)
notebooks/ Colab training notebook (+ its generator script)
tests/    pytest for the game rules
```

## Deploy

Any host that supports WebSockets (Render, Railway, Fly.io…) can run the `Dockerfile`.
Rooms live in memory, so run a single instance.
