"""Métriques d'évaluation (arrondies pour le rapport)."""

from __future__ import annotations

import numpy as np
from sklearn.metrics import average_precision_score, confusion_matrix, f1_score, precision_score, recall_score


def _r(x: float, n: int = 3) -> float | None:
    return None if x is None or not np.isfinite(x) else round(float(x), n)


def regression(y_true, y_pred, scale: float | None = None) -> dict:
    """MAE, RMSE, WAPE, MAPE (si toutes les valeurs > 0), MASE (si échelle fournie) et biais."""
    y = np.asarray(y_true, dtype=float)
    p = np.asarray(y_pred, dtype=float)
    err = p - y
    total = np.abs(y).sum()
    out = {
        "MAE": _r(np.abs(err).mean()),
        "RMSE": _r(np.sqrt((err**2).mean())),
        "WAPE": _r(np.abs(err).sum() / total) if total > 0 else None,
        "biais": _r(err.sum() / total) if total > 0 else None,
    }
    if (y > 0).all():
        out["MAPE"] = _r(np.mean(np.abs(err) / y))
    if scale:
        out["MASE"] = _r(np.abs(err).mean() / scale)
    return out


def classification(y_true, proba, threshold: float) -> dict:
    """Précision, rappel, F1, PR-AUC et matrice de confusion au seuil choisi."""
    y = np.asarray(y_true, dtype=int)
    s = np.asarray(proba, dtype=float)
    pred = (s >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y, pred, labels=[0, 1]).ravel()
    return {
        "precision": _r(precision_score(y, pred, zero_division=0)),
        "rappel": _r(recall_score(y, pred, zero_division=0)),
        "F1": _r(f1_score(y, pred, zero_division=0)),
        "PR_AUC": _r(average_precision_score(y, s)) if y.sum() > 0 else None,
        "seuil": _r(threshold),
        "matrice": {"VP": int(tp), "FP": int(fp), "FN": int(fn), "VN": int(tn)},
        "positifs": int(y.sum()),
        "lignes": int(len(y)),
    }


def best_threshold(y_true, proba) -> float:
    """Seuil qui maximise le F1 (choisi sur une période de validation, jamais sur le test)."""
    y = np.asarray(y_true, dtype=int)
    s = np.asarray(proba, dtype=float)
    if y.sum() == 0:
        return 0.5
    candidates = np.unique(np.clip(np.quantile(s, np.linspace(0.5, 0.995, 60)), 0.02, 0.98))
    scores = [f1_score(y, (s >= t).astype(int), zero_division=0) for t in candidates]
    return float(candidates[int(np.argmax(scores))])
