# 作品说明文档（LaTeX 源码与编译稿）

- `研途_ResearchPilot_2.0_作品说明文档.pdf`：当前编译生成的 PDF 正文（23 页，盲审脱敏版）。
- `main.tex`：报告主文件（`ctexart` + `TikZ` + `pgfplots` + `subcaption`）。
- `tools/gen_data.py`：从 `../competition-evidence/eval_runs/` 与 `../competition-evidence/sprint-v3/` 读取评测归档，生成 `fig/data/*.csv` 与 `fig/tables/*.tex`。
- `tools/prep_shots.py`：同步仓库内界面截图至 `fig/shots/`。

## 本地重新编译

```bash
cd docs/report_submission
python tools/gen_data.py
xelatex main.tex
xelatex main.tex
```
