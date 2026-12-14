#!/usr/bin/env python3
import datetime
import pathlib
import re
import sys

root = pathlib.Path(__file__).resolve().parent.parent
version = root / 'js' / 'version.js'

text = version.read_text(encoding='utf-8') if version.exists() else 'export const BUILD = 0;'
current = int(re.search(r'BUILD = (\d+)', text).group(1))
build = int(sys.argv[1]) if len(sys.argv) > 1 else current + 1
stamp = datetime.datetime.now().strftime('%Y-%m-%d %H:%M')
version.write_text(f"export const BUILD = {build};\nexport const BUILT = '{stamp}';\n", encoding='utf-8')

tag = f'?v={build}'
for path in (root / 'js').glob('*.js'):
    src = path.read_text(encoding='utf-8')
    out = re.sub(r"""(from\s+|import\s*\(\s*)(['"])(\./[\w-]+\.js)(\?v=\d+)?\2""", lambda m: f'{m.group(1)}{m.group(2)}{m.group(3)}{tag}{m.group(2)}', src)
    if out != src:
        path.write_text(out, encoding='utf-8')

index = root / 'index.html'
html = index.read_text(encoding='utf-8')
html = re.sub(r'href="style\.css(\?v=\d+)?"', f'href="style.css{tag}"', html)
html = re.sub(r'src="js/app\.js(\?v=\d+)?"', f'src="js/app.js{tag}"', html)
index.write_text(html, encoding='utf-8')

print(f'build {build} ({stamp})')
