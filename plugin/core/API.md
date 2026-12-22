# Markdown 脑图模型

`model.js` 是同步、无状态的 ESM 模块。浏览器和 Node 使用相同的 11 个具名导出，无运行时依赖。`package.json` 仅在 `core/` 内声明 ESM。调用方保管原文、选区和撤销历史。

## 从 Markmap 选中并编辑

```js
import { analyzeOutline, getNode, renameNode } from './model.js';

const draft = '# 计划\r\n\r\n- [ ] **草稿**\r\n';
const { byLine } = analyzeOutline(draft);
const payload = { lines: '2,3' };
const start = Number(payload.lines.split(',')[0]);
const item = byLine[start];                     // id 为 l2
if (item) {
  const result = renameNode(draft, item.id, '**定稿**');
  if (result.ok) {
    const selected = getNode(result.text, result.nodeId);
    console.log(result.text, selected.label);   // 保留复选框和 CRLF，显示名为 定稿
  }
}
```

行号从 0 开始，包含前置元数据、代码和空行。`id = 'l' + line` 只在当前文本版本内有效。编辑成功后请同时更新 `text` 和 `nodeId`，再按新文本建立索引。Markmap 的 `payload.lines` 第二个数字是渲染块的排他结束位置。模型只用第一个数字定位，子树的 `endLine` 另行计算且包含该行。渲染器可能折叠部分条目或产生额外的容器、代码块。仅对能匹配到标题或列表项的源行提供编辑操作。

## 查询

| 导出 | 返回值 |
| --- | --- |
| `analyzeOutline(text)` | `{ nodes, byLine, stats }`。`nodes` 为深度优先前序数组，`byLine[node.line]` 和 `children` 引用数组里的同一对象。筛选 `parentId === null` 得到顶层节点。 |
| `getNode(text, nodeId)` | 当前文本的节点，找不到或引用无效时返回 `null`。需要连续查找时可复用 `byLine`。 |
| `plainLabel(raw)` | 提取显示文本，去掉常见强调、删除线、行内代码、链接及图片标记。保留代码内容、转义标点和 `订单_状态_值` 等 Unicode 标识符的词内下划线。请作为纯文本展示。 |

```ts
type OutlineNode = {
  id: string
  line: number
  endLine: number
  kind: 'heading' | 'list'
  level: number
  label: string
  rawLabel: string
  task: 'todo' | 'done' | null
  children: OutlineNode[]
  parentId: string | null
}
```

- 识别一到六级 ATX 标题，允许末尾闭合井号。标题的父节点是最近的较浅标题。标题段落延伸到下一个同级或更浅标题之前。
- 识别 `-`、`*`、`+`、一到九位数字加 `.` 或 `)` 的列表项。子项的标记必须到达父项正文起始列。`- A`、`1. A`、`10) A` 通常分别需要 2、3、4 列缩进，Tab 按 4 列制表位计算。新有序列表要直接打断同一容器内的段落时须从 1 开始。列表 `level` 从 1 独立计数，最外层项挂在当前标题或文档根下。列表项内部的缩进标题归该项所有。
- 仅列表开头的 `[ ]`、`[x]`、`[X]` 识别为任务。复选框属于正文，`- [ ] ~~~` 的波浪号是字面文本。
- `rawLabel` 保留行内 Markdown，去掉标记、复选框、两侧语法空白和标题末尾的闭合井号。编辑输入框建议使用 `rawLabel`，展示用 `label`。
- `endLine` 包含子节点、正文、续行和子树内部的空行，不含末尾的分隔空行。仅普通段落尚未结束时，缩进不足的文本可作为续行。空行或围栏结束后，新段落必须重新达到所属项的正文起始列。空列表标记后紧跟空行时，该项结束。
- 跳过文档开头由 `---` 与 `---` 或 `...` 包围的 YAML、分隔线、缩进代码和反引号或波浪号代码围栏中的伪节点。相对于所属容器，围栏最多缩进 3 列。闭合符必须同字符、长度足够且没有尾随内容。退至所属列表项外会结束项内围栏，退缩进的当前行在外层重新判断。此模型覆盖上述 Markdown 子集，未实现完整 CommonMark 语法或 HTML 渲染。
- `stats` 的七个字段均为数字。`chars` 为原文的 JS `length`，`lines` 为按换行分割的行数，空串算 1 行，末尾换行增加 1 行。`words` 统计全文，每个汉字计 1，其他连续字母、组合标记和数字计 1。`readingMinutes = Math.ceil(words / 200)`。`headings`、`tasks`、`done` 分别统计识别的标题、全部任务和已完成任务。

## 编辑命令

所有命令只接受字符串原文。成功时返回新文本和建议选区，失败时调用方保留原文和选区。

```ts
type EditResult =
  | { ok: true, text: string, nodeId: string | null }
  | { ok: false, error: string }
```

| 命令 | 行为 |
| --- | --- |
| `renameNode(text, nodeId, newLabel)` | 只替换标签，保留缩进、标记、任务状态、闭合井号和原有空白。允许空标签。 |
| `addChild(text, nodeId, label)` | 在子树末尾插入并选中新节点。H1–H5 下新增下一级标题，H6 或列表项下新增 `-` 列表项。列表子项优先复用已有子项的缩进，首个子项对齐父项的内容列。传 `null` 或 `'root'` 追加顶层节点，纯列表沿用列表，其余默认 H1。 |
| `addSibling(text, nodeId, label)` | 在子树后新增同级并选中，沿用标记和缩进。编号递增，保留分隔符和补零宽度。任务兄弟默认未完成。其余行的编号保持原样。 |
| `removeNode(text, nodeId)` | 删除子树，只清理相邻的多余分隔空行。依次尝试选中下一个兄弟、上一个兄弟、父节点，均无则返回 `null`。若首行删除会让分隔线意外变成 YAML，保留一行空白隔开。 |
| `promoteNode(text, nodeId)` | 子树内所有标题降低一级编号，或列表子树减少 2 列缩进。标题不得浅于 H1，列表至少需要 2 列缩进。 |
| `demoteNode(text, nodeId)` | 子树内所有标题增加一级编号，任一标题会越过 H6 时整次失败。列表固定增加 2 列缩进，需要前一个列表兄弟且中间只能有空白。缩进不足或复核后未成为前项的子项时返回失败。 |
| `moveNode(text, nodeId, direction)` | `-1` 上移、`1` 下移。仅交换同类型、同级、同父的相邻兄弟，带上整棵子树及续行，保留中间的分隔内容，选中移动后的起始行。可能改变父子关系时拒绝交换。 |
| `setTask(text, nodeId, done)` | 仅改变已有任务的复选框，`done` 必须为布尔值。状态相同时保持原文。 |

插入标题时按需补空行。编辑保留 BOM、LF、CRLF 和原文末尾是否有换行。空串或仅含 BOM 的文档首次插入不追加换行。混合换行文档的新行使用邻近换行符，没有参考时使用 LF。

编辑结果会重新解析。插入、删除、移动时，模型把保留的源行映射到新行号，复核节点类型、代码区域和父项归属。若删除会导致独立正文并入相邻列表项，或编辑会让原有节点消失，命令返回失败，调用方应保留原文。

### 错误码

| `error` | 含义 |
| --- | --- |
| `INVALID_TEXT`、`INVALID_NODE` | 原文类型错误，或引用未指向可编辑节点。 |
| `INVALID_LABEL` | 标签不是单行字符串，或会将列表项变成分隔线、改变围栏边界等。 |
| `INVALID_DIRECTION`、`NO_SIBLING` | 移动方向无效，或该方向没有兄弟。 |
| `LEVEL_LIMIT`、`NO_PARENT` | 标题级别或列表缩进越界，或无法让目标节点归入指定父项。 |
| `UNSAFE_MOVE`、`UNSAFE_EDIT` | 待交换的兄弟类型或级别不同，或操作会改变受保护的源行、节点或段落归属。 |
| `NOT_TASK`、`INVALID_DONE` | 节点没有复选框，或目标状态不是布尔值。 |
| `UNCLOSED_FENCE` | 操作可能将内容移动到未闭合代码围栏中。 |

## 验证

在 `plugin/core` 运行，无需安装依赖。

```sh
node --test
node --test --experimental-test-coverage --test-coverage-lines=100 --test-coverage-branches=100 --test-coverage-functions=100
```
