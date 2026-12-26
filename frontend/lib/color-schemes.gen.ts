/* 由 scripts/gen-color-schemes.mjs 从 lib/color-schemes.src.json 生成，请勿手改。重新生成：node scripts/gen-color-schemes.mjs */
export type ColorSchemeId = "original-apple" | "original-classic" | "refined" | "vivid-spec" | "vivid-lime" | "vivid-emerald" | "vivid-mint" | "vivid-pine" | "vivid-aurora" | "vivid-electric" | "vivid-indigo" | "vivid-periwinkle" | "vivid-nightviolet" | "vivid-cobalt" | "vivid-sunset" | "vivid-magenta" | "vivid-coral" | "vivid-lemon" | "simple-azure" | "simple-purple" | "simple-plum" | "simple-jade" | "week-1" | "week-2" | "week-3" | "week-4" | "week-5" | "week-6" | "week-7";

export const COLOR_SCHEME_GROUPS: ReadonlyArray<{ id: string; name: string }> = [
  {
    "id": "original",
    "name": "原版与新版"
  },
  {
    "id": "vivid-spec",
    "name": "规范绿"
  },
  {
    "id": "vivid-green",
    "name": "鲜明 · 绿色系"
  },
  {
    "id": "vivid-blue-violet",
    "name": "鲜明 · 蓝紫系"
  },
  {
    "id": "vivid-other",
    "name": "鲜明 · 其他"
  },
  {
    "id": "simple",
    "name": "简约"
  },
  {
    "id": "week",
    "name": "每周配色"
  }
];

export const COLOR_SCHEMES: ReadonlyArray<{
  id: ColorSchemeId;
  name: string;
  group: string;
  /** 选中方案时一并切到的设计风格（方案本身对任意风格都成立，用户之后可以再改） */
  theme: "minimal" | "apple" | "classic";
  /** 色块预览用的两端色（浅色模式） */
  swatches: readonly [string, string];
}> = [
  {
    "id": "original-apple",
    "name": "原版 · 苹果",
    "group": "original",
    "theme": "apple",
    "swatches": [
      "#0067ad",
      "#dadada"
    ]
  },
  {
    "id": "original-classic",
    "name": "原版 · 经典",
    "group": "original",
    "theme": "classic",
    "swatches": [
      "#005467",
      "#f4f6f8"
    ]
  },
  {
    "id": "refined",
    "name": "新版",
    "group": "original",
    "theme": "classic",
    "swatches": [
      "#0B63C5",
      "#E3E9F1"
    ]
  },
  {
    "id": "vivid-spec",
    "name": "规范绿",
    "group": "vivid-spec",
    "theme": "apple",
    "swatches": [
      "#00853D",
      "#00853D"
    ]
  },
  {
    "id": "vivid-lime",
    "name": "青柠",
    "group": "vivid-green",
    "theme": "apple",
    "swatches": [
      "#B5F03C",
      "#3DD68C"
    ]
  },
  {
    "id": "vivid-emerald",
    "name": "翡翠",
    "group": "vivid-green",
    "theme": "apple",
    "swatches": [
      "#047857",
      "#0B6B5E"
    ]
  },
  {
    "id": "vivid-mint",
    "name": "薄荷",
    "group": "vivid-green",
    "theme": "apple",
    "swatches": [
      "#6EE7B7",
      "#34D3B0"
    ]
  },
  {
    "id": "vivid-pine",
    "name": "松针",
    "group": "vivid-green",
    "theme": "apple",
    "swatches": [
      "#2DD4A0",
      "#22C7B0"
    ]
  },
  {
    "id": "vivid-aurora",
    "name": "极光",
    "group": "vivid-green",
    "theme": "apple",
    "swatches": [
      "#34D399",
      "#22D3EE"
    ]
  },
  {
    "id": "vivid-electric",
    "name": "电光",
    "group": "vivid-blue-violet",
    "theme": "apple",
    "swatches": [
      "#1F4FFF",
      "#7A3DF0"
    ]
  },
  {
    "id": "vivid-indigo",
    "name": "靛青",
    "group": "vivid-blue-violet",
    "theme": "apple",
    "swatches": [
      "#4338CA",
      "#7E22CE"
    ]
  },
  {
    "id": "vivid-periwinkle",
    "name": "长春花",
    "group": "vivid-blue-violet",
    "theme": "apple",
    "swatches": [
      "#818CF8",
      "#A78BFA"
    ]
  },
  {
    "id": "vivid-nightviolet",
    "name": "夜紫",
    "group": "vivid-blue-violet",
    "theme": "apple",
    "swatches": [
      "#6D28D9",
      "#2563EB"
    ]
  },
  {
    "id": "vivid-cobalt",
    "name": "钴蓝",
    "group": "vivid-blue-violet",
    "theme": "apple",
    "swatches": [
      "#1D4ED8",
      "#5B3FD9"
    ]
  },
  {
    "id": "vivid-sunset",
    "name": "日落",
    "group": "vivid-other",
    "theme": "apple",
    "swatches": [
      "#D03C05",
      "#CF1F68"
    ]
  },
  {
    "id": "vivid-magenta",
    "name": "品红",
    "group": "vivid-other",
    "theme": "apple",
    "swatches": [
      "#D41F78",
      "#7C3AED"
    ]
  },
  {
    "id": "vivid-coral",
    "name": "珊瑚夜",
    "group": "vivid-other",
    "theme": "apple",
    "swatches": [
      "#FF6B57",
      "#FFA06B"
    ]
  },
  {
    "id": "vivid-lemon",
    "name": "柠黄",
    "group": "vivid-other",
    "theme": "apple",
    "swatches": [
      "#FFD60A",
      "#FFAE0A"
    ]
  },
  {
    "id": "simple-azure",
    "name": "简约 · 蓝",
    "group": "simple",
    "theme": "minimal",
    "swatches": [
      "#1F5BB8",
      "#BFD7F6"
    ]
  },
  {
    "id": "simple-purple",
    "name": "简约 · 紫（原版）",
    "group": "simple",
    "theme": "minimal",
    "swatches": [
      "#473982",
      "#F5C0C0"
    ]
  },
  {
    "id": "simple-plum",
    "name": "简约 · 紫（亮）",
    "group": "simple",
    "theme": "minimal",
    "swatches": [
      "#5B3FD0",
      "#D8CEFA"
    ]
  },
  {
    "id": "simple-jade",
    "name": "简约 · 绿",
    "group": "simple",
    "theme": "minimal",
    "swatches": [
      "#17775F",
      "#BCE6D6"
    ]
  },
  {
    "id": "week-1",
    "name": "初芽",
    "group": "week",
    "theme": "minimal",
    "swatches": [
      "#217466",
      "#D9E8E5"
    ]
  },
  {
    "id": "week-2",
    "name": "晴空",
    "group": "week",
    "theme": "minimal",
    "swatches": [
      "#215F9F",
      "#D9E4F0"
    ]
  },
  {
    "id": "week-3",
    "name": "藤影",
    "group": "week",
    "theme": "minimal",
    "swatches": [
      "#6751A8",
      "#E5E2F2"
    ]
  },
  {
    "id": "week-4",
    "name": "风禾",
    "group": "week",
    "theme": "minimal",
    "swatches": [
      "#466C31",
      "#E0E7DB"
    ]
  },
  {
    "id": "week-5",
    "name": "晚霞",
    "group": "week",
    "theme": "minimal",
    "swatches": [
      "#9F4D29",
      "#F0E1DA"
    ]
  },
  {
    "id": "week-6",
    "name": "海盐",
    "group": "week",
    "theme": "minimal",
    "swatches": [
      "#006D82",
      "#D4E7EC"
    ]
  },
  {
    "id": "week-7",
    "name": "暮云",
    "group": "week",
    "theme": "minimal",
    "swatches": [
      "#80556C",
      "#EBE2E7"
    ]
  }
];

type WeekColors = { chart: readonly string[]; page: string; paper: string };
/** 每周配色的图表色（c1–c8）和底色，下标 0 = 星期一。报表图表在每周配色下从这里取，导出固定用下标 0。 */
export const WEEK_COLORS: ReadonlyArray<{ light: WeekColors; dark: WeekColors }> = [
  {
    "light": {
      "chart": [
        "#2268B7",
        "#087D73",
        "#AE641F",
        "#9157A1",
        "#B94463",
        "#566D31",
        "#666899",
        "#6E5043"
      ],
      "page": "#EEF8F3",
      "paper": "#FAFDFC"
    },
    "dark": {
      "chart": [
        "#82BFFF",
        "#62D7C1",
        "#FFB96D",
        "#C29DEC",
        "#FF90A9",
        "#B5D17B",
        "#AEBAEB",
        "#E2B79B"
      ],
      "page": "#101B28",
      "paper": "#172B34"
    }
  },
  {
    "light": {
      "chart": [
        "#2268B7",
        "#087D73",
        "#AE641F",
        "#9157A1",
        "#B94463",
        "#566D31",
        "#666899",
        "#6E5043"
      ],
      "page": "#F0F6FF",
      "paper": "#FBFCFF"
    },
    "dark": {
      "chart": [
        "#82BFFF",
        "#62D7C1",
        "#FFB96D",
        "#C29DEC",
        "#FF90A9",
        "#B5D17B",
        "#AEBAEB",
        "#E2B79B"
      ],
      "page": "#101A2C",
      "paper": "#17283E"
    }
  },
  {
    "light": {
      "chart": [
        "#2268B7",
        "#087D73",
        "#AE641F",
        "#9157A1",
        "#B94463",
        "#566D31",
        "#666899",
        "#6E5043"
      ],
      "page": "#F6F3FF",
      "paper": "#FCFCFF"
    },
    "dark": {
      "chart": [
        "#82BFFF",
        "#62D7C1",
        "#FFB96D",
        "#C29DEC",
        "#FF90A9",
        "#B5D17B",
        "#AEBAEB",
        "#E2B79B"
      ],
      "page": "#151A2C",
      "paper": "#25273F"
    }
  },
  {
    "light": {
      "chart": [
        "#2268B7",
        "#087D73",
        "#AE641F",
        "#9157A1",
        "#B94463",
        "#566D31",
        "#666899",
        "#6E5043"
      ],
      "page": "#F5F9ED",
      "paper": "#FCFDFA"
    },
    "dark": {
      "chart": [
        "#82BFFF",
        "#62D7C1",
        "#FFB96D",
        "#C29DEC",
        "#FF90A9",
        "#B5D17B",
        "#AEBAEB",
        "#E2B79B"
      ],
      "page": "#131D26",
      "paper": "#1F2E2D"
    }
  },
  {
    "light": {
      "chart": [
        "#2268B7",
        "#087D73",
        "#AE641F",
        "#9157A1",
        "#B94463",
        "#566D31",
        "#666899",
        "#6E5043"
      ],
      "page": "#FFF5ED",
      "paper": "#FFFCFA"
    },
    "dark": {
      "chart": [
        "#82BFFF",
        "#62D7C1",
        "#FFB96D",
        "#C29DEC",
        "#FF90A9",
        "#B5D17B",
        "#AEBAEB",
        "#E2B79B"
      ],
      "page": "#191924",
      "paper": "#31242A"
    }
  },
  {
    "light": {
      "chart": [
        "#2268B7",
        "#087D73",
        "#AE641F",
        "#9157A1",
        "#B94463",
        "#566D31",
        "#666899",
        "#6E5043"
      ],
      "page": "#ECF9FF",
      "paper": "#FAFDFF"
    },
    "dark": {
      "chart": [
        "#82BFFF",
        "#62D7C1",
        "#FFB96D",
        "#C29DEC",
        "#FF90A9",
        "#B5D17B",
        "#AEBAEB",
        "#E2B79B"
      ],
      "page": "#0E1B2A",
      "paper": "#122B3A"
    }
  },
  {
    "light": {
      "chart": [
        "#2268B7",
        "#087D73",
        "#AE641F",
        "#9157A1",
        "#B94463",
        "#566D31",
        "#666899",
        "#6E5043"
      ],
      "page": "#FCF5F7",
      "paper": "#FEFCFD"
    },
    "dark": {
      "chart": [
        "#82BFFF",
        "#62D7C1",
        "#FFB96D",
        "#C29DEC",
        "#FF90A9",
        "#B5D17B",
        "#AEBAEB",
        "#E2B79B"
      ],
      "page": "#181A2A",
      "paper": "#2E2739"
    }
  }
];
