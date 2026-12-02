import argparse
import asyncio
import json
from pathlib import Path

from app.eval.report_html import render_comparison_html
from app.eval.runner import compare_runs, evaluate_group


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="researchpilot-eval")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_run = sub.add_parser("run", help="Run an evaluation group on a fixed dataset")
    p_run.add_argument(
        "--group",
        required=True,
        choices=[
            "B0_plain_llm",
            "B1_v1_baseline",
            "B2_fixed_rag",
            "Ours_full",
            "Ablation_no_reflect",
            "Ablation_no_verifier",
        ],
    )
    p_run.add_argument("--eval-set", type=Path, required=True)
    p_run.add_argument("--out", type=Path, required=True)
    p_run.add_argument("--concurrency", type=int, default=1)

    p_cmp = sub.add_parser("compare", help="Compare two immutable evaluation runs with gates")
    p_cmp.add_argument("--before", type=Path, required=True)
    p_cmp.add_argument("--after", type=Path, required=True)

    p_html = sub.add_parser("html", help="Render self-contained HTML comparison report")
    p_html.add_argument("--runs", type=Path, nargs="+", required=True)
    p_html.add_argument("--out", type=Path, required=True)
    return parser


def main() -> None:
    args = build_parser().parse_args()
    if args.cmd == "run":
        run_dir, manifest, summary, _ = asyncio.run(
            evaluate_group(
                group=args.group,
                eval_set_path=args.eval_set,
                output_root=args.out,
                concurrency=max(1, args.concurrency),
            )
        )
        print(
            json.dumps(
                {
                    "run_dir": str(run_dir),
                    "manifest": manifest.model_dump(),
                    "summary": summary.model_dump(),
                },
                ensure_ascii=False,
                indent=2,
            )
        )
    elif args.cmd == "compare":
        res = compare_runs(args.before, args.after)
        print(json.dumps(res, ensure_ascii=False, indent=2))
    elif args.cmd == "html":
        out = render_comparison_html(args.runs, args.out)
        print(json.dumps({"html_report": str(out)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
