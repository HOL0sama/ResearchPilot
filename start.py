"""Compatibility entry point for ResearchPilot Desktop."""

from pathlib import Path
from subprocess import Popen

if __name__ == "__main__":
    root = Path(__file__).resolve().parent
    exe = root / "dist" / "ResearchPilot" / "ResearchPilot.exe"
    if exe.exists():
        Popen([str(exe)], cwd=root)
    else:
        Popen([str(root / "node_modules/electron/dist/electron.exe"), "."], cwd=root)
