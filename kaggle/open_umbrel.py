#!/usr/bin/env python3
"""Display a safe clickable link to this Kaggle session's Umbrel UI."""
from __future__ import annotations

import glob
import html
from pathlib import Path


def find_base_url() -> str | None:
    for proc in glob.glob("/proc/[0-9]*/cmdline"):
        try:
            args = Path(proc).read_bytes().decode(errors="ignore").split("\0")
        except OSError:
            continue
        joined = " ".join(args)
        if "jupyter-server" not in joined and "jupyter-notebook" not in joined:
            continue
        for index, arg in enumerate(args):
            if arg.startswith(("--NotebookApp.base_url=", "--ServerApp.base_url=")):
                return arg.split("=", 1)[1].rstrip("/")
            if arg in ("--NotebookApp.base_url", "--ServerApp.base_url") and index + 1 < len(args):
                return args[index + 1].rstrip("/")
    return None


def main() -> int:
    base = find_base_url()
    if not base:
        print("Não encontrei o endereço-base do Jupyter. Execute este arquivo dentro do Kaggle Notebook.")
        return 1
    target = base.rstrip("/") + "/3000/" if base.rstrip("/").endswith("/proxy") else base.rstrip("/") + "/proxy/3000/"
    try:
        from IPython.display import HTML, display
        display(HTML(
            '<div style="padding:12px;border:1px solid #888;border-radius:8px">'
            '<a style="font-size:18px;font-weight:600" target="_blank" rel="noopener" href="'
            + html.escape(target, quote=True)
            + '">Abrir Umbrel Kaggle</a></div>'
        ))
    except ImportError:
        print("Abra este arquivo com %run dentro de uma célula do Kaggle Notebook.")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
