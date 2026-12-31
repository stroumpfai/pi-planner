# PI Planning — Backend

Python 3.14 / FastAPI / SQLAlchemy 2.0 / SQLite / Alembic.

## Setup

```bash
python3.14 -m venv venv && source venv/bin/activate   # or: uv venv --seed -p 3.14 venv
pip install -e ".[dev]" -c requirements-lock.txt
cp .env.example .env
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

API docs: http://localhost:8000/docs

## Commands

| Command | Description |
|---------|-------------|
| `uvicorn app.main:app --reload` | Start dev server |
| `pytest tests/` | Run all tests |
| `pytest --cov=app tests/` | With coverage |
| `alembic upgrade head` | Apply migrations |
| `alembic revision --autogenerate -m "..."` | New migration |
