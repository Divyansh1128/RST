import asyncio
import random
from pathlib import Path

import numpy as np
import pytest

from server.bots import PROFILES, choose_word
from server.game import MAX_PLAYERS, GameError, Room
from server.links import load_pairs, new_words, sounds_alike, word_families
from server.nlp import AssociationModel
from server.people import Person, link_pairs, load_people, name_vectors

LINKS = {("ocean", "wave"), ("wave", "hello"), ("wave", "surf"), ("wave", "water"),
         ("ocean", "water"), ("hello", "goodbye"), ("ocean", "blue"), ("ocean", "surf")}


class FakeModel:
    words = ["ocean", "wave", "hello", "goodbye", "surf", "water", "waters", "blue", "piano"]
    index = {w: i for i, w in enumerate(words)}

    def in_vocab(self, w): return w in self.index
    def normalize(self, w): return {"waters": "water"}.get(w, w)
    def threshold(self, s): return 0.5
    def resolve(self, text): return {"big wave": "wave", "the ocean": "ocean"}.get(text, text)
    def random_seed_word(self, banned="rst"): return "ocean"
    def banned_share(self, banned): return 0.1

    def relatedness(self, a, b):
        return 0.9 if (a, b) in LINKS or (b, a) in LINKS else 0.1

    def candidates(self, prev, exclude=frozenset(), k=50, allow_forbidden=False, banned="rst"):
        out = [(w, self.relatedness(prev, w)) for w in self.words
               if w != prev and self.normalize(w) not in exclude
               and (allow_forbidden or w[0] not in banned)]
        return sorted(out, key=lambda x: -x[1])[:k]

    def forbidden_pressure(self, w, used, banned="rst"): return 0.0
    def forbidden_pressure_many(self, words, used, banned="rst"): return [0.0] * len(words)


async def _noop(room, msg):
    pass


def make_room(n=2):
    room = Room("ABCDE", FakeModel(), _noop)
    players = [room.add_player(f"P{i}") for i in range(n)]
    return room, players


def run(coro):
    return asyncio.get_event_loop_policy().new_event_loop().run_until_complete(coro)


def test_validate_rules():
    async def go():
        room, (a, b) = make_room()
        await room.start()
        room._cancel_tasks()
        assert room.last_word == "ocean"
        assert room.validate("surf")[1] == "starts with S"
        assert room.validate("piano")[1] == "not related enough"
        assert room.validate("xyzzy")[1] == "not in dictionary"
        assert room.validate("ocean")[1] == "already used"
        assert room.validate("wave")[0] is True
    run(go())


def test_inflection_counts_as_repeat_and_failed_move_costs_life():
    async def go():
        room, (a, b) = make_room()
        await room.start()
        first = room.current
        await room.submit(first.id, "water")
        second = room.current
        assert second is not first and room.last_word == "water"
        lives = second.lives
        # 'waters' normalises to 'water' -> repeat
        room.chain[-1].word = "ocean"  # make it otherwise related
        await room.submit(second.id, "waters")
        assert second.lives == lives - 1
        assert room.history[-1].reason == "already used"
        room._cancel_tasks()
    run(go())


def test_not_your_turn():
    async def go():
        room, (a, b) = make_room()
        await room.start()
        other = b if room.current is a else a
        with pytest.raises(GameError):
            await room.submit(other.id, "wave")
        room._cancel_tasks()
    run(go())


def test_last_player_standing_wins():
    async def go():
        room, (a, b) = make_room()
        room.update_settings({"lives": 1})
        await room.start()
        loser = room.current
        await room.submit(loser.id, "piano")
        assert room.phase == "over"
        assert room.winner_id == (b.id if loser is a else a.id)
    run(go())


def test_room_caps_at_seven():
    room, _ = make_room(MAX_PLAYERS)
    with pytest.raises(GameError):
        room.add_bot("pro")


def test_bot_never_plays_forbidden_or_used_when_not_blundering():
    m = FakeModel()
    for diff in PROFILES:
        for _ in range(30):
            w = choose_word(m, "wave", {"ocean"}, diff, 0.5, pressure=0.0)
            if PROFILES[diff].blunder == 0:
                assert w in {"hello", "water"}
            if w is not None and w[0] not in "rst" and w != "ocean":
                assert m.relatedness("wave", w) >= 0.5 or PROFILES[diff].blunder > 0


def test_turn_clock_tightens():
    async def go():
        room, (a, b) = make_room()
        room.update_settings({"turnSeconds": 15})
        await room.start()
        t0 = room.turn_length
        await room.submit(room.current.id, "wave")
        assert room.turn_length < t0
        room._cancel_tasks()
    run(go())


def test_disconnect_grace_and_host_transfer():
    async def go():
        room, (a, b) = make_room()
        t = room.disconnect(a.id)
        assert a in room.players and room.host_id == a.id   # grace period
        room.drop_if_away(a.id, t)
        assert a not in room.players and room.host_id == b.id
    run(go())


def test_stale_grace_timer_does_not_drop_returning_player():
    async def go():
        room, (a, b) = make_room()
        t1 = room.disconnect(a.id)
        await room.reconnect(a.id)
        await asyncio.sleep(0.01)
        room.disconnect(a.id)
        room.drop_if_away(a.id, t1)           # first timer fires late
        assert a in room.players and room.host_id == a.id
    run(go())


def test_solo_refresh_pauses_and_resumes():
    async def go():
        room, (a,) = make_room(1)
        room.add_bot("pro")
        await room.start()
        t = room.disconnect(a.id)
        assert room.phase == "playing" and room.paused
        await room.reconnect(a.id)
        assert not room.paused and room.phase == "playing"
        room.disconnect(a.id)
        room.drop_if_away(a.id, room.get(a.id).away_since)
        assert room.phase == "over"           # left for good
        room._cancel_tasks()
    run(go())


def test_back_to_lobby_only_after_game():
    async def go():
        room, (a, b) = make_room()
        await room.start()
        with pytest.raises(GameError):
            await room.back_to_lobby()
        room._cancel_tasks()
    run(go())


def test_current_player_disconnect_gets_autoplay_and_reconnect_cancels_it():
    async def go():
        room, (a, b, c) = make_room(3)
        await room.start()
        cur = room.current
        room.disconnect(cur.id)
        assert room._bot_task is not None and not room._bot_task.done()
        await room.reconnect(cur.id)
        await asyncio.sleep(0)
        assert room._bot_task.cancelled() or room._bot_task.done()
        room._cancel_tasks()
    run(go())


def test_custom_banned_letters():
    async def go():
        room, (a, b) = make_room()
        room.update_settings({"banned": "WHB"})
        assert room.settings.banned == "bhw"
        await room.start()
        room._cancel_tasks()
        assert room.validate("wave")[1] == "starts with W"
        assert room.validate("surf")[0] is True            # S is allowed now
        for bad in ["ab", "aab", "a1c", "abcd"]:
            with pytest.raises(GameError):
                room.settings.banned = "rst"; room.phase = "lobby"; room.update_settings({"banned": bad})
    run(go())


def test_bots_respect_custom_letters():
    m = FakeModel()
    for _ in range(30):
        w = choose_word(m, "ocean", {"ocean"}, "grandmaster", 0.5, banned="wbh")
        assert w is None or w[0] not in "wbh"


def test_host_end_game_ranks_by_points_then_lives_then_misses():
    async def go():
        room, (a, b, c) = make_room(3)
        await room.start()
        room._cancel_tasks()
        a.score, b.score, c.score = 30, 40, 40
        b.lives, c.lives = 2, 2
        b.misses, c.misses = 1, 0
        await room.end_game()
        assert room.phase == "over" and room.ended_by == "host"
        assert [p.id for p in room.standings()] == [c.id, b.id, a.id]
        assert room.winner_id == c.id
        with pytest.raises(GameError):
            await room.end_game()
    run(go())


def test_last_standing_survivor_ranks_first_even_with_fewer_points():
    async def go():
        room, (a, b) = make_room()
        room.update_settings({"lives": 1})
        await room.start()
        loser = room.current
        winner = b if loser is a else a
        loser.score = 999
        await room.submit(loser.id, "piano")
        assert room.standings()[0] is winner
    run(go())


def test_scoring_is_base_plus_speed_bonus():
    async def go():
        room, (a, b) = make_room()
        await room.start()
        cur = room.current
        await room.submit(cur.id, "wave")                  # answered instantly
        assert cur.score == 15
        room._cancel_tasks()
    run(go())


def test_words_streaks_and_move_numbers():
    async def go():
        room, (a, b) = make_room()
        assert {a.look, b.look} == {0, 1}
        await room.start()
        first = room.current
        await room.submit(first.id, "wave")
        await room.submit(room.current.id, "piano")
        await room.submit(first.id, "hello")
        snap = room.snapshot()
        assert [m["n"] for m in snap["history"]] == [1, 2, 3]
        assert snap["gameNo"] == 1
        assert (first.words, first.best_streak) == (2, 2)
        await room.submit(room.current.id, "goodbye")
        await room.submit(first.id, "piano")
        assert (first.words, first.streak, first.best_streak) == (2, 0, 2)
        await room.end_game(); await room.back_to_lobby()
        assert first.words == first.best_streak == 0
    run(go())


def make_team_room(sizes):
    room = Room("ABCDE", FakeModel(), _noop)
    room.update_settings({"mode": "teams", "teams": len(sizes)})
    ps = [room.add_player(f"P{i}") for i in range(sum(sizes))]
    k = 0
    for t, n in enumerate(sizes):
        for _ in range(n):
            room.set_team(ps[k].id, t); k += 1
    return room, ps


def test_new_players_join_smallest_team_and_rebalance_on_fewer_teams():
    room = Room("ABCDE", FakeModel(), _noop)
    room.update_settings({"mode": "teams", "teams": 3})
    ps = [room.add_player(f"P{i}") for i in range(5)]
    assert sorted(len(room.members(t)) for t in range(3)) == [1, 2, 2]
    room.update_settings({"teams": 2})
    assert all(p.team in (0, 1) for p in ps)


def test_team_turns_alternate_and_rotate_members_even_when_uneven():
    async def go():
        room, ps = make_team_room([1, 3])
        await room.start()
        seen = []
        for _ in range(8):
            seen.append(room.current)
            room._cancel_tasks()
            await room._advance(room.history[-1] if room.history else room.chain[0])
        teams = [p.team for p in seen]
        assert all(teams[i] != teams[i + 1] for i in range(len(teams) - 1))   # alternate
        team1 = [p for p in seen if p.team == 1]
        assert len({p.id for p in team1}) == 3                                 # all 3 rotate in
        assert teams.count(0) == teams.count(1)                                # equal turns
        room._cancel_tasks()
    run(go())


def test_team_lives_are_shared_and_last_team_wins():
    async def go():
        room, ps = make_team_room([2, 2])
        room.update_settings({"lives": 2, "lifePool": "team"})
        await room.start()
        losing_team = room.current.team
        while room.phase == "playing":
            cur = room.current
            if cur.team == losing_team:
                await room.submit(cur.id, "piano")                 # miss
            else:
                room._cancel_tasks(); await room._advance(room.chain[-1])
        assert room.winner_team == 1 - losing_team
        assert room.team_lives[losing_team] == 0
        assert sum(p.misses for p in room.members(losing_team)) == 2   # 2 shared lives
        assert room.team_standings()[0] == 1 - losing_team
    run(go())


def test_per_player_lives_in_teams():
    async def go():
        room, ps = make_team_room([1, 3])
        room.update_settings({"lives": 2})
        assert room.settings.life_pool == "player"
        await room.start()
        assert room.team_stats(1)["lives"] == 6
        turns = []
        while room.phase == "playing":
            cur = room.current
            assert cur.lives > 0                                   # nobody out gets a turn
            turns.append(cur.team)
            if cur.team == 1:
                await room.submit(cur.id, "piano")                 # miss
            else:
                room._cancel_tasks(); await room._advance(room.chain[-1])
        assert all(x != y for x, y in zip(turns, turns[1:]))       # teams still alternate
        assert turns.count(1) == 6                                 # team lasts until all are out
        assert all(p.lives == 0 and p.misses == 2 for p in room.members(1))
        assert ps[0].lives == 2 and room.winner_team == 0
        assert room.standings()[0] is ps[0]
    run(go())


def test_player_out_sits_while_teammates_play_on():
    async def go():
        room, ps = make_team_room([2, 2])
        room.update_settings({"lives": 1})
        await room.start()
        out = room.current
        await room.submit(out.id, "piano")
        assert room.phase == "playing" and not room.is_alive(out)
        for _ in range(8):
            assert room.current is not out
            room._cancel_tasks(); await room._advance(room.chain[-1])
        room._cancel_tasks()
    run(go())


def test_host_end_in_team_mode_picks_team_with_most_points():
    async def go():
        room, ps = make_team_room([1, 2, 1])
        await room.start()
        room._cancel_tasks()
        ps[0].score = 30; ps[1].score = 20; ps[2].score = 15; ps[3].score = 40
        await room.end_game()
        assert room.winner_team == 2 and room.team_standings() == [2, 1, 0]
    run(go())


def test_empty_teams_are_skipped_but_need_two_teams():
    async def go():
        room, ps = make_team_room([2, 0, 1])
        await room.start()
        assert room.active_teams() == [0, 2]
        room._cancel_tasks()
        solo, _ = make_team_room([2, 0])
        with pytest.raises(GameError):
            await solo.start()
    run(go())


def test_set_team_validation():
    room, ps = make_team_room([1, 1])
    with pytest.raises(GameError):
        room.set_team(ps[0].id, 5)
    room.update_settings({"mode": "solo"})
    with pytest.raises(GameError):
        room.set_team(ps[0].id, 1)


def test_full_names_count_as_the_short_name_and_keep_the_letter_rule():
    async def go():
        room, *_ = make_room()
        await room.start()
        await room.submit(room.current.id, "Big Wave")
        assert room.last_word == "wave" and room.history[-1].ok
        room.used.discard("ocean")
        await room.submit(room.current.id, "the ocean")  # allowed word, banned first letter
        assert not room.history[-1].ok and room.history[-1].reason == "starts with T"
    run(go())


def test_people_file_is_well_formed():
    people = load_people()
    names = [p.name for p in people]
    aliases = [a for p in people for a in p.aliases]
    assert len(names) == len(set(names)) and len(aliases) == len(set(aliases))
    assert not set(names) & set(aliases)
    assert all(n.isalpha() and n == n.lower() for n in names)
    assert all(p.own + p.shared and all(w.isalpha() and w == w.lower() for w in p.own + p.shared) for p in people)


def test_new_names_link_to_their_words_and_group():
    people = [Person("ann", "g", ["film"], ["star"]), Person("bob", "g", ["moon"], ["star"])]
    index = {"film": 0, "star": 1, "moon": 2, "ann": 3, "bob": 4}
    assert {tuple(p) for p in link_pairs(people, index).tolist()} == {(3, 0), (3, 1), (4, 2), (4, 1), (3, 4)}
    rows = name_vectors(np.eye(3, dtype=np.float16), people, index)
    assert np.allclose(np.linalg.norm(rows, axis=1), 1, atol=1e-2) and rows[0, 0] > rows[0, 1] > rows[0, 2] == 0


def test_pairs_file_is_well_formed():
    pairs = load_pairs()
    assert ("inspire", "idol") in pairs
    assert all(a != b and (a + b).isalpha() and (a + b).islower() for a, b in pairs)
    keys = [frozenset(p) for p in pairs]
    assert len(keys) == len(set(keys))


def test_word_families_need_shared_spelling_and_meaning():
    words = ["inspire", "inspiration", "organ", "organism", "piano"]
    E = np.array([[1, 0, 0], [0.8, 0.6, 0], [0, 1, 0], [0, 0, 1], [1, 0, 0]], dtype=np.float32)
    assert word_families(words, np.arange(5), E) == {0: [1], 1: [0]}


def test_new_words_need_three_known_links():
    index = {"food": 0, "potato": 1, "snack": 2}
    pairs = [("samosa", "food"), ("samosa", "potato"), ("snack", "samosa"), ("dosa", "food"), ("dosa", "samosa")]
    assert new_words(pairs, index) == {"samosa": ["food", "potato", "snack"]}


def test_sound_alikes():
    assert sounds_alike("soap", "soup") and sounds_alike("nose", "noise")
    assert not sounds_alike("lion", "king") and not sounds_alike("kettle", "cattle")


@pytest.fixture(scope="module")
def judge():
    return AssociationModel(Path(__file__).parent.parent / "artifacts/trained")


def test_judge_accepts_fair_pairs_and_rejects_tricks(judge):
    fair = [("inspire", "idol"), ("samosa", "chutney"), ("football", "maradona"), ("weapons", "nuclear"),
            ("rain", "umbrella"), ("crowd", "people"), ("bad", "good")]
    unfair = [("soap", "soup"), ("nose", "noise"), ("onion", "thing"), ("egg", "place"), ("inspire", "banana")]
    normal = judge.threshold("normal")
    assert [p for p in fair if judge.relatedness(*p) < normal] == []
    assert [p for p in unfair if judge.relatedness(*p) >= normal] == []


def test_correction_belongs_to_the_shipped_model(judge):
    assert judge.fix is not None


def test_bots_can_answer_added_words(judge):
    for prev in ("samosa", "selfie", "maradona"):
        assert choose_word(judge, prev, set(), "pro", judge.threshold("normal"), random.Random(1))
