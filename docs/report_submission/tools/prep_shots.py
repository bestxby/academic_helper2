"""Copy the project's own screenshots into fig/shots and crop frames from the demo
video (subtitle band and the account area at the bottom of the sidebar are cut off)."""
import os
import shutil

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SUB = os.path.dirname(HERE)
ROOT = os.path.abspath(os.path.join(SUB, "..", ".."))
OUT = os.path.join(SUB, "fig", "shots")
EX = os.path.join(ROOT, "client", "public", "examples", "screenshots")
V2 = os.path.join(ROOT, "docs", "competition-evidence", "sprint-v2")
FRAMES = os.environ.get("FRAME_DIR", "")

os.makedirs(OUT, exist_ok=True)
copies = {
    os.path.join(EX, "01-workbench-home.png"): "home.png",
    os.path.join(EX, "02-report-pipeline.png"): "report.png",
    os.path.join(EX, "03-evidence-drawer.png"): "drawer.png",
    os.path.join(EX, "04-verify-and-matrix.png"): "verify.png",
    os.path.join(EX, "05-library-search.png"): "library.png",
    os.path.join(EX, "06-writing-export.png"): "writing.png",
    os.path.join(V2, "workbench-before-1024.png"): "wb_before.png",
    os.path.join(V2, "workbench-1024.png"): "wb_after.png",
    os.path.join(V2, "report-abstention.png"): "abstain.png",
    os.path.join(V2, "report-positive.png"): "positive.png",
    os.path.join(V2, "scope-before.png"): "scope_job.png",
}
for src, dst in copies.items():
    shutil.copyfile(src, os.path.join(OUT, dst))
    print("copied", dst)

frames = {
    "v_login_04s_raw.png": "login.png",
    "v_repro_38s_raw.png": "repro.png",
    "v_slides_49s_raw.png": "slides.png",
    "v_gbt_70s_raw.png": "citefmt.png",
    "v_cite_54s_raw.png": "evidence_modal.png",
}
if FRAMES:
    for src, dst in frames.items():
        p = os.path.join(FRAMES, src)
        im = Image.open(p).convert("RGB").crop((0, 0, 1920, 948)).resize((1440, 711), Image.LANCZOS)
        im.save(os.path.join(OUT, dst), optimize=True)
        print("cropped", dst, im.size)
else:
    print("FRAME_DIR not set; keeping existing video frame crops in fig/shots")
