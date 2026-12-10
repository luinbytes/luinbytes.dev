"""Regenerate Luin Sans from the locked Fontsource package.

Run this file from the repo root with FontTools 4.69.1 and Brotli 1.2.1.
The original font and the subset are covered by public/third-party-licenses.txt.
"""

from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

SOURCE = Path("node_modules/@fontsource-variable/mona-sans/files/mona-sans-latin-wdth-normal.woff2")
OUTPUT = Path(__file__).with_name("luin-sans.woff2")

font = TTFont(SOURCE, recalcTimestamp=False)
options = subset.Options()
options.name_IDs = ["*"]
options.layout_features = ["*"]
subsetter = subset.Subsetter(options=options)
subsetter.populate(unicodes=[*range(0x20, 0x7F), 0xA0, *range(0x2000, 0x2070), 0x2212])
subsetter.subset(font)

# The derivative uses a new family name under the SIL Open Font License.
for record in font["name"].names:
    if record.nameID in (1, 3, 4, 6):
        record.string = {
            1: "Luin Sans",
            3: "LuinSans-Regular",
            4: "Luin Sans Regular",
            6: "LuinSans-Regular",
        }[record.nameID]

font.save(OUTPUT)
