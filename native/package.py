"""Package linux + Windows x64. Run from repository root after building both targets."""
import json, os, shutil, subprocess, sys, tempfile, tomllib
from pathlib import Path
out=Path(sys.argv[1]).resolve()
out.mkdir(parents=True,exist_ok=True)
runtime=Path(sys.argv[2]).resolve()
version=tomllib.loads(Path('native/Cargo.toml').read_text())['package']['version']
def notices(dest):
    registry=Path(os.getenv('CARGO_HOME',Path.home()/'.cargo'))/'registry/src'
    entries=[]
    seen=set()
    for pkg in tomllib.loads(Path('native/Cargo.lock').read_text())['package']:
        name=pkg['name']+'-'+pkg['version']
        for crate in registry.glob('*/'+name):
            manifest=tomllib.loads((crate/'Cargo.toml').read_text())['package']
            entries.append(name+'   '+manifest.get('license','')+'   '+manifest.get('repository',''))
            for path in sorted(crate.iterdir()):
                if path.name.lower().startswith(('license','licence','copying','notice')) and path.is_file():
                    text=path.read_text(errors='replace')
                    if text not in seen:
                        entries.append(text)
                        seen.add(text)
            if pkg['name']=='epaint_default_fonts':
                for path in (crate/'fonts').glob('*.txt'):entries.append(path.read_text())
    (dest/'Rust-NOTICES.txt').write_text('\n'.join(entries))
def stage(root,windows):
    root.mkdir(parents=True)
    source=Path('dist/native')
    for file in ['worker.cjs','package.json','replicad_single.cjs','replicad_single.js','replicad_single.wasm','prompt.txt','OCCT-NOTICES.txt','DrawingSansSC.otf','Font-License.txt']:
        shutil.copy(source/file,root)
    shutil.copytree(source/'sample',root/'sample')
    for path in ['THIRD_PARTY.txt','assets/Drawing.png','native/README.md']:
        shutil.copy(path,root)
    notices(root)
    shutil.copy(runtime/'linux/package/LICENSE',root/'Node-LICENSE.txt')
    node=runtime/('win' if windows else 'linux')/'package'
    assert json.loads((node/'package.json').read_text())['version']=='24.24.0'
    shutil.copy(node/'bin'/('node.exe' if windows else 'node'),root)
    if windows:shutil.copy('native/target/x86_64-pc-windows-gnu/release/drawing-native.exe',root/'Drawing.exe')
    else:shutil.copy('native/target/release/drawing-native',root)
def windows(tmp):
    root=tmp/'app'
    stage(root,True)
    manifest=tmp/'uninstall.nsh'
    with manifest.open('w') as stream:
        for file in sorted(root.rglob('*'),reverse=True):
            action='RMDir' if file.is_dir() else 'Delete'
            rel=str(file.relative_to(root)).replace('/','\\')
            stream.write(f'{action} "$INSTDIR\\{rel}"\n')
    dst=out/f'Drawing-Native-{version}-Setup-x64.exe'
    subprocess.run(['makensis','-V2','-INPUTCHARSET','UTF8',f'-DVERSION={version}',
        f'-DICON={Path("assets/Drawing.ico").resolve()}',f'-DSOURCE={root}',f'-DDEST={dst}',
        f'-DMANIFEST={manifest}','native/setup.nsi'],check=True)
def linux(tmp):
    stage(tmp/'opt/drawing-native',False)
    (tmp/'DEBIAN').mkdir()
    (tmp/'DEBIAN/control').write_text(f"""Package: drawing-native
Version: {version}
Section: graphics
Priority: optional
Architecture: amd64
Maintainer: Drawing <drawing@localhost>
Depends: libc6 (>= 2.39), libstdc++6, libgcc-s1, libgl1, libegl1, libxkbcommon0, libxkbcommon-x11-0, libx11-6, libxcb1, libxi6, libxcursor1, libxrandr2
Description: Drawing native CAD workbench
 Rust desktop for parametric modelling and drawing review.
""")
    desktop=tmp/'usr/share/applications/drawing-native.desktop'
    desktop.parent.mkdir(parents=True)
    desktop.write_text("""[Desktop Entry]
Type=Application
Name=Drawing Native
Name[zh_CN]=Drawing 图灵 Native
Exec=/opt/drawing-native/drawing-native
Icon=/opt/drawing-native/Drawing.png
Terminal=false
Categories=Graphics;Engineering;
StartupWMClass=drawing-native
""")
    for f in tmp.rglob('*'):
        f.chmod(0o755 if f.is_dir() or f.name in ['drawing-native','node'] else 0o644)
    tmp.chmod(0o755)
    subprocess.run(['dpkg-deb','--root-owner-group','-Zzstd','-z10','--threads-max=2','--build',tmp,out/f'drawing-native_{version}_amd64.deb'],check=True)
for target in sys.argv[3:] or ['windows','linux']:
    with tempfile.TemporaryDirectory() as tmp:
        {'linux':linux,'windows':windows}[target](Path(tmp))
