"""Lancement du service : python -m src.api (variables RECO_API_HOST et RECO_API_PORT, ou le .env)."""
import logging
import os
import re
from pathlib import Path

import uvicorn

ENV_FILE = Path(__file__).resolve().parents[2] / ".env"


def load_dotenv() -> None:
    """Lit le .env de la racine sans écraser les variables déjà définies (comme le mock)."""
    if not ENV_FILE.exists():
        return
    for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
        match = re.match(r"^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$", line)
        if match:
            os.environ.setdefault(match[1], match[2].strip("\"'"))


if __name__ == "__main__":
    load_dotenv()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s : %(message)s")
    uvicorn.run("src.api.app:app", host=os.environ.get("RECO_API_HOST", "127.0.0.1"),
                port=int(os.environ.get("RECO_API_PORT", "8000")))
