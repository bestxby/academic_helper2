import hashlib
import re
import statistics
from dataclasses import dataclass, field
from pathlib import Path

import pymupdf

SECTION_HEADING_RE = re.compile(
    r"^(?:"
    r"(?:abstract|introduction|background|related\s+work|preliminaries|"
    r"methodology|methods?|approach|architecture|system\s+design|"
    r"experiments?|experimental\s+setup|evaluation|results?|analysis|"
    r"discussion|limitations?|conclusion(?:s)?|future\s+work|references|acknowledg(?:e)?ments?)"
    r"|\d+(?:\.\d+){0,3}\.?\s+[A-Z\u4e00-\u9fff][^\n]{1,80}"
    r"|[IVX]+\.\s+[A-Z][^\n]{1,80}"
    r"|[一二三四五六七八九十]+[、.]\s*[^\n]{1,60}"
    r"|\d{2}\s*/\s*[^\n]{1,40}"
    r")$",
    re.IGNORECASE,
)


@dataclass(slots=True)
class TextBlockInfo:
    text: str
    bbox: tuple[float, float, float, float]
    max_font_size: float
    is_bold: bool
    page_no: int


@dataclass(slots=True)
class ParsedPage:
    page_no: int
    text: str
    blocks: list[TextBlockInfo] = field(default_factory=list)


@dataclass(slots=True)
class ParsedSection:
    page_start: int
    page_end: int
    section: str
    text: str
    # (char_start_in_section, char_end_in_section, page_no)
    page_spans: list[tuple[int, int, int]] = field(default_factory=list)


@dataclass(slots=True)
class ParsedDocument:
    pages: list[ParsedPage]
    sections: list[ParsedSection]
    full_text: str
    page_count: int
    is_scanned: bool
    quality_warning: str | None
    doc_hash: str


def _clean_block_text(raw: str) -> str:
    # Fix soft line-break hyphenation while keeping paragraph structure clean
    lines = [ln.strip() for ln in raw.splitlines() if ln.strip()]
    if not lines:
        return ""
    joined: list[str] = []
    for ln in lines:
        if joined and joined[-1].endswith("-") and len(joined[-1]) > 2 and ln[0:1].islower():
            joined[-1] = joined[-1][:-1] + ln
        else:
            joined.append(ln)
    return " ".join(joined)


def _sort_two_column_blocks(
    blocks: list[TextBlockInfo], page_width: float
) -> list[TextBlockInfo]:
    if len(blocks) < 4 or page_width <= 0:
        return sorted(blocks, key=lambda b: (round(b.bbox[1], 1), round(b.bbox[0], 1)))

    left = [b for b in blocks if b.bbox[2] <= page_width * 0.52]
    right = [b for b in blocks if b.bbox[0] >= page_width * 0.48]
    if len(left) >= 2 and len(right) >= 2:
        wide = [b for b in blocks if b not in left and b not in right]
        mid_y = min((b.bbox[1] for b in left + right), default=0.0)
        top_wide = sorted(
            [b for b in wide if b.bbox[1] <= mid_y + 20],
            key=lambda b: (round(b.bbox[1], 1), round(b.bbox[0], 1)),
        )
        bottom_wide = sorted(
            [b for b in wide if b.bbox[1] > mid_y + 20],
            key=lambda b: (round(b.bbox[1], 1), round(b.bbox[0], 1)),
        )
        left_sorted = sorted(left, key=lambda b: (round(b.bbox[1], 1), round(b.bbox[0], 1)))
        right_sorted = sorted(right, key=lambda b: (round(b.bbox[1], 1), round(b.bbox[0], 1)))
        return top_wide + left_sorted + right_sorted + bottom_wide

    return sorted(blocks, key=lambda b: (round(b.bbox[1], 1), round(b.bbox[0], 1)))


def _is_heading(block: TextBlockInfo, median_size: float) -> bool:
    txt = block.text.strip()
    if not txt or len(txt) > 80 or len(txt.split()) > 14:
        return False
    # Reject body sentences that contain mid-sentence punctuation or end with sentence punctuation
    if any(ch in txt for ch in ("。", "；", ";", "？", "?", "！", "!")):
        return False
    if txt.endswith((".", ",", "，", ":", "：")) and not re.match(
        r"^\d+(\.\d+)*\.", txt
    ):
        return False
    if SECTION_HEADING_RE.match(txt):
        return True
    if median_size > 0 and block.max_font_size >= median_size * 1.15 and len(txt) <= 50:
        if "，" not in txt and "," not in txt:
            return True
    if block.is_bold and len(txt) <= 50 and (
        re.match(r"^\d+(?:\.\d+)*\s+", txt) or txt.istitle()
    ):
        return True
    return False


def parse_pdf(pdf_path: Path) -> ParsedDocument:
    raw_bytes = pdf_path.read_bytes()
    doc_hash = hashlib.sha256(raw_bytes).hexdigest()

    pages: list[ParsedPage] = []
    all_font_sizes: list[float] = []

    with pymupdf.open(stream=raw_bytes, filetype="pdf") as doc:
        page_count = len(doc)
        for idx, page in enumerate(doc):
            page_no = idx + 1
            page_dict = page.get_text("dict")
            page_width = float(page.rect.width or 0.0)
            raw_blocks: list[TextBlockInfo] = []

            for blk in page_dict.get("blocks", []):
                if blk.get("type") != 0:
                    continue
                line_texts: list[str] = []
                max_sz = 0.0
                bold_flags = 0
                span_count = 0
                for line in blk.get("lines", []):
                    spans_text: list[str] = []
                    for sp in line.get("spans", []):
                        t = sp.get("text", "")
                        if t:
                            spans_text.append(t)
                            sz = float(sp.get("size", 0.0) or 0.0)
                            if sz > 0:
                                all_font_sizes.append(sz)
                                max_sz = max(max_sz, sz)
                            if int(sp.get("flags", 0)) & 16:
                                bold_flags += 1
                            span_count += 1
                    line_str = "".join(spans_text).strip()
                    if line_str:
                        line_texts.append(line_str)

                cleaned = _clean_block_text("\n".join(line_texts))
                if not cleaned:
                    continue
                bbox = tuple(float(v) for v in blk.get("bbox", (0, 0, 0, 0)))
                raw_blocks.append(
                    TextBlockInfo(
                        text=cleaned,
                        bbox=(bbox[0], bbox[1], bbox[2], bbox[3]),
                        max_font_size=max_sz,
                        is_bold=(span_count > 0 and bold_flags >= max(1, span_count // 2)),
                        page_no=page_no,
                    )
                )

            ordered = _sort_two_column_blocks(raw_blocks, page_width)
            page_text = "\n\n".join(b.text for b in ordered)
            pages.append(ParsedPage(page_no=page_no, text=page_text, blocks=ordered))

    full_text = "\n\n".join(p.text for p in pages if p.text.strip())
    total_chars = len(full_text.strip())
    is_scanned = page_count > 0 and (total_chars / page_count) < 80
    quality_warning = (
        "PDF 可提取文本过少，疑似扫描件或图片版，已降级为摘要级证据。"
        if is_scanned
        else None
    )

    median_size = statistics.median(all_font_sizes) if all_font_sizes else 0.0
    sections: list[ParsedSection] = []
    current_section = "Document"
    current_parts: list[tuple[str, int]] = []

    def _flush_section():
        if not current_parts:
            return
        buf: list[str] = []
        page_spans: list[tuple[int, int, int]] = []
        cursor = 0
        for part_text, pno in current_parts:
            if buf:
                buf.append("\n\n")
                cursor += 2
            start = cursor
            buf.append(part_text)
            cursor += len(part_text)
            page_spans.append((start, cursor, pno))
        sec_text = "".join(buf)
        if sec_text.strip():
            sections.append(
                ParsedSection(
                    page_start=current_parts[0][1],
                    page_end=current_parts[-1][1],
                    section=current_section,
                    text=sec_text,
                    page_spans=page_spans,
                )
            )

    for page in pages:
        for blk in page.blocks:
            if _is_heading(blk, median_size):
                _flush_section()
                current_section = blk.text.strip()
                current_parts = [(blk.text.strip(), page.page_no)]
            else:
                current_parts.append((blk.text, page.page_no))
    _flush_section()

    return ParsedDocument(
        pages=pages,
        sections=sections,
        full_text=full_text,
        page_count=page_count,
        is_scanned=is_scanned,
        quality_warning=quality_warning,
        doc_hash=doc_hash,
    )
