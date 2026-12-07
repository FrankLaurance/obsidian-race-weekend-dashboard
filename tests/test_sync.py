import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from urllib.parse import parse_qs, urlsplit


ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("race_weekend_sync", ROOT / "scripts" / "sync.py")
sync = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(sync)


class FixtureClient:
    """A paginated Jolpica-shaped service with invented names."""

    def __init__(self, fail_kind=None, truncate_results=False):
        self.fail_kind = fail_kind
        self.truncate_results = truncate_results

    def get(self, url):
        parsed = urlsplit(url)
        parts = parsed.path[:-5].split("/")
        season = parts[3]
        endpoint = parts[4] if len(parts) > 4 else ""
        offset = int(parse_qs(parsed.query)["offset"][0])
        kind, table, group_key, child_key = next(
            (kind, table, group_key, child_key)
            for kind, (suffix, table, group_key, child_key) in sync.ENDPOINTS.items()
            if suffix.lstrip("/") == endpoint
        )
        if kind == self.fail_kind:
            raise sync.SyncError("Fixture source failed")
        round_fields = {"season": season, "round": "1"}
        race = {
            **round_fields, "raceName": "Harbor Grand Prix", "date": f"{season}-06-14", "time": "14:00:00Z",
            "Circuit": {"circuitId": "harbor", "circuitName": "Harbor Circuit",
                        "Location": {"locality": "Port Aurelia", "country": "Aurelia"}},
            "Qualifying": {"date": f"{season}-06-13", "time": "14:00:00Z"},
        }
        constructor = {"constructorId": "northstar", "name": "Northstar Racing"}
        driver = {"driverId": "mira_vale", "givenName": "Mira", "familyName": "Vale", "code": "VAL"}
        driver_two = {"driverId": "jules_arden", "givenName": "Jules", "familyName": "Arden", "code": "ARD"}
        row = {"Driver": driver, "Constructor": constructor, "position": "1", "positionText": "1",
               "number": "18", "points": "25", "grid": "1", "status": "Finished"}
        count = 1
        if kind == "races":
            groups = [race]
        elif kind == "results":
            results = [row, {**row, "Driver": driver_two, "position": "2", "number": "51"}]
            count = len(results)
            groups = [{**race, child_key: [results[offset]]}]
            if self.truncate_results and offset == 1:
                groups = []
        elif kind == "qualifying":
            groups = [{**race, child_key: [{**row, "Q1": "1:32.125"}]}]
        elif kind == "sprints":
            groups = []
            count = 0
        elif kind == "driver_standings":
            groups = [{**round_fields, child_key: [{"Driver": driver, "Constructors": [constructor],
                                                   "position": "1", "points": "25", "wins": "1"}]}]
        else:
            groups = [{**round_fields, child_key: [{"Constructor": constructor, "position": "1",
                                                   "points": "25", "wins": "1"}]}]
        return {"MRData": {"series": "f1", "offset": str(offset), "limit": "1",
                           "total": str(count), table: {group_key: groups}}}


class SyncTests(unittest.TestCase):
    def test_paginates_and_normalizes_each_endpoint(self):
        snapshot = sync.build_snapshot(FixtureClient(), {}, [2026], 2026)
        self.assertEqual([item["driver_id"] for item in snapshot["results"]], ["mira_vale", "jules_arden"])
        self.assertEqual(snapshot["races"][0]["sessions"][0]["type"], "Qualifying")
        self.assertEqual(snapshot["qualifying"][0]["q1"], "1:32.125")
        self.assertEqual(snapshot["sprints"], [])
        self.assertEqual(snapshot["driver_standings"][0]["team_ids"], ["northstar"])
        self.assertEqual(snapshot["constructor_standings"][0]["team"], "Northstar Racing")
        self.assertEqual(snapshot["source"]["license"], "CC BY-NC-SA 4.0")

    def test_preserves_previous_bytes_on_source_error_and_incomplete_page(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "dashboard.json"
            sync.sync(output, [2026], 2026, FixtureClient())
            saved = output.read_bytes()
            invalid_clients = (
                (FixtureClient(fail_kind="qualifying"), "Fixture source failed"),
                (FixtureClient(truncate_results=True), "incomplete page"),
            )
            for client, expected in invalid_clients:
                with self.subTest(expected=expected), self.assertRaisesRegex(sync.SyncError, expected):
                    sync.sync(output, [2026], 2026, client)
                self.assertEqual(output.read_bytes(), saved)

    def test_retains_existing_real_seasons_and_discards_fictional_demo(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "dashboard.json"
            demo = json.loads((ROOT / "demo" / "dashboard.json").read_text(encoding="utf-8"))
            self.assertTrue(demo["demo"])
            output.write_text(json.dumps(demo), encoding="utf-8")

            sync.sync(output, [2024], 2026, FixtureClient())
            first = json.loads(output.read_text(encoding="utf-8"))
            self.assertFalse(first["demo"])
            self.assertEqual(first["seasons"], [2024])

            sync.sync(output, [2026], 2026, FixtureClient())
            final = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(final["seasons"], [2024, 2026])
            self.assertEqual(final["races"][0], first["races"][0])

    def test_parses_seasons_and_rejects_invalid_ranges(self):
        self.assertEqual(sync.parse_seasons(None, 2026), [2026])
        self.assertEqual(sync.parse_seasons("2022-2024, 2023, 2026", 2026), [2022, 2023, 2024, 2026])
        for invalid in ("2024-2022", "1930", "2028", "2024,", "a"):
            with self.subTest(invalid=invalid), self.assertRaises(sync.SyncError):
                sync.parse_seasons(invalid, 2026)


if __name__ == "__main__":
    unittest.main()
