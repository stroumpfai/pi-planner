"""What moved: a venv's installed packages against its requirements-lock.txt.

    <venv>/bin/python scripts/pydrift.py <service>/requirements-lock.txt

Prints a Markdown table of every package whose installed version differs from
its pin, plus the packages that appeared or went away. The canary workflow
(.github/workflows/canary.yml) installs without the lock and writes this to the
job summary, so a red run names the releases to suspect first. Run it with the
venv's own interpreter: it reads that interpreter's installed distributions.
Exits 0 whatever it finds — drift is information here, not a failure.
"""

import re
import sys
from importlib.metadata import distributions
from pathlib import Path

IGNORED = {"pip", "setuptools", "wheel"}


def canonical(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower()


def locked(path: Path) -> dict[str, str]:
    pins: dict[str, str] = {}
    for line in path.read_text().splitlines():
        line = line.split("#", 1)[0].strip()
        if "==" in line:
            name, version = line.split("==", 1)
            pins[canonical(name)] = version.strip()
    return pins


def installed(skip: set[str]) -> dict[str, str]:
    found: dict[str, str] = {}
    for dist in distributions():
        name = canonical(dist.metadata["Name"] or "")
        if name and name not in IGNORED and name not in skip:
            found[name] = dist.version
    return found


def main() -> None:
    lock_path = Path(sys.argv[1])
    pins = locked(lock_path)
    # The service itself is installed editable and never pinned.
    project = re.search(r'^name\s*=\s*"([^"]+)"', (lock_path.parent / "pyproject.toml").read_text(), re.M)
    have = installed({canonical(project.group(1))} if project else set())

    rows = []
    for name in sorted(pins.keys() | have.keys()):
        old, new = pins.get(name), have.get(name)
        if old != new:
            rows.append(f"| {name} | {old or '*(new)*'} | {new or '*(gone)*'} |")

    print(f"#### {lock_path.parent.name}: {len(rows)} of {len(pins)} pins moved")
    if rows:
        print("\n| package | locked | installed |\n|---|---|---|")
        print("\n".join(rows))
    print()


if __name__ == "__main__":
    main()
