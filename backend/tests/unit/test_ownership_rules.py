"""Area path rules: which team an item's area path names (ADR 0027)."""
from app.services.ownership import Rule, clean_path, effective_owner, owner_for, segments

A = Rule(team_id="team-a", path="Planner\\Team A")
B = Rule(team_id="team-b", path="Planner\\Team B")
ROOT = Rule(team_id="root", path="Planner")
MOBILE = Rule(team_id="mobile", path="Planner\\Team A\\Mobile")


def test_a_rule_matches_its_own_path_and_everything_under_it():
    assert owner_for("Planner\\Team A", [A, B]) == "team-a"
    assert owner_for("Planner\\Team A\\Mobile\\iOS", [A, B]) == "team-a"


def test_a_rule_matches_whole_segments_only():
    assert owner_for("Planner\\Team AB", [A]) is None
    assert owner_for("Planner", [A]) is None


def test_the_longest_matching_rule_wins_whatever_the_order():
    assert owner_for("Planner\\Team A\\Mobile\\iOS", [ROOT, A, MOBILE]) == "mobile"
    assert owner_for("Planner\\Team A\\Mobile\\iOS", [MOBILE, A, ROOT]) == "mobile"
    assert owner_for("Planner\\Team A\\Web", [ROOT, A, MOBILE]) == "team-a"
    assert owner_for("Planner\\Team C", [ROOT, A, MOBILE]) == "root"


def test_case_and_spaces_around_segments_do_not_matter():
    assert owner_for(" planner \\ TEAM a ", [A]) == "team-a"
    assert segments("Planner\\\\Team A\\") == ("planner", "team a")


def test_no_area_path_or_no_rule_is_nobody():
    assert owner_for(None, [A]) is None
    assert owner_for("", [A]) is None
    assert owner_for("Planner\\Team A", []) is None
    assert owner_for("Planner\\Team A", [Rule(team_id="blank", path=" \\ ")]) is None


def test_a_path_is_stored_trimmed_in_the_case_it_was_typed():
    assert clean_path(" Planner \\ Team A \\") == "Planner\\Team A"


def test_the_effective_owner_is_the_item_then_the_feature_then_the_default():
    assert effective_owner("pbi", "feature", "default") == "pbi"
    assert effective_owner(None, "feature", "default") == "feature"
    assert effective_owner(None, None, "default") == "default"
    assert effective_owner(None, None, None) is None
