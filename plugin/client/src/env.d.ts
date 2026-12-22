declare module '*.css' {
  const css: string;
  export default css;
}

declare module 'markdown-it' {
  interface Token {
    type: string;
    content: string;
    children: Token[] | null;
    map: [number, number] | null;
    attrSet(name: string, value: string): void;
  }
  interface Renderer {
    renderToken(tokens: Token[], idx: number, options: Record<string, unknown>): string;
    rules: Record<
      string,
      | ((
          tokens: Token[],
          idx: number,
          options: Record<string, unknown>,
          env: unknown,
          self: Renderer
        ) => string)
      | undefined
    >;
  }
  interface MarkdownItOptions {
    html?: boolean;
    xhtmlOut?: boolean;
    breaks?: boolean;
    langPrefix?: string;
    linkify?: boolean;
    typographer?: boolean;
  }
  class MarkdownIt {
    constructor(options?: MarkdownItOptions);
    renderer: Renderer;
    parse(src: string, env?: unknown): Token[];
    render(src: string, env?: unknown): string;
  }
  export default MarkdownIt;
}

declare module '../../core/model.js' {
  export interface OutlineNode {
    id: string;
    line: number;
    endLine: number;
    kind: 'heading' | 'list';
    level: number;
    label: string;
    rawLabel: string;
    task: 'todo' | 'done' | null;
    children: OutlineNode[];
    parentId: string | null;
  }

  export interface OutlineStats {
    chars: number;
    words: number;
    lines: number;
    headings: number;
    tasks: number;
    done: number;
    readingMinutes: number;
  }

  export interface OutlineAnalysis {
    nodes: OutlineNode[];
    byLine: Record<number, OutlineNode>;
    stats: OutlineStats;
  }

  export type EditResult =
    | { ok: true; text: string; nodeId: string | null }
    | { ok: false; error: string };

  export function analyzeOutline(text: string): OutlineAnalysis;
  export function getNode(text: string, nodeId: string | null): OutlineNode | null;
  export function plainLabel(raw: string): string;
  export function renameNode(text: string, nodeId: string, newLabel: string): EditResult;
  export function addChild(text: string, nodeId: string | null, label: string): EditResult;
  export function addSibling(text: string, nodeId: string, label: string): EditResult;
  export function removeNode(text: string, nodeId: string): EditResult;
  export function promoteNode(text: string, nodeId: string): EditResult;
  export function demoteNode(text: string, nodeId: string): EditResult;
  export function moveNode(text: string, nodeId: string, direction: -1 | 1): EditResult;
  export function setTask(text: string, nodeId: string, done: boolean): EditResult;
}
