export type TemplateId = 'blank' | 'starter' | 'meeting';

export function buildTemplateContent(templateId: TemplateId, filename: string, language = 'zh'): string {
  if (templateId === 'blank') return '';
  const english = language === 'en';
  const stem = filename
    .replace(/^.*[\\/]/, '')
    .replace(/\.(md|markdown|mdown|mkd|txt)$/i, '')
    .trim() || (english ? 'New mind map' : '新脑图');

  switch (templateId) {
    case 'meeting':
      return (english ? [
        `# ${stem}`,
        '',
        '## Background',
        '',
        '- Meeting objective',
        '- Constraints and deadlines',
        '',
        '## Discussion',
        '',
        '- Options',
        '  - A quick implementation',
        '  - A solution that can grow with the project',
        '- Risks and dependencies',
        '',
        '## Action items',
        '',
        '- [ ] Assign owners and due dates',
        '- [ ] Share decisions with the team',
        '- [ ] Test key assumptions before the next review',
        '',
      ] : [
        `# ${stem}`,
        '',
        '## 议题背景',
        '',
        '- 本次讨论的核心目标',
        '- 关键约束与时间节点',
        '',
        '## 讨论要点',
        '',
        '- 方案对比',
        '  - 选项 A：快速落地',
        '  - 选项 B：长期可扩展',
        '- 风险与依赖',
        '',
        '## 行动清单',
        '',
        '- [ ] 明确负责人与交付日期',
        '- [ ] 同步相关团队成员',
        '- [ ] 下次复盘前验证关键假设',
        '',
      ]).join('\n');
    case 'starter':
      return (english ? [
        `# ${stem}`,
        '',
        '## 01 · Central question',
        '',
        '- What problem are we solving?',
        '- Why does it matter?',
        '',
        '## 02 · Main branches',
        '',
        '- First angle',
        '  - Observations and facts',
        '  - Related ideas',
        '- Second angle',
        '  - Key assumptions',
        '  - Ways to test them',
        '',
        '## 03 · Next steps',
        '',
        '- [ ] Sketch a first draft',
        '- [ ] Flag open questions',
        '',
      ] : [
        `# ${stem}`,
        '',
        '## 01 · 核心命题',
        '',
        '- 想解决什么问题',
        '- 为什么这件事重要',
        '',
        '## 02 · 关键分支',
        '',
        '- 维度一',
        '  - 观察与事实',
        '  - 延伸想法',
        '- 维度二',
        '  - 关键假设',
        '  - 验证方式',
        '',
        '## 03 · 下一步',
        '',
        '- [ ] 补全最小可行草图',
        '- [ ] 标注待确认的问题',
        '',
      ]).join('\n');
  }
}

export function ensureMarkdownExtension(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/\.(md|markdown|mdown|mkd|txt)$/i.test(trimmed)) return trimmed;
  return `${trimmed}.md`;
}
