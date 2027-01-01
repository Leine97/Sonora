from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from pathlib import Path
out=Path('native/assets')
out.mkdir(exist_ok=True)
for weight in (400,600,700):
    font=TTFont('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')
    instantiateVariableFont(font,{'wght':weight},inplace=True)
    font.flavor=None
    font.save(out/f"Inter{weight}.ttf")
