"""Build report data files (CSV and LaTeX tables) directly from the archived
evaluation runs, so that every number in the report comes from one place.

Run:  python tools/gen_data.py      (from docs/report_submission)
"""
import csv
import json
import os
import shutil

HERE = os.path.dirname(os.path.abspath(__file__))
SUB = os.path.dirname(HERE)
ROOT = os.path.abspath(os.path.join(SUB, "..", ".."))
EVAL = os.path.join(ROOT, "docs", "competition-evidence", "eval_runs")
V3 = os.path.join(ROOT, "docs", "competition-evidence", "sprint-v3")
OUT_DATA = os.path.join(SUB, "fig", "data")
OUT_TAB = os.path.join(SUB, "fig", "tables")

GROUPS = [
    # key, run dir, label used in table & chart axis
    ("B0", "20261129-122049-B0_plain_llm-5df6aa", "B0", "B0"),
    ("B2", "20261129-122235-B2_fixed_rag-2f7ccc", "B2", "B2"),
    ("NR", "20261129-130515-Ablation_no_reflect-fb9208", "无反思补搜", "无反思补搜"),
    ("R1", "20261129-123029-Ours_full-125e95", "Run 1", "Run 1"),
    ("R2", "20261129-124921-Ours_full-8681d1", "Run 2", "Run 2"),
    ("R3", "20261130-065147-Ours_full-195f88", "Run 3", "Run 3"),
    ("R4", "20261130-152925-Ours_full-37d363", "Run 4", "Run 4"),
]


def load(run_dir, name):
    with open(os.path.join(EVAL, run_dir, name), encoding="utf-8") as f:
        return json.load(f)


def pct(x, nd=1):
    return f"{x * 100:.{nd}f}\\%"


rows = []
detail_by_key = {}
for key, run_dir, label, axis in GROUPS:
    s = load(run_dir, "summary.json")
    d = load(run_dir, "details.json")
    m = load(run_dir, "manifest.json")
    detail_by_key[key] = {x["task_id"]: x for x in d}
    n_q = sum(1 for x in d if x["error"] is None and not x["abstained"])
    n_abs_ok = sum(1 for x in d if x["abstention_correct"])
    rows.append(
        dict(
            key=key,
            run_id=run_dir,
            label=label,
            axis=axis,
            llm=m.get("llm_model", ""),
            verifier=m.get("verifier_model", ""),
            total=s["total_tasks"],
            failures=s["failure_count"],
            completion=s["task_completion_rate"],
            citation=s["mean_citation_validity"],
            support=s["mean_claim_support"],
            coverage=s["mean_sub_question_coverage"],
            abstain_acc=s["abstention_accuracy"],
            abstain_ok=n_abs_ok,
            invalid=s["mean_invalid_citations"],
            iters=s["mean_iterations"],
            p50=s["latency_p50_ms"] / 1000,
            p95=s["latency_p95_ms"] / 1000,
            tokens=s["mean_tokens"],
            n_quality=n_q,
        )
    )

os.makedirs(OUT_DATA, exist_ok=True)
os.makedirs(OUT_TAB, exist_ok=True)

# ---- CSV used by pgfplots (percentages 0-100) ----
with open(os.path.join(OUT_DATA, "eval_summary.csv"), "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["axis", "citation", "support", "coverage", "abstain", "n"])
    for r in rows:
        if r["key"] == "B0":  # fixed placeholders in the harness (0 / 0 / 0.5), not measured
            w.writerow([r["axis"], "nan", "nan", "nan", round(r["abstain_acc"] * 100, 2), "nan"])
            continue
        w.writerow(
            [r["axis"], round(r["citation"] * 100, 2), round(r["support"] * 100, 2),
             round(r["coverage"] * 100, 2), round(r["abstain_acc"] * 100, 2), r["n_quality"]]
        )

# ---- Table 5-1 ----
lines = []
for r in rows:
    star = "$^{*}$" if r["key"] == "R3" else ""
    if r["key"] == "B0":
        b0 = [r["label"], f"{r['total'] - r['failures']}/{r['total']}", "--", "--", "--",
              f"{pct(r['abstain_acc'], 2)} ({r['abstain_ok']}/{r['total']})", "--", f"{r['p50']:.1f} / {r['p95']:.1f}"]
        lines.append(" & ".join(b0) + r" \\")
        continue
    lines.append(
        " & ".join(
            [
                r["label"],
                f"{r['total'] - r['failures']}/{r['total']}",
                pct(r["citation"], 2) + star,
                pct(r["support"], 2) + star,
                pct(r["coverage"], 2) + star,
                f"{pct(r['abstain_acc'], 2)} ({r['abstain_ok']}/{r['total']})",
                str(r["n_quality"]),
                f"{r['p50']:.1f} / {r['p95']:.1f}",
            ]
        )
        + r" \\"
    )
with open(os.path.join(OUT_TAB, "tab_eval_rows.tex"), "w", encoding="utf-8") as f:
    f.write("\n".join(lines) + "\n")

# ---- Run id / model table (appendix style) ----
lines = []
for r in rows:
    model = r["llm"]
    ver = r["verifier"] or ("同主模型" if r["key"] in {"R1", "R2", "NR"} else "无")
    lines.append(
        " & ".join(
            [r["label"], r"\texttt{" + r["run_id"].replace("_", r"\_") + "}", model.replace("_", r"\_"), ver.replace("_", r"\_")]
        )
        + r" \\"
    )
with open(os.path.join(OUT_TAB, "tab_runs_rows.tex"), "w", encoding="utf-8") as f:
    f.write("\n".join(lines) + "\n")

# ---- Deltas between runs (as stored in the gate comparison file) ----
def delta_row(name, a, b):
    ra = next(x for x in rows if x["key"] == a)
    rb = next(x for x in rows if x["key"] == b)

    def d(k):
        return (rb[k] - ra[k]) * 100

    def sg(v):
        return f"{v:+.2f}"

    return " & ".join(
        [name, sg(d("citation")), sg(d("support")), sg(d("coverage")), sg(d("abstain_acc")),
         f"{rb['p50'] - ra['p50']:+.1f}"]
    ) + r" \\"

with open(os.path.join(OUT_TAB, "tab_delta_rows.tex"), "w", encoding="utf-8") as f:
    f.write(
        "\n".join(
            [
                delta_row(r"B2 $\to$ R2", "B2", "R2"),
                delta_row(r"NR $\to$ R2", "NR", "R2"),
                delta_row(r"R1 $\to$ R2", "R1", "R2"),
                delta_row(r"R2 $\to$ R4", "R2", "R4"),
            ]
        )
        + "\n"
    )

# ---- Per-task coverage: no-reflect vs Run 2 (tasks answered in both) ----
with open(os.path.join(OUT_DATA, "cov_nr_r2.csv"), "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["task", "nr", "r2"])
    for i in range(1, 13):
        t = f"T{i:02d}"
        a = detail_by_key["NR"][t]
        b = detail_by_key["R2"][t]
        if a["abstained"] or b["abstained"]:
            continue
        w.writerow([t, round(a["sub_question_coverage"] * 100, 1), round(b["sub_question_coverage"] * 100, 1)])

# ---- Run 4 per-task table ----
cat_zh = {"lookup": "查找", "comparison": "对比", "metric_check": "指标核查", "conflict": "分歧", "unanswerable": "不可答"}
lines = []
for t in sorted(detail_by_key["R4"]):
    x = detail_by_key["R4"][t]
    status = "拒答" if x["abstained"] else "作答"
    if x["abstained"]:
        cit = clm = cov = "--"
    else:
        cit = f"{x['citation_validity_rate'] * 100:.0f}\\%"
        clm = f"{x['claim_support_rate'] * 100:.1f}\\%"
        cov = f"{x['sub_question_coverage'] * 100:.0f}\\%"
    lines.append(
        " & ".join(
            [t, cat_zh.get(x["category"], x["category"]), status, str(x["evidences_count"]), str(x["iterations"]),
             cit, clm, cov, f"{x['latency_ms'] / 1000:.1f}", x["stop_reason"].replace("_", r"\_")]
        )
        + r" \\"
    )
with open(os.path.join(OUT_TAB, "tab_run4_rows.tex"), "w", encoding="utf-8") as f:
    f.write("\n".join(lines) + "\n")

# ---- Run 1 -> Run 2 task level rows (selected tasks) ----
sel = ["T03", "T04", "T07", "T13"]
lines = []
for t in sel:
    a = detail_by_key["R1"][t]
    b = detail_by_key["R2"][t]
    lines.append(
        " & ".join(
            [
                t,
                f"{a['citation_validity_rate'] * 100:.1f}\\%",
                f"{b['citation_validity_rate'] * 100:.1f}\\%",
                f"{a['claim_support_rate'] * 100:.1f}\\%",
                f"{b['claim_support_rate'] * 100:.1f}\\%",
            ]
        )
        + r" \\"
    )
with open(os.path.join(OUT_TAB, "tab_r1r2_rows.tex"), "w", encoding="utf-8") as f:
    f.write("\n".join(lines) + "\n")

# ---- GPU memory samples ----
shutil.copyfile(os.path.join(V3, "resource-sampling.csv"), os.path.join(OUT_DATA, "gpu.csv"))

# ---- Quick printout for cross-checking against the text ----
for r in rows:
    print(
        r["key"], f"done={r['total'] - r['failures']}/{r['total']}", f"cit={r['citation']:.4f}",
        f"sup={r['support']:.4f}", f"cov={r['coverage']:.4f}", f"abs={r['abstain_ok']}/16",
        f"n={r['n_quality']}", f"p50={r['p50']:.1f}", f"p95={r['p95']:.1f}", f"inv={r['invalid']}",
    )


# ---- Wrap the row files into complete tabular environments ----
def wrap(name, colspec, header, size=""):
    with open(os.path.join(OUT_TAB, f"{name}_rows.tex"), encoding="utf-8") as f:
        body = f.read().strip("\n")
    text = "\\begin{tabular}{" + colspec + "}\n\\toprule\n" + header + " \\\\\n\\midrule\n" + body + "\n\\bottomrule\n\\end{tabular}\n"
    with open(os.path.join(OUT_TAB, f"{name}.tex"), "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


wrap("tab_eval", "lccccccc", "组别 & 完成 & 引文有效率 & 论断支持率 & 覆盖率 & 拒答判断正确率 & $n$ & P50 / P95 (s)")
wrap("tab_delta", "lccccc", "比较 & 引文有效率 & 论断支持率 & 覆盖率 & 拒答判断 & P50 耗时")
wrap("tab_r1r2", "lcccc", "题号 & Run 1 引文有效率 & Run 2 引文有效率 & Run 1 论断支持率 & Run 2 论断支持率")
wrap("tab_run4", "llcccccccl", "题号 & 类别 & 状态 & 证据数 & 补搜 & 引文有效率 & 论断支持率 & 覆盖率 & 耗时 (s) & 停止原因")
print("wrapped tables")
