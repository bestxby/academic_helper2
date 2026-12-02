import re
import unicodedata

import jieba

STOPWORDS = {
    "的", "了", "和", "与", "及", "在", "是", "对", "中", "为", "等", "也", "都", "就", "而",
    "或", "由", "被", "从", "向", "把", "将", "让", "使", "可以", "进行", "基于", "一种",
    "a", "an", "the", "and", "or", "of", "in", "on", "for", "to", "with", "by", "from", "as",
    "is", "are", "was", "were", "be", "this", "that", "these", "those", "we", "our", "using",
}

TOKEN_SAFE_RE = re.compile(r"[a-z0-9\u4e00-\u9fff_]+")


def normalize_text(text: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", text).split())


def tokenize_for_index(text: str) -> str:
    norm = normalize_text(text).lower()
    raw_tokens = jieba.cut_for_search(norm)
    kept: list[str] = []
    for tok in raw_tokens:
        t = tok.strip()
        if not t or t in STOPWORDS:
            continue
        if TOKEN_SAFE_RE.search(t):
            kept.append(t)
    return " ".join(kept)


def build_fts5_query(query: str, max_terms: int = 24) -> str | None:
    norm = normalize_text(query).lower()
    raw_tokens = jieba.cut_for_search(norm)
    seen: set[str] = set()
    terms: list[str] = []
    for tok in raw_tokens:
        cleaned = "".join(TOKEN_SAFE_RE.findall(tok.strip()))
        if not cleaned or cleaned in STOPWORDS or cleaned in seen:
            continue
        seen.add(cleaned)
        escaped = cleaned.replace('"', "")
        if escaped:
            terms.append(f'"{escaped}"')
        if len(terms) >= max_terms:
            break
    if not terms:
        return None
    return " OR ".join(terms)
