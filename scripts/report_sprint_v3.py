"""Record the fixed Run 4 release gates and comparisons from saved JSON."""

import argparse
import json
from pathlib import Path

from app.eval.runner import compare_runs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run4", type=Path)
    parser.add_argument("--eval-runs", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    previous = [
        args.eval_runs / "20261129-124921-Ours_full-8681d1",
        args.eval_runs / "20261130-065147-Ours_full-195f88",
    ]
    data = json.loads((args.run4 / "summary.json").read_text())
    thresholds = {
        "task_completion_rate": (1.0, 1.0),
        "failure_count": (0, 0),
        "mean_citation_validity": (0.98, 1.0),
        "mean_claim_support": (0.9, 1.0),
        "mean_sub_question_coverage": (0.88, 1.0),
        "abstention_accuracy": (0.9375, 1.0),
        "mean_invalid_citations": (0, 0),
        "latency_p50_ms": (0, 150_000),
        "latency_p95_ms": (0, 220_000),
    }
    gates = {
        key: {
            "value": data[key],
            "range": [minimum, maximum],
            "passed": minimum <= data[key] <= maximum,
        }
        for key, (minimum, maximum) in thresholds.items()
    }
    existing = json.loads(args.out.read_text()) if args.out.exists() else {}
    existing["run4"] = {
        "run_id": args.run4.name,
        "gates": gates,
        "accepted": all(check["passed"] for check in gates.values()),
        "relative_comparisons": [compare_runs(run, args.run4) for run in previous],
    }
    args.out.write_text(json.dumps(existing, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
