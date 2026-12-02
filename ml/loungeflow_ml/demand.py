"""Prévision de la demande par produit (quantités vendues par jour).

Modèle global (un seul modèle pour tous les produits) + Croston/SBA pour les produits à demande intermittente.
Les jours où un ingrédient du produit était en rupture sont « censurés » (ventes bridées par le stock) :
ils sont exclus de l'apprentissage et de l'évaluation, pour ne pas apprendre une demande artificiellement faible.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from . import common, config, metrics
from .data import Dataset
from .stock import daily_levels

TITLE = "Prévision de la demande par produit"
FEATURES = ["product_code", "category_code", "dow", "weekend", "holiday", "promo", "price", "lag_1", "lag_7", "lag_14", "roll_7", "roll_28", "nz_28"]
NAIVE = "Référence naïve (même jour la semaine précédente)"
MOVING = "Moyenne des 7 derniers jours"
SBA = "Croston / SBA"
ADI_LIMIT = 1.32  # au-delà : demande intermittente (Syntetos & Boylan)


def daily_demand(ds: Dataset) -> pd.DataFrame:
    lines = ds.lines[~ds.lines["status"].isin(["annulee", "brouillon"]) & (ds.lines["day"] <= ds.last_day) & ds.lines["product_id"].notna()]
    qty = lines.groupby(["product_id", "day"])["qty"].sum()
    price = lines.groupby(["product_id", "day"])["unit_price"].mean()
    products = qty.index.get_level_values(0).unique()
    dates = pd.date_range(ds.first_day, ds.last_day, freq="D")
    full = pd.MultiIndex.from_product([products, dates], names=["product_id", "date"])
    df = pd.DataFrame({"qty": qty.reindex(full, fill_value=0.0), "price": price.reindex(full)}).reset_index()
    catalog = ds.products.set_index("id")
    df["price"] = df.groupby("product_id")["price"].transform(lambda s: s.ffill().bfill())
    df["price"] = df["price"].fillna(df["product_id"].map(catalog["price"]))
    df["category_id"] = df["product_id"].map(catalog["category_id"]).fillna("?")
    return df


def censored_days(ds: Dataset, demand: pd.DataFrame) -> pd.Series:
    """Vrai si un ingrédient de la recette était en rupture ce jour-là."""
    levels = daily_levels(ds)
    out_days = set(zip(levels.loc[levels["rupture"] == 1, "item_id"], levels.loc[levels["rupture"] == 1, "date"]))
    recipes = {p["id"]: [r["stockItemId"] for r in p["recipe"]] for _, p in ds.products.iterrows()}
    return pd.Series([any((i, d) in out_days for i in recipes.get(p, [])) for p, d in zip(demand["product_id"], demand["date"])], index=demand.index)


def make_features(df: pd.DataFrame, promo: pd.DataFrame) -> pd.DataFrame:
    df = df.sort_values(["product_id", "date"]).reset_index(drop=True)
    cal = common.calendar(pd.DatetimeIndex(df["date"]))
    for col in ("dow", "weekend", "holiday"):
        df[col] = cal[col].values
    promo_keys = set(zip(promo["category_id"], promo["day"])) if len(promo) else set()
    df["promo"] = [int((c, d) in promo_keys) for c, d in zip(df["category_id"], df["date"])]
    g = df.groupby("product_id")["qty"]
    df["lag_1"] = g.shift(1)
    df["lag_7"] = g.shift(7)
    df["lag_14"] = g.shift(14)
    df["roll_7"] = g.transform(lambda s: s.shift(1).rolling(7).mean())
    df["roll_28"] = g.transform(lambda s: s.shift(1).rolling(28, min_periods=14).mean())
    df["nz_28"] = g.transform(lambda s: (s.shift(1) > 0).rolling(28, min_periods=14).mean())
    df["product_code"] = df["product_id"].astype("category").cat.codes
    df["category_code"] = df["category_id"].astype("category").cat.codes
    return df


def sba_one_step(values: np.ndarray, alpha: float = 0.1) -> np.ndarray:
    """Prévision Croston corrigée (SBA) à J+1 : pour chaque jour, prévision faite avec les jours précédents."""
    out = np.zeros(len(values))
    z = p = None
    q = 1
    for t, v in enumerate(values):
        out[t] = 0.0 if z is None else (1 - alpha / 2) * z / p
        if v > 0:
            if z is None:
                z, p = float(v), float(q)
            else:
                z = z + alpha * (v - z)
                p = p + alpha * (q - p)
            q = 1
        else:
            q += 1
    return out


def adi(values: np.ndarray) -> float:
    nz = np.flatnonzero(values > 0)
    return float(np.inf if len(nz) < 2 else np.diff(nz).mean())


def run(ds: Dataset) -> dict:
    raw = daily_demand(ds)
    raw["censored"] = censored_days(ds, raw).values
    df = make_features(raw, ds.promotions)
    n_days = df["date"].nunique()
    n_test = int(min(21, max(14, n_days // 6)))
    test_from = df["date"].max() - pd.Timedelta(days=n_test - 1)
    ready = df.dropna(subset=FEATURES)
    train = ready[(ready["date"] < test_from) & ~ready["censored"]]
    test = ready[(ready["date"] >= test_from) & ~ready["censored"]]
    if len(train) < 500:
        raise ValueError("Historique trop court pour prévoir la demande par produit.")

    # Classement régulier / intermittent sur la période d'apprentissage
    adi_by_product = df[df["date"] < test_from].groupby("product_id")["qty"].apply(lambda s: adi(s.values))
    intermittent = set(adi_by_product[adi_by_product > ADI_LIMIT].index)
    scale = float(np.mean(np.abs(train["qty"] - train["lag_7"]))) or 1.0
    notes = [f"{len(intermittent)} produit(s) à demande intermittente sur {df['product_id'].nunique()}.",
             f"{int(raw['censored'].sum())} jour(s)-produit censurés (rupture d'un ingrédient) exclus."]

    preds: dict[str, np.ndarray] = {NAIVE: test["lag_7"].values, MOVING: test["roll_7"].values}
    sba_all = pd.concat(
        [pd.Series(sba_one_step(g["qty"].values), index=g.index) for _, g in df.groupby("product_id", sort=False)]
    )
    preds[SBA] = sba_all.loc[test.index].values
    fitted = {}
    for name, factory in (("LightGBM", common.lightgbm_regressor), ("XGBoost", common.xgboost_regressor)):
        model = factory().fit(train[FEATURES], train["qty"])
        preds[name] = np.maximum(0, model.predict(test[FEATURES]))
        fitted[name] = model
    if common.has("catboost"):
        from catboost import CatBoostRegressor  # facultatif

        cb = CatBoostRegressor(iterations=400, depth=6, learning_rate=0.05, verbose=False, random_seed=config.RANDOM_STATE)
        cb.fit(train[FEATURES], train["qty"], cat_features=[0, 1])
        preds["CatBoost"] = np.maximum(0, cb.predict(test[FEATURES]))
        fitted["CatBoost"] = cb
    else:
        notes.append("CatBoost n'est pas installé : comparaison ignorée (pip install catboost).")

    is_int = test["product_id"].isin(intermittent).values
    results = []
    for name, p in preds.items():
        m = metrics.regression(test["qty"], p, scale)
        m["WAPE_intermittents"] = metrics.regression(test["qty"][is_int], p[is_int])["WAPE"] if is_int.any() else None
        results.append({"name": name, "metrics": m})
    best = min(results, key=lambda r: r["metrics"]["WAPE"])
    # Produits intermittents : on garde SBA s'il fait mieux que le modèle global sur ces produits
    sba_res = next(r for r in results if r["name"] == SBA)
    use_sba = bool(is_int.any()) and (sba_res["metrics"]["WAPE_intermittents"] or np.inf) < (best["metrics"]["WAPE_intermittents"] or np.inf)
    for r in results:
        r["selected"] = r is best or (use_sba and r is sba_res)
    chosen = best["name"]
    if use_sba:
        notes.append("Croston/SBA est retenu pour les produits à demande intermittente.")

    forecast, final_model = _forecast(ds, df, chosen, intermittent if use_sba else set())
    return {
        "task": "demand",
        "title": TITLE,
        "target": "Quantité vendue par produit et par jour",
        "selection_metric": "WAPE",
        "evaluation": "Prévision à J+1 sur les dernières semaines, jours censurés exclus",
        "models": results,
        "selected": chosen + (f" + {SBA} (intermittents)" if use_sba else ""),
        "period": {"train": [common.iso(train["date"].min()), common.iso(train["date"].max())], "test": [common.iso(test["date"].min()), common.iso(test["date"].max())]},
        "rows": {"train": len(train), "test": len(test), "produits": int(df["product_id"].nunique())},
        "importance": common.importance(fitted.get(chosen), FEATURES) if chosen in fitted else [],
        "notes": notes,
        "products": forecast,
        "_model": final_model,
    }


def _forecast(ds: Dataset, df: pd.DataFrame, chosen: str, sba_products: set) -> tuple[list[dict], object]:
    """Quantités prévues pour les prochains jours, produit par produit."""
    h = config.DEMAND_HORIZON
    last = df["date"].max()
    future = pd.date_range(last + pd.Timedelta(days=1), periods=h, freq="D")
    model = None
    learn = df.dropna(subset=FEATURES)
    learn = learn[~learn["censored"]]
    if chosen == "LightGBM":
        model = common.lightgbm_regressor().fit(learn[FEATURES], learn["qty"])
    elif chosen == "XGBoost":
        model = common.xgboost_regressor().fit(learn[FEATURES], learn["qty"])

    base = df[["product_id", "date", "qty", "price", "category_id", "censored"]].copy()
    sba_next = {pid: float(sba_one_step(np.append(g["qty"].values, 0))[-1]) for pid, g in base.groupby("product_id")}
    values: dict[str, list[float]] = {pid: [] for pid in base["product_id"].unique()}
    for d in future:
        rows = base.groupby("product_id").tail(1).assign(date=d, qty=np.nan, censored=False)
        base = pd.concat([base, rows], ignore_index=True)
        feats = make_features(base, ds.promotions)
        today = feats[feats["date"] == d].copy()
        if model is not None:
            p = np.maximum(0, model.predict(today[FEATURES].fillna(0)))
        elif chosen == MOVING:
            p = today["roll_7"].fillna(0).values
        elif chosen == SBA:
            p = today["product_id"].map(sba_next).values
        else:
            p = today["lag_7"].fillna(0).values
        p = np.where(today["product_id"].isin(sba_products), today["product_id"].map(sba_next), p)
        for pid, v in zip(today["product_id"], p):
            values[pid].append(float(v))
        base.loc[base["date"] == d, "qty"] = p

    catalog = ds.products.set_index("id")
    categories = ds.categories.set_index("id")
    hist = df[df["date"] > last - pd.Timedelta(days=7)].groupby("product_id")["qty"].sum()
    out = []
    for pid, vals in values.items():
        if pid not in catalog.index:
            continue
        p = catalog.loc[pid]
        cat = categories.loc[p["category_id"]] if p["category_id"] in categories.index else None
        week = float(np.sum(vals))
        last_week = float(hist.get(pid, 0.0))
        out.append(
            {
                "id": pid, "name": p["name"], "names": p["names"], "category": None if cat is None else cat["name"],
                "category_names": {} if cat is None else cat["names"],
                "days": [{"date": common.iso(d), "qty": round(v, 1)} for d, v in zip(future, vals)],
                "next_7": round(week, 1), "last_7": round(last_week, 1),
                "trend": None if last_week < 3 else round((week - last_week) / last_week, 3),
                "intermittent": pid in sba_products,
            }
        )
    return sorted(out, key=lambda r: -r["next_7"]), model
