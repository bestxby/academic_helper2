# ruff: noqa: E501
import json
from pathlib import Path
from typing import Any

HTML_TEMPLATE = """<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>ResearchPilot 2.0 离线评测对比报告</title>
<style>
  body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:24px;}
  .wrap{max-width:1180px;margin:0 auto;}
  h1{font-size:22px;margin:0 0 6px;}
  .sub{color:#64748b;font-size:13px;margin-bottom:20px;}
  .card{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:18px;margin-bottom:18px;box-shadow:0 1px 2px rgba(15,23,42,.04);}
  table{width:100%;border-collapse:collapse;font-size:13px;}
  th,td{padding:10px 12px;border-bottom:1px solid #f1f5f9;text-align:left;}
  th{background:#f8fafc;color:#475569;font-weight:600;}
  .num{text-align:right;font-family:ui-monospace,monospace;}
  .bar-bg{width:100px;height:8px;background:#e2e8f0;border-radius:999px;display:inline-block;vertical-align:middle;margin-left:8px;overflow:hidden;}
  .bar-fill{height:100%;background:#1d4ed8;border-radius:999px;}
  .pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;background:#eff6ff;color:#1d4ed8;}
</style>
</head>
<body>
<div class="wrap">
  <h1>研途 ResearchPilot 2.0 · 可复现评测对比报告</h1>
  <div class="sub" id="meta"></div>
  <div class="card">
    <h2 style="font-size:16px;margin:0 0 12px;">实验组总体指标对比</h2>
    <div class="sub">有效率、论断支持率、子问题覆盖率仅统计未失败且未拒答的任务。完成率和拒答准确率按整组计算。</div>
    <table id="summary-table"></table>
  </div>
  <div class="card">
    <h2 style="font-size:16px;margin:0 0 12px;">单题明细追踪（按最新实验组）</h2>
    <table id="detail-table"></table>
  </div>
</div>
<script id="report-data" type="application/json">__REPORT_DATA__</script>
<script>
const data = JSON.parse(document.getElementById('report-data').textContent);
document.getElementById('meta').textContent =
  `评测集 SHA-256: ${data.eval_set_sha256 || '-'} | 实验组数: ${data.runs.length}`;
const pct = (v) => `${(Number(v || 0) * 100).toFixed(1)}%`;
const bar = (v) => `<span class="bar-bg"><span class="bar-fill" style="width:${Math.min(100,Math.max(0,Math.round(Number(v||0)*100)))}%"></span></span>`;
const sHead = `<thead><tr>
  <th>实验组</th><th>Run ID</th><th>模型</th>
  <th class="num">任务完成率</th><th class="num">失败 / 计入质量指标</th><th class="num">引用有效率</th>
  <th class="num">论断支持率</th><th class="num">子问题覆盖率</th>
  <th class="num">拒答准确率</th><th class="num">P50/P95(ms)</th>
</tr></thead>`;
const sBody = data.runs.map(r => `<tr>
  <td><span class="pill">${r.manifest.group}</span></td>
  <td style="font-family:monospace;font-size:12px;">${r.manifest.run_id}</td>
  <td>${r.manifest.llm_model}${r.manifest.verifier_model ? " / 核验 "+r.manifest.verifier_model : ""}</td>
  <td class="num">${pct(r.summary.task_completion_rate)}${bar(r.summary.task_completion_rate)}</td>
  <td class="num">${r.summary.failure_count} / ${r.details.filter(d => d.error == null && !d.abstained).length}</td>
  <td class="num">${pct(r.summary.mean_citation_validity)}${bar(r.summary.mean_citation_validity)}</td>
  <td class="num">${pct(r.summary.mean_claim_support)}${bar(r.summary.mean_claim_support)}</td>
  <td class="num">${pct(r.summary.mean_sub_question_coverage)}${bar(r.summary.mean_sub_question_coverage)}</td>
  <td class="num">${pct(r.summary.abstention_accuracy)}</td>
  <td class="num">${r.summary.latency_p50_ms} / ${r.summary.latency_p95_ms}</td>
</tr>`).join('');
document.getElementById('summary-table').innerHTML = sHead + `<tbody>${sBody}</tbody>`;

const latest = data.runs[data.runs.length - 1];
if (latest && latest.details) {
  const dHead = `<thead><tr>
    <th>Task ID</th><th>类别</th><th>状态</th><th class="num">证据数</th>
    <th class="num">迭代轮次</th><th class="num">引用有效率</th>
    <th class="num">论断支持率</th><th class="num">耗时(ms)</th><th>停止原因</th>
  </tr></thead>`;
  const dBody = latest.details.map(d => `<tr>
    <td style="font-family:monospace;">${d.task_id}</td>
    <td>${d.category}</td>
    <td>${d.error ? 'FAILED' : (d.abstained ? 'ABSTAIN' : 'OK')}</td>
    <td class="num">${d.evidences_count}</td>
    <td class="num">${d.iterations}</td>
    <td class="num">${pct(d.citation_validity_rate)}</td>
    <td class="num">${pct(d.claim_support_rate)}</td>
    <td class="num">${d.latency_ms}</td>
    <td>${d.stop_reason || '-'}</td>
  </tr>`).join('');
  document.getElementById('detail-table').innerHTML = dHead + `<tbody>${dBody}</tbody>`;
}
</script>
</body>
</html>
"""


def render_comparison_html(run_dirs: list[Path], out_path: Path) -> Path:
    runs: list[dict[str, Any]] = []
    eval_sha = ""
    for rdir in run_dirs:
        manifest = json.loads((rdir / "manifest.json").read_text("utf-8"))
        summary = json.loads((rdir / "summary.json").read_text("utf-8"))
        details = json.loads((rdir / "details.json").read_text("utf-8"))
        eval_sha = eval_sha or manifest.get("eval_set_sha256", "")
        runs.append({"manifest": manifest, "summary": summary, "details": details})

    payload = json.dumps({"eval_set_sha256": eval_sha, "runs": runs}, ensure_ascii=False)
    safe_payload = payload.replace("</", "<\\/")
    html = HTML_TEMPLATE.replace("__REPORT_DATA__", safe_payload)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(html, encoding="utf-8")
    return out_path
