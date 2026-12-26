



export function redrawMessage(code: string): string {
  return [
    "下面这段图表规格没有绑定查询，没法确认数据从哪来，所以没有渲染。",
    "请先用 cube_query 取到对应的数据，再用 make_chart 重画（字段对不上时先问我）：",
    "```json",
    code,
    "```",
  ].join("\n");
}

export function blockRepairMessage(language: string, error: string): string {
  return `刚才那个 ${language || "代码"} 块渲染失败了：${error}\n请修正后重新给出。`;
}
