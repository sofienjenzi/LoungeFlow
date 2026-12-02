"""Lecture des données de l'application (state.json du serveur) en tables pandas.

Les montants de l'application sont en millimes : ils sont convertis en dinars (DT).
La « journée de service » va de 5 h à 5 h, comme dans l'application.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path

import pandas as pd

from . import config

MS = 1000.0  # millimes → DT


def _day_from_ms(ms: pd.Series) -> pd.Series:
    t = pd.to_datetime(ms, unit="ms", utc=True).dt.tz_convert(config.TIMEZONE)
    return (t - pd.Timedelta(hours=config.DAY_CUTOFF_HOUR)).dt.tz_localize(None).dt.normalize()


def _hour_from_ms(ms: pd.Series) -> pd.Series:
    return pd.to_datetime(ms, unit="ms", utc=True).dt.tz_convert(config.TIMEZONE).dt.hour


def service_today() -> pd.Timestamp:
    now = pd.Timestamp.now(tz=config.TIMEZONE)
    return (now - pd.Timedelta(hours=config.DAY_CUTOFF_HOUR)).tz_localize(None).normalize()


@dataclass
class Dataset:
    users: pd.DataFrame
    products: pd.DataFrame
    categories: pd.DataFrame
    stock_items: pd.DataFrame
    suppliers: pd.DataFrame
    orders: pd.DataFrame
    lines: pd.DataFrame
    invoices: pd.DataFrame
    movements: pd.DataFrame
    cash: pd.DataFrame
    logs: pd.DataFrame
    labels: pd.DataFrame
    promotions: pd.DataFrame
    first_day: pd.Timestamp
    last_day: pd.Timestamp
    source: str

    @property
    def n_days(self) -> int:
        return int((self.last_day - self.first_day).days) + 1


def _frame(rows: list[dict], columns: list[str]) -> pd.DataFrame:
    return pd.DataFrame(rows, columns=columns) if rows else pd.DataFrame(columns=columns)


def _read_json(path: Path) -> dict | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _read_database(url: str) -> dict | None:
    """Dernier état complet enregistré par le serveur dans PostgreSQL (table app_state)."""
    try:
        import psycopg

        with psycopg.connect(url, connect_timeout=10) as connection:
            row = connection.execute("SELECT payload FROM app_state WHERE id = 1").fetchone()
        return row[0] if row else None
    except Exception as e:  # noqa: BLE001 – base indisponible : on se replie sur le fichier
        print(f"PostgreSQL indisponible ({e}) : lecture de {config.STATE_FILE}")
        return None


def load(state_file: Path | None = None) -> Dataset:
    path = state_file or config.STATE_FILE
    raw, source = None, str(path)
    database_url = os.environ.get("DATABASE_URL")
    if database_url and state_file is None:
        raw, source = _read_database(database_url), "PostgreSQL (app_state)"
    if raw is None:
        raw, source = _read_json(path), str(path)
    if raw is None:
        raise FileNotFoundError(f"Données introuvables : {path}")
    d = raw.get("data", raw)

    users = _frame([{"id": u["id"], "name": u["name"], "role": u["role"]} for u in d.get("users", [])], ["id", "name", "role"])
    categories = _frame(
        [{"id": c["id"], "name": c["name"], "family": c.get("family"), "names": c.get("names") or {}} for c in d.get("categories", [])],
        ["id", "name", "family", "names"],
    )
    products = _frame(
        [
            {
                "id": p["id"], "name": p["name"], "names": p.get("names") or {}, "category_id": p.get("categoryId"), "price": p.get("price", 0) / MS,
                "available": p.get("available", True), "recipe": p.get("recipe") or [],
            }
            for p in d.get("products", [])
        ],
        ["id", "name", "names", "category_id", "price", "available", "recipe"],
    )
    suppliers = _frame(
        [{"id": s["id"], "name": s["name"], "lead_days": s.get("leadDays")} for s in d.get("suppliers", [])], ["id", "name", "lead_days"]
    )
    stock_items = _frame(
        [
            {
                "id": s["id"], "name": s["name"], "unit": s["unit"], "qty": float(s["qty"]), "alert": float(s.get("alertThreshold", 0)),
                "supplier_id": s.get("supplierId"), "area": s.get("area"),
            }
            for s in d.get("stockItems", [])
        ],
        ["id", "name", "unit", "qty", "alert", "supplier_id", "area"],
    )

    # Commandes et lignes (la demande se lit sur les commandes, pas sur les factures partielles)
    order_rows, line_rows = [], []
    for o in d.get("orders", []):
        disc = o.get("discount") or {}
        order_rows.append(
            {
                "id": o["id"], "day": o["day"], "waiter_id": o.get("waiterId"), "status": o["status"], "type": o.get("type"),
                "created_at": o.get("createdAt"), "discount_by": disc.get("approvedBy"), "has_discount": bool(disc),
                "cancel_reason": o.get("cancelReason") or "",
            }
        )
        for line in o.get("lines", []):
            ldisc = line.get("discount") or {}
            line_rows.append(
                {
                    "order_id": o["id"], "day": o["day"], "waiter_id": o.get("waiterId"), "order_status": o["status"],
                    "product_id": line.get("productId"), "category_id": line.get("categoryId"), "qty": float(line.get("qty", 0)),
                    "unit_price": line.get("unitPrice", 0) / MS, "status": line.get("status"), "offered": bool(line.get("offered")),
                    "offered_by": line.get("offeredBy"), "cancel_reason": line.get("cancelReason") or "", "cancelled_by": line.get("cancelledBy"),
                    "discount_by": ldisc.get("approvedBy"),
                }
            )
    orders = _frame(order_rows, ["id", "day", "waiter_id", "status", "type", "created_at", "discount_by", "has_discount", "cancel_reason"])
    lines = _frame(
        line_rows,
        ["order_id", "day", "waiter_id", "order_status", "product_id", "category_id", "qty", "unit_price", "status", "offered", "offered_by",
         "cancel_reason", "cancelled_by", "discount_by"],
    )
    for df in (orders, lines):
        df["day"] = pd.to_datetime(df["day"])

    invoices = _frame(
        [
            {
                "id": i["id"], "day": i["day"], "at": i["at"], "waiter_id": i.get("waiterId"), "cashier_id": i.get("cashierId"),
                "total": i.get("total", 0) / MS, "discount": i.get("discount", 0) / MS, "gross": i.get("gross", 0) / MS, "tip": i.get("tip", 0) / MS,
                "status": i.get("status"), "cancelled_by": i.get("cancelledBy"), "print_count": i.get("printCount", 0),
            }
            for i in d.get("invoices", [])
        ],
        ["id", "day", "at", "waiter_id", "cashier_id", "total", "discount", "gross", "tip", "status", "cancelled_by", "print_count"],
    )
    invoices["day"] = pd.to_datetime(invoices["day"])
    invoices["hour"] = _hour_from_ms(invoices["at"]) if len(invoices) else pd.Series(dtype=int)

    movements = _frame(
        [{"at": m["at"], "item_id": m["stockItemId"], "delta": float(m["delta"]), "type": m["type"]} for m in d.get("stockMovements", [])],
        ["at", "item_id", "delta", "type"],
    )
    movements["day"] = _day_from_ms(movements["at"]) if len(movements) else pd.Series(dtype="datetime64[ns]")

    cash = _frame(
        [
            {
                "id": c["id"], "owner_id": c.get("ownerId") or c.get("openedBy"), "opened_at": c.get("openedAt"), "closed_at": c.get("closedAt"),
                "counted": (c.get("countedCash") or 0) / MS, "expected": (c.get("expectedCash") or 0) / MS,
            }
            for c in d.get("cashSessions", [])
            if c.get("closedAt")
        ],
        ["id", "owner_id", "opened_at", "closed_at", "counted", "expected"],
    )
    cash["day"] = _day_from_ms(cash["opened_at"]) if len(cash) else pd.Series(dtype="datetime64[ns]")
    cash["diff"] = cash["counted"] - cash["expected"]

    logs = _frame([{"at": entry["at"], "user_id": entry.get("userId"), "action": entry.get("action")} for entry in d.get("logs", [])], ["at", "user_id", "action"])
    logs["day"] = _day_from_ms(logs["at"]) if len(logs) else pd.Series(dtype="datetime64[ns]")

    labels = _load_labels()
    promotions = _load_promotions()

    days = pd.concat([invoices["day"], orders["day"]]).dropna()
    if days.empty:
        raise ValueError("Aucune vente dans l'historique : rien à apprendre pour l'instant.")
    first_day = days.min()
    # Dernière journée complète : la veille de la journée en cours (la journée en cours est partielle)
    last_day = min(days.max(), service_today() - pd.Timedelta(days=1))
    return Dataset(
        users, products, categories, stock_items, suppliers, orders, lines, invoices, movements, cash, logs, labels, promotions,
        first_day, last_day, source,
    )


def _load_labels() -> pd.DataFrame:
    """Étiquettes connues : vérité terrain (démo) + avis du gérant sur les alertes."""
    rows = []
    known = _read_json(config.LABELS_FILE) or {}
    for entry in known.get("labels", []):
        rows.append({"user_id": entry["userId"], "day": entry["day"], "label": int(entry.get("label", 1)), "source": "étiquette"})
    feedback = _read_json(config.FEEDBACK_FILE) or {}
    for entry in feedback.get("items", []):
        rows.append({"user_id": entry["userId"], "day": entry["day"], "label": 1 if entry["verdict"] == "suspect" else 0, "source": "gérant"})
    df = _frame(rows, ["user_id", "day", "label", "source"])
    df["day"] = pd.to_datetime(df["day"])
    # L'avis du gérant l'emporte sur une étiquette pour le même jour
    return df.drop_duplicates(["user_id", "day"], keep="last")


def _load_promotions() -> pd.DataFrame:
    rows = []
    for f in config.META_FILES:
        meta = _read_json(f) or {}
        for p in meta.get("promotions", []):
            rows.append({"day": p["day"], "category_id": p.get("categoryId")})
    df = _frame(rows, ["day", "category_id"])
    df["day"] = pd.to_datetime(df["day"])
    return df
