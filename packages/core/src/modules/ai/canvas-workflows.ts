import { z } from "zod";
const id = z.string().min(1).max(160);
const number = z.number().finite();
const size = number.min(28).max(10000);
const text = z.string().max(100000);
const position = { id, x: number, y: number };
const matrix = z
  .array(z.array(text).min(1).max(30))
  .min(1)
  .max(100)
  .refine(
    (rows) => rows.every((row) => row.length === rows[0]!.length),
    "表格每行列数必须一致",
  );
type Topic = { id: string; text: string; children?: Topic[] };
const topic: z.ZodType<Topic> = z.lazy(() =>
  z.strictObject({
    id,
    text,
    children: z.array(topic).max(30).optional(),
  }),
);
const range = z.strictObject({
  startRow: z.number().int().nonnegative(),
  endRow: z.number().int().nonnegative(),
  startColumn: z.number().int().nonnegative(),
  endColumn: z.number().int().nonnegative(),
});
export const canvasTableCommand = z.union([
  z.strictObject({
    kind: z.literal("cell"),
    row: z.number().int().nonnegative(),
    column: z.number().int().nonnegative(),
    text,
  }),
  z.strictObject({
    kind: z.literal("paste"),
    row: z.number().int().nonnegative(),
    column: z.number().int().nonnegative(),
    cells: matrix,
  }),
  z.strictObject({ kind: z.enum(["clear", "merge", "split"]), range }),
  z.strictObject({
    kind: z.literal("style"),
    range,
    style: z.strictObject({
      bold: z.boolean().optional(),
      italic: z.boolean().optional(),
      underline: z.boolean().optional(),
      fontSize: number.min(10).max(96).optional(),
      color: z.string().optional(),
      backgroundColor: z.string().optional(),
      align: z.enum(["left", "center", "right"]).optional(),
      verticalAlign: z.enum(["top", "middle", "bottom"]).optional(),
    }),
  }),
  z.strictObject({
    kind: z.literal("resize"),
    axis: z.enum(["row", "column"]),
    index: z.number().int().nonnegative(),
    size,
  }),
  z.strictObject({
    kind: z.enum([
      "insert-row",
      "insert-column",
      "delete-row",
      "delete-column",
    ]),
    index: z.number().int().nonnegative(),
  }),
]);
export const canvasWorkflowSchemas = [
  z.strictObject({
    type: z.literal("createFlowchart"),
    ...position,
    nodes: z
      .array(
        z.strictObject({
          ...position,
          text,
          width: size,
          height: size,
          shape: z.enum(["rounded", "rect", "ellipse", "diamond"]),
          fill: z.string().optional(),
          stroke: z.string().optional(),
        }),
      )
      .min(1)
      .max(100),
    edges: z
      .array(
        z.strictObject({
          id,
          sourceId: id,
          targetId: id,
          label: z.string().max(200).optional(),
          mode: z.enum(["straight", "elbow"]),
          autoRoute: z.boolean().optional().describe("true 自动选择原生折线端口和避开卡片的绕行，不再提供 sourcePort/targetPort/offset；mode 填 elbow"),
          autoLabel: z.boolean().optional().describe("新标签默认自动避让；false 明确居中。true 与 labelOffset 不能同时提供"),
          sourcePort: z.enum(["top", "right", "bottom", "left"]).optional(),
          targetPort: z.enum(["top", "right", "bottom", "left"]).optional(),
          offset: number.optional().describe("仅 elbow 且两端同为 top/bottom 或同为 left/right 时生效；前者绕行 x，后者绕行 y，混合端口不支持此参数"),
          labelOffset: z.strictObject({ x: number, y: number }).optional()
            .describe("标签相对连线路径中点的偏移（像素），用于避开卡片与其他连线；不改变箭头端点"),
        }),
      )
      .max(200),
  }),
  z.strictObject({
    type: z.literal("createMindmap"),
    ...position,
    topic,
    layout: z.enum(["right", "left", "balanced"]),
  }),
  z.strictObject({
    type: z.literal("createTable"),
    ...position,
    cells: matrix,
    columnWidths: z.array(size).max(30).optional(),
    rowHeights: z.array(size).max(100).optional(),
  }),
  z.strictObject({
    type: z.literal("createContainer"),
    ...position,
    containerType: z.enum([
      "phone",
      "tablet",
      "web",
      "wide",
      "standard",
      "a4",
      "section",
    ]),
    title: z.string().max(200),
    children: z.array(z.record(z.string(), z.unknown())).max(1000).optional(),
  }),
  z.strictObject({ type: z.literal("table"), id, command: canvasTableCommand }),
  z.strictObject({
    type: z.literal("diagramNode"), id,
    width: size.optional(), height: size.optional(),
    fill: z.string().optional(), stroke: z.string().optional(),
  }),
  z.strictObject({
    type: z.literal("diagramEdge"), id,
    autoLabel: z.boolean().optional(),
    autoRoute: z.boolean().optional(),
    sourcePort: z.enum(["top", "right", "bottom", "left"]).optional(),
    targetPort: z.enum(["top", "right", "bottom", "left"]).optional(),
    mode: z.enum(["straight", "elbow"]).optional(),
    offset: number.nullable().optional(),
    labelOffset: z.strictObject({ x: number, y: number }).optional(),
  }),
] as const;
