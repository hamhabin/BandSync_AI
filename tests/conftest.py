"""Shared pytest configuration and fixtures for BandSync AI (SPEC.md §11)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="session")
def sample_analyze_payload() -> dict[str, Any]:
    path = REPO_ROOT / "docs" / "fixtures" / "sample_analyze.json"
    return json.loads(path.read_text(encoding="utf-8"))
