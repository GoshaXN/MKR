"""Экспорт того же контракта, который использует Swagger UI."""
import json
import sys
from pathlib import Path

from app.main import app


def main():
    data = json.dumps(app.openapi(), ensure_ascii=False, indent=2) + "\n"
    if len(sys.argv) > 1:
        target = Path(sys.argv[1])
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(data, encoding="utf-8", newline="\n")
    else:
        sys.stdout.buffer.write(data.encode("utf-8"))


if __name__ == "__main__":
    main()
