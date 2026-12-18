#!/usr/bin/env python3
"""Create a compact static puzzle set from the official Lichess CSV dump."""

from __future__ import annotations

import argparse
import csv
import io
import json
import random
from pathlib import Path

import zstandard


ROOT = Path(__file__).resolve().parents[1]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "source",
        nargs="?",
        type=Path,
        default=Path("lichess_db_puzzle.csv.zst"),
        help="official .csv.zst archive (default: ./lichess_db_puzzle.csv.zst)",
    )
    parser.add_argument(
        "--output", type=Path, default=ROOT / "puzzles.json", help="output JSON path"
    )
    parser.add_argument("--limit", type=int, default=5000, help="number of puzzles to sample")
    parser.add_argument("--seed", type=int, default=2026, help="sampling seed")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    if args.limit < 1:
        raise SystemExit("--limit must be at least 1")
    if not args.source.is_file():
        raise SystemExit(f"Puzzle archive not found: {args.source}")

    rng = random.Random(args.seed)
    sample: list[dict[str, object]] = []
    seen = 0

    with args.source.open("rb") as compressed:
        with zstandard.ZstdDecompressor().stream_reader(compressed) as decompressed:
            with io.TextIOWrapper(decompressed, encoding="utf-8-sig", newline="") as text:
                for row in csv.DictReader(text):
                    moves = row.get("Moves", "").split()
                    if not row.get("FEN") or not moves or not row.get("PuzzleId"):
                        continue
                    puzzle = {
                        "id": row["PuzzleId"],
                        "fen": row["FEN"],
                        "moves": moves,
                        "rating": int(row["Rating"]),
                        "themes": row.get("Themes", "").split(),
                    }
                    seen += 1
                    if len(sample) < args.limit:
                        sample.append(puzzle)
                    else:
                        replacement = rng.randrange(seen)
                        if replacement < args.limit:
                            sample[replacement] = puzzle

    if not sample:
        raise SystemExit("No valid puzzles were found in the CSV archive.")

    rng.shuffle(sample)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(sample, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {len(sample):,} of {seen:,} puzzles to {args.output}")


if __name__ == "__main__":
    main()