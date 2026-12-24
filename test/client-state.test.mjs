import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { CONFLICTS } from '../lib/catalog.js'
import { RELATIONS } from '../lib/relations.js'
import { evaluateLoadout as libEvaluateLoadout, normalizeExemptions as libNormalizeExemptions } from '../lib/evaluate.js'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

function loadClient() {
  const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  const store = new Map()
  let definition
  const window = {
    __ModuleLoader__: { load(value) { definition = value } },
    localStorage: {
      getItem(key) { return store.has(key) ? store.get(key) : null },
      setItem(key, value) { store.set(key, String(value)) },
    },
  }
  vm.runInNewContext(source, { window, console })
  assert.equal(definition.id, 'dsh-loadout-rack')
  const react = {
    createElement: () => ({}),
    useState: value => [value, () => {}],
    useEffect: () => {},
    useMemo: fn => fn(),
    Fragment: Symbol('Fragment'),
  }
  const mod = definition.factory(name => name === 'react' ? react : { createPortal: () => ({}) })
  const api = mod.__test
  const items = [
    { id: 'dsh-image-gen', slot: 'arms', starter: true },
    { id: 'dsh-doubao-painter', slot: 'arms', starter: true },
    { id: 'meow-memory', slot: 'chest', starter: true },
    { id: 'dsh-whale-widget', slot: 'waist', starter: false },
    { id: 'dsh-paper-reader', slot: 'arms', starter: false },
    { id: 'dsh-drawai', slot: 'arms', starter: false },
    { id: 'dsh-univer-office', slot: 'arms', starter: false },
    { id: 'dsh-video-storyboard', slot: 'back', starter: false },
  ]
  const slots = ['head', 'eyes', 'ears', 'chest', 'arms', 'legs', 'back', 'waist'].map(id => ({ id, focus: '用途说明-' + id }))
  const layout = api.defaultLayout({ items, slots })
  api.setState({ catalog: { ok: true, items, slots, conflicts: CONFLICTS, relations: RELATIONS }, layout, plan: { ...layout } })
  return { mod, api, store, items, slots }
}

test('real client module exposes the host contract as thunks and a guide id', () => {
  const { mod } = loadClient()
  assert.equal(mod.name, 'dsh-loadout-rack')
  const registered = []
  const disposed = []
  const owner = {
    sidebarRightTabs: { register(definition) { registered.push(definition); return () => {} } },
    slots: {
      inject() {},
      register(definition) { registered.push(definition); return () => {} },
    },
    effect(fn) { const off = fn(); disposed.push(off) },
    sidebarRight: {},
  }
  const ctx = { inject(_names, fn) { fn(owner) } }
  mod.apply(ctx)
  const tab = registered.find(entry => entry.id === 'dsh-loadout-rack' && entry.kind)
  assert.ok(tab)
  assert.equal(typeof tab.title, 'function')
  assert.equal(tab.title(''), 'DSH 装备栏')
  assert.equal(typeof tab.guide[0].title, 'function')
  assert.equal(typeof tab.guide[0].description, 'function')
  assert.equal(tab.guide[0].id, 'dsh-loadout-rack')
  assert.equal(tab.guide[0].title(), 'DSH 装备栏')
})

test('unloading persists explicit null and the part can be mounted again', () => {
  const { api, store } = loadClient()
  api.movePart('meow-memory', null)
  assert.equal(api.getState().layout['meow-memory'], null)
  assert.equal(Object.prototype.hasOwnProperty.call(api.getState().layout, 'meow-memory'), true)
  const saved = JSON.parse(store.get('dsh-loadout-rack.layout.v1'))
  assert.equal(saved.layout['meow-memory'], null)
  assert.equal(Object.prototype.hasOwnProperty.call(saved.layout, 'meow-memory'), true)
  api.movePart('meow-memory', 'back')
  assert.equal(api.getState().layout['meow-memory'], 'back')
  assert.equal(JSON.parse(store.get('dsh-loadout-rack.layout.v1')).layout['meow-memory'], 'back')
})

test('a fresh layout preloads only starter parts and leaves the rest in the tray', () => {
  const { api } = loadClient()
  const layout = api.getState().layout
  assert.equal(layout['dsh-image-gen'], 'arms')
  assert.equal(layout['meow-memory'], 'chest')
  assert.equal(layout['dsh-whale-widget'], null)
  assert.equal(Object.prototype.hasOwnProperty.call(layout, 'dsh-whale-widget'), true)
})

test('an unloaded part stays unloaded after a reload and then mounts by click or drag', () => {
  const first = loadClient()
  first.api.movePart('dsh-whale-widget', 'head')
  first.api.movePart('dsh-whale-widget', null)
  const snapshot = first.store.get('dsh-loadout-rack.layout.v1')
  const second = loadClient()
  second.store.set('dsh-loadout-rack.layout.v1', snapshot)
  const refreshed = second.api.defaultLayout({ items: second.items, slots: second.slots })
  assert.equal(refreshed['dsh-whale-widget'], null)
  second.api.setState({ layout: refreshed })
  second.api.movePart('dsh-whale-widget', 'waist')
  assert.equal(second.api.getState().layout['dsh-whale-widget'], 'waist')
})

test('moving clears old detection and the sidebar shortcut opens with fresh results', () => {
  const { api } = loadClient()
  api.runDetection()
  const first = api.getState().result
  assert.equal(first.summary.redPairs, 1)
  assert.equal(api.getState().open, false)
  api.movePart('dsh-doubao-painter', 'back')
  assert.equal(api.getState().result, null)
  api.runDetection()
  api.setState({ open: true })
  const state = api.getState()
  assert.equal(state.open, true)
  assert.ok(state.result)
  assert.equal(state.result.summary.redPairs, 0)
  assert.equal(state.result.summary.yellowPairs, 1)
  assert.equal(state.result.marks['dsh-doubao-painter'], 'yellow')
})

test('an unknown slot is rejected without corrupting layout or stored state', () => {
  const { api, store } = loadClient()
  const before = { ...api.getState().layout }
  api.movePart('meow-memory', 'tail')
  assert.equal(JSON.stringify(api.getState().layout), JSON.stringify(before))
  assert.equal(store.get('dsh-loadout-rack.layout.v1'), undefined)
  api.resetLayout()
  assert.equal(api.getState().layout['dsh-whale-widget'], null)
  assert.equal(api.getState().layout['dsh-image-gen'], 'arms')
  assert.equal(api.getState().layout['meow-memory'], 'chest')
})

test('a fresh plan mirrors the live layout and previewing changes never moves a part', () => {
  const { api, store } = loadClient()
  const before = api.getState().layout
  assert.equal(JSON.stringify(api.getState().plan), JSON.stringify(before))
  api.runDetection()
  const oldResult = api.getState().result
  api.togglePlan('dsh-image-gen', 'back')
  const state = api.getState()
  assert.equal(state.plan['dsh-image-gen'], 'back')
  assert.equal(JSON.stringify(state.layout), JSON.stringify(before))
  assert.equal(store.get('dsh-loadout-rack.layout.v1'), undefined)
  assert.equal(state.result, oldResult)
  assert.deepEqual(JSON.parse(JSON.stringify(api.planSummary(api.getState().catalog, state.layout, state.plan))), {
    changes: [{ id: 'dsh-image-gen', from: 'arms', to: 'back', kind: 'move' }],
    install: 0, remove: 0, move: 1, total: 1,
  })
})

test('confirmPlan atomically applies installs, removals and moves, then clears stale detection', () => {
  const { api, store } = loadClient()
  api.togglePlan('dsh-image-gen', 'back')
  api.togglePlan('dsh-doubao-painter', 'chest')
  api.togglePlan('meow-memory', 'chest')
  api.togglePlan('dsh-whale-widget', 'waist')
  const draft = api.planSummary(api.getState().catalog, api.getState().layout, api.getState().plan)
  assert.equal(draft.install, 1)
  assert.equal(draft.remove, 1)
  assert.equal(draft.move, 2)
  assert.equal(draft.total, 4)
  assert.equal(api.getState().layout['dsh-image-gen'], 'arms')
  api.runDetection()
  api.confirmPlan()
  const state = api.getState()
  assert.equal(state.layout['dsh-image-gen'], 'back')
  assert.equal(state.layout['dsh-doubao-painter'], 'chest')
  assert.equal(state.layout['meow-memory'], null)
  assert.equal(state.layout['dsh-whale-widget'], 'waist')
  assert.equal(state.result, null)
  assert.equal(JSON.stringify(state.plan), JSON.stringify(state.layout))
  assert.equal(state.planNotice, '已按预选装配 4 件：装入 1、移出 1、换位 2。')
  const saved = JSON.parse(store.get('dsh-loadout-rack.layout.v1'))
  assert.equal(JSON.stringify(saved.layout), JSON.stringify(state.layout))
  api.runDetection()
  assert.equal(api.getState().result.summary.redPairs, 0)
  assert.equal(api.getState().result.summary.yellowPairs, 1)
})

test('confirming an unchanged plan reports a no-op and leaves the saved layout intact', () => {
  const { api, store } = loadClient()
  api.confirmPlan()
  assert.equal(api.getState().planNotice, '预选与当前装配一致，没有需要改动的地方。')
  assert.equal(store.has('dsh-loadout-rack.layout.v1'), false)
  assert.equal(api.getState().layout['meow-memory'], 'chest')
})

test('invalid plan entries are ignored; pending edits can be cancelled and reset restores starter parts', () => {
  const { api } = loadClient()
  const before = api.getState().layout
  api.togglePlan('not-a-part', 'head')
  api.togglePlan('meow-memory', 'tail')
  assert.equal(JSON.stringify(api.getState().plan), JSON.stringify(before))
  const cleaned = api.cleanPlan(api.getState().catalog, before, { 'meow-memory': 'tail', 'dsh-image-gen': null })
  assert.equal(cleaned['meow-memory'], 'chest')
  assert.equal(cleaned['dsh-image-gen'], null)
  api.togglePlan('meow-memory', 'back')
  assert.equal(api.getState().plan['meow-memory'], 'back')
  api.movePart('dsh-whale-widget', 'waist')
  assert.equal(api.getState().plan['meow-memory'], 'chest')
  assert.equal(api.getState().layout['meow-memory'], 'chest')
  api.resetLayout()
  assert.equal(JSON.stringify(api.getState().plan), JSON.stringify(before))
  assert.equal(JSON.stringify(api.getState().layout), JSON.stringify(before))
})

test('the position plan lists only parts mounted or drafted in that bay', () => {
  const { api } = loadClient()
  const ids = slot => {
    const s = api.getState()
    return api.planEntries(s.catalog, s.layout, s.plan, slot).map(item => item.id)
  }
  assert.deepEqual(ids('arms'), ['dsh-image-gen', 'dsh-doubao-painter'])
  assert.deepEqual(ids('chest'), ['meow-memory'])
  for (const slot of ['head', 'eyes', 'ears', 'legs', 'back', 'waist']) assert.deepEqual(ids(slot), [])
  const fresh = ['head', 'eyes', 'ears', 'chest', 'arms', 'legs', 'back', 'waist'].flatMap(ids)
  assert.equal(fresh.length, 3)
  assert.equal(fresh.includes('dsh-paper-reader'), false)
  assert.equal(fresh.includes('dsh-whale-widget'), false)

  // 分组平时不铺候选，但「加零件到此部位」必须还能发起预选装入和换位。
  const candidates = slot => {
    const s = api.getState()
    return api.planCandidates(s.catalog, s.layout, s.plan, slot).map(item => item.id)
  }
  assert.ok(candidates('waist').includes('dsh-whale-widget'))
  assert.ok(candidates('back').includes('dsh-image-gen'))
  assert.equal(candidates('arms').includes('dsh-image-gen'), false)
  assert.equal(candidates('chest').includes('meow-memory'), false)

  api.togglePlan('dsh-whale-widget', 'waist')
  assert.deepEqual(ids('waist'), ['dsh-whale-widget'])
  assert.equal(candidates('waist').includes('dsh-whale-widget'), false)
  assert.equal(api.planSummary(api.getState().catalog, api.getState().layout, api.getState().plan).install, 1)
  api.togglePlan('dsh-image-gen', 'back')
  assert.ok(ids('arms').includes('dsh-image-gen'))
  assert.deepEqual(ids('back'), ['dsh-image-gen'])
  assert.equal(candidates('back').includes('dsh-image-gen'), false)
  assert.equal(candidates('arms').includes('dsh-image-gen'), false)
  assert.equal(api.planSummary(api.getState().catalog, api.getState().layout, api.getState().plan).move, 1)

  api.togglePlan('meow-memory', 'chest')
  assert.deepEqual(ids('chest'), ['meow-memory'])
  api.confirmPlan()
  assert.deepEqual(ids('arms'), ['dsh-doubao-painter'])
  assert.deepEqual(ids('back'), ['dsh-image-gen'])
  assert.deepEqual(ids('waist'), ['dsh-whale-widget'])
  assert.deepEqual(ids('chest'), [])
})

test('auto placement uses the recommended bay and never turns a missing recommendation into an unload', () => {
  const { api } = loadClient()
  const before = { ...api.getState().layout }
  assert.equal(api.recommendedSlotOf(api.getState().catalog, 'dsh-paper-reader'), 'arms')
  assert.equal(api.autoPlace('ghost-plugin'), null)
  assert.deepEqual({ ...api.getState().layout }, before)

  assert.equal(api.autoPlace('dsh-paper-reader'), 'arms')
  let state = api.getState()
  assert.equal(state.layout['dsh-paper-reader'], 'arms')
  assert.equal(state.plan['dsh-paper-reader'], 'arms')
  api.movePart('dsh-paper-reader', 'head')
  assert.equal(api.autoPlace('dsh-paper-reader'), 'arms')
  assert.equal(api.getState().layout['dsh-paper-reader'], 'arms')
  assert.equal(api.autoPlace('dsh-whale-widget'), 'waist')
  assert.equal(api.getState().layout['dsh-whale-widget'], 'waist')

  const cat = api.getState().catalog
  cat.items.push({ id: 'custom-good', slot: 'back', starter: false, recommendedSlot: 'head' })
  cat.items.push({ id: 'custom-bad', slot: 'legs', starter: false, recommendedSlot: 'tail' })
  cat.items.push({ id: 'custom-none', slot: 'tail', starter: false, recommendedSlot: null })
  assert.equal(api.recommendedSlotOf(cat, 'custom-good'), 'head')
  assert.equal(api.recommendedSlotOf(cat, 'custom-bad'), 'legs')
  assert.equal(api.recommendedSlotOf(cat, 'custom-none'), null)
  assert.equal(api.autoPlace('custom-none'), null)
  assert.equal(Object.prototype.hasOwnProperty.call(api.getState().layout, 'custom-none'), false)
})

test('plan add lists put unmounted parts that fit this slot on top, and only those are highlighted', () => {
  const { api } = loadClient()
  const s = api.getState()
  const ids = slot => api.planCandidates(s.catalog, s.layout, s.plan, slot).map(item => item.id)
  // 初始只有预装件在机身：论文阅读/画AI/文档/视频分镜还没装，前三件推荐位正是双臂 -> 最上面。
  const arms = ids('arms')
  assert.deepEqual(arms.slice(0, 3), ['dsh-paper-reader', 'dsh-drawai', 'dsh-univer-office'])
  // 已装在胸腔的记忆库、推荐位在腰间的鲸鲸挂件等仍可选，但不抢高亮位，且保持目录顺序。
  assert.deepEqual(arms.slice(3), ['meow-memory', 'dsh-whale-widget', 'dsh-video-storyboard'])
  const fitIds = slot => api.planCandidates(s.catalog, s.layout, s.plan, slot).filter(item => api.planCandidateFit(s.catalog, s.layout, slot, item)).map(item => item.id)
  assert.deepEqual(fitIds('arms'), ['dsh-paper-reader', 'dsh-drawai', 'dsh-univer-office'])
  assert.deepEqual(fitIds('back'), ['dsh-video-storyboard'])
  assert.deepEqual(fitIds('chest'), [])
  // 已经装在别的地方的插件即使推荐位在这里，也不算「还没装、正适合这里」，不提前也不高亮。
  const mountedElsewhere = { ...s.layout, 'dsh-image-gen': 'back' }
  assert.equal(api.planCandidateFit(s.catalog, mountedElsewhere, 'arms', s.catalog.items.find(item => item.id === 'dsh-image-gen')), false)
  assert.equal(api.planCandidateFit(s.catalog, mountedElsewhere, 'chest', s.catalog.items.find(item => item.id === 'meow-memory')), false)
  // 关键词猜出来的推荐位仍可作为候选区的建议（不是错位硬规则）。
  const guessed = { slots: [{ id: 'arms' }, { id: 'head' }], items: [{ id: 'guess', slot: 'arms', recommendedSlot: 'arms', recommendationExact: false }] }
  assert.equal(api.planCandidateFit(guessed, { guess: null }, 'arms', guessed.items[0]), true)
  assert.equal(api.planCandidateFit(guessed, { guess: null }, 'head', guessed.items[0]), false)
})

test('selecting a part highlights its explicit order and compatibility groups without changing detection colors', () => {
  const { api } = loadClient()
  const paperGroups = api.relationsFor(api.getState().catalog, 'dsh-paper-reader')
  assert.equal(paperGroups.length, 2)
  assert.equal(JSON.stringify(Array.from(paperGroups, group => group.kind)), JSON.stringify(['compat', 'order']))
  const order = paperGroups.filter(group => group.kind === 'order')
  assert.equal(order.length, 1)
  assert.equal(order[0].ordered, true)
  assert.equal(JSON.stringify(order[0].others), JSON.stringify(['dsh-drawai', 'dsh-univer-office', 'dsh-video-storyboard']))
  assert.equal(api.relationsFor(api.getState().catalog, 'meow-memory').length, 0)
  api.runDetection()
  const marked = api.getState().result
  api.selectPart('dsh-image-gen')
  let state = api.getState()
  assert.equal(state.selected, 'dsh-image-gen')
  assert.equal(JSON.stringify(state.relatedIds), JSON.stringify(['dsh-doubao-painter']))
  assert.equal(JSON.stringify(Array.from(state.relationInfo.groups, group => group.kind)), JSON.stringify(['compat', 'conflict']))
  assert.equal(state.result, marked)
  assert.equal(state.result.marks['dsh-image-gen'], 'red')
  assert.equal(state.result.marks['dsh-doubao-painter'], 'red')
  api.selectPart('dsh-image-gen')
  state = api.getState()
  assert.equal(state.selected, null)
  assert.equal(Array.from(state.relatedIds).length, 0)
  assert.equal(state.result, marked)
})

test('moving a part clears related highlights, and resetting or closing also drops transient relation focus', () => {
  const { api } = loadClient()
  api.selectPart('dsh-paper-reader')
  // 当前夹具里只有 drawai / univer-office / video-storyboard 同时出现，去重后为 3 个高亮对象。
  assert.equal(api.getState().relatedIds.length, 3)
  api.movePart('dsh-drawai', 'back')
  assert.equal(api.getState().relationInfo, null)
  assert.equal(Array.from(api.getState().relatedIds).length, 0)
  api.selectPart('dsh-paper-reader')
  api.resetLayout()
  assert.equal(api.getState().relationInfo, null)
  assert.equal(api.getState().plan['dsh-drawai'], null)
})

test('toggling an exemption persists by rule id, immediately refreshes the result, and leaves the layout untouched', () => {
  const { api, store } = loadClient()
  api.runDetection()
  assert.equal(api.getState().result.marks['dsh-image-gen'], 'red')
  assert.equal(api.toggleExemption('image-generation-overlap'), true)
  let state = api.getState()
  assert.equal(JSON.stringify(state.exemptions), JSON.stringify(['image-generation-overlap']))
  assert.equal(store.get('dsh-loadout-rack.exemptions.v1'), JSON.stringify(['image-generation-overlap']))
  assert.equal(state.layout['dsh-image-gen'], 'arms')
  assert.equal(state.layout['dsh-doubao-painter'], 'arms')
  assert.equal(state.layout['meow-memory'], 'chest')
  assert.equal(state.result.findings.length, 0)
  assert.equal(state.result.exempted.length, 1)
  assert.equal(state.result.marks['dsh-image-gen'], 'exempt')
  assert.equal(state.result.marks['meow-memory'], 'green')
  assert.equal(state.result.summary.redPairs, 0)
  assert.equal(state.result.summary.exemptPairs, 1)
  // toggling the same rule again revokes it and the original finding returns
  assert.equal(api.toggleExemption('image-generation-overlap'), true)
  state = api.getState()
  assert.equal(JSON.stringify(state.exemptions), '[]')
  assert.equal(store.get('dsh-loadout-rack.exemptions.v1'), '[]')
  assert.equal(state.result.findings.length, 1)
  assert.equal(state.result.marks['dsh-image-gen'], 'red')
  assert.equal(state.result.summary.redPairs, 1)
  assert.equal(state.result.summary.exemptPairs, 0)
})

test('exemptions reject unknown ids, survive a reload, and fall back to none on corrupt storage', () => {
  const first = loadClient()
  assert.equal(first.api.toggleExemption('ghost-rule'), false)
  assert.equal(first.store.has('dsh-loadout-rack.exemptions.v1'), false)
  assert.equal(first.api.toggleExemption('policy-opposite', true), true)
  assert.equal(first.api.toggleExemption('image-generation-overlap', true), true)
  const saved = first.store.get('dsh-loadout-rack.exemptions.v1')
  const second = loadClient()
  second.store.set('dsh-loadout-rack.exemptions.v1', saved)
  assert.equal(JSON.stringify(second.api.readExemptions(CONFLICTS)), JSON.stringify(['policy-opposite', 'image-generation-overlap']))
  assert.equal(JSON.stringify(second.api.saveExemptions(['policy-opposite', 'policy-opposite', 'ghost-rule', null], CONFLICTS)), JSON.stringify(['policy-opposite']))
  assert.equal(first.api.toggleExemption('policy-opposite', false), true)
  assert.equal(first.store.get('dsh-loadout-rack.exemptions.v1'), JSON.stringify(['image-generation-overlap']))
  second.store.set('dsh-loadout-rack.exemptions.v1', '{not json')
  assert.equal(JSON.stringify(second.api.readExemptions(CONFLICTS)), '[]')
})

test('moving a part clears the stale report but keeps saved exemptions for the next detection', () => {
  const { api, store } = loadClient()
  api.toggleExemption('image-generation-overlap')
  api.runDetection()
  assert.equal(api.getState().result.marks['dsh-image-gen'], 'exempt')
  api.movePart('meow-memory', 'back')
  assert.equal(api.getState().result, null)
  assert.equal(JSON.stringify(api.getState().exemptions), JSON.stringify(['image-generation-overlap']))
  assert.equal(store.get('dsh-loadout-rack.exemptions.v1'), JSON.stringify(['image-generation-overlap']))
  api.runDetection()
  assert.equal(api.getState().result.summary.exemptPairs, 1)
  assert.equal(api.getState().result.summary.clear, 1)
  assert.equal(api.getState().result.marks['meow-memory'], 'green')
  // resetting the recommended layout does not silently drop a saved exemption
  api.resetLayout()
  assert.equal(JSON.stringify(api.getState().exemptions), JSON.stringify(['image-generation-overlap']))
})

test('waiving from the relation card keeps the card focused and updates its exemption state', () => {
  const { api } = loadClient()
  api.runDetection()
  api.selectPart('dsh-image-gen')
  // The relation card must use the real rule id carried by the group, never a part id parsed out of its display key.
  const group = api.getState().relationInfo.groups.find(entry => entry.kind === 'conflict')
  assert.ok(group)
  assert.equal(group.ruleId, 'image-generation-overlap')
  assert.equal(group.id, 'conflict:dsh-image-gen:dsh-doubao-painter')
  assert.equal(api.toggleExemption(group.ruleId), true)
  let state = api.getState()
  assert.equal(state.relationInfo.id, 'dsh-image-gen')
  const waivedGroup = state.relationInfo.groups.find(entry => entry.kind === 'conflict')
  assert.equal(waivedGroup.ruleId, 'image-generation-overlap')
  assert.equal(state.exemptions.includes('image-generation-overlap'), true)
  assert.equal(state.result.marks['dsh-image-gen'], 'exempt')
  assert.equal(state.result.marks['dsh-doubao-painter'], 'exempt')
  // The same derived id toggles the exemption back off from the relation card.
  assert.equal(api.toggleExemption(waivedGroup.ruleId), true)
  state = api.getState()
  const restoredGroup = state.relationInfo.groups.find(entry => entry.kind === 'conflict')
  assert.equal(restoredGroup.ruleId, 'image-generation-overlap')
  assert.equal(state.exemptions.length, 0)
  assert.equal(state.result.marks['dsh-image-gen'], 'red')
  assert.equal(state.result.marks['dsh-doubao-painter'], 'red')
})

test('the browser evaluator stays identical to lib/evaluate.js for active, exempted and malformed inputs', () => {
  const { api, items } = loadClient()
  const rules = [
    { id: 'r1', a: 'dsh-image-gen', b: 'dsh-doubao-painter', reason: '图像入口重叠' },
    { id: 'r2', a: 'dsh-image-gen', b: 'meow-memory', reason: 'synthetic second rule' },
  ]
  const layouts = [
    { 'dsh-image-gen': 'arms', 'dsh-doubao-painter': 'arms', 'meow-memory': 'chest' },
    { 'dsh-image-gen': 'arms', 'dsh-doubao-painter': 'back', 'meow-memory': 'arms' },
    { 'dsh-image-gen': 'arms' },
    {},
  ]
  const exemptions = [[], ['r1'], ['r1', 'r2', 'ghost'], { r1: true, r2: false }, 'r1', null]
  for (const layout of layouts) for (const ex of exemptions) {
    const fromClient = JSON.parse(JSON.stringify(api.evaluateLoadout(layout, rules, items, ex)))
    assert.deepEqual(fromClient, libEvaluateLoadout(layout, rules, items, ex))
  }
  for (const ex of exemptions) {
    assert.deepEqual(JSON.parse(JSON.stringify(api.normalizeExemptions(ex, rules))), libNormalizeExemptions(ex, rules))
  }
})

test('view mode defaults to orbit with the large portrait and persists mode and size without touching layout', () => {
  const { api, store } = loadClient()
  assert.deepEqual({ ...api.getState().view }, { mode: 'orbit', size: 3 })
  const plain = value => JSON.parse(JSON.stringify(value))
  assert.deepEqual(plain(api.normalizeView(null)), { mode: 'orbit', size: 3 })
  assert.deepEqual(plain(api.normalizeView({ mode: 'grid', size: 1 })), { mode: 'grid', size: 1 })
  assert.deepEqual(plain(api.normalizeView({ mode: 'weird', size: 99 })), { mode: 'orbit', size: 3 })
  assert.equal(store.has('dsh-loadout-rack.layout.v1'), false)
  api.updateView({ mode: 'grid', size: 2 })
  assert.deepEqual({ ...api.getState().view }, { mode: 'grid', size: 2 })
  assert.deepEqual(JSON.parse(store.get('dsh-loadout-rack.view.v1')), { version: 1, mode: 'grid', size: 2 })
  assert.deepEqual(plain(api.readSavedView()), { mode: 'grid', size: 2 })
  assert.equal(store.has('dsh-loadout-rack.layout.v1'), false)
  api.updateView({ mode: 'orbit', size: 1 })
  assert.deepEqual(plain(api.readSavedView()), { mode: 'orbit', size: 1 })
  assert.deepEqual(plain(api.updateView({ size: 42 })), { mode: 'orbit', size: 3 })
  store.set('dsh-loadout-rack.view.v1', '{broken')
  assert.deepEqual(plain(api.readSavedView()), { mode: 'orbit', size: 3 })
})

test('orbit map covers every catalog slot exactly once and portrait size gears stay ordered', () => {
  const { api } = loadClient()
  const { catalog } = api.getState()
  assert.deepEqual(Object.keys(api.ORBIT_NODES).sort(), catalog.slots.map(slot => slot.id).sort())
  assert.equal(new Set(Object.keys(api.ORBIT_NODES)).size, catalog.slots.length)
  for (const [slotId, node] of Object.entries(api.ORBIT_NODES)) {
    assert.ok(['left', 'right'].includes(node.side), slotId)
    assert.ok(node.top >= 0 && node.top <= 560 - 56, slotId)
    assert.ok(node.ax > 0 && node.ax < api.ART_SOURCE.width, slotId)
    assert.ok(node.ay > 0 && node.ay < api.ART_SOURCE.height, slotId)
  }
  assert.equal(api.ART_SOURCE.width / api.ART_SOURCE.height, 962 / 2045)
  assert.ok(api.ORBIT_NODES.head.ay < api.ORBIT_NODES.eyes.ay)
  assert.ok(api.ORBIT_NODES.eyes.ay < api.ORBIT_NODES.chest.ay)
  assert.ok(api.ORBIT_NODES.waist.ay < api.ORBIT_NODES.back.ay)
  assert.ok(api.ORBIT_NODES.back.ay < api.ORBIT_NODES.legs.ay)
  assert.deepEqual(Array.from(api.PORTRAIT_SIZES, entry => entry.id), [1, 2, 3])
  assert.deepEqual(Array.from(api.PORTRAIT_SIZES, entry => entry.label), ['小', '中', '大'])
  const heights = Array.from(api.PORTRAIT_SIZES, entry => entry.height)
  assert.ok(heights[0] < heights[1] && heights[1] < heights[2] && heights[2] <= 560)
})

test('orbit anchors scale with every portrait gear around the bottom-centre of the stage', () => {
  const { api } = loadClient()
  const large = api.PORTRAIT_SIZES.find(entry => entry.id === 3).height
  const centerX = api.ART_STAGE.width / 2
  const floorY = api.ART_STAGE.height - api.ART_STAGE.bottom
  const headLarge = api.orbitAnchor(api.ORBIT_NODES.head, large)
  assert.ok(Math.abs(Number(headLarge.x) - centerX) < 3, 'head stays on the centreline')
  assert.ok(Number(headLarge.y) > floorY - large && Number(headLarge.y) < floorY - large + 70)
  for (const gear of api.PORTRAIT_SIZES) {
    const top = api.ART_STAGE.height - api.ART_STAGE.bottom - gear.height
    const k = gear.height / api.ART_SOURCE.height
    for (const [slotId, meta] of Object.entries(api.ORBIT_NODES)) {
      const point = api.orbitAnchor(meta, gear.height)
      const x = Number(point.x)
      const y = Number(point.y)
      const expectedX = centerX + (meta.ax - api.ART_SOURCE.width / 2) * k
      const expectedY = floorY - (api.ART_SOURCE.height - meta.ay) * k
      assert.ok(Math.abs(x - expectedX) < 0.06, `${slotId} x @${gear.label}`)
      assert.ok(Math.abs(y - expectedY) < 0.06, `${slotId} y @${gear.label}`)
      assert.ok(y >= top && y <= floorY, `${slotId} stays on the portrait @${gear.label}`)
    }
  }
  const small = api.PORTRAIT_SIZES.find(entry => entry.id === 1).height
  const headSmall = api.orbitAnchor(api.ORBIT_NODES.head, small)
  const eyesLarge = api.orbitAnchor(api.ORBIT_NODES.eyes, large)
  const eyesSmall = api.orbitAnchor(api.ORBIT_NODES.eyes, small)
  assert.ok(Number(headSmall.y) > Number(headLarge.y) + 100)
  assert.ok(Math.abs(Number(eyesSmall.x) - centerX) < Math.abs(Number(eyesLarge.x) - centerX))
})

test('left preselect and placement actions expand the matching orbit drawer without touching saved layout', () => {
  const { api, store } = loadClient()
  const { catalog } = api.getState()
  const before = JSON.stringify(api.getState().layout)
  const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  assert.equal(api.getState().orbitSlot, null)
  api.linkOrbit('arms')
  assert.equal(api.getState().orbitSlot, 'arms')
  api.linkOrbit('not-a-slot')
  assert.equal(api.getState().orbitSlot, null)
  api.linkOrbit('head')
  api.updateView({ size: 1 })
  assert.equal(api.getState().orbitSlot, 'head')
  api.updateView({ mode: 'grid' })
  assert.equal(api.getState().orbitSlot, null)
  api.updateView({ mode: 'orbit' })

  api.togglePlan('dsh-image-gen', 'back')
  let state = api.getState()
  assert.equal(state.orbitSlot, 'back')
  assert.equal(state.plan['dsh-image-gen'], 'back')
  assert.equal(state.layout['dsh-image-gen'], 'arms')
  assert.equal(JSON.stringify(state.layout), before)
  assert.equal(store.has('dsh-loadout-rack.layout.v1'), false)

  assert.equal(api.autoPlace('dsh-paper-reader'), 'arms')
  assert.equal(api.getState().orbitSlot, 'arms')
  api.movePart('dsh-paper-reader', 'back')
  assert.equal(api.getState().orbitSlot, 'back')
  api.movePart('dsh-paper-reader', 'back')
  assert.equal(api.getState().orbitSlot, 'back')
  api.linkOrbit('head')
  api.resetLayout()
  assert.equal(api.getState().orbitSlot, null)
  assert.equal(api.getState().layout['dsh-image-gen'], 'arms')
  assert.equal(api.getState().layout['dsh-paper-reader'], null)
  assert.equal(api.getState().catalog.slots.length, catalog.slots.length)
  assert.ok(source.includes('set({ planSlot: slotId, orbitSlot: next })'))
  assert.ok(source.includes('orbitSlot: s.orbitSlot'))
})

test('orbit popovers stay inside the stage, bottom nodes flip up and tall chip lists scroll', () => {
  const { api } = loadClient()
  const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  for (const [slotId, meta] of Object.entries(api.ORBIT_NODES)) {
    const placement = api.orbitPopoverPlacement(meta)
    assert.equal(placement.up, ['waist', 'arms', 'back', 'legs'].includes(slotId), slotId)
    assert.ok(placement.maxHeight >= 300, `${slotId} keeps >=300px of popover space`)
    if (placement.up) {
      const bottom = meta.top + api.ART_STAGE.nodeHeight + 1
      assert.ok(bottom <= api.ART_STAGE.height - api.ART_STAGE.edge, `${slotId} bottom inside stage`)
      assert.ok(bottom - placement.maxHeight >= api.ART_STAGE.edge, `${slotId} top stays inside stage when full`)
    } else {
      const top = meta.top - 1
      assert.ok(top >= api.ART_STAGE.edge, `${slotId} top inside stage`)
      assert.ok(top + placement.maxHeight <= api.ART_STAGE.height - api.ART_STAGE.edge, `${slotId} bottom stays inside stage when full`)
    }
  }
  assert.ok(source.includes(".lr-node.is-up .lr-node-pop{top:auto;bottom:-1px}"))
  assert.ok(source.includes("max-height:var(--lr-pop-max,420px)"))
  assert.ok(source.includes(".lr-node-pop-chips{display:flex;flex-wrap:wrap;gap:5px;flex:1 1 auto;min-height:0;overflow-y:auto"))
  assert.ok(source.includes("'--lr-pop-max': placement.maxHeight + 'px'"))
})

test('orbit related cues mark every installed slot holding a related part, not only the open drawer', () => {
  const { api } = loadClient()
  const catalog = { items: [{ id: 'memory' }, { id: 'guard' }, { id: 'context' }, { id: 'other' }, { id: 'loose' }] }
  const layout = { memory: 'waist', guard: 'head', context: 'chest', other: 'arms', loose: null }
  assert.deepEqual([...api.orbitRelatedSlots(catalog, layout, ['context', 'guard', 'loose', 'missing'])].sort(), ['chest', 'head'])
  assert.deepEqual([...api.orbitRelatedSlots(catalog, layout, [])], [])
  assert.deepEqual([...api.orbitRelatedSlots(null, layout, ['guard'])], [])
  const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  assert.ok(source.includes("const cuedSlots = orbitRelatedSlots(catalog, layout, relatedIds)"))
  assert.ok(source.includes("const hot = activeId === slotId || cuedSlots.has(slotId) ||"))
  assert.ok(source.includes("(cued ? ' is-related' : '')"))
  assert.ok(source.includes(".lr-node.is-related .lr-node-btn{"))
  assert.ok(source.includes(".lr-node.is-related .lr-node-orb{"))
})

// 两条线段是否真正相交（共线重叠或只碰端点不算交叉，本图的引线各有各的端点）。
function cross(o, a, b) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
}
function segmentsCross(p1, p2, q1, q2) {
  const d1 = cross(q1, q2, p1)
  const d2 = cross(q1, q2, p2)
  const d3 = cross(p1, p2, q1)
  const d4 = cross(p1, p2, q2)
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}

test('orbit leader lines never cross each other at any portrait gear', () => {
  const { api } = loadClient()
  const ids = Object.keys(api.ORBIT_NODES)
  for (const gear of api.PORTRAIT_SIZES) {
    const segments = {}
    for (const id of ids) segments[id] = api.orbitLeader(api.ORBIT_NODES[id], gear.height).segments
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        for (const a of segments[ids[i]]) {
          for (const b of segments[ids[j]]) {
            assert.equal(segmentsCross(a[0], a[1], b[0], b[1]), false, `${ids[i]} 与 ${ids[j]} 的引线在「${gear.label}」档交叉`)
          }
        }
      }
    }
  }
  // 同一侧卡片从上到下的顺序，必须和落点在立绘上从上到下的顺序一致，否则引线必然打结。
  for (const side of ['left', 'right']) {
    const ordered = ids.filter(id => api.ORBIT_NODES[id].side === side).sort((a, b) => api.ORBIT_NODES[a].top - api.ORBIT_NODES[b].top)
    for (let i = 1; i < ordered.length; i += 1) {
      const above = ordered[i - 1]
      const below = ordered[i]
      assert.ok(api.ORBIT_NODES[above].ay < api.ORBIT_NODES[below].ay, `${side}：${above} 在 ${below} 上方，但它的落点更低`)
      assert.ok(api.orbitLeader(api.ORBIT_NODES[above]).ay < api.orbitLeader(api.ORBIT_NODES[below]).ay, `${side}：${above}/${below} 缩放后顺序颠倒`)
    }
  }
  // 这次用户点名的两条：双臂卡在腰间卡上面。
  assert.ok(api.ORBIT_NODES.arms.top < api.ORBIT_NODES.waist.top)
})

test('placementMismatches compares actual placement with the recommended slot without running detection', () => {
  const { api } = loadClient()
  const cat = api.getState().catalog
  assert.equal(api.placementMismatches(cat, api.getState().layout).length, 0)
  const custom = { ...api.getState().layout, 'meow-memory': 'back', 'dsh-image-gen': null }
  const wrong = api.placementMismatches(cat, custom)
  assert.deepEqual(Array.from(wrong, entry => entry.id), ['meow-memory'])
  assert.equal(wrong[0].expected, 'chest')
  assert.equal(wrong[0].actual, 'back')
  assert.equal(wrong[0].title, 'meow-memory')
  // 没有推荐部位的零件、未摆放的零件都没错位。
  const flexible = { slots: [{ id: 'arms' }, { id: 'waist' }], items: [{ id: 'free', title: '自由件' }, { id: 'pinned', title: '挂件', slot: 'waist' }] }
  assert.equal(api.placementMismatches(flexible, { free: 'arms', pinned: null }).length, 0)
  // 来源标记：猜出来的推荐位只用于自动就位，不算「放错部位」；人工核对的明确推荐位才算。
  const mixed = { slots: [{ id: 'head' }, { id: 'back' }], items: [
    { id: 'guess', title: '猜的', slot: 'head', recommendedSlot: 'head', recommendationExact: false },
    { id: 'exact', title: '明确的', slot: 'head', recommendedSlot: 'head', recommendationExact: true },
  ] }
  assert.equal(api.strictRecommendedSlotOf(mixed, 'guess'), null)
  assert.equal(api.recommendedSlotOf(mixed, 'guess'), 'head')
  assert.equal(api.strictRecommendedSlotOf(mixed, 'exact'), 'head')
  assert.deepEqual(Array.from(api.placementMismatches(mixed, { guess: 'back', exact: 'back' }), entry => entry.id), ['exact'])
  assert.equal(api.placementMismatches(mixed, { guess: 'back' }).length, 0)
})

test('slot focus copy is exposed for every slot and the misplacement UI is wired into both views', () => {
  const { api } = loadClient()
  const cat = api.getState().catalog
  for (const slot of cat.slots) assert.ok(api.slotFocusOf(cat, slot.id).length > 0)
  assert.equal(api.slotFocusOf(cat, 'no-such-slot'), '')
  const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  assert.ok(source.includes('lr-misplaced'))
  assert.ok(source.includes('lr-chip-wrong'))
  assert.ok(source.includes('.lr-node.is-misplaced .lr-node-btn{'))
  assert.ok(source.includes('放回推荐位'))
  assert.ok(source.includes('.lr-plan-candidate.is-fit-here{'))
  assert.ok(source.includes("'★ 推荐此位'"))
  assert.ok(source.includes("'data-plan-fit': fit ? '1' : undefined"))
})

test('the heart star is pinned inside the top-right corner of every chip renderer and only heart items get it', () => {
  const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  assert.ok(source.includes('.lr-chip.is-heart{position:relative;padding-right:18px}'), 'the badge lives inside the chip box, so scrolling trays cannot clip it')
  assert.ok(source.includes(".lr-chip.is-heart .lr-chip-heart{position:absolute;top:1px;right:4px;"), 'the star sits at the top-right corner')
  assert.ok(source.includes('pointer-events:none'), 'the star must not intercept chip clicks')
  assert.equal((source.match(/\(item\.heart \? ' is-heart' : ''\)/g) || []).length, 4, 'orbit drawer, grid bays, tray and the full-view chips all carry the class')
  assert.equal((source.match(/item\.heart && h\('span', \{ className: 'lr-chip-heart'/g) || []).length, 4, 'all four chip renderers draw exactly one guarded star')
  assert.equal((source.match(/★ 心脏插件：记忆与上下文的核心/g) || []).length, 4, 'hover copy explains the star in each renderer')
})
