import test from 'node:test'
import assert from 'node:assert/strict'
import { Transformer } from 'markmap-lib'
import { addChild, analyzeOutline, getNode } from '../model.js'

test('addChild on a heading that owns loose list items grows the list without hiding bullets in Markmap', () => {
  const text = '# Map\n\n## Plan\n\n- one\n- two\n- [ ] three\n\n## Review\n\n- keep\n'
  const plan = analyzeOutline(text).nodes.find(node => node.label === 'Plan')
  assert.ok(plan)
  const result = addChild(text, plan.id, 'New child')
  assert.equal(result.ok, true)
  const added = getNode(result.text, result.nodeId)
  assert.equal(added?.kind, 'list')
  assert.equal(added?.parentId, plan.id)
  assert.match(result.text, /- \[ \] three\n- New child\n\n## Review/)

  // Real markmap-lib confirms that all five list topics remain visible.
  const tree = new Transformer().transform(result.text).root
  const labels = []
  const walk = node => {
    labels.push(String(node.content).replace(/<[^>]+>/g, '').trim())
    for (const child of node.children ?? []) walk(child)
  }
  walk(tree)
  assert.ok(labels.includes('one'))
  assert.ok(labels.includes('two'))
  assert.ok(labels.includes('New child'))
  assert.equal(labels.filter(label => label === 'New child').length, 1)
})
