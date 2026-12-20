# ChromaType Python Corpus: real-world async service, typing, dataclasses, & adversarial lexing
from __future__ import annotations

import asyncio
import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Generic, Iterator, Optional, TypeVar

T = TypeVar("T")
MAX_RETRIES: int = 5
DEFAULT_TIMEOUT: float = 12.5
HEX_MASK = 0xDEAD_BEEF
BIN_FLAGS = 0b1010_0101
OCT_MODE = 0o755
SCI_EPSILON = 1.5e-6


@dataclass(frozen=True, slots=True)
class FontArtifact:
    family_name: str
    size_bytes: int
    languages: tuple[str, ...]
    checksum: Optional[str] = None
    metadata: dict[str, Any] = field(default_factory=dict)

    @property
    def size_kb(self) -> float:
        return round(self.size_bytes / 1024.0, 2)

    @classmethod
    def from_json(cls, raw: str) -> FontArtifact:
        payload = json.loads(raw)
        return cls(
            family_name=str(payload["family"]),
            size_bytes=int(payload["bytes"]),
            languages=tuple(payload.get("languages", ())),
            checksum=payload.get("checksum"),
        )


class CompilerError(RuntimeError):
    """Single-line docstring with 'quotes' and # not a comment."""

    def __init__(self, message: str, code: int = 500) -> None:
        super().__init__(message)
        self.code = code


class CacheStore(Generic[T]):
    def __init__(self, capacity: int = 128) -> None:
        self._items: dict[str, T] = {}
        self._capacity = capacity

    def get(self, key: str, default: Optional[T] = None) -> Optional[T]:
        if key not in self._items:
            return default
        return self._items[key]

    def put(self, key: str, value: T) -> bool:
        if len(self._items) >= self._capacity and key not in self._items:
            return False
        self._items[key] = value
        return True

    def __len__(self) -> int:
        return len(self._items)

    def __iter__(self) -> Iterator[str]:
        yield from self._items.keys()


async def fetch_manifest(url: str, retries: int = MAX_RETRIES) -> dict[str, Any]:
    # Comment with apostrophe: don't break, can't leak "quotes" or def foo():
    attempt = 0
    while attempt < retries:
        attempt += 1
        try:
            await asyncio.sleep(0.05 * attempt)
            if url.startswith("https://"):
                return {"url": url, "ok": True, "attempt": attempt, "error": None}
            raise CompilerError(f"Unsupported scheme for {url}", code=400)
        except CompilerError as exc:
            if exc.code == 400 or attempt >= retries:
                raise
        finally:
            pass
    return {"ok": False}


def classify_status(code: int, body: str) -> str:
    match code:
        case 200 | 201:
            return "ok"
        case 404:
            return "not_found"
        case c if c >= 500:
            return f"server_error:{c}"
        case _:
            return "unknown"


def transform_records(records: list[dict[str, int]], threshold: int = 10) -> list[int]:
    # Lambdas, comprehensions, ternary expressions, and boolean operators
    is_valid: Callable[[int], bool] = lambda n: n is not None and n >= threshold
    filtered = [r["score"] for r in records if is_valid(r.get("score", 0))]
    scaled = [x * 2 if x > 50 else x + 1 for x in filtered]
    assert all(v > 0 for v in scaled), "expected positive values"
    return sorted(scaled, reverse=True)


def adversarial_literals(path: Path) -> tuple[str, ...]:
    escaped_dq = "say \"hello\" and C:\\Users\\dev\\ # not a comment"
    escaped_sq = 'don\'t fail on "double" or # hash'
    raw_pattern = r"^[A-Za-z_][A-Za-z0-9_]*\s*=\s*\d+$"
    byte_header = b"OTTO\x00\x01"
    f_label = f"path={path.name} len={len(str(path)) + 1}"
    triple_single = '''inline triple single with "quotes" and # hash'''
    triple_double = """inline triple double with 'quotes' and # hash"""
    compiled = re.compile(raw_pattern)
    # Identifier boundary checks: keywords inside identifiers must stay plain
    def_count = 1
    class_name = "Font"
    return_value = True if def_count != 0 and not False else None
    in_bounds = 0 <= def_count < 100
    is_same = return_value is True or byte_header is not None
    del def_count
    return (escaped_dq, escaped_sq, f_label, triple_single, triple_double, str(compiled), class_name, str(in_bounds and is_same))
