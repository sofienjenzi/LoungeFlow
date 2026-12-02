"""Chemins et réglages (variables d'environnement)."""

from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

#: Dossier de données du serveur de synchronisation (state.json)
DATA_DIR = Path(os.environ.get("DATA_DIR", ROOT / "server-data")).resolve()
STATE_FILE = DATA_DIR / "state.json"
#: Étiquettes connues (jours anormaux) : vérité terrain de la démo, sinon absent
LABELS_FILE = DATA_DIR / "ml-labels.json"
#: Calendrier des promotions (démo : demo-meta.json ; sinon promotions.json facultatif)
META_FILES = (DATA_DIR / "demo-meta.json", DATA_DIR / "promotions.json")

#: Sorties : rapports, prévisions, modèles (le dossier de données peut être en lecture seule)
OUTPUT_DIR = Path(os.environ.get("ML_OUTPUT_DIR", DATA_DIR / "ml")).resolve()
FEEDBACK_FILE = OUTPUT_DIR / "feedback.json"

TIMEZONE = os.environ.get("TZ", "Africa/Tunis")
#: Une journée de service va de 5 h à 5 h (comme l'application)
DAY_CUTOFF_HOUR = 5

SALES_HORIZON = 14
DEMAND_HORIZON = 7
STOCKOUT_HORIZON = 3
RANDOM_STATE = 42
