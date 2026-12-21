"""Prepare an OFL Chinese font for the release on Debian with fonts-noto-cjk."""
from fontTools import subset
from fontTools.ttLib import TTFont
from pathlib import Path
src = Path('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc')
f = TTFont(src,fontNumber=2)
# Preserve ideographs, Chinese punctuation and symbols. Latin uses egui defaults.
s = subset.Subsetter()
s.populate(unicodes=[*range(0x2000,0x3100), *range(0x4e00,0xa000), *range(0xff00,0xfff0)])
s.subset(f)
for n in f['name'].names:
    if n.nameID in (1,3,4,6,16):
        n.string = 'DrawingSansSC'.encode(n.getEncoding())
dest=Path('dist/native')
f.save(dest/'DrawingSansSC.otf')
(dest/'Font-License.txt').write_text(f['name'].getDebugName(0)+'\n'+Path('/usr/share/doc/fonts-noto-cjk/copyright').read_text())
