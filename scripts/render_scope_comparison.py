"""Render the C03/E02 comparison at 1800 × 700 from the saved verification record."""

import json
import textwrap
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FOLDER = Path(__file__).resolve().parents[1] / "docs/competition-evidence/sprint-v2"
FONT = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"


def main():
    case = json.loads((FOLDER / "scope-case.json").read_text())
    image = Image.new("RGB", (1800, 700), "#f6f9fa")
    draw = ImageDraw.Draw(image)

    def write(pos, text, size, color="#143d4c"):
        font = ImageFont.truetype(FONT, size, index=2)
        right, bottom = draw.textbbox(pos, text, font=font)[2:]
        if right > 1740 or bottom > 660:
            raise ValueError(f"Text exceeds the figure margins: {text}")
        draw.text(pos, text, font=font, fill=color)

    write((60, 48), "同一句 6G 运维论断，为什么要降级？", 54)
    write((63, 143), f"{case['job']}   /   {case['claim']} → {case['evidence']}", 31)
    panels = [
        (
            60,
            "历史报告的判定",
            case["historical_verdict"],
            "#88602e",
            "原论断用 LoRA 的实验推断 6G 运维中的时延与准确性权衡。",
        ),
        (
            920,
            "当前核验器重跑",
            f"{case['current']['verdict']} / {case['current']['issue_type']}",
            "#166766",
            case["current"]["text"],
        ),
    ]
    for x, heading, label, color, body in panels:
        draw.rounded_rectangle(
            (x, 237, x + 815, 550), radius=20, fill="white", outline="#ccdddf", width=2
        )
        write((x + 32, 261), heading, 31)
        write((x + 32, 325), label, 39, color)
        for j, line in enumerate(textwrap.wrap(body, width=23)):
            write((x + 32, 416 + j * 52), line, 30)
    write((62, 599), f"来源论文  {case['paper']}", 25)
    image.save(FOLDER / "scope-comparison.png")


if __name__ == "__main__":
    main()
