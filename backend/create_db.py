import os
import sys

sys.path.append(os.path.dirname(os.path.abspath(__file__)))

from app.db.connection import SessionLocal, initialize_database
from app.services.authority_service import seed_default_authorities

print("Creating SamadhanAI database tables...")

try:
    initialize_database()
    with SessionLocal() as db:
        seed_default_authorities(db)
    print("Tables and default authorities are ready.")
except Exception as e:
    print(f"Database setup failed: {e}")
    raise


