"""Fault injection in an isolated test child. No changes to the public files."""
import os
from pathlib import Path
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import runreview_mcp as adapter

original = adapter.load


def faulty(run):
    mode = sys.argv[1]
    if mode == "disconnect":
        os._exit(9)
    if mode == "timeout":
        time.sleep(20)
    data, rows, info = original(run)
    if run == adapter.IDS[1] and mode in ("protocol", "mismatch"):
        data["eval_protocol_version"] = "synthetic-v2"
    if run == adapter.IDS[1] and mode == "mismatch":
        data["metric_registry_version"] = "synthetic-metric"
        data["dataset_snapshot_id"] = "synthetic-dataset"
        data["split_fingerprint"]["digest"] = "0" * 64
        rows.pop(next(iter(rows)))
    return data, rows, info


adapter.load = faulty
adapter.server.run(transport="stdio")
