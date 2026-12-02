import hashlib
import re
from dataclasses import dataclass

from app.retrieval.pdf_parser import ParsedDocument, ParsedSection

SENTENCE_BOUNDARY_RE = re.compile(r"[。！？；.!?;]\s*|\n")


@dataclass(slots=True)
class ChunkBlock:
    chunk_id: str
    parent_id: str | None
    level: int
    ord: int
    page_no: int | None
    section: str
    char_start: int
    char_end: int
    content: str


def _make_chunk_id(paper_id: str, level: int, ord_idx: int, content: str) -> str:
    raw = f"{paper_id}\0{level}\0{ord_idx}\0{content}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:24]


def _resolve_page(section: ParsedSection, char_start: int, char_end: int) -> int | None:
    if not section.page_spans:
        return section.page_start
    mid = (char_start + char_end) // 2
    for s, e, pno in section.page_spans:
        if s <= mid <= e:
            return pno
    return section.page_start


def _atomic_spans(text: str) -> list[tuple[int, int, bool]]:
    """Detect fenced code blocks and contiguous markdown tables so they are not split."""
    lines = text.splitlines(keepends=True)
    spans: list[tuple[int, int, bool]] = []
    cursor = 0
    i = 0
    n = len(lines)

    plain_start: int | None = None
    while i < n:
        ln = lines[i]
        ln_len = len(ln)
        stripped = ln.strip()

        if stripped.startswith("```"):
            if plain_start is not None and plain_start < cursor:
                spans.append((plain_start, cursor, False))
                plain_start = None
            fence_start = cursor
            cursor += ln_len
            i += 1
            while i < n:
                nxt = lines[i]
                cursor += len(nxt)
                i += 1
                if nxt.strip().startswith("```"):
                    break
            spans.append((fence_start, cursor, True))
            continue

        if stripped.startswith("|") and stripped.endswith("|") and len(stripped) >= 3:
            if plain_start is not None and plain_start < cursor:
                spans.append((plain_start, cursor, False))
                plain_start = None
            tbl_start = cursor
            while i < n:
                cur_s = lines[i].strip()
                if cur_s.startswith("|") and cur_s.endswith("|"):
                    cursor += len(lines[i])
                    i += 1
                else:
                    break
            spans.append((tbl_start, cursor, True))
            continue

        if plain_start is None:
            plain_start = cursor
        cursor += ln_len
        i += 1

    if plain_start is not None and plain_start < len(text):
        spans.append((plain_start, len(text), False))
    return spans


def _segment_paragraphs(text: str, base_start: int, base_end: int) -> list[tuple[int, int]]:
    sub = text[base_start:base_end]
    segs: list[tuple[int, int]] = []
    pos = 0
    for m in re.finditer(r"\n[ \t]*\n+", sub):
        s = pos
        e = m.start()
        while s < e and sub[s].isspace():
            s += 1
        while e > s and sub[e - 1].isspace():
            e -= 1
        if e > s:
            segs.append((base_start + s, base_start + e))
        pos = m.end()
    s = pos
    e = len(sub)
    while s < e and sub[s].isspace():
        s += 1
    while e > s and sub[e - 1].isspace():
        e -= 1
    if e > s:
        segs.append((base_start + s, base_start + e))
    return segs


def _hard_split_range(text: str, start: int, end: int, hard_max: int) -> list[tuple[int, int]]:
    out: list[tuple[int, int]] = []
    cur = start
    while cur < end:
        if end - cur <= hard_max:
            out.append((cur, end))
            break
        window = text[cur : cur + hard_max]
        split_at = -1
        for m in SENTENCE_BOUNDARY_RE.finditer(window):
            if m.end() >= max(80, hard_max // 3):
                split_at = m.end()
        if split_at <= 0:
            split_at = hard_max
        piece_end = cur + split_at
        while piece_end > cur and text[piece_end - 1].isspace():
            piece_end -= 1
        if piece_end <= cur:
            piece_end = cur + hard_max
        out.append((cur, piece_end))
        cur = piece_end
        while cur < end and text[cur].isspace():
            cur += 1
    return out


def _pack_ranges(
    text: str,
    ranges: list[tuple[int, int, bool]],
    max_size: int,
    hard_max: int,
) -> list[tuple[int, int]]:
    expanded: list[tuple[int, int, bool]] = []
    for s, e, is_atomic in ranges:
        if is_atomic or (e - s) <= hard_max:
            expanded.append((s, e, is_atomic))
        else:
            for hs, he in _hard_split_range(text, s, e, hard_max):
                expanded.append((hs, he, False))

    packed: list[tuple[int, int]] = []
    cur_s: int | None = None
    cur_e: int | None = None
    for s, e, is_atomic in expanded:
        if is_atomic:
            if cur_s is not None and cur_e is not None:
                packed.append((cur_s, cur_e))
                cur_s = cur_e = None
            packed.append((s, e))
            continue

        if cur_s is None or cur_e is None:
            cur_s, cur_e = s, e
        elif (e - cur_s) <= max_size:
            cur_e = e
        else:
            packed.append((cur_s, cur_e))
            cur_s, cur_e = s, e

    if cur_s is not None and cur_e is not None:
        packed.append((cur_s, cur_e))
    return packed


def split_document(
    paper_id: str,
    parsed_doc: ParsedDocument,
    parent_max_chars: int = 2400,
    child_max_chars: int = 450,
    child_hard_max: int = 850,
) -> list[ChunkBlock]:
    chunks: list[ChunkBlock] = []
    parent_ord = 0
    child_ord = 0

    for sec in parsed_doc.sections:
        sec_text = sec.text
        if not sec_text.strip():
            continue

        raw_spans = _atomic_spans(sec_text)
        unit_ranges: list[tuple[int, int, bool]] = []
        for s, e, is_atomic in raw_spans:
            if is_atomic:
                unit_ranges.append((s, e, True))
            else:
                for ps, pe in _segment_paragraphs(sec_text, s, e):
                    unit_ranges.append((ps, pe, False))

        if not unit_ranges:
            continue

        # Build parent ranges inside section text
        parent_ranges = _pack_ranges(
            sec_text,
            unit_ranges,
            max_size=parent_max_chars,
            hard_max=max(parent_max_chars, child_hard_max),
        )

        for p_start, p_end in parent_ranges:
            p_content = sec_text[p_start:p_end]
            if not p_content.strip():
                continue
            p_page = _resolve_page(sec, p_start, p_end)
            parent_id = _make_chunk_id(paper_id, 0, parent_ord, p_content)
            chunks.append(
                ChunkBlock(
                    chunk_id=parent_id,
                    parent_id=None,
                    level=0,
                    ord=parent_ord,
                    page_no=p_page,
                    section=sec.section,
                    char_start=p_start,
                    char_end=p_end,
                    content=p_content,
                )
            )
            parent_ord += 1

            sub_units = [
                (max(s, p_start), min(e, p_end), is_atom)
                for s, e, is_atom in unit_ranges
                if e > p_start and s < p_end
            ]
            if not sub_units:
                sub_units = [(p_start, p_end, False)]

            child_ranges = _pack_ranges(
                sec_text,
                sub_units,
                max_size=child_max_chars,
                hard_max=child_hard_max,
            )
            for c_start, c_end in child_ranges:
                c_content = sec_text[c_start:c_end]
                if not c_content.strip():
                    continue
                c_page = _resolve_page(sec, c_start, c_end)
                c_id = _make_chunk_id(paper_id, 1, child_ord, c_content)
                chunks.append(
                    ChunkBlock(
                        chunk_id=c_id,
                        parent_id=parent_id,
                        level=1,
                        ord=child_ord,
                        page_no=c_page,
                        section=sec.section,
                        char_start=c_start,
                        char_end=c_end,
                        content=c_content,
                    )
                )
                child_ord += 1

    return chunks


def build_abstract_chunks(paper_id: str, title: str, abstract: str) -> list[ChunkBlock]:
    body = abstract.strip() or title.strip()
    if not body:
        return []
    parent_id = _make_chunk_id(paper_id, 0, 0, body)
    child_id = _make_chunk_id(paper_id, 1, 0, body)
    return [
        ChunkBlock(
            chunk_id=parent_id,
            parent_id=None,
            level=0,
            ord=0,
            page_no=None,
            section="Abstract",
            char_start=0,
            char_end=len(body),
            content=body,
        ),
        ChunkBlock(
            chunk_id=child_id,
            parent_id=parent_id,
            level=1,
            ord=0,
            page_no=None,
            section="Abstract",
            char_start=0,
            char_end=len(body),
            content=body,
        ),
    ]
