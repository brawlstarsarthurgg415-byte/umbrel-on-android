#!/usr/bin/env python3
"""Read-only capability check for the Umbrel Kaggle runtime."""

from __future__ import annotations

import os
import platform
import shutil
import subprocess
from pathlib import Path


def run(command: list[str]) -> tuple[int, str]:
    try:
        result = subprocess.run(
            command, text=True, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, timeout=8, check=False
        )
        return result.returncode, result.stdout.strip()
    except (OSError, subprocess.TimeoutExpired) as exc:
        return 127, str(exc)


def main() -> int:
    print("Umbrel Kaggle — runtime preflight")
    print(f"Platform: {platform.platform()}")
    print(f"Architecture: {platform.machine()}")
    print(f"Python: {platform.python_version()}")
    print(f"User ID: {os.getuid() if hasattr(os, 'getuid') else 'unknown'}")

    print("\nResources:")
    for path in ("/proc/meminfo",):
        try:
            for line in Path(path).read_text().splitlines():
                if line.startswith(("MemTotal:", "MemAvailable:")):
                    print(f"  {line}")
        except OSError as exc:
            print(f"  Cannot read {path}: {exc}")

    print("\nDocker:")
    docker = shutil.which("docker")
    print(f"  CLI: {docker or 'not found'}")
    if docker:
        code, output = run([docker, "info", "--format", "{{.ServerVersion}}"])
        print(f"  Daemon check: {'available' if code == 0 else 'unavailable'}")
        if output:
            print(f"  Detail: {output[:500]}")
    else:
        print("  Daemon check: skipped (CLI missing)")

    print("\nVirtualization:")
    kvm = Path("/dev/kvm")
    print(f"  /dev/kvm exists: {'yes' if kvm.exists() else 'no'}")
    print(f"  /dev/kvm accessible: {'yes' if os.access(kvm, os.R_OK | os.W_OK) else 'no'}")

    print("\nNetworking:")
    for name in ("hostname",):
        binary = shutil.which(name)
        if binary:
            code, output = run([binary])
            if code == 0 and output:
                print(f"  Hostname: {output[:200]}")

    print("\nThis check is read-only. No Docker daemon, VM, tunnel, or Umbrel service was started.")
    print("Next step: choose a runtime path based on the capabilities reported above.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
