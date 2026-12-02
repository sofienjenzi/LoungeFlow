"""Prévision du chiffre d'affaires journalier (Sales Forecasting).

Cible : chiffre d'affaires TTC encaissé (factures valides, remises et remboursements déduits) par journée de service.
Évaluation : prévision à J+1 glissante sur les dernières semaines (découpage chronologique, sans mélange).
"""

from __future__ import annotations

import warnings

import numpy as np
import pandas as pd

from . import common, config, metrics
from .data import Dataset

TITLE = "Prévision des ventes"
#: Variables des arbres, relatives au niveau de la dernière semaine (r_…) pour suivre les changements de saison
FEATURES = ["dow", "weekend", "holiday", "promo", "r_lag_1", "r_lag_7", "r_lag_14", "r_same_dow_4", "r_roll_28", "r_std_7", "r_ticket"]
#: Le mois et la tendance ne servent qu'avec plus d'un an d'historique : sinon le mois testé n'a jamais été vu
LONG_FEATURES = ["month", "trend"]
NAIVE = "Référence naïve (même jour la semaine précédente)"


def daily_series(ds: Dataset) -> pd.DataFrame:
    valid = ds.invoices[ds.invoices["status"] == "valide"]
    valid = valid[valid["day"] <= ds.last_day]
    g = valid.groupby("day").agg(revenue=("total", "sum"), tickets=("id", "count"))
    idx = pd.date_range(ds.first_day, ds.last_day, freq="D")
    s = g.reindex(idx, fill_value=0.0).astype(float)
    s.index.name = "date"
    return s


def make_features(s: pd.DataFrame, promo_days: set) -> pd.DataFrame:
    y = s["revenue"]
    df = common.calendar(s.index, promo_days)
    df["trend"] = np.arange(len(s), dtype=float)
    df["lag_1"] = y.shift(1)
    df["lag_7"] = y.shift(7)
    df["lag_14"] = y.shift(14)
    df["same_dow_4"] = (y.shift(7) + y.shift(14) + y.shift(21) + y.shift(28)) / 4
    df["roll_7"] = y.shift(1).rolling(7).mean()
    df["roll_28"] = y.shift(1).rolling(28, min_periods=14).mean()
    df["std_7"] = y.shift(1).rolling(7).std()
    df["tickets_lag_1"] = s["tickets"].shift(1)
    level = df["roll_7"].clip(lower=1.0)
    for col in ("lag_1", "lag_7", "lag_14", "same_dow_4", "roll_28", "std_7"):
        df[f"r_{col}"] = df[col] / level
    # Panier moyen de la veille rapporté à celui de la semaine
    df["r_ticket"] = (df["lag_1"] / df["tickets_lag_1"].clip(lower=1)) / (level * 7 / s["tickets"].shift(1).rolling(7).sum().clip(lower=1))
    df["y"] = y
    return df


def _level(df: pd.DataFrame) -> np.ndarray:
    return np.maximum(1.0, df["roll_7"].values)


def features_for(n_days: int) -> list[str]:
    return FEATURES + (LONG_FEATURES if n_days >= 400 else [])


def _fit_tree(factory, df: pd.DataFrame):
    """Les arbres n'extrapolent pas : ils apprennent le rapport à la moyenne des 7 derniers jours."""
    cols = features_for(len(df))
    model = factory().fit(df[cols], df["y"].values / _level(df))
    model.loungeflow_features = cols
    return model


def _predict_tree(model, df: pd.DataFrame) -> np.ndarray:
    return np.maximum(0, model.predict(df[model.loungeflow_features]) * _level(df))


def _sarima(y: pd.Series):
    from statsmodels.tsa.statespace.sarimax import SARIMAX

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        return SARIMAX(y.values, order=(1, 0, 1), seasonal_order=(1, 1, 1, 7), trend="c").fit(disp=False)


def _sarima_rolling(y_train: pd.Series, y_test: pd.Series) -> np.ndarray:
    res = _sarima(y_train)
    preds = []
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        for value in y_test.values:
            preds.append(float(res.forecast(1)[0]))
            res = res.append([value], refit=False)
    return np.maximum(0, np.array(preds))


def _prophet_predict(train: pd.Series, dates: pd.DatetimeIndex) -> np.ndarray:
    from prophet import Prophet  # facultatif

    m = Prophet(weekly_seasonality=True, yearly_seasonality=False, daily_seasonality=False)
    m.fit(pd.DataFrame({"ds": train.index, "y": train.values}))
    return np.maximum(0, m.predict(pd.DataFrame({"ds": dates}))["yhat"].values)


def run(ds: Dataset) -> dict:
    s = daily_series(ds)
    promo_days = set(ds.promotions["day"]) if len(ds.promotions) else set()
    df = make_features(s, promo_days).dropna()
    if len(df) < 35:
        raise ValueError(f"Historique trop court pour prévoir les ventes ({len(df)} jours exploitables, 35 nécessaires).")
    n_test = int(min(28, max(14, len(df) // 4)))
    train, test = df.iloc[:-n_test], df.iloc[-n_test:]
    y_test = test["y"].values
    notes: list[str] = []

    preds: dict[str, np.ndarray] = {NAIVE: test["lag_7"].values}
    fitted = {}
    for name, factory in (("LightGBM", common.lightgbm_regressor), ("XGBoost", common.xgboost_regressor)):
        model = _fit_tree(factory, train)
        preds[name] = _predict_tree(model, test)
        fitted[name] = model
    y_all = s["revenue"]
    split_date = test.index[0]
    try:
        preds["SARIMA (1,0,1)(1,1,1)₇"] = _sarima_rolling(y_all[y_all.index < split_date], y_all[y_all.index >= split_date])
    except Exception as e:  # noqa: BLE001 – une comparaison qui échoue ne bloque pas les autres
        notes.append(f"SARIMA non évalué : {e}")
    if common.has("prophet"):
        try:
            preds["Prophet"] = _prophet_predict(y_all[y_all.index < split_date], test.index)
            notes.append("Prophet est évalué sur tout l'horizon de test (sans mise à jour quotidienne).")
        except Exception as e:  # noqa: BLE001
            notes.append(f"Prophet non évalué : {e}")
    else:
        notes.append("Prophet n'est pas installé : comparaison ignorée (pip install prophet).")

    results = [{"name": name, "metrics": metrics.regression(y_test, p)} for name, p in preds.items()]
    best = min(results, key=lambda r: r["metrics"]["WAPE"] if r["metrics"]["WAPE"] is not None else np.inf)
    for r in results:
        r["selected"] = r is best
    chosen = best["name"]
    residual_std = float(np.std(preds[chosen] - y_test))

    forecast, final_model = _forecast(s, promo_days, chosen, residual_std)
    out = {
        "task": "sales",
        "title": TITLE,
        "target": "Chiffre d'affaires TTC par journée (DT)",
        "selection_metric": "WAPE",
        "evaluation": "Prévision à J+1 glissante sur les dernières semaines",
        "models": results,
        "selected": chosen,
        "period": {"train": [common.iso(train.index[0]), common.iso(train.index[-1])], "test": [common.iso(test.index[0]), common.iso(test.index[-1])]},
        "rows": {"train": len(train), "test": len(test)},
        "importance": common.importance(fitted[chosen], fitted[chosen].loungeflow_features) if chosen in fitted else [],
        "notes": notes,
        "history": [{"date": common.iso(d), "value": round(float(v), 3)} for d, v in s["revenue"].iloc[-28:].items()],
        "backtest": [{"date": common.iso(d), "actual": round(float(a), 3), "forecast": round(float(p), 3)} for d, a, p in zip(test.index, y_test, preds[chosen])],
        "forecast": forecast,
        "_model": final_model,
    }
    return out


def _forecast(s: pd.DataFrame, promo_days: set, chosen: str, residual_std: float) -> tuple[list[dict], object]:
    """Prévisions des prochains jours avec le modèle retenu, réentraîné sur tout l'historique."""
    h = config.SALES_HORIZON
    future = pd.date_range(s.index[-1] + pd.Timedelta(days=1), periods=h, freq="D")
    band = 1.28 * residual_std  # intervalle ≈ 80 %
    if chosen.startswith("SARIMA"):
        res = _sarima(s["revenue"])
        frame = res.get_forecast(h).summary_frame(alpha=0.2)
        values, low, high = frame["mean"].values, frame["mean_ci_lower"].values, frame["mean_ci_upper"].values
        model = res
    elif chosen == "Prophet":
        values = _prophet_predict(s["revenue"], future)
        low, high = values - band, values + band
        model = None
    else:
        df = make_features(s, promo_days).dropna()
        model = None
        if chosen != NAIVE:
            model = _fit_tree(common.lightgbm_regressor if chosen == "LightGBM" else common.xgboost_regressor, df)
        ext = s.copy()
        avg_ticket = float(s["revenue"].iloc[-28:].sum() / max(1.0, s["tickets"].iloc[-28:].sum()))
        values = []
        for d in future:
            ext.loc[d] = [np.nan, np.nan]
            row = make_features(ext, promo_days).loc[[d]]
            v = float(row["lag_7"].iloc[0]) if model is None else float(_predict_tree(model, row)[0])
            v = max(0.0, v)
            ext.loc[d] = [v, v / avg_ticket if avg_ticket else 0]
            values.append(v)
        values = np.array(values)
        low, high = values - band, values + band
    rows = [
        {"date": common.iso(d), "value": round(float(v), 3), "low": round(max(0.0, float(lo)), 3), "high": round(float(hi), 3)}
        for d, v, lo, hi in zip(future, values, low, high)
    ]
    return rows, model
