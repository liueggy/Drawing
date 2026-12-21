"""Build the two offline installers on Linux. Run npm ci and npm run build first."""
from pathlib import Path
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import urllib.request

VERSION = json.loads(Path("desktop/package.json").read_text())["version"]
RUNTIME = '45.8.2'
HASHES = {
    'linux': 'fac4e412c83c71d4fe78c098aba46486db84e76e7511bce28dfe914ee2c737a3',
    'win32': '995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3',
}
out = Path(sys.argv[1]).resolve()
cache = Path(sys.argv[2]).resolve()
out.mkdir(parents=True,exist_ok=True)
cache.mkdir(parents=True,exist_ok=True)

def run(*args):
    subprocess.run(args,check=True)

def prepare(platform,root):
    archive = cache/f'electron-v{RUNTIME}-{platform}-x64.zip'
    if not archive.exists():
        urllib.request.urlretrieve(f'https://github.com/electron/electron/releases/download/v{RUNTIME}/{archive.name}',archive)
    with archive.open('rb') as stream:
        assert hashlib.file_digest(stream, 'sha256').hexdigest() == HASHES[platform], 'Unexpected Electron distribution'
    root.mkdir(parents=True)
    run('unzip','-qo',archive,'-d',root)
    for pack in (root/'locales').glob('*.pak'):
        if pack.name not in ('en-US.pak','zh-CN.pak','zh-TW.pak'):
            pack.unlink()
    run(sys.executable,'scripts/stage-desktop.py',root)

def windows(tmp):
    root = tmp/'Drawing'
    prepare('win32',root)
    run('node','scripts/brand-windows.mjs',root)
    manifest = tmp/'uninstall.nsh'
    with manifest.open('w') as stream:
        for file in sorted(root.rglob('*'),reverse=True):
            action='RMDir' if file.is_dir() else 'Delete'
            rel=str(file.relative_to(root)).replace('/','\\')
            stream.write(f'{action} "$INSTDIR\\{rel}"\n')
    dst = out/f'Drawing-{VERSION}-Setup-x64.exe'
    run('makensis','-V2','-INPUTCHARSET','UTF8',f'-DVERSION={VERSION}',
        f'-DICON={Path("assets/Drawing.ico").resolve()}',f'-DSOURCE={root}',f'-DDEST={dst}',
        f'-DMANIFEST={manifest}','desktop/setup.nsi')

def linux(tmp):
    root = tmp/'opt/drawing'
    prepare('linux',root)
    (root/'electron').rename(root/'drawing')
    (tmp/'DEBIAN').mkdir()
    (tmp/'DEBIAN/control').write_text(f"""Package: drawing-workbench
Version: {VERSION}
Section: graphics
Priority: optional
Architecture: amd64
Maintainer: Drawing <drawing@localhost>
Depends: libgtk-3-0 | libgtk-3-0t64, libnss3, libxss1, libasound2 | libasound2t64, libgbm1, libxkbcommon0, libatk-bridge2.0-0 | libatk-bridge2.0-0t64, libdrm2, libx11-6, libxfixes3, libxrandr2, libcups2 | libcups2t64
Description: Drawing desktop CAD workbench
 Local parametric modelling and engineering drawings.
""")
    desktop=tmp/'usr/share/applications/drawing.desktop'
    desktop.parent.mkdir(parents=True)
    desktop.write_text("""[Desktop Entry]
Type=Application
Name=Drawing
Name[zh_CN]=Drawing 图灵
Exec=/opt/drawing/drawing
Icon=/opt/drawing/resources/app/Drawing.png
Terminal=false
Categories=Graphics;Engineering;
StartupWMClass=Drawing
""")
    for f in tmp.rglob('*'):
        f.chmod(0o755 if f.is_dir() or f.name in ['drawing','chrome_crashpad_handler'] else 0o644)
    (root/'chrome-sandbox').chmod(0o4755)
    tmp.chmod(0o755)
    run('dpkg-deb','--root-owner-group','-Zzstd','-z10','--threads-max=2','--build',tmp,out/f'drawing-workbench_{VERSION}_amd64.deb')

for target in sys.argv[3:] or ['win32','linux']:
    with tempfile.TemporaryDirectory(dir=cache) as temp:
        {'win32':windows,'linux':linux}[target](Path(temp))
