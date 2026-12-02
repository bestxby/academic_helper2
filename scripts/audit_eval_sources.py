"""Read an evaluation work directory and record the actual evidence years and verdicts."""

import argparse
import json
import re
import sqlite3
from collections import Counter
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("work", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    reports = []
    for task in sorted(args.work.glob("eval_*.db")):
        with sqlite3.connect(task.resolve().as_uri() + "?mode=ro", uri=True) as db:
            db.row_factory = sqlite3.Row
            job = db.execute(
                "SELECT job_id,year_from,year_to,status,stop_reason FROM jobs LIMIT 1"
            ).fetchone()
            if not job:
                continue
            sources = db.execute(
                """SELECT DISTINCT p.title,p.year,p.doi,p.arxiv_id,e.verified_status
                   FROM evidences e JOIN papers p USING(paper_id)
                   WHERE e.job_id=? ORDER BY p.title""",
                (job["job_id"],),
            ).fetchall()
            year_from, year_to = job["year_from"], job["year_to"]
            outside = []
            if year_from is not None or year_to is not None:
                outside = [
                    source["title"]
                    for source in sources
                    if source["year"] is None
                    or (year_from is not None and source["year"] < year_from)
                    or (year_to is not None and source["year"] > year_to)
                ]
            verdicts = Counter(
                row["verdict"]
                for row in db.execute("SELECT verdict FROM claims WHERE job_id=?", (job["job_id"],))
            )
            upstream = set()
            for (payload,) in db.execute(
                "SELECT payload_json FROM job_events WHERE job_id=? AND stage='retriever'",
                (job["job_id"],),
            ):
                for error in json.loads(payload).get("source_errors", []):
                    source, _, message = error.partition(":")
                    status = re.search(r"\b(?:429|500|502|503|504)\b", message)
                    upstream.add(f"{source} {status[0] if status else 'error'}")
            reports.append(
                dict(
                    task=task.stem.split("_", 1)[1],
                    **dict(job),
                    evidence=[dict(source) for source in sources],
                    verdicts=dict(verdicts),
                    outside_year_window=outside,
                    upstream_diagnostics=sorted(upstream),
                )
            )
    args.output.write_text(json.dumps(reports, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
