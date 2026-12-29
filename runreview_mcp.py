"""Obrit's local, read-only adapter for RunReview's published classification pair."""
from collections import Counter
from hashlib import sha256
import json
from math import isclose
from pathlib import Path
from typing import Literal

from mcp.server.fastmcp import FastMCP

server = FastMCP("obrit-runreview", log_level="ERROR")
PROJECT = "public-traffic-class-weight"
ROOT = Path(__file__).resolve().parent.parent / "Personal_for_job" / "runreview" / "examples" / PROJECT / "experiments"
RunId = Literal["cnn-lstm-unweighted", "cnn-lstm-balanced"]
IDS = ("cnn-lstm-unweighted", "cnn-lstm-balanced")
PINS = {
    IDS[0]: "fb192c25143f0eb796a1e7828464beaa7cb04630ec8beb6ad9cb3c82c2f042eb",
    IDS[1]: "d171d9729b2fb442c4451f6909d6832d0a486d6122e2de696d3914a2182bb25c",
}


def read_public(run: str, name: str, expected: str) -> bytes:
    if run not in IDS or name not in ("run.json", "predictions.jsonl"):
        raise ValueError("unknown_id")
    file = ROOT / run / name
    if file.resolve(strict=True) != file or not file.is_file():
        raise ValueError("outside_public_example")
    with file.open("rb") as stream:
        raw = stream.read(1048577)
    if len(raw) > 1048576 or sha256(raw).hexdigest() != expected:
        raise ValueError("unverified_file")
    return raw


def load(run: str):
    if run not in IDS:
        raise ValueError("unknown_id")
    data = json.loads(read_public(run, "run.json", PINS[run]))
    if data["project_id"] != PROJECT or data["run_id"] != run or data["task"] != "classification":
        raise ValueError("invalid_manifest")
    artifact = data["artifacts"]["predictions"]
    raw = read_public(run, "predictions.jsonl", artifact["sha256"])
    rows = {}
    for line in raw.splitlines():
        item = json.loads(line)
        key = item["sample_id"]
        if not key or key in rows:
            raise ValueError("duplicate_sample")
        rows[key] = (item["y_true"], item["y_pred"])
    if not rows or len(rows) != data["test_n"]:
        raise ValueError("invalid_count")
    truth = Counter(y for y, _ in rows.values())
    pred = Counter(p for _, p in rows.values())
    correct = Counter(y for y, p in rows.values() if y == p)
    labels = sorted(truth.keys() | pred.keys())
    f1 = sum(2 * correct[i] / (truth[i] + pred[i]) for i in labels) / len(labels)
    accuracy = sum(correct.values()) / len(rows)
    for key, value in (("macro_f1", f1), ("accuracy", accuracy)):
        if not isclose(value, float(data["metrics"][key]), rel_tol=0, abs_tol=1e-10):
            raise ValueError("metric_mismatch")
    info = dict(id=run, n=len(rows), macro_f1=f1, accuracy=accuracy,
                weight=data["params"]["class_weight"], manifest=PINS[run],
                predictions=artifact["sha256"])
    return data, rows, info


def differences(a, b, left, right):
    fields = ("project_id", "task", "dataset_snapshot_id", "eval_protocol_version",
              "metric_registry_version", "test_n", "label_names")
    issues = [key for key in fields if not a.get(key) or a.get(key) != b.get(key)]
    split = a.get("split_fingerprint") or {}
    if not split.get("algo") or not split.get("digest") or split != b.get("split_fingerprint"):
        issues.append("split_fingerprint")
    if a.get("metric_definition_versions") != b.get("metric_definition_versions"):
        issues.append("metric_definition_versions")
    if left.keys() != right.keys() or any(left[k][0] != right[k][0] for k in left):
        issues.append("samples")
    return issues


@server.tool()
def list_runs() -> dict:
    """List the published baseline and candidate in study order."""
    return {"runs": [load(run)[2] for run in IDS]}


@server.tool()
def get_run(run: RunId) -> dict:
    """Return a verified classification run and its evaluation scope."""
    data, _, info = load(run)
    return dict(info=info, snapshot=data["dataset_snapshot_id"],
                protocol=data["eval_protocol_version"], split=data["split_fingerprint"]["digest"])


@server.tool()
def compare_runs(baseline: RunId, candidate: RunId) -> dict:
    """Only compute ratio differences after checking scope and sample alignment."""
    if baseline == candidate:
        raise ValueError("same_run")
    a, left, first = load(baseline)
    b, right, second = load(candidate)
    issues = differences(a, b, left, right)
    if issues:
        return dict(comparable=False, issues=issues)
    return dict(comparable=True, baseline=first, candidate=second,
                macro_delta=second["macro_f1"] - first["macro_f1"],
                accuracy_delta=second["accuracy"] - first["accuracy"])


@server.tool()
def get_review(baseline: RunId, candidate: RunId) -> dict:
    """Summarise largest class recall changes without making causal claims."""
    result = compare_runs(baseline, candidate)
    if not result["comparable"]:
        return result
    data, left, _ = load(baseline)
    _, right, _ = load(candidate)
    changes = []
    for label in sorted({y for y, _ in left.values()}):
        keys = [k for k, (y, _) in left.items() if y == label]
        before = sum(left[k][1] == label for k in keys)
        after = sum(right[k][1] == label for k in keys)
        changes.append(dict(label=data["label_names"][f"label_{label}"], n=len(keys),
                            before=before, after=after))
    changes.sort(key=lambda c: (c["after"] - c["before"]) / c["n"])
    return dict(comparable=True, baseline=baseline, candidate=candidate,
                lowest=changes[0], highest=changes[-1])


@server.tool()
def get_evidence(run: RunId) -> dict:
    """Return a verifiable source reference and recomputed counts, never raw samples."""
    _, rows, info = load(run)
    return dict(info=info, correct=sum(y == p for y, p in rows.values()),
                source=f"examples/{PROJECT}/experiments/{run}/predictions.jsonl")


if __name__ == "__main__":
    server.run(transport="stdio")
