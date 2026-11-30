import threading

_forecast_models_cache = {}
_model_lock = threading.Lock()


def load_forecast_models():
    """Initialize lightweight pure-Python forecast baselines into cache at startup."""
    with _model_lock:
        if not _forecast_models_cache:
            _forecast_models_cache.update({
                "Water Supply": {"daily_baseline": 2.0, "trend": "stable"},
                "Roads & Infrastructure": {"daily_baseline": 2.0, "trend": "stable"},
                "Electricity": {"daily_baseline": 1.5, "trend": "stable"},
                "Sanitation": {"daily_baseline": 1.5, "trend": "stable"},
                "General": {"daily_baseline": 2.0, "trend": "stable"},
            })
        print(f"Forecast baselines loaded: {list(_forecast_models_cache.keys())}")


def get_forecast_model(category: str):
    """Retrieve baseline metadata from cache."""
    return _forecast_models_cache.get(category)


def update_forecast_cache(models: dict):
    """Thread-safe update of cached forecast baselines."""
    with _model_lock:
        _forecast_models_cache.update(models)
        print(f"Forecast cache updated with {len(models)} baselines")


def retrain_forecast_models_async():
    """Trigger background baseline refresh."""
    from app.services.retrain_service import retrain_forecast_models
    threading.Thread(target=retrain_forecast_models, daemon=True).start()
