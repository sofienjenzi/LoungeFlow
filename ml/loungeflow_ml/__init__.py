"""Module Machine Learning de LoungeFlow (DA Coffee).

Quatre objectifs, entraînés sur l'historique de l'application :
  - détection des anomalies et des fraudes (Isolation Forest, LOF, XGBoost si étiquettes) ;
  - prédiction des ruptures de stock à 3 jours (LightGBM, XGBoost, Random Forest) ;
  - prévision du chiffre d'affaires journalier (LightGBM, XGBoost, SARIMA, Prophet si installé) ;
  - prévision de la demande par produit (LightGBM, XGBoost, Croston/SBA, CatBoost si installé).
"""

__version__ = "1.0.0"
