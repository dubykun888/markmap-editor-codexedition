# Map Sans

This offline PDF font combines the 400-weight outlines of the following SIL OFL 1.1 fonts. Each source keeps its own copyright and license notice. The merged font is distributed under the SIL Open Font License 1.1.

| Google Fonts source | Input file | License in this directory |
| --- | --- | --- |
| [Noto Sans SC](https://github.com/google/fonts/tree/main/ofl/notosanssc) | `NotoSansSC[wght].ttf` renamed to `NotoSansSC-VF.ttf` | [OFL.txt](OFL.txt) |
| [Noto Sans Symbols 2](https://github.com/google/fonts/tree/main/ofl/notosanssymbols2) | `NotoSansSymbols2-Regular.ttf` renamed to `notosanssymbols2.ttf` | [notosanssymbols2-OFL.txt](notosanssymbols2-OFL.txt) |
| [Noto Emoji](https://github.com/google/fonts/tree/main/ofl/notoemoji) | `NotoEmoji[wght].ttf` renamed to `notoemoji.ttf` | [notoemoji-OFL.txt](notoemoji-OFL.txt) |

Normal builds use the checked-in WOFF. To regenerate it, put the above local inputs and license files together and run `python tools/prepare-pdf-font.py <source-directory>` from the repository. The script checks the source digests, resolves composites and normalizes outlines to 1,000 units per em. For duplicate code points, earlier fonts take precedence.
