"""Détection des anomalies et des fraudes (non supervisée, puis supervisée si des étiquettes existent).

Une ligne = un serveur × une journée : annulations, remises, offerts, remboursements, validations faites par
lui-même, écart de caisse, ventes de nuit, réimpressions. Une alerte n'est jamais une preuve : elle signale
une journée à examiner par le gérant.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.neighbors import LocalOutlierFactor
from sklearn.preprocessing import StandardScaler

from . import common, config, metrics
from .data import Dataset

TITLE = "Détection des anomalies et des fraudes"
FEATURES = [
    "cancel_rate", "cancelled_amount", "discount_rate", "discount_amount", "offered_amount", "refunds", "refund_amount",
    "self_approvals", "cash_shortage", "night_share", "reprints",
]
CONTAMINATION = 0.03
RECENT_DAYS = 30

#: Explications lisibles par le gérant (variable → phrase avec la valeur du jour et la valeur habituelle)
EXPLAIN = {
    "cancel_rate": ("Annulations", "pct"),
    "cancelled_amount": ("Montant annulé", "dt"),
    "discount_rate": ("Part de remises", "pct"),
    "discount_amount": ("Remises accordées", "dt"),
    "offered_amount": ("Articles offerts", "dt"),
    "refunds": ("Remboursements", "n"),
    "refund_amount": ("Montant remboursé", "dt"),
    "self_approvals": ("Validations par lui-même", "n"),
    "cash_shortage": ("Manque en caisse", "dt"),
    "night_share": ("Encaissements après minuit", "pct"),
    "reprints": ("Réimpressions de tickets", "n"),
}


def employee_days(ds: Dataset) -> pd.DataFrame:
    """Agrégats par serveur et par journée (uniquement les journées où il a servi)."""
    lines, inv, orders = ds.lines, ds.invoices, ds.orders
    lines = lines[(lines["status"] != "brouillon") & (lines["day"] <= ds.last_day)]
    real_cancel = (lines["status"] == "annulee") & ~lines["cancel_reason"].str.startswith("Commande vide")
    lines = lines.assign(cancelled=real_cancel.astype(int), cancelled_amount=np.where(real_cancel, lines["qty"] * lines["unit_price"], 0.0))
    lines = lines.assign(offered_amount=np.where(lines["offered"] & ~real_cancel, lines["qty"] * lines["unit_price"], 0.0))
    lines = lines.assign(
        self_line=((lines["cancelled_by"] == lines["waiter_id"]) & real_cancel) | (lines["offered_by"] == lines["waiter_id"]) | (lines["discount_by"] == lines["waiter_id"])
    )
    key = ["waiter_id", "day"]
    agg = lines.groupby(key).agg(
        lines=("qty", "size"), cancelled=("cancelled", "sum"), cancelled_amount=("cancelled_amount", "sum"), offered_amount=("offered_amount", "sum"),
        self_lines=("self_line", "sum"),
    )
    orders = orders[orders["day"] <= ds.last_day]
    self_orders = orders.assign(self_disc=(orders["discount_by"] == orders["waiter_id"]).astype(int)).groupby(key)["self_disc"].sum()
    inv = inv[inv["day"] <= ds.last_day]
    valid = inv[inv["status"] == "valide"]
    refunded = inv[inv["status"] == "annulee"]
    sales = valid.groupby(key).agg(tickets=("id", "count"), revenue=("total", "sum"), discount_amount=("discount", "sum"), gross=("gross", "sum"))
    night = valid.assign(night=(valid["hour"] < config.DAY_CUTOFF_HOUR).astype(int)).groupby(key)["night"].mean().rename("night_share")
    refunds = refunded.groupby(key).agg(refunds=("id", "count"), refund_amount=("total", "sum"))
    cash = ds.cash.groupby(["owner_id", "day"])["diff"].sum().rename("cash_diff")
    cash.index = cash.index.set_names(key)
    logs = ds.logs[ds.logs["action"].str.startswith("Réimpression", na=False)].groupby(["user_id", "day"]).size().rename("reprints")
    logs.index = logs.index.set_names(key)

    df = agg.join([sales, night, refunds, cash, logs, self_orders.rename("self_orders")], how="left").fillna(0.0)
    waiters = set(ds.users.loc[ds.users["role"] == "serveur", "id"])
    df = df[df.index.get_level_values("waiter_id").isin(waiters) & (df["lines"] > 0)].copy()
    df["cancel_rate"] = df["cancelled"] / df["lines"].clip(lower=1)
    df["discount_rate"] = df["discount_amount"] / (df["revenue"] + df["discount_amount"]).clip(lower=1)
    df["self_approvals"] = df["self_lines"] + df["self_orders"]
    df["cash_shortage"] = (-df["cash_diff"]).clip(lower=0)
    return df.reset_index()


def _labels(ds: Dataset, df: pd.DataFrame) -> pd.Series:
    if ds.labels.empty:
        return pd.Series(np.nan, index=df.index)
    lab = ds.labels.set_index(["user_id", "day"])["label"]
    known = pd.Series([lab.get((u, d), np.nan) for u, d in zip(df["waiter_id"], df["day"])], index=df.index)
    # Démo : les jours sans étiquette d'un jeu de vérité terrain complet sont normaux
    if (ds.labels["source"] == "étiquette").any():
        known = known.fillna(0)
    return known


def _scores(X: np.ndarray) -> tuple[dict[str, np.ndarray], IsolationForest]:
    """Score d'anomalie (plus haut = plus atypique) pour chaque méthode non supervisée."""
    iso = IsolationForest(n_estimators=300, contamination=CONTAMINATION, random_state=config.RANDOM_STATE).fit(X)
    # LOF compare des densités : les nombreuses journées identiques (tout à zéro) rendraient la densité infinie.
    # Il est donc calculé sur les journées distinctes, puis le score est reporté sur chaque journée.
    unique, inverse = np.unique(np.round(X, 6), axis=0, return_inverse=True)
    lof = LocalOutlierFactor(n_neighbors=min(20, max(5, len(unique) // 10)), contamination=CONTAMINATION).fit(unique)
    return {"Isolation Forest": -iso.score_samples(X), "Local Outlier Factor (LOF)": -lof.negative_outlier_factor_[inverse.ravel()]}, iso


def run(ds: Dataset) -> dict:
    df = employee_days(ds)
    if len(df) < 30:
        raise ValueError("Pas assez de journées de service pour repérer des comportements inhabituels (30 nécessaires).")
    # Montants et comptages très asymétriques (souvent 0) : log puis centrage-réduction (LOF dépend des distances)
    X = StandardScaler().fit_transform(np.log1p(df[FEATURES].clip(lower=0).values))
    scores, iso_model = _scores(X)
    y = _labels(ds, df)
    has_labels = y.notna().sum() >= 20 and y.fillna(0).sum() >= 3
    notes: list[str] = []
    results = []
    k = max(1, int(round(CONTAMINATION * len(df))))
    for name, s in scores.items():
        thr = float(np.sort(s)[-k])
        m = metrics.classification(y.fillna(0), s, thr) if has_labels else {"alertes": k}
        results.append({"name": name, "metrics": m})

    if has_labels:
        # Supervisé : apprend sur les journées anciennes étiquetées, teste sur les plus récentes
        lab = df[y.notna()].assign(target=y[y.notna()].astype(int))
        days = np.sort(lab["day"].unique())
        cut = days[int(len(days) * 0.6)]
        tr, te = lab[lab["day"] < cut], lab[lab["day"] >= cut]
        if tr["target"].sum() >= 2 and te["target"].sum() >= 1:
            pos = float(tr["target"].sum())
            clf = common.xgboost_classifier((len(tr) - pos) / pos).fit(tr[FEATURES], tr["target"])
            proba = clf.predict_proba(te[FEATURES])[:, 1]
            results.append({"name": "XGBoost (supervisé)", "metrics": metrics.classification(te["target"], proba, 0.5)})
            notes.append(f"XGBoost est évalué sur les journées à partir du {common.iso(cut)} (apprentissage sur les précédentes).")
            # Comparaison équitable : les méthodes non supervisées sur la même période de test
            for r, (name, s) in zip(results, scores.items()):
                thr = float(np.sort(s)[-k])
                r["metrics_periode_test"] = metrics.classification(te["target"], pd.Series(s, index=df.index).loc[te.index], thr)
        notes.append("Évaluation sur les journées étiquetées (vérité terrain de la démo et avis du gérant).")
    else:
        notes.append("Pas encore assez d'avis du gérant pour mesurer la précision : chaque avis « normal » ou « à suivre » améliore le suivi.")

    def key(r):
        m = r.get("metrics_periode_test") or r["metrics"]
        return m.get("PR_AUC") or 0

    # En production, l'alerte vient d'une méthode non supervisée (elle repère aussi les cas jamais vus)
    unsupervised = [r for r in results if r["name"] in scores]
    best = max(unsupervised, key=key) if has_labels else unsupervised[0]
    for r in results:
        r["selected"] = r is best
    chosen = best["name"]
    alerts = _alerts(ds, df, scores[chosen], k)
    return {
        "task": "anomalies",
        "title": TITLE,
        "target": "Journées de service inhabituelles (par serveur)",
        "selection_metric": "PR-AUC" if has_labels else "—",
        "evaluation": "Sur toutes les journées étiquetées" if has_labels else "Non supervisée (pas d'étiquettes)",
        "models": results,
        "selected": chosen,
        "period": {"train": [common.iso(df["day"].min()), common.iso(df["day"].max())], "test": None},
        "rows": {"journees": len(df), "etiquetees_anormales": int(y.fillna(0).sum()) if has_labels else 0},
        "importance": [],
        "notes": notes,
        "alerts": alerts,
        "_model": iso_model if chosen == "Isolation Forest" else None,
    }


def _alerts(ds: Dataset, df: pd.DataFrame, score: np.ndarray, k: int) -> list[dict]:
    """Journées récentes les plus atypiques, avec les raisons en clair."""
    df = df.assign(score=score)
    cutoff = df["score"].sort_values().iloc[-k]
    recent = df[df["day"] > ds.last_day - pd.Timedelta(days=RECENT_DAYS)]
    flagged = recent[recent["score"] >= cutoff].sort_values("score", ascending=False)
    names = ds.users.set_index("id")["name"].to_dict()
    feedback = {(r.user_id, common.iso(r.day)): r.label for r in ds.labels.itertuples() if r.source == "gérant"}
    rank = df["score"].rank(pct=True)
    out = []
    for i, row in flagged.iterrows():
        mine = df[df["waiter_id"] == row["waiter_id"]]
        reasons = []
        for f in FEATURES:
            typical = float(df[f].median())
            spread = float(df[f].quantile(0.9) - typical) or 1e-9
            z = (row[f] - typical) / spread
            if z > 1.5 and row[f] > 0:
                reasons.append((z, f, float(row[f]), float(mine[f].median())))
        reasons.sort(reverse=True)
        day = common.iso(row["day"])
        out.append(
            {
                "user_id": row["waiter_id"], "name": names.get(row["waiter_id"], row["waiter_id"]), "day": day,
                "score": int(round(100 * float(rank.loc[i]))),
                "tickets": int(row["tickets"]), "revenue": round(float(row["revenue"]), 3),
                "reasons": [{"key": f, "label": EXPLAIN[f][0], "kind": EXPLAIN[f][1], "value": round(v, 3), "usual": round(u, 3)} for _, f, v, u in reasons[:4]],
                "verdict": None if (row["waiter_id"], day) not in feedback else ("suspect" if feedback[(row["waiter_id"], day)] == 1 else "normal"),
            }
        )
    return out
