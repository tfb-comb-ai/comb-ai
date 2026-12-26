/* 由 scripts/sync-craft.mjs 按 assistant/craft/versions.yml 生成，请勿手改。重新生成：node scripts/sync-craft.mjs */

/** Craft 套件当前用的版本（网页包在 /craft/<app>@<version>/）和补给 WordCraft / DeckCraft 的中文字体（/craft/fonts/<file>）。 */
export const CRAFT = {
  "apps": {
    "gridcraft": {
      "version": "0.20.0",
      "file": "gridcraft-web-0.20.0.zip",
      "sha256": "0ae1cc078775c692fcdb1f034367024d56f41cd143d9e47086f1b63796f07e4e"
    },
    "wordcraft": {
      "version": "0.19.1",
      "file": "wordcraft-web-0.19.1.zip",
      "sha256": "4124c4979e85619f00c12129b87164c841befeffafd752ab07cfe6ddc02a051a"
    },
    "deckcraft": {
      "version": "0.20.0",
      "file": "deckcraft-web-0.20.0.zip",
      "sha256": "43df09982a8472b7abf3519b9018c049f3b5024e77f7983ed7fd9644860e0551"
    }
  },
  "font": {
    "id": "noto-sans-cjk-sc",
    "file": "NotoSansCJKsc-Regular-2c76254f.otf",
    "repo": "storytold/craft-fonts",
    "commit": "26a79230872f9b2acd3dd68500677e294350ab94",
    "path": "fonts/noto-sans-cjk-sc/NotoSansCJKsc-Regular.otf",
    "sha256": "2c76254f6fc379fddfce0a7e84fb5385bb135d3e399294f6eeb6680d0365b74b",
    "for": [
      "wordcraft",
      "deckcraft"
    ]
  }
} as const;
