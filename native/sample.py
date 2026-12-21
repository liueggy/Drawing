"""Produce the initial interactive model once at build time."""
from pathlib import Path
import resource, subprocess, tempfile, shutil
root = Path('dist/native').resolve()
with tempfile.TemporaryDirectory() as tmp:
    subprocess.run([root/'node','--max-old-space-size=160','--liftoff-only','--wasm-num-compilation-tasks=1',root/'worker.cjs'],
                   input='{"project":{},"text":"平口钳"}'.encode(),cwd=tmp,check=True)
    print('Peak RSS',resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss,'KiB')
    dest=root/'sample'
    if dest.exists(): shutil.rmtree(dest)
    shutil.copytree(tmp,dest,ignore=shutil.ignore_patterns('stage'))
