"""Stage the standalone app in an unpacked, checksum-verified Electron distribution."""
import ast
import shutil
import sys
from pathlib import Path

root = Path(sys.argv[1]).resolve()
app = root / 'resources/app'
app.mkdir(parents=True, exist_ok=True)
(root/'resources/default_app.asar').unlink(missing_ok=True)
for src in [*Path('desktop').glob('*.cjs'),Path('desktop/package.json'),Path('assets/Drawing.png'),Path('DESKTOP.md'),
            Path('dist/Drawing.html'),Path('dist/worker.js'),Path('dist/kernel.wasm.gz'),Path('dist/OCCT-NOTICES.txt'),Path('THIRD_PARTY.txt')]:
    shutil.copy(src, app / src.name)
tree = ast.parse(Path('scripts/desktop_agent.py').read_text())
prompt = next(ast.literal_eval(n.value) for n in tree.body if isinstance(n,ast.Assign) and n.targets[0].id=='SYSTEM')
(app / 'prompt.txt').write_text(prompt)
