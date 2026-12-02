FROM python:3.12-slim

# LightGBM et XGBoost utilisent OpenMP
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY loungeflow_ml ./loungeflow_ml

# Données de l'application en lecture seule, résultats dans un volume séparé
ENV DATA_DIR=/data \
    ML_OUTPUT_DIR=/ml-output \
    TZ=Africa/Tunis \
    PYTHONUNBUFFERED=1
RUN useradd --create-home --uid 1001 ml && mkdir -p /ml-output && chown ml:ml /ml-output
USER ml

EXPOSE 8000
VOLUME ["/ml-output"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4)"
CMD ["python", "-m", "uvicorn", "loungeflow_ml.api:app", "--host", "0.0.0.0", "--port", "8000"]
