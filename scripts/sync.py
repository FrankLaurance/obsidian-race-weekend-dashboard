#!/usr/bin/env python3
"""Build a Race Weekend dashboard snapshot from the public Jolpica API."""

import argparse
from contextlib import closing
import datetime as dt
import json
import math
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


BASE_URL = "https://api.jolpi.ca/ergast/f1/"
SOURCE = {
    "name": "Jolpica F1",
    "url": "https://github.com/jolpica/jolpica-f1",
    "terms_url": "https://github.com/jolpica/jolpica-f1/blob/main/TERMS.md",
    "attribution": "Jolpica F1 data, normalized for Race Weekend",
    "license": "CC BY-NC-SA 4.0",
    "license_url": "https://creativecommons.org/licenses/by-nc-sa/4.0/",
}
# Each entry describes the result list and, where applicable, its paginated child list.
ENDPOINTS = {
    "races": ("", "RaceTable", "Races", None),
    "results": ("/results", "RaceTable", "Races", "Results"),
    "qualifying": ("/qualifying", "RaceTable", "Races", "QualifyingResults"),
    "sprints": ("/sprint", "RaceTable", "Races", "SprintResults"),
    "driver_standings": ("/driverstandings", "StandingsTable", "StandingsLists", "DriverStandings"),
    "constructor_standings": ("/constructorstandings", "StandingsTable", "StandingsLists", "ConstructorStandings"),
}
SESSIONS = (
    ("FirstPractice", "FP1"), ("SecondPractice", "FP2"), ("ThirdPractice", "FP3"),
    ("SprintQualifying", "Sprint Qualifying"), ("SprintShootout", "Sprint Qualifying"),
    ("Qualifying", "Qualifying"), ("Sprint", "Sprint"),
)
MAX_RESPONSE_BYTES = 2_000_000
PAGE_SIZE = 100
MAX_PAGES = 50
MAX_REQUESTS = 450


class SyncError(Exception):
    """Sync could not produce a complete snapshot."""


def get_list(obj, key):
    value = obj.get(key) if isinstance(obj, dict) else None
    if not isinstance(value, list) or any(not isinstance(item, dict) for item in value):
        raise SyncError(f"Invalid or missing {key} list")
    return value


def required_int(value):
    if not isinstance(value, (str, int)) or isinstance(value, bool) or not str(value).isascii() or not str(value).isdigit():
        raise SyncError(f"Invalid nonnegative integer: {value!r}")
    return int(value)


def number(value, *, integer=False):
    if value is None:
        return None
    try:
        result = int(value) if integer else float(value)
        return result if math.isfinite(result) else None
    except (TypeError, ValueError, OverflowError):
        return None


def required_text(obj, key):
    value = obj.get(key)
    if not isinstance(value, str) or not value.strip():
        raise SyncError(f"Invalid or missing {key}")
    return value


class Client:
    def __init__(self):
        self.request_count = 0
        self.next_request = 0.0

    def get(self, url):
        for attempt in range(3):
            if self.request_count >= MAX_REQUESTS:
                raise SyncError("Request budget reached. Refresh a smaller group of seasons.")
            time.sleep(max(0.0, self.next_request - time.monotonic()))
            self.next_request = time.monotonic() + 0.55
            self.request_count += 1
            request = Request(url, headers={"User-Agent": "Obsidian-Race-Weekend/1.0", "Accept": "application/json"})
            try:
                with urlopen(request, timeout=20) as response:
                    body = response.read(MAX_RESPONSE_BYTES + 1)
                if len(body) > MAX_RESPONSE_BYTES:
                    raise SyncError(f"Jolpica response exceeded the size limit: {url}")
                return json.loads(body)
            except HTTPError as exc:
                if attempt == 2 or not 500 <= exc.code <= 599:
                    raise SyncError(f"Jolpica HTTP {exc.code}: {url}") from exc
            except (URLError, TimeoutError, OSError) as exc:
                if attempt == 2:
                    raise SyncError(f"Could not reach Jolpica: {exc}") from exc
            except ValueError as exc:
                raise SyncError(f"Invalid JSON from Jolpica: {url}") from exc
            time.sleep(2 ** attempt)


def paginate(client, url, table, groups_key, child_key):
    offset = 0
    total = None
    for _ in range(MAX_PAGES):
        query = urlencode({"limit": PAGE_SIZE, "offset": offset})
        response = client.get(f"{url}?{query}")
        root = response.get("MRData") if isinstance(response, dict) else None
        if not isinstance(root, dict) or root.get("series") != "f1":
            raise SyncError(f"Invalid MRData: {url}")
        count = required_int(root.get("total"))
        limit = required_int(root.get("limit"))
        if not 1 <= limit <= PAGE_SIZE or required_int(root.get("offset")) != offset or (total is not None and total != count):
            raise SyncError(f"Jolpica pagination changed or returned invalid bounds: {url}")
        total = count
        groups = get_list(root.get(table), groups_key)
        page_size = len(groups)
        if child_key:
            page_size = sum(len(get_list(group, child_key)) for group in groups)
        if page_size != min(limit, total - offset):
            raise SyncError(f"Jolpica returned an incomplete page at offset {offset}: {url}")
        yield from groups
        offset += page_size
        if offset == total:
            return
    raise SyncError(f"Jolpica pagination exceeded {MAX_PAGES} pages: {url}")


def round_fields(group, season):
    round_number = required_int(group.get("round"))
    if required_int(group.get("season")) != season or round_number == 0:
        raise SyncError(f"Unexpected season or round in {season} response")
    return {"season": season, "round": round_number}


def race_fields(group, season):
    return {**round_fields(group, season), "race_name": required_text(group, "raceName"), "url": group.get("url")}


def session_fields(item, name):
    day = required_text(item, "date")
    dt.date.fromisoformat(day)
    return {"type": name, "date": day, "time": item.get("time")}


def normalize_race(group, season):
    circuit = group["Circuit"]
    location = circuit.get("Location") or {}
    sessions = [session_fields(group[key], name) for key, name in SESSIONS if group.get(key)]
    race = session_fields(group, "Race")
    sessions.append(race)
    return {
        **race_fields(group, season),
        "name": group["raceName"],
        "circuit_id": required_text(circuit, "circuitId"),
        "circuit": required_text(circuit, "circuitName"),
        "country": location.get("country"),
        "locality": location.get("locality"),
        "date": race["date"],
        "time": race["time"],
        "sessions": sessions,
    }


def normalize_result(group, item, season, kind):
    driver = item["Driver"]
    team = item.get("Constructor") or {}
    row = {
        **race_fields(group, season),
        "driver_id": required_text(driver, "driverId"),
        "driver": f"{required_text(driver, 'givenName')} {required_text(driver, 'familyName')}",
        "code": driver.get("code"),
        "number": number(item.get("number", driver.get("permanentNumber")), integer=True),
        "team_id": team.get("constructorId"),
        "team": team.get("name"),
        "position": number(item.get("position"), integer=True),
        "position_text": item.get("positionText"),
    }
    if kind == "qualifying":
        row.update(q1=item.get("Q1"), q2=item.get("Q2"), q3=item.get("Q3"))
    else:
        fastest_lap = item.get("FastestLap") or {}
        row.update(
            grid=number(item.get("grid"), integer=True), points=number(item.get("points")),
            laps=number(item.get("laps"), integer=True), status=item.get("status"),
            time=(item.get("Time") or {}).get("time"), fastest_lap=(fastest_lap.get("Time") or {}).get("time"),
            fastest_lap_rank=number(fastest_lap.get("rank"), integer=True),
        )
    return row


def normalize_standing(group, item, season, kind):
    constructor = kind == "constructor_standings"
    teams = [item["Constructor"]] if constructor else get_list(item, "Constructors")
    team_ids = [required_text(team, "constructorId") for team in teams]
    team_names = [required_text(team, "name") for team in teams]
    row = {
        **round_fields(group, season),
        "team_id": team_ids[0] if len(team_ids) == 1 else None,
        "team": " / ".join(team_names),
        "team_ids": team_ids,
        "teams": team_names,
        "position": number(item.get("position"), integer=True),
        "points": number(item.get("points")),
        "wins": number(item.get("wins"), integer=True),
        "url": teams[0].get("url") if teams else None,
    }
    if not constructor:
        driver = item["Driver"]
        row.update(
            driver_id=required_text(driver, "driverId"),
            driver=f"{required_text(driver, 'givenName')} {required_text(driver, 'familyName')}",
            code=driver.get("code"),
            url=driver.get("url"),
        )
    return row


def fetch_season(client, season):
    data = {}
    for kind, (suffix, table, groups_key, child_key) in ENDPOINTS.items():
        if kind == "sprints" and season < 2021:
            data[kind] = []
            continue
        url = f"{BASE_URL}{season}{suffix}.json"
        rows = []
        groups = paginate(client, url, table, groups_key, child_key)
        try:
            for group in groups:
                if kind == "races":
                    rows.append(normalize_race(group, season))
                elif table == "StandingsTable":
                    rows.extend(normalize_standing(group, item, season, kind) for item in group[child_key])
                else:
                    rows.extend(normalize_result(group, item, season, kind) for item in group[child_key])
        except (KeyError, TypeError, AttributeError, ValueError, SyncError) as exc:
            raise SyncError(f"{season} {kind}: {exc}") from exc
        for row in rows:
            row["source_url"] = url
        data[kind] = rows
    rounds = {row["round"] for row in data["races"]}
    if not rounds or len(rounds) != len(data["races"]):
        raise SyncError(f"{season}: the calendar is empty or contains duplicate rounds")
    for kind, rows in data.items():
        if any(row["round"] not in rounds for row in rows):
            raise SyncError(f"{season} {kind}: records refer to rounds missing from the calendar")
        identities = {
            (row["round"], row.get("driver_id"), row.get("team_id"), row.get("number"), row.get("position"))
            for row in rows
        }
        if len(identities) != len(rows):
            raise SyncError(f"{season} {kind}: duplicate records")
    return data


def parse_seasons(value, current):
    if value is None:
        return [current]
    selected = set()
    for item in value.split(","):
        bounds = item.strip().split("-", maxsplit=1)
        start = required_int(bounds[0])
        end = required_int(bounds[-1])
        if not 1950 <= start <= end <= current + 1:
            raise SyncError(f"Use seasons from 1950 through {current + 1}")
        selected.update(range(start, end + 1))
    return sorted(selected)


def load_previous(path):
    try:
        old = json.loads(path.read_bytes())
    except FileNotFoundError:
        return {}
    if not isinstance(old, dict) or old.get("schema_version") != 1:
        raise SyncError(f"Unsupported snapshot format: {path}")
    for kind in ENDPOINTS:
        for row in get_list(old, kind):
            if type(row.get("season")) is not int:
                raise SyncError(f"Invalid {kind} season in existing snapshot: {path}")
    return {} if old.get("demo") is True else old


def build_snapshot(client, old, selected, current):
    data = {kind: list(old.get(kind, [])) for kind in ENDPOINTS}
    for season in selected:
        fetched = fetch_season(client, season)
        for kind, rows in fetched.items():
            previous = data[kind]
            season_rows = [row for row in previous if row["season"] == season]
            if season_rows and not rows:
                raise SyncError(f"{season} {kind}: source unexpectedly returned no records")
            data[kind] = [row for row in previous if row["season"] != season] + rows
    for rows in data.values():
        rows.sort(key=lambda row: (row["season"], row["round"]))
    updated = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    return {
        "schema_version": 1, "demo": False, "current_season": current,
        "seasons": sorted({row["season"] for row in data["races"]}),
        "updated_at": updated, "last_successful_update": updated,
        "source": SOURCE, **data, "news": [],
    }


def atomic_write(path, data):
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", newline="\n", dir=path.parent,
                                         prefix=f".{path.name}.", suffix=".tmp", delete=False) as handle:
            temporary = Path(handle.name)
            json.dump(data, handle, ensure_ascii=False, indent=2, allow_nan=False)
            handle.write("\n")
        os.replace(temporary, path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def sync(output, selected, current, client):
    output.parent.mkdir(parents=True, exist_ok=True)
    # SQLite supplies a cross-platform lock that releases when an interrupted process exits.
    lock_path = output.with_name(f".{output.name}.lock")
    with closing(sqlite3.connect(lock_path, timeout=0)) as lock:
        try:
            lock.execute("BEGIN EXCLUSIVE")
        except sqlite3.OperationalError as exc:
            if "locked" in str(exc).lower():
                raise SyncError(f"Another refresh is running for {output}") from exc
            raise
        previous = load_previous(output)
        snapshot = build_snapshot(client, previous, selected, current)
        atomic_write(output, snapshot)
        return snapshot


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    destination = parser.add_mutually_exclusive_group(required=True)
    destination.add_argument("--vault", type=Path, help="Write Race Weekend/data/dashboard.json in this Obsidian vault")
    destination.add_argument("--output", type=Path, help="Write the snapshot to this file")
    parser.add_argument("--seasons", help="Years or ranges, e.g. 2024,2026 or 2024-2026. Defaults to the current UTC year.")
    args = parser.parse_args(argv)
    if args.vault is not None and not args.vault.is_dir():
        parser.error(f"Vault folder does not exist: {args.vault}")
    output = args.output if args.output is not None else args.vault / "Race Weekend/data/dashboard.json"
    current = dt.datetime.now(dt.timezone.utc).year
    try:
        snapshot = sync(output, parse_seasons(args.seasons, current), current, Client())
    except (SyncError, OSError, ValueError, KeyError, sqlite3.Error) as exc:
        print(f"Refresh failed: {exc}", file=sys.stderr)
        return 1
    print(f"Updated {output} ({len(snapshot['races'])} races across {len(snapshot['seasons'])} seasons)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
