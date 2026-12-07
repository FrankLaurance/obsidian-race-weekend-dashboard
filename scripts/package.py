"""Build the minimal, manually enabled Obsidian starter vault ZIP."""

import argparse
import json
import re
import stat
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parent.parent
VAULT_NAME = "Race Weekend Starter"
PLUGIN_ID = "race-weekend-dashboard"
PLUGIN_FILES = ("main.js", "manifest.json", "styles.css")
FILES = {
    **{
        f"plugin/{name}": f".obsidian/plugins/{PLUGIN_ID}/{name}"
        for name in PLUGIN_FILES
    },
    "LICENSE": "LICENSE",
    "DATA.md": "DATA.md",
    "demo/dashboard.json": "Race Weekend/data/dashboard.json",
    "demo/赛车周末看板.md": "Race Weekend/赛车周末看板.md",
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True, help="Release tag, for example v0.1.0")
    parser.add_argument("--output-dir", type=Path, default=ROOT / "dist")
    args = parser.parse_args()
    if not re.fullmatch(r"v(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", args.version):
        parser.error("--version must be a vX.Y.Z release tag")

    manifest = json.loads((ROOT / "plugin/manifest.json").read_text(encoding="utf-8"))
    if manifest.get("version") != args.version[1:] or manifest.get("id") != PLUGIN_ID:
        parser.error("the plugin manifest must match the release version and plugin ID")

    entries = {
        f"{VAULT_NAME}/{destination}": (ROOT / source).read_bytes()
        for source, destination in FILES.items()
    }
    starter = json.loads(entries[f"{VAULT_NAME}/Race Weekend/data/dashboard.json"])
    if starter.get("demo") is not True or starter.get("schema_version") != 1:
        parser.error("the starter snapshot must be labeled demo data and use schema version 1")

    args.output_dir.mkdir(parents=True, exist_ok=True)
    artifact = args.output_dir / f"race-weekend-starter-{args.version}.zip"
    with ZipFile(artifact, "w") as archive:
        for path, contents in entries.items():
            entry = ZipInfo(path)
            entry.create_system = 3
            entry.external_attr = (stat.S_IFREG | 0o644) << 16
            archive.writestr(entry, contents, compress_type=ZIP_DEFLATED)
    print(artifact)


if __name__ == "__main__":
    main()
