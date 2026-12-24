"""Render README.md to a single self-contained guide.html (no assets, no extra folders).

    python3 docs/build_readme.py
"""
import re
from pathlib import Path

import markdown

ROOT = Path(__file__).resolve().parents[1]
REPO = "https://github.com/patel0ankur/ai-infra-gpu/blob/main/eks-agent-benchmarking/"
body = markdown.markdown((ROOT / "README.md").read_text(), extensions=["tables", "fenced_code", "sane_lists"])
# links to project files open on GitHub (the guide is served by GitHub Pages, which does not serve .md as-is)
body = re.sub(r'href="(?![a-z]+:|#|/)([^"]+)"', lambda m: f'href="{REPO}{m.group(1)}"', body)
CSS = """
:root{--bg:#fff;--fg:#0f172a;--muted:#64748b;--line:#e2e8f0;--soft:#f8fafc;--accent:#2563eb}
@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--fg:#e6edf3;--muted:#8b949e;--line:#30363d;--soft:#161b22;--accent:#58a6ff}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:960px;margin:0 auto;padding:40px 24px 80px}
h1{font-size:30px;line-height:1.25;margin:0 0 16px}
h2{font-size:21px;margin:40px 0 12px;padding-bottom:6px;border-bottom:1px solid var(--line)}
a{color:var(--accent)}
code{font:13.5px ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--soft);border:1px solid var(--line);border-radius:5px;padding:1px 5px}
table{border-collapse:collapse;width:100%;margin:14px 0;font-size:14.5px}
th,td{border:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top}
th{background:var(--soft)}
tr:nth-child(even) td{background:color-mix(in srgb,var(--soft) 60%,transparent)}
ul{padding-left:22px}
"""
html = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Agent Benchmarking on Amazon EKS</title><style>{CSS}</style></head>
<body><main>
{body}
</main></body></html>
"""
(ROOT / "guide.html").write_text(html)
print("wrote guide.html")
