"""Jours fériés tunisiens (fêtes religieuses : dates approximatives, à ajuster chaque année)."""

from __future__ import annotations

from datetime import date

HOLIDAYS: dict[str, str] = {
    "2025-01-01": "Jour de l'an", "2025-03-20": "Fête de l'indépendance", "2025-03-30": "Aïd el-Fitr", "2025-03-31": "Aïd el-Fitr",
    "2025-04-09": "Journée des martyrs", "2025-05-01": "Fête du travail", "2025-06-06": "Aïd el-Adha", "2025-06-07": "Aïd el-Adha",
    "2025-06-26": "Nouvel an de l'Hégire", "2025-07-25": "Fête de la République", "2025-08-13": "Fête de la femme", "2025-09-04": "Mouled",
    "2025-10-15": "Fête de l'évacuation", "2025-12-17": "Fête de la révolution",
    "2026-01-01": "Jour de l'an", "2026-03-20": "Fête de l'indépendance / Aïd el-Fitr", "2026-03-21": "Aïd el-Fitr",
    "2026-04-09": "Journée des martyrs", "2026-05-01": "Fête du travail", "2026-05-27": "Aïd el-Adha", "2026-05-28": "Aïd el-Adha",
    "2026-06-16": "Nouvel an de l'Hégire", "2026-07-25": "Fête de la République", "2026-08-13": "Fête de la femme", "2026-08-25": "Mouled",
    "2026-10-15": "Fête de l'évacuation", "2026-12-17": "Fête de la révolution",
    "2027-01-01": "Jour de l'an", "2027-03-10": "Aïd el-Fitr", "2027-03-20": "Fête de l'indépendance", "2027-04-09": "Journée des martyrs",
    "2027-05-01": "Fête du travail", "2027-05-17": "Aïd el-Adha", "2027-07-25": "Fête de la République", "2027-08-13": "Fête de la femme",
}


def is_holiday(d: date) -> bool:
    return d.isoformat() in HOLIDAYS
