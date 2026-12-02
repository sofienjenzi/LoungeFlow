"""Outils partagés : variables calendaires, modèles candidats, bibliothèques facultatives."""

from __future__ import annotations

import importlib.util
import warnings

import numpy as np
import pandas as pd
from lightgbm import LGBMClassifier, LGBMRegressor
from xgboost import XGBClassifier, XGBRegressor

from . import config
from .calendar_tn import is_holiday

warnings.filterwarnings("ignore", category=UserWarning)
warnings.filterwarnings("ignore", category=FutureWarning)


def has(module: str) -> bool:
    """Une bibliothèque facultative (prophet, catboost, mlflow) est-elle installée ?"""
    return importlib.util.find_spec(module) is not None


def calendar(index: pd.DatetimeIndex, promo_days: set | None = None) -> pd.DataFrame:
    df = pd.DataFrame(index=index)
    df["dow"] = index.dayofweek
    df["month"] = index.month
    df["weekend"] = (index.dayofweek >= 5).astype(int)
    df["holiday"] = [int(is_holiday(d.date())) for d in index]
    if promo_days is not None:
        df["promo"] = [int(d in promo_days) for d in index]
    return df


def lightgbm_regressor() -> LGBMRegressor:
    return LGBMRegressor(
        n_estimators=400, learning_rate=0.03, num_leaves=15, max_depth=5, min_child_samples=5, subsample=0.9, subsample_freq=1,
        colsample_bytree=0.9, random_state=config.RANDOM_STATE, verbosity=-1,
    )


def xgboost_regressor() -> XGBRegressor:
    return XGBRegressor(
        n_estimators=400, learning_rate=0.03, max_depth=4, subsample=0.9, colsample_bytree=0.9, min_child_weight=2,
        random_state=config.RANDOM_STATE, n_jobs=2,
    )


def lightgbm_classifier(pos_weight: float) -> LGBMClassifier:
    return LGBMClassifier(
        n_estimators=300, learning_rate=0.05, num_leaves=15, max_depth=5, min_child_samples=10, subsample=0.9, subsample_freq=1,
        colsample_bytree=0.9, scale_pos_weight=pos_weight, random_state=config.RANDOM_STATE, verbosity=-1,
    )


def xgboost_classifier(pos_weight: float) -> XGBClassifier:
    return XGBClassifier(
        n_estimators=300, learning_rate=0.05, max_depth=4, subsample=0.9, colsample_bytree=0.9, scale_pos_weight=pos_weight,
        eval_metric="aucpr", random_state=config.RANDOM_STATE, n_jobs=2,
    )


def importance(model, features: list[str], top: int = 6) -> list[dict]:
    values = getattr(model, "feature_importances_", None)
    if values is None:
        return []
    total = float(np.sum(values)) or 1.0
    order = np.argsort(values)[::-1][:top]
    return [{"variable": features[i], "poids": round(float(values[i]) / total, 3)} for i in order]


def iso(d) -> str:
    return pd.Timestamp(d).date().isoformat()
