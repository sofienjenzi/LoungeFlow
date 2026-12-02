"""Entraîne et compare les modèles des 4 objectifs, puis écrit le rapport et les prévisions.

    python -m loungeflow_ml.train

Entrée : DATA_DIR/state.json (données du serveur). Sorties dans ML_OUTPUT_DIR (par défaut DATA_DIR/ml) :
  latest.json   rapport complet (métriques de chaque modèle, modèle retenu) + prévisions pour l'application
  runs.jsonl    une ligne par entraînement (suivi des performances dans le temps)
  models/       modèle retenu de chaque objectif (joblib)
Suivi MLflow facultatif : définir MLFLOW_TRACKING_URI (ex. file:./mlruns ou http://localhost:5000).
"""

from __future__ import annotations

import json
import os
import re
import sys
import tempfile
import time
import traceback
from datetime import datetime, timezone
from pathlib import Path

import joblib

from . import __version__, anomalies, common, config, data, demand, sales, stock

TASKS = (("sales", sales), ("demand", demand), ("stockout", stock), ("anomalies", anomalies))


def train(state_file: Path | None = None, verbose: bool = False) -> dict:
    started = time.time()
    ds = data.load(state_file)
    report: dict = {
        "version": __version__,
        "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "data": {
            "source": ds.source, "from": common.iso(ds.first_day), "to": common.iso(ds.last_day), "days": ds.n_days,
            "invoices": int((ds.invoices["status"] == "valide").sum()), "orders": len(ds.orders), "stock_movements": len(ds.movements),
        },
        "tasks": {},
    }
    models = {}
    for key, module in TASKS:
        t = time.time()
        try:
            res = module.run(ds)
            models[key] = res.pop("_model", None)
            res["status"] = "ok"
        except Exception as e:  # noqa: BLE001 – un objectif en échec n'empêche pas les autres
            if verbose:
                traceback.print_exc()
            res = {"task": key, "title": module.TITLE, "status": "error", "error": str(e)}
        res["seconds"] = round(time.time() - t, 1)
        report["tasks"][key] = res
        if verbose:
            print(f"  {res['title']} : {res.get('selected', res.get('error'))} ({res['seconds']} s)")
    report["seconds"] = round(time.time() - started, 1)
    _save(report, models)
    report["mlflow"] = _log_mlflow(report, models)
    _write_json(config.OUTPUT_DIR / "latest.json", report)
    return report


def _write_json(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, default=str), encoding="utf-8")
    tmp.replace(path)


def _save(report: dict, models: dict) -> None:
    folder = config.OUTPUT_DIR / "models"
    folder.mkdir(parents=True, exist_ok=True)
    for key, model in models.items():
        if model is not None:
            joblib.dump(model, folder / f"{key}.joblib")
    summary = {
        "trained_at": report["trained_at"], "to": report["data"]["to"], "days": report["data"]["days"],
        "tasks": {
            k: {"selected": t.get("selected"), "metrics": next((m["metrics"] for m in t.get("models", []) if m.get("selected")), None)}
            for k, t in report["tasks"].items()
        },
    }
    with (config.OUTPUT_DIR / "runs.jsonl").open("a", encoding="utf-8") as f:
        f.write(json.dumps(summary, ensure_ascii=False, default=str) + "\n")


def _slug(text: str) -> str:
    return re.sub(r"[^A-Za-z0-9_.-]+", "_", text).strip("_")[:60]


def _log_mlflow(report: dict, models: dict) -> str | None:
    """Expériences, métriques et modèles retenus dans MLflow (si MLFLOW_TRACKING_URI est défini)."""
    uri = os.environ.get("MLFLOW_TRACKING_URI")
    if not uri or not common.has("mlflow"):
        return None
    import mlflow

    mlflow.set_tracking_uri(uri)
    mlflow.set_experiment("LoungeFlow")
    with mlflow.start_run(run_name=f"entrainement {report['data']['to']}") as parent:
        mlflow.log_params({"debut": report["data"]["from"], "fin": report["data"]["to"], "jours": report["data"]["days"], "version": report["version"]})
        for key, task in report["tasks"].items():
            if task.get("status") != "ok":
                continue
            with mlflow.start_run(run_name=key, nested=True):
                mlflow.set_tag("modele_retenu", task["selected"])
                mlflow.log_param("periode_test", task.get("period", {}).get("test"))
                for m in task["models"]:
                    for name, value in m["metrics"].items():
                        if isinstance(value, (int, float)) and not isinstance(value, bool):
                            mlflow.log_metric(f"{_slug(m['name'])}.{_slug(name)}", float(value))
                if models.get(key) is not None:
                    with tempfile.TemporaryDirectory() as tmp:
                        path = Path(tmp) / f"{key}.joblib"
                        joblib.dump(models[key], path)
                        mlflow.log_artifact(str(path), artifact_path="modele_retenu")
        return parent.info.run_id


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    print(f"Données : {config.STATE_FILE}")
    report = train(verbose=True)
    ok = [k for k, t in report["tasks"].items() if t["status"] == "ok"]
    print(f"✔ {len(ok)}/4 objectifs entraînés en {report['seconds']} s → {config.OUTPUT_DIR / 'latest.json'}")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
