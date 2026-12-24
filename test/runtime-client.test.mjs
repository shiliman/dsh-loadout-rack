import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { CONFLICTS, SLOTS } from '../lib/catalog.js'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const API = '/dsh-loadout-rack/api/catalog'
const API_TOGGLE = '/dsh-loadout-rack/api/toggle'
const STORE_KEY = 'dsh-loadout-rack.layout.v1'

const BASE_ITEMS = [
  { id: 'dsh-image-gen', title: '图像工坊', slot: 'arms', starter: true },
  { id: 'meow-memory', title: '记忆库', slot: 'chest', starter: true },
  { id: 'dsh-paper-reader', title: '论文阅读', slot: 'arms', starter: false },
  { id: 'dsh-whale-widget', title: '鲸鲸挂件', slot: 'waist', starter: false },
]

function catalogWith(enabled) {
  return {
    ok: true, plugin: 'dsh-loadout-rack', version: '0.4.0',
    runtime: { source: 'pluginManager', total: 9 },
    items: BASE_ITEMS.map(item => ({
      ...item, recommendedSlot: item.slot, trinket: item.slot === 'waist',
      installed: true, enabled: Boolean(enabled[item.id]), manageable: true, availability: 'profile',
    })),
    slots: SLOTS, conflicts: CONFLICTS, relations: [], rules: {},
  }
}

const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, async json() { return body } })

// 假宿主：只在 toggle 成功时改变 enabled；catalog 始终由当前 enabled 生成，模拟真实投影。
function makeHost(initial, overrides = {}) {
  const enabled = { 'dsh-image-gen': true, 'meow-memory': true, 'dsh-paper-reader': false, 'dsh-whale-widget': false, ...initial }
  const calls = []
  async function fetchImpl(url, options = {}) {
    if (url === API) {
      calls.push({ url, method: 'GET' })
      if (overrides.catalog) return overrides.catalog()
      return reply(200, catalogWith(enabled))
    }
    if (url === API_TOGGLE) {
      const body = JSON.parse(options.body)
      calls.push({ url, method: options.method, body })
      if (overrides.toggle) {
        const custom = await overrides.toggle(body, enabled)
        if (custom) return custom
      }
      enabled[body.id] = body.enabled
      return reply(200, { ok: true, changed: true, restartRequired: false, warnings: [], target: { id: body.id, enabled: body.enabled }, catalog: catalogWith(enabled) })
    }
    throw new Error('unexpected fetch ' + url)
  }
  return { enabled, calls, fetchImpl, toggles: () => calls.filter(entry => entry.url === API_TOGGLE) }
}

function loadClient(host, saved) {
  const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  const entries = new Map()
  if (saved) entries.set(STORE_KEY, JSON.stringify({ version: 1, layout: saved }))
  let definition
  const window = {
    __ModuleLoader__: { load(value) { definition = value } },
    localStorage: {
      getItem(key) { return entries.has(key) ? entries.get(key) : null },
      setItem(key, value) { entries.set(key, String(value)) },
    },
  }
  vm.runInNewContext(source, { window, console, fetch: host.fetchImpl })
  assert.equal(definition.id, 'dsh-loadout-rack')
  const react = {
    createElement: () => ({}), useState: value => [value, () => {}], useEffect: () => {},
    useMemo: fn => fn(), Fragment: Symbol('Fragment'),
  }
  const mod = definition.factory(name => name === 'react' ? react : { createPortal: () => ({}) })
  const api = mod.__test
  const catalog = catalogWith(host.enabled)
  const layout = api.defaultLayout(catalog)
  api.setState({ catalog, layout, plan: { ...layout }, busy: false, error: '', planNotice: '', result: null, exemptions: [] })
  return { api, entries }
}

test('runtime layout is driven by real enabled state and ignores saved positions of disabled parts', () => {
  const host = makeHost({ 'dsh-image-gen': false, 'dsh-paper-reader': true })
  const { api } = loadClient(host, { 'dsh-image-gen': 'arms', 'meow-memory': 'back', 'dsh-paper-reader': 'arms', 'dsh-whale-widget': 'waist' })
  const layout = api.getState().layout
  assert.equal(layout['dsh-image-gen'], null, 'disabled in DSH stays out even if starter or saved')
  assert.equal(layout['meow-memory'], 'back', 'enabled saved position is kept')
  assert.equal(layout['dsh-paper-reader'], 'arms', 'enabled without saved position goes to recommended slot')
  assert.equal(layout['dsh-whale-widget'], null, 'disabled in DSH stays out even if saved')
  assert.equal(Object.prototype.hasOwnProperty.call(layout, 'dsh-image-gen'), true)
})

test('dragging an enabled part out of a slot asks the host to disable it and reflects the returned catalog', async() => {
  const host = makeHost()
  const { api, entries } = loadClient(host)
  const result = await api.movePart('dsh-image-gen', null)
  assert.equal(result.ok, true)
  assert.deepEqual(host.toggles().map(entry => entry.body), [{ id: 'dsh-image-gen', enabled: false }])
  const state = api.getState()
  assert.equal(state.layout['dsh-image-gen'], null)
  assert.equal(state.catalog.items.find(item => item.id === 'dsh-image-gen').enabled, false)
  assert.match(state.planNotice, /已停用「图像工坊」/)
  assert.match(state.planNotice, /插件文件没有卸载/)
  assert.equal(state.busy, false)
  assert.equal(JSON.parse(entries.get(STORE_KEY)).layout['dsh-image-gen'], null)
})

test('dropping a disabled part into a slot enables it in DSH and places it at the drop target', async() => {
  const host = makeHost()
  const { api } = loadClient(host)
  const result = await api.movePart('dsh-paper-reader', 'back')
  assert.equal(result.ok, true)
  assert.deepEqual(host.toggles().map(entry => entry.body), [{ id: 'dsh-paper-reader', enabled: true }])
  const state = api.getState()
  assert.equal(state.catalog.items.find(item => item.id === 'dsh-paper-reader').enabled, true)
  assert.equal(host.enabled['dsh-paper-reader'], true)
  assert.equal(state.layout['dsh-paper-reader'], 'back', 'enabled then placed at the target slot, not the recommended arms')
  assert.match(state.planNotice, /已启用「论文阅读」/)
})

test('moving an already enabled part between slots is local and never calls the host', async() => {
  const host = makeHost()
  const { api } = loadClient(host)
  api.movePart('meow-memory', 'back')
  assert.equal(host.calls.length, 0)
  const state = api.getState()
  assert.equal(state.layout['meow-memory'], 'back')
  assert.equal(state.catalog.items.find(item => item.id === 'meow-memory').enabled, true)
  assert.equal(state.planNotice, '')
})

test('a host rejection leaves both the shown layout and the real enabled state unchanged', async() => {
  const host = makeHost({}, {
    toggle: () => reply(502, { ok: false, error: 'DSH 没有完成这次启用：E_HOST: 写 profile 被拒绝', code: 'E_HOST' }),
  })
  const { api } = loadClient(host)
  const before = JSON.stringify(api.getState().layout)
  const result = await api.movePart('dsh-paper-reader', 'back')
  assert.equal(result.ok, false)
  const state = api.getState()
  assert.equal(JSON.stringify(state.layout), before)
  assert.equal(state.catalog.items.find(item => item.id === 'dsh-paper-reader').enabled, false)
  assert.equal(state.busy, false)
  assert.equal(state.planNotice, '')
  assert.match(state.error, /E_HOST: 写 profile 被拒绝/)
  assert.equal(host.enabled['dsh-paper-reader'], false)
})

test('a network error is reported as unconfirmed instead of as success', async() => {
  const host = makeHost({}, { toggle: () => { throw new Error('connection refused') } })
  const { api } = loadClient(host)
  const result = await api.movePart('dsh-image-gen', null)
  assert.equal(result.ok, false)
  const state = api.getState()
  assert.equal(state.layout['dsh-image-gen'], 'arms')
  assert.equal(state.busy, false)
  assert.match(state.error, /无法连接本机 DSH/)
  assert.match(state.error, /connection refused/)
})

test('a 200 response with changed:false and no change is reported as already in that state', async() => {
  const host = makeHost({ 'dsh-image-gen': true }, {
    toggle: (body, enabled) => reply(200, { ok: true, changed: false, restartRequired: false, warnings: [], catalog: catalogWith({ ...enabled, [body.id]: body.enabled }) }),
  })
  const { api } = loadClient(host)
  await api.movePart('dsh-image-gen', null)
  assert.match(api.getState().planNotice, /已经是停用状态。无需重复改动。/)
})

test('confirmPlan batches local moves and real toggles: disables before enables, with no host call for a move', async() => {
  const host = makeHost()
  const { api } = loadClient(host)
  api.togglePlan('meow-memory', 'head')          // enabled part, move only
  api.togglePlan('dsh-image-gen', 'arms')        // plan removal of an enabled part
  api.togglePlan('dsh-paper-reader', 'back')     // plan enabling a disabled part
  const result = await api.confirmPlan()
  assert.deepEqual({ ...result }, { ok: true, applied: 3, total: 3 })
  assert.deepEqual(host.toggles().map(entry => entry.body), [
    { id: 'dsh-image-gen', enabled: false },
    { id: 'dsh-paper-reader', enabled: true },
  ])
  const state = api.getState()
  assert.equal(state.layout['meow-memory'], 'head')
  assert.equal(state.layout['dsh-image-gen'], null)
  assert.equal(state.layout['dsh-paper-reader'], 'back')
  assert.equal(state.busy, false)
  assert.match(state.planNotice, /已同步到本机 DSH：启用 1 项，停用 1 项；另有 1 项本地换位/)
  assert.equal(host.enabled['dsh-image-gen'], false)
  assert.equal(host.enabled['dsh-paper-reader'], true)
  assert.equal(host.enabled['meow-memory'], true)
})

test('confirmPlan status line also warns about curated parts left in the wrong slot', async() => {
  const host = makeHost()
  const { api } = loadClient(host)
  api.togglePlan('dsh-paper-reader', 'back')   // 启用时摆到了非推荐位
  const result = await api.confirmPlan()
  assert.equal(result.ok, true)
  assert.equal(host.enabled['dsh-paper-reader'], true)
  const notice = api.getState().planNotice
  assert.match(notice, /已同步到本机 DSH：启用 1 项，停用 0 项/)
  assert.match(notice, /注意：有 1 件放错部位/)
  assert.match(notice, /「论文阅读」现在放「背包」→ 应放「双臂」/)
  assert.match(notice, /只移动摆放，不改启停/)
})

test('unregistered parts keep guessed recommendations advisory while curated slots are still flagged', async() => {
  const host = makeHost({}, {
    catalog: () => {
      const base = catalogWith({})
      base.items.push({
        id: 'acme-helper', title: 'acme helper', description: '通用工具箱，可放在任意部位',
        slot: 'head', recommendedSlot: 'head', recommendationExact: false,
        installed: true, enabled: true, manageable: true, availability: 'profile',
      })
      return reply(200, base)
    },
  })
  const { api } = loadClient(host)
  await api.loadCatalog()
  let state = api.getState()
  assert.equal(state.layout['acme-helper'], 'head')
  assert.equal(api.recommendedSlotOf(state.catalog, 'acme-helper'), 'head')
  assert.equal(api.strictRecommendedSlotOf(state.catalog, 'acme-helper'), null)
  await api.movePart('acme-helper', 'chest')
  state = api.getState()
  assert.equal(state.layout['acme-helper'], 'chest')
  assert.deepEqual(Array.from(api.placementMismatches(state.catalog, state.layout), entry => entry.id), [], 'a guessed slot never becomes a misplacement error')
  await api.movePart('meow-memory', 'back')
  state = api.getState()
  assert.deepEqual(Array.from(api.placementMismatches(state.catalog, state.layout), entry => entry.id), ['meow-memory'], 'curated recommendations remain strict')
})

test('a partial batch failure stops, reports how far it got, and keeps the real state visible', async() => {
  const host = makeHost({}, {
    toggle: (body, enabled) => {
      if (body.id === 'dsh-paper-reader') return reply(502, { ok: false, error: 'DSH 没有完成这次启用：E_DENIED: 拒绝写入' })
      enabled[body.id] = body.enabled
      return reply(200, { ok: true, changed: true, restartRequired: false, warnings: [], target: { id: body.id, enabled: body.enabled }, catalog: catalogWith(enabled) })
    },
  })
  const { api } = loadClient(host)
  api.togglePlan('dsh-image-gen', 'arms')
  api.togglePlan('dsh-paper-reader', 'back')
  const result = await api.confirmPlan()
  assert.equal(result.ok, false)
  assert.equal(result.applied, 1)
  assert.equal(result.total, 2)
  assert.match(result.error, /同步中断（已完成 1\/2 项）：「论文阅读」失败：DSH 没有完成这次启用：E_DENIED: 拒绝写入/)
  const state = api.getState()
  assert.equal(state.layout['dsh-image-gen'], null, 'the confirmed disable stays reflected')
  assert.equal(state.layout['dsh-paper-reader'], null, 'the failed enable is not shown as placed')
  assert.equal(state.busy, false)
  assert.equal(state.error, result.error)
  assert.deepEqual(state.plan, state.layout, 'the draft is reset to the real state after interruption')
  assert.equal(host.toggles().length, 2, 'no further toggles are attempted after the failure')
})

test('while a toggle is in flight the client refuses other moves and another batch', async() => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const host = makeHost({}, {
    toggle: async(body, enabled) => {
      await gate
      enabled[body.id] = body.enabled
      return reply(200, { ok: true, changed: true, restartRequired: false, warnings: [], catalog: catalogWith(enabled) })
    },
  })
  const { api } = loadClient(host)
  const pending = api.movePart('dsh-image-gen', null)
  assert.equal(api.getState().busy, true)
  assert.equal(api.movePart('meow-memory', 'back'), false)
  await api.confirmPlan()
  assert.equal(host.calls.length, 1, 'no second request while the first is still in flight')
  release()
  await pending
  assert.equal(api.getState().busy, false)
})

test('resetLayout only rearranges enabled parts locally and says it does not toggle DSH', () => {
  const host = makeHost()
  const { api } = loadClient(host, { 'meow-memory': 'back', 'dsh-paper-reader': 'arms' })
  api.resetLayout()
  assert.equal(host.calls.length, 0)
  const state = api.getState()
  assert.equal(state.layout['meow-memory'], 'chest')
  assert.equal(state.layout['dsh-image-gen'], 'arms')
  assert.equal(state.layout['dsh-paper-reader'], null)
  assert.match(state.planNotice, /没有改动 DSH 的启停/)
})

test('loadCatalog adopts the freshly fetched runtime catalog and reports enabled and disabled counts', async() => {
  const host = makeHost({ 'dsh-image-gen': false, 'dsh-paper-reader': true })
  const { api } = loadClient(host) // 初态先摆成与宿主相反的目录
  api.setState({ catalog: catalogWith({ 'dsh-image-gen': true, 'dsh-paper-reader': false }) })
  await api.loadCatalog()
  const state = api.getState()
  assert.equal(state.catalog.items.find(item => item.id === 'dsh-image-gen').enabled, false)
  assert.equal(state.layout['dsh-image-gen'], null)
  assert.equal(state.layout['dsh-paper-reader'], 'arms')
  assert.equal(state.loading, false)
  assert.match(state.planNotice, /已同步本机 DSH：2 个外部插件已启用，2 个已安装但停用/)
})

test('loadCatalog surfaces a failed fetch without pretending the catalog was refreshed', async() => {
  const host = makeHost({}, { catalog: () => reply(503, { ok: false, error: 'down' }) })
  const { api } = loadClient(host)
  api.setState({ catalog: null, layout: null, plan: null })
  await api.loadCatalog()
  const state = api.getState()
  assert.equal(state.catalog, null)
  assert.match(state.error, /读取本机插件目录失败：HTTP 503/)
  assert.equal(state.loading, false)
})

// —— 审阅补丁（2026-12-24 13:30）：P2-1..P2-4、P3-1 的回归 ——

test('a changed:false answer for an enable still tells where the part was placed', async() => {
  const host = makeHost({}, {
    toggle: (body, enabled) => {
      enabled[body.id] = true
      return reply(200, { ok: true, changed: false, restartRequired: false, warnings: [], catalog: catalogWith(enabled) })
    },
  })
  const { api } = loadClient(host)
  const result = await api.movePart('dsh-paper-reader', 'back')
  assert.equal(result.ok, true)
  const state = api.getState()
  assert.equal(state.layout['dsh-paper-reader'], 'back')
  assert.match(state.planNotice, /已经是启用状态。已把它摆进「.+」。/)
  assert.doesNotMatch(state.planNotice, /无需重复改动/)
})

test('a confirm with only local moves never claims it synced anything to DSH', async() => {
  const host = makeHost()
  const { api } = loadClient(host)
  api.togglePlan('meow-memory', 'head')
  const result = await api.confirmPlan()
  assert.equal(result.ok, true)
  assert.equal(host.toggles().length, 0)
  const state = api.getState()
  assert.equal(state.layout['meow-memory'], 'head')
  assert.ok(state.planNotice.startsWith('已完成本地摆放：换位 1 项；没有改动 DSH 的启停。'))
  assert.match(state.planNotice, /注意：有 1 件放错部位：「记忆库」现在放「颅部」→ 应放「胸腔」/)
  assert.doesNotMatch(state.planNotice, /同步到本机 DSH/)
})

test('a local move invalidates stale detection results and relation highlights', async() => {
  const host = makeHost()
  const { api } = loadClient(host)
  api.setState({
    result: { marks: { 'meow-memory': 'red' }, groups: [] },
    selected: 'meow-memory', dragId: null,
    relatedIds: ['meow-memory', 'dsh-image-gen'],
    relationInfo: { id: 'meow-memory', groups: [{ id: 'g', kind: 'conflict', members: ['meow-memory', 'dsh-image-gen'] }] },
  })
  api.togglePlan('meow-memory', 'head')
  await api.confirmPlan()
  const state = api.getState()
  assert.equal(state.layout['meow-memory'], 'head')
  assert.equal(state.result, null, 'old red/yellow marks must not hang over a new layout')
  assert.equal(state.relatedIds.length, 0)
  assert.equal(state.relationInfo, null)
  assert.equal(state.selected, null)
})

test('a local move on a single drag also clears stale detection results', async() => {
  const host = makeHost()
  const { api } = loadClient(host)
  api.setState({ result: { marks: { 'meow-memory': 'red' }, groups: [] }, relatedIds: ['meow-memory'], relationInfo: { id: 'meow-memory', groups: [] } })
  api.movePart('meow-memory', 'back')
  assert.equal(api.getState().result, null)
  assert.equal(api.getState().relatedIds.length, 0)
})

test('while a catalog refresh is in flight, moves, resets and confirms are refused', async() => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const host = makeHost({}, {
    catalog: async() => { await gate; return reply(200, catalogWith({ 'dsh-image-gen': true, 'meow-memory': true, 'dsh-paper-reader': false, 'dsh-whale-widget': false })) },
  })
  const { api } = loadClient(host)
  api.togglePlan('meow-memory', 'head')
  const pending = api.loadCatalog()
  assert.equal(api.getState().loading, true)
  assert.equal(api.movePart('meow-memory', 'back'), false, 'a move during refresh is refused')
  api.resetLayout()
  assert.equal(api.getState().layout['meow-memory'], 'chest', 'reset during refresh is refused')
  const outcome = await api.confirmPlan()
  assert.equal(outcome, undefined, 'confirm during refresh is refused')
  assert.equal(host.toggles().length, 0, 'nothing was written to the host while the refresh was in flight')
  release()
  await pending
  const state = api.getState()
  assert.equal(state.loading, false)
  assert.equal(state.error, '')
  assert.equal(state.layout['meow-memory'], 'chest')
})

test('enabling a part into a slot that does not match its purpose is flagged immediately in the notice', async() => {
  const host = makeHost()
  const { api } = loadClient(host)
  const outcome = await api.movePart('dsh-paper-reader', 'head')
  assert.equal(outcome.ok, true)
  const state = api.getState()
  assert.equal(state.layout['dsh-paper-reader'], 'head', 'the requested placement is kept, nothing is silently moved')
  const wrong = api.placementMismatches(state.catalog, state.layout)
  assert.equal(wrong.length, 1)
  assert.equal(wrong[0].id, 'dsh-paper-reader')
  assert.equal(wrong[0].expected, 'arms')
  assert.equal(wrong[0].actual, 'head')
  assert.match(state.planNotice, /放错部位/)
  assert.match(state.planNotice, /推荐部位是「双臂」/)
  assert.match(state.planNotice, /放回推荐位/)
})

test('auto-placing a misplaced enabled part is a local move, clears the warning, and never calls the host', async() => {
  const host = makeHost()
  const { api } = loadClient(host)
  api.movePart('meow-memory', 'head')
  const before = api.getState()
  assert.equal(before.layout['meow-memory'], 'head')
  assert.equal(api.placementMismatches(before.catalog, before.layout).length, 1)
  api.autoPlace('meow-memory')
  const after = api.getState()
  assert.equal(after.layout['meow-memory'], 'chest')
  assert.equal(api.placementMismatches(after.catalog, after.layout).length, 0)
  assert.equal(host.toggles().length, 0, 'moving an already-enabled part must not toggle anything')
})

test('misplacement checks ignore disabled parts and unknown items, and reset counts only real placements', async() => {
  const host = makeHost({'dsh-paper-reader': false})
  const { api } = loadClient(host, { 'dsh-paper-reader': 'head' })
  let state = api.getState()
  assert.equal(state.layout['dsh-paper-reader'], null, 'a disabled plugin is not on the body')
  assert.equal(api.placementMismatches(state.catalog, state.layout).length, 0)
  assert.equal(api.placementMismatches(state.catalog, { 'no-such-plugin': 'head' }).length, 0)
  api.movePart('meow-memory', 'back')
  state = api.getState()
  assert.equal(api.placementMismatches(state.catalog, state.layout).length, 1)
  api.resetLayout()
  state = api.getState()
  assert.equal(api.placementMismatches(state.catalog, state.layout).length, 0)
})

test('runtime plan add lists show disabled parts whose recommended slot is this bay first', async() => {
  const host = makeHost()
  const { api } = loadClient(host)
  const s = api.getState()
  // 初始：图像工坊/记忆库已启用；论文阅读、鲸鲸挂件已停用。
  assert.deepEqual(api.planCandidates(s.catalog, s.layout, s.plan, 'arms').map(item => item.id), ['dsh-paper-reader', 'meow-memory', 'dsh-whale-widget'])
  const reader = s.catalog.items.find(item => item.id === 'dsh-paper-reader')
  const memory = s.catalog.items.find(item => item.id === 'meow-memory')
  assert.equal(api.planCandidateFit(s.catalog, s.layout, 'arms', reader), true)
  assert.equal(api.planCandidateFit(s.catalog, s.layout, 'arms', memory), false, 'enabled in chest is not an unmounted fit')
  // 预选后该件进入草稿，不再出现在加了本部位的候选里。
  api.togglePlan('dsh-paper-reader', 'arms')
  const after = api.getState()
  assert.equal(api.planCandidates(after.catalog, after.layout, after.plan, 'arms').some(item => item.id === 'dsh-paper-reader'), false)
})
