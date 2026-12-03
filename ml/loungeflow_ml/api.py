"""API des prévisions (FastAPI), appelée par le serveur de l'application (/api/ml/*).

    uvicorn loungeflow_ml.api:app --host 127.0.0.1 --port 8000

Réentraîne automatiquement une fois par jour, dès qu'une nouvelle journée de service est terminée.
"""

from __future__ import annotations

import json
import os
import sys
import threading
import time
from contextlib import asynccontextmanager
from typing import Literal

import pandas as pd
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from . import __version__, config, data, train

LATEST = config.OUTPUT_DIR / "latest.json"
CHECK_EVERY = 600  # secondes
_state: dict = {"training": False, "last_error": None, "started_at": None}
_lock = threading.Lock()


def _read(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def start_training() -> bool:
    with _lock:
        if _state["training"]:
            return False
        _state.update(training=True, started_at=time.time(), last_error=None)

    def job():
        try:
            train.train()
        except Exception as e:  # noqa: BLE001
            _state["last_error"] = str(e)
        finally:
            _state["training"] = False

    threading.Thread(target=job, daemon=True, name="entrainement").start()
    return True


def _needs_training() -> bool:
    """Au plus une fois par journée de service, et seulement si les données ont changé depuis."""
    if not config.STATE_FILE.exists():
        return False
    latest = _read(LATEST)
    if latest is None:
        return True
    trained = pd.Timestamp(latest["trained_at"])
    trained_day = (trained.tz_convert(config.TIMEZONE) - pd.Timedelta(hours=config.DAY_CUTOFF_HOUR)).tz_localize(None).normalize()
    changed = config.STATE_FILE.stat().st_mtime > trained.timestamp()
    return changed and trained_day < data.service_today()


def _scheduler():
    while True:
        try:
            if _needs_training():
                start_training()
        except Exception as e:  # noqa: BLE001
            _state["last_error"] = str(e)
        time.sleep(CHECK_EVERY)


def _exit_with_app():
    """Démarré par l'application : s'arrête quand elle ferme le tube (y compris après un arrêt brutal)."""
    try:
        sys.stdin.buffer.read()
    finally:
        os._exit(0)


@asynccontextmanager
async def lifespan(_: FastAPI):
    threading.Thread(target=_scheduler, daemon=True, name="planificateur").start()
    if os.environ.get("LOUNGEFLOW_WATCH_STDIN") == "1":
        threading.Thread(target=_exit_with_app, daemon=True, name="application").start()
    yield


app = FastAPI(title="LoungeFlow – prévisions", version=__version__, lifespan=lifespan)


@app.get("/health")
def health():
    latest = _read(LATEST)
    return {
        "status": "ok", "version": __version__, "training": _state["training"], "last_error": _state["last_error"],
        "trained_at": latest and latest.get("trained_at"), "data_file": str(config.STATE_FILE), "data_found": config.STATE_FILE.exists(),
    }


@app.get("/predictions")
def predictions():
    latest = _read(LATEST)
    if latest is None:
        raise HTTPException(404, "Aucune prévision pour l'instant : entraînement en cours ou historique insuffisant.")
    latest["training"] = _state["training"]
    latest["last_error"] = _state["last_error"]
    return latest


@app.post("/train", status_code=202)
def retrain():
    return {"started": start_training(), "training": True}


class Feedback(BaseModel):
    userId: str = Field(min_length=1, max_length=64)
    day: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    verdict: Literal["normal", "suspect"]


@app.post("/feedback")
def feedback(fb: Feedback):
    """Avis du gérant sur une alerte : sert d'étiquette pour mesurer et améliorer la détection."""
    store = _read(config.FEEDBACK_FILE) or {"items": []}
    items = [i for i in store["items"] if not (i["userId"] == fb.userId and i["day"] == fb.day)]
    items.append({"userId": fb.userId, "day": fb.day, "verdict": fb.verdict, "at": time.time()})
    train._write_json(config.FEEDBACK_FILE, {"items": items})
    latest = _read(LATEST)
    if latest:
        for alert in latest.get("tasks", {}).get("anomalies", {}).get("alerts", []):
            if alert["user_id"] == fb.userId and alert["day"] == fb.day:
                alert["verdict"] = fb.verdict
        train._write_json(LATEST, latest)
    return {"ok": True, "count": len(items)}
