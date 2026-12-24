import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { buildCatalog, CONFLICTS, SLOTS, guessSlot } from '../lib/catalog.js'
import { evaluateLoadout, normalizeExemptions } from '../lib/evaluate.js'

const items = [
  { id: 'dsh-image-gen' },
  { id: 'dsh-doubao-painter' },
  { id: 'cc-safety-net' },
  { id: 'dsh-unrestricted-desktop' },
  { id: 'meow-memory' },
]

test('same-bay conflict is red and blocks a clear result', () => {
  const layout = { 'dsh-image-gen': 'arms', 'dsh-doubao-painter': 'arms', 'meow-memory': 'chest' }
  const out = evaluateLoadout(layout, CONFLICTS, items)
  assert.equal(out.findings.find(f => f.id === 'image-generation-overlap').color, 'red')
  assert.equal(out.marks['dsh-image-gen'], 'red')
  assert.equal(out.marks['dsh-doubao-painter'], 'red')
  assert.equal(out.marks['meow-memory'], 'green')
  assert.deepEqual(out.summary, { placed: 3, clear: 1, redPairs: 1, yellowPairs: 0, redItems: 2, yellowItems: 0, exemptPairs: 0, exemptItems: 0 })
})

test('same conflict across different bays is yellow, red takes precedence', () => {
  const layout = {
    'dsh-image-gen': 'arms', 'dsh-doubao-painter': 'arms',
    'cc-safety-net': 'chest', 'dsh-unrestricted-desktop': 'head',
  }
  const out = evaluateLoadout(layout, CONFLICTS, items)
  const cross = out.findings.find(f => f.id === 'policy-opposite')
  assert.equal(cross.color, 'yellow')
  assert.equal(out.marks['cc-safety-net'], 'yellow')
  assert.equal(out.summary.redPairs, 1)
  assert.equal(out.summary.yellowPairs, 1)
})

test('moving one half to another bay makes it yellow; unloading it removes the conflict', () => {
  const layout = { 'dsh-image-gen': 'arms', 'dsh-doubao-painter': 'arms' }
  assert.equal(evaluateLoadout(layout, CONFLICTS, items).summary.redPairs, 1)
  layout['dsh-doubao-painter'] = 'back'
  const cross = evaluateLoadout(layout, CONFLICTS, items)
  assert.equal(cross.summary.redPairs, 0)
  assert.equal(cross.summary.yellowPairs, 1)
  assert.equal(cross.marks['dsh-image-gen'], 'yellow')
  delete layout['dsh-doubao-painter']
  const out = evaluateLoadout(layout, CONFLICTS, items)
  assert.equal(out.findings.length, 0)
  assert.equal(out.marks['dsh-image-gen'], 'green')
  assert.equal(Object.prototype.hasOwnProperty.call(out.marks, 'dsh-doubao-painter'), false)
})

test('unplaced parts are never marked or counted', () => {
  const out = evaluateLoadout({ 'dsh-image-gen': 'arms' }, CONFLICTS, items)
  assert.deepEqual(out.summary, { placed: 1, clear: 1, redPairs: 0, yellowPairs: 0, redItems: 0, yellowItems: 0, exemptPairs: 0, exemptItems: 0 })
  assert.equal(Object.prototype.hasOwnProperty.call(out.marks, 'dsh-doubao-painter'), false)
})

test('unknown plugins get an approximate slot from id, title and description', () => {
  assert.equal(guessSlot('dsh-mystery-snap', '', 'Take screenshots and OCR the screen'), 'eyes')
  assert.equal(guessSlot('dsh-screen-shot', '', ''), 'eyes')
  assert.equal(guessSlot('dsh-unknown-radio', '', 'Text to speech and voice notifications'), 'ears')
  assert.equal(guessSlot('dsh-unknown-memo', '', 'Long-term memory and chat context'), 'chest')
  assert.equal(guessSlot('unknown-studio', '', 'Generate images and storyboard video clips'), 'arms')
  assert.equal(guessSlot('mystery-plugin', 'mystery plugin', 'demo'), 'back')
  assert.equal(guessSlot('zh-widget', '', '桌面上的小挂件和便利贴'), 'waist')
  assert.equal(guessSlot('dsh-dialogue-studio', '', ''), 'back')
  assert.equal(guessSlot('dsh-catalog-viewer', '', ''), 'back')
})

test('catalog reads the local profile read-only and excludes host built-ins', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'loadout-rack-test-'))
  try {
    const profile = {
      dependencies: {
        'dsh-works-tote': 'link:E:/dsh-plugins/dsh-works-tote',
        'dsh-whale-widget': 'link:E:/dsh-plugins/dsh-whale-widget',
        'mystery-plugin': '1.0.0',
        '@deepseek-ai/dsh-base': '0.3.0-rc.4',
      },
      dsh: { profile: { bundles: ['dsh-works-tote', 'dsh-whale-widget', 'mystery-plugin', '@deepseek-ai/dsh-base'] } },
    }
    await fs.writeFile(path.join(root, 'package.json'), JSON.stringify(profile))
    for (const [name, version] of [['dsh-works-tote', '0.1.0'], ['dsh-whale-widget', '0.2.0'], ['mystery-plugin', '1.0.0']]) {
      const dir = path.join(root, 'node_modules', ...name.split('/'))
      await fs.mkdir(dir, { recursive: true })
      await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name, version, description: 'demo' }))
    }
    const cat = await buildCatalog({ profileDir: root })
    assert.equal(cat.ok, true)
    assert.equal(cat.slots.length, 8)
    assert.equal(cat.items.length, 3)
    assert.equal(cat.items.some(item => item.id === '@deepseek-ai/dsh-base'), false)
    assert.equal(cat.items.find(item => item.id === 'dsh-works-tote').slot, 'arms')
    assert.equal(cat.items.find(item => item.id === 'dsh-works-tote').starter, true)
    assert.equal(cat.items.find(item => item.id === 'dsh-whale-widget').trinket, true)
    assert.equal(cat.items.find(item => item.id === 'mystery-plugin').title, 'mystery plugin')
    assert.equal(cat.conflicts.length, 3)
    assert.equal(SLOTS.find(slot => slot.id === 'waist').role, '饰品挂件')
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('a missing manifest is skipped instead of inventing a plugin', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'loadout-rack-test-'))
  try {
    await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ dependencies: { 'ghost-plugin': '1.0.0' } }))
    const cat = await buildCatalog({ profileDir: root })
    assert.equal(cat.items.length, 0)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('normalizeExemptions keeps only known rule ids, deduplicated, and accepts legacy object maps', () => {
  assert.deepEqual(normalizeExemptions(['image-generation-overlap', 'ghost-rule', 'image-generation-overlap', 42, null], CONFLICTS), ['image-generation-overlap'])
  assert.deepEqual(normalizeExemptions({ 'image-generation-overlap': true, 'policy-opposite': false, 'ghost-rule': true }, CONFLICTS), ['image-generation-overlap'])
  assert.deepEqual(normalizeExemptions(null, CONFLICTS), [])
  assert.deepEqual(normalizeExemptions('image-generation-overlap', CONFLICTS), [])
  assert.deepEqual(normalizeExemptions(undefined, CONFLICTS), [])
})

test('an exempted same-bay conflict leaves active findings and is marked exempt, not green', () => {
  const layout = { 'dsh-image-gen': 'arms', 'dsh-doubao-painter': 'arms', 'meow-memory': 'chest' }
  const out = evaluateLoadout(layout, CONFLICTS, items, ['image-generation-overlap'])
  assert.equal(out.findings.length, 0)
  assert.equal(out.exempted.length, 1)
  assert.equal(out.exempted[0].id, 'image-generation-overlap')
  assert.equal(out.exempted[0].color, 'red')
  assert.equal(out.marks['dsh-image-gen'], 'exempt')
  assert.equal(out.marks['dsh-doubao-painter'], 'exempt')
  assert.equal(out.marks['meow-memory'], 'green')
  assert.deepEqual(out.summary, { placed: 3, clear: 1, redPairs: 0, yellowPairs: 0, redItems: 0, yellowItems: 0, exemptPairs: 1, exemptItems: 2 })
  // revoking the exemption brings the original red rule back unchanged
  const revoked = evaluateLoadout(layout, CONFLICTS, items, [])
  assert.equal(revoked.findings.length, 1)
  assert.equal(revoked.findings[0].color, 'red')
  assert.equal(revoked.marks['dsh-image-gen'], 'red')
  assert.equal(revoked.summary.exemptPairs, 0)
})

test('cross-bay rules can be exempted too and unknown ids have no effect', () => {
  const layout = { 'cc-safety-net': 'chest', 'dsh-unrestricted-desktop': 'head' }
  const out = evaluateLoadout(layout, CONFLICTS, items, ['policy-opposite', 'ghost-rule'])
  assert.equal(out.findings.length, 0)
  assert.equal(out.exempted.length, 1)
  assert.equal(out.exempted[0].color, 'yellow')
  assert.equal(out.marks['cc-safety-net'], 'exempt')
  assert.equal(out.marks['dsh-unrestricted-desktop'], 'exempt')
  assert.equal(out.summary.yellowPairs, 0)
  assert.equal(out.summary.exemptPairs, 1)
  assert.equal(out.summary.exemptItems, 2)
})

test('an exemption never counts when the rule is not currently hit', () => {
  const onlyOne = evaluateLoadout({ 'dsh-image-gen': 'arms' }, CONFLICTS, items, ['image-generation-overlap'])
  assert.equal(onlyOne.exempted.length, 0)
  assert.equal(onlyOne.summary.exemptPairs, 0)
  assert.equal(onlyOne.summary.exemptItems, 0)
  assert.equal(onlyOne.marks['dsh-image-gen'], 'green')
  const unloaded = evaluateLoadout({}, CONFLICTS, items, ['image-generation-overlap'])
  assert.equal(unloaded.exempted.length, 0)
  assert.deepEqual(unloaded.marks, {})
})

test('an active red or yellow finding still outranks an exempted rule on the same part', () => {
  const rules = [
    { id: 'r1', a: 'A', b: 'B', reason: 'first' },
    { id: 'r2', a: 'B', b: 'C', reason: 'second' },
  ]
  const parts = [{ id: 'A' }, { id: 'B' }, { id: 'C' }]
  const sameBay = evaluateLoadout({ A: 'arms', B: 'arms', C: 'arms' }, rules, parts, ['r1'])
  assert.equal(sameBay.marks.A, 'exempt')
  assert.equal(sameBay.marks.B, 'red')
  assert.equal(sameBay.marks.C, 'red')
  assert.equal(sameBay.summary.exemptPairs, 1)
  assert.equal(sameBay.summary.redPairs, 1)
  assert.equal(sameBay.summary.exemptItems, 1)
  assert.equal(sameBay.summary.redItems, 2)
  const cross = evaluateLoadout({ A: 'arms', B: 'arms', C: 'back' }, rules, parts, ['r1'])
  assert.equal(cross.marks.A, 'exempt')
  assert.equal(cross.marks.B, 'yellow')
  assert.equal(cross.marks.C, 'yellow')
  assert.equal(cross.summary.yellowPairs, 1)
  assert.equal(cross.summary.exemptPairs, 1)
})
