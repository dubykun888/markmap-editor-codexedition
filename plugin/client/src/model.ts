import * as coreModel from '../../core/model.js';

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

export const analyzeOutline = coreModel.analyzeOutline as (text: string) => OutlineAnalysis;
export const getNode = coreModel.getNode as (text: string, nodeId: string | null) => OutlineNode | null;
export const plainLabel = coreModel.plainLabel as (raw: string) => string;
export const renameNode = coreModel.renameNode as (text: string, nodeId: string, newLabel: string) => EditResult;
export const addChild = coreModel.addChild as (text: string, nodeId: string | null, label: string) => EditResult;
export const addSibling = coreModel.addSibling as (text: string, nodeId: string, label: string) => EditResult;
export const removeNode = coreModel.removeNode as (text: string, nodeId: string) => EditResult;
export const promoteNode = coreModel.promoteNode as (text: string, nodeId: string) => EditResult;
export const demoteNode = coreModel.demoteNode as (text: string, nodeId: string) => EditResult;
export const moveNode = coreModel.moveNode as (text: string, nodeId: string, direction: -1 | 1) => EditResult;
export const setTask = coreModel.setTask as (text: string, nodeId: string, done: boolean) => EditResult;
