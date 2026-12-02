"""Prédiction des ruptures de stock (classification).

Le niveau de chaque article est reconstitué jour par jour à partir des mouvements de stock de l'application
(ventes, annulations, achats, pertes, inventaires). Une journée est « en rupture » si le stock est tombé à zéro.
Cible : rupture dans les 3 jours suivants (sachant le stock en fin de journée).
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier

from . import common, config, metrics
from .data import Dataset

TITLE = "Prédiction des ruptures de stock"
FEATURES = [
    "level_end", "stock_ratio", "use_today", "use_7", "use_28", "use_std_7", "cover", "lead", "cover_minus_lead", "ruptures_30",
    "days_since_purchase", "purchases_7", "dow_next", "weekend_next",
]
RULE = "Règle simple (couverture < délai fournisseur + 1 jour)"
DEFAULT_LEAD = 2
EPS = 1e-6


def daily_levels(ds: Dataset) -> pd.DataFrame:
    """Par article et par jour : niveau de début, minimum et de fin, consommation, achats, rupture."""
    dates = pd.date_range(ds.first_day, ds.last_day, freq="D")
    items = ds.stock_items.set_index("id")
    mv = ds.movements.sort_values("at")
    frames = []
    for item_id, it in items.iterrows():
        m = mv[mv["item_id"] == item_id]
        start = float(it["qty"]) - float(m["delta"].sum())
        level = start + m["delta"].cumsum()
        m = m.assign(level=level.values)
        by_day = m.groupby("day")
        day_min = by_day["level"].min().reindex(dates)
        day_end = by_day["level"].last().reindex(dates)
        usage = -m[m["type"].isin(["vente", "annulation"])].groupby("day")["delta"].sum().reindex(dates, fill_value=0.0)
        purchases = m[m["type"] == "achat"].groupby("day")["delta"].sum().reindex(dates, fill_value=0.0)
        before = m[m["day"] < dates[0]]
        first_level = float(before["level"].iloc[-1]) if len(before) else start
        end = day_end.ffill().fillna(first_level)
        begin = end.shift(1).fillna(first_level)
        low = pd.concat([day_min, begin], axis=1).min(axis=1)
        frames.append(
            pd.DataFrame(
                {"item_id": item_id, "date": dates, "level_begin": begin.values, "level_min": low.values, "level_end": end.values,
                 "usage": usage.clip(lower=0).values, "purchase": purchases.values}
            )
        )
    df = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    df["rupture"] = (df["level_min"] <= EPS).astype(int)
    return df


def _features(levels: pd.DataFrame, ds: Dataset) -> pd.DataFrame:
    items = ds.stock_items.set_index("id")
    lead_by_supplier = ds.suppliers.set_index("id")["lead_days"].to_dict() if len(ds.suppliers) else {}
    out = []
    for item_id, g in levels.groupby("item_id", sort=False):
        g = g.sort_values("date").reset_index(drop=True)
        it = items.loc[item_id]
        lead = lead_by_supplier.get(it["supplier_id"]) or DEFAULT_LEAD
        f = pd.DataFrame({"item_id": item_id, "date": g["date"]})
        f["level_end"] = g["level_end"]
        f["alert"] = float(it["alert"]) or 1.0
        f["stock_ratio"] = g["level_end"] / f["alert"]
        f["use_today"] = g["usage"]
        f["use_7"] = g["usage"].rolling(7, min_periods=3).mean()
        f["use_28"] = g["usage"].rolling(28, min_periods=7).mean()
        f["use_std_7"] = g["usage"].rolling(7, min_periods=3).std()
        f["cover"] = (g["level_end"] / f["use_7"].clip(lower=EPS)).clip(upper=60)
        f["lead"] = float(lead)
        f["cover_minus_lead"] = f["cover"] - f["lead"]
        f["ruptures_30"] = g["rupture"].rolling(30, min_periods=1).sum()
        bought = g["purchase"] > 0
        last_purchase = pd.Series(np.where(bought, np.arange(len(g)), np.nan)).ffill()
        f["days_since_purchase"] = (np.arange(len(g)) - last_purchase).fillna(60).clip(upper=60)
        f["purchases_7"] = bought.astype(int).rolling(7, min_periods=1).sum()
        nxt = g["date"] + pd.Timedelta(days=1)
        f["dow_next"] = nxt.dt.dayofweek
        f["weekend_next"] = (f["dow_next"] >= 5).astype(int)
        # Cible : rupture dans les 3 jours qui suivent
        h = config.STOCKOUT_HORIZON
        future = sum(g["rupture"].shift(-k) for k in range(1, h + 1))
        f["target"] = (future > 0).astype(float)
        f.loc[g.index[-h:], "target"] = np.nan
        f["total_use"] = g["usage"].sum()
        out.append(f)
    return pd.concat(out, ignore_index=True)


def _rule_score(df: pd.DataFrame) -> np.ndarray:
    return 1 / (1 + np.exp(df["cover"].values - (df["lead"].values + 1)))


def run(ds: Dataset) -> dict:
    levels = daily_levels(ds)
    feats = _features(levels, ds)
    usable = feats[(feats["total_use"] > 0) & feats["target"].notna() & (feats["level_end"] > EPS)].dropna(subset=FEATURES)
    if usable["target"].sum() < 8:
        raise ValueError("Pas assez de ruptures passées pour apprendre (8 nécessaires).")
    days = np.sort(usable["date"].unique())
    test_from = days[int(len(days) * 0.7)]
    val_from = days[int(len(days) * 0.55)]
    train, test = usable[usable["date"] < test_from], usable[usable["date"] >= test_from]
    fit_part, val = train[train["date"] < val_from], train[train["date"] >= val_from]
    pos = max(1.0, float(train["target"].sum()))
    pos_weight = (len(train) - pos) / pos

    candidates = {
        "LightGBM": lambda: common.lightgbm_classifier(pos_weight),
        "XGBoost": lambda: common.xgboost_classifier(pos_weight),
        "Random Forest": lambda: RandomForestClassifier(
            n_estimators=300, max_depth=8, min_samples_leaf=3, class_weight="balanced_subsample", random_state=config.RANDOM_STATE, n_jobs=2
        ),
    }
    results, fitted, thresholds = [], {}, {}
    rule_thr = 0.5
    results.append({"name": RULE, "metrics": metrics.classification(test["target"], _rule_score(test), rule_thr)})
    thresholds[RULE] = rule_thr
    for name, make in candidates.items():
        # Seuil choisi sur la validation, puis modèle réentraîné sur toute la période d'apprentissage
        thr = metrics.best_threshold(val["target"], make().fit(fit_part[FEATURES], fit_part["target"]).predict_proba(val[FEATURES])[:, 1])
        model = make().fit(train[FEATURES], train["target"])
        proba = model.predict_proba(test[FEATURES])[:, 1]
        results.append({"name": name, "metrics": metrics.classification(test["target"], proba, thr)})
        fitted[name], thresholds[name] = model, thr

    def key(r):
        m = r["metrics"]
        return (m["PR_AUC"] or 0, m["F1"] or 0)

    best = max(results, key=key)
    for r in results:
        r["selected"] = r is best
    chosen = best["name"]

    predictions, final_model = _current_risk(ds, feats, usable, chosen, candidates, thresholds[chosen])
    return {
        "task": "stockout",
        "title": TITLE,
        "target": f"Rupture (stock à zéro) dans les {config.STOCKOUT_HORIZON} jours",
        "selection_metric": "PR-AUC",
        "evaluation": "Découpage chronologique : 70 % des jours pour apprendre (seuil choisi sur la fin), 30 % pour tester",
        "models": results,
        "selected": chosen,
        "period": {"train": [common.iso(train["date"].min()), common.iso(train["date"].max())], "test": [common.iso(test["date"].min()), common.iso(test["date"].max())]},
        "rows": {"train": len(train), "test": len(test), "ruptures_train": int(train["target"].sum()), "ruptures_test": int(test["target"].sum())},
        "importance": common.importance(fitted.get(chosen), FEATURES) if chosen in fitted else [],
        "notes": ["Les jours déjà en rupture sont exclus : le modèle annonce les ruptures à venir."],
        "items": predictions,
        "threshold": round(float(thresholds[chosen]), 3),
        "_model": final_model,
    }


def _current_risk(ds, feats, usable, chosen, candidates, threshold) -> tuple[list[dict], object]:
    """Risque de rupture de chaque article d'après le stock actuel."""
    model = None
    if chosen in candidates:
        model = candidates[chosen]().fit(usable[FEATURES], usable["target"])
    last = feats[feats["date"] == feats["date"].max()].set_index("item_id")
    items = ds.stock_items.set_index("id")
    rows = []
    for item_id, f in last.iterrows():
        it = items.loc[item_id]
        if f["total_use"] <= 0:
            continue
        x = f.copy()
        x["level_end"] = float(it["qty"])  # stock réel au moment du calcul
        x["stock_ratio"] = x["level_end"] / (float(it["alert"]) or 1.0)
        x["cover"] = min(60.0, x["level_end"] / max(EPS, float(f["use_7"] or 0)))
        x["cover_minus_lead"] = x["cover"] - x["lead"]
        frame = pd.DataFrame([x[FEATURES]]).astype(float)
        proba = float(model.predict_proba(frame)[:, 1][0]) if model is not None else float(_rule_score(frame)[0])
        out_of_stock = x["level_end"] <= EPS
        risk = "rupture" if out_of_stock else "eleve" if proba >= threshold else "moyen" if proba >= threshold / 2 else "faible"
        use = float(f["use_7"] or 0)
        need = use * (x["lead"] + 3) + float(it["alert"]) - x["level_end"]
        step = 1 if it["unit"] == "pce" else 500
        rows.append(
            {
                "id": item_id, "name": it["name"], "unit": it["unit"], "stock": round(float(x["level_end"]), 3), "alert": float(it["alert"]),
                "use_per_day": round(use, 3), "days_left": None if use <= 0 else round(float(x["level_end"] / use), 1), "lead_days": float(x["lead"]),
                "probability": round(proba, 3), "risk": risk,
                "suggested_qty": float(np.ceil(max(0.0, need) / step) * step) if risk != "faible" else 0.0,
                "supplier_id": it["supplier_id"],
            }
        )
    order = {"rupture": 0, "eleve": 1, "moyen": 2, "faible": 3}
    return sorted(rows, key=lambda r: (order[r["risk"]], -r["probability"])), model
