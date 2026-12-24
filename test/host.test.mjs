import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { projectRuntime, readPortraitBytes, readRuntime, runtimeCatalog, setRuntimeEnabled } from '../index.js'

// 临时 profile：只包含本测试需要的包清单与 manifest，不触碰本机真实 profile。
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loadout-rack-host-'))
const ids = ['dsh-a', 'dsh-b', 'dsh-ro', 'dsh-missing']
fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true })
for (const id of ids) {
  const dir = path.join(root, 'node_modules', id)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: id, version: '1.0.0', description: id }))
}
fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
  dependencies: Object.fromEntries(ids.map(id => [id, '1.0.0'])),
  dsh: { profile: { bundles: ids } },
}))
process.env.DSH_PROFILE_DIR = root

function initialBundles() {
  return [
    { name: 'dsh-a', official: false, availability: 'profile', installed: true, enabled: true, removable: true, readOnlyReason: null },
    { name: 'dsh-b', official: false, availability: 'profile', installed: true, enabled: false, removable: true, readOnlyReason: null },
    { name: 'dsh-ro', official: false, availability: 'profile', installed: true, enabled: true, removable: false, readOnlyReason: '内置只读' },
    { name: 'dsh-missing', official: false, availability: 'missing', installed: false, enabled: false, removable: false, readOnlyReason: null },
    { name: '@deepseek-ai/dsh-base', official: true, availability: 'builtin', installed: true, enabled: true, removable: false, readOnlyReason: null },
  ]
}

function makeManager({ behavior } = {}) {
  const state = initialBundles()
  const calls = []
  return {
    state,
    calls,
    async listBundles() { return state.map(entry => ({ ...entry })) },
    async setBundleEnabled(name, enabled) {
      calls.push([name, enabled])
      const target = state.find(entry => entry.name === name)
      if (behavior === 'throw') throw Object.assign(new Error('权限不足'), { code: 'E_ACCES' })
      if (behavior === 'failed') return { stage: 'apply', target: name, enabled, changed: false, application: 'failed', error: { code: 'E_HOST', message: '写 profile 被拒绝' }, warnings: [{ code: 'W_X', message: '旧版本缓存' }] }
      if (behavior === 'cancelled') return { stage: 'apply', target: name, enabled, changed: false, application: 'cancelled', error: { code: 'E_CANCEL', message: '用户取消' }, warnings: [] }
      if (behavior === 'stale') return { stage: 'apply', target: name, enabled, changed: false, application: 'applied', error: null, warnings: [] }
      if (behavior === 'restart-required') {
        if (target) target.enabled = enabled
        return { stage: 'done', target: name, enabled, changed: true, application: 'restart-required', restartReason: '需要重载渲染进程', error: null, warnings: ['重启后生效'] }
      }
      if (target) target.enabled = enabled
      return { stage: 'done', target: name, enabled, changed: true, application: 'applied', restartReason: null, error: null, warnings: [] }
    },
  }
}

test('projectRuntime keeps only name-keyed bundles and normalizes host errors', () => {
  const projected = projectRuntime([{ name: 'x', official: 1, availability: 'profile', installed: true, enabled: true, removable: true, error: { code: 'E1', message: '坏了' } }, null, { nope: true }, { name: 'y', error: '字符串错' }])
  assert.equal(projected.length, 2)
  assert.deepEqual(projected[0], { name: 'x', official: true, availability: 'profile', installed: true, enabled: true, removable: true, readOnlyReason: null, error: { code: 'E1', message: '坏了' } })
  assert.equal(projected[1].error.message, '字符串错')
  assert.equal(projected[1].availability, 'missing')
})

test('readRuntime refuses a context without pluginManager', async () => {
  await assert.rejects(() => readRuntime(null), error => error.status === 503 && /pluginManager/.test(error.message))
  await assert.rejects(() => readRuntime({}), error => error.status === 503)
})

test('runtimeCatalog marks real installed/enabled/manageable state from the host projection', async () => {
  const catalog = await runtimeCatalog(makeManager())
  assert.equal(catalog.runtime.source, 'pluginManager')
  const byId = Object.fromEntries(catalog.items.map(item => [item.id, item]))
  assert.equal(byId['dsh-a'].enabled, true)
  assert.equal(byId['dsh-b'].enabled, false)
  assert.equal(byId['dsh-b'].installed, true)
  assert.equal(byId['dsh-b'].manageable, true)
  assert.equal(byId['dsh-ro'].manageable, false)
  assert.equal(byId['dsh-missing'].installed, false)
  assert.equal(catalog.items.some(item => item.id.startsWith('@deepseek-ai/')), false)
  assert.equal(catalog.items.some(item => item.id === 'dsh-loadout-rack'), false)
})

test('setRuntimeEnabled validates the request and refuses unknown, read-only and not-installed targets', async () => {
  const manager = makeManager()
  const bad = [{}, { id: '', enabled: true }, { id: 'dsh-a', enabled: 'yes' }, { id: 'dsh-a' }, [], null]
  for (const input of bad) assert.equal((await setRuntimeEnabled(manager, input)).status, 400)
  assert.equal((await setRuntimeEnabled(manager, { id: 'no-such-plugin', enabled: true })).status, 404)
  const readOnly = await setRuntimeEnabled(manager, { id: 'dsh-ro', enabled: false })
  assert.equal(readOnly.status, 403)
  assert.match(readOnly.body.error, /内置只读/)
  assert.equal((await setRuntimeEnabled(manager, { id: 'dsh-missing', enabled: true })).status, 403)
  assert.equal((await setRuntimeEnabled({}, { id: 'dsh-a', enabled: false })).status, 503)
  assert.equal(manager.calls.length, 0)
})

test('setRuntimeEnabled is a no-op when the host already has the desired state', async () => {
  const manager = makeManager()
  const result = await setRuntimeEnabled(manager, { id: 'dsh-a', enabled: true })
  assert.equal(result.status, 200)
  assert.equal(result.body.ok, true)
  assert.equal(result.body.changed, false)
  assert.equal(manager.calls.length, 0)
})

test('setRuntimeEnabled toggles through the manager and reports the re-read catalog', async () => {
  const manager = makeManager()
  const enabled = await setRuntimeEnabled(manager, { id: 'dsh-b', enabled: true })
  assert.equal(enabled.status, 200)
  assert.equal(enabled.body.ok, true)
  assert.equal(enabled.body.changed, true)
  assert.equal(enabled.body.restartRequired, false)
  assert.equal(enabled.body.target.enabled, true)
  assert.equal(enabled.body.catalog.items.find(item => item.id === 'dsh-b').enabled, true)
  assert.deepEqual(manager.calls, [['dsh-b', true]])
  const disabled = await setRuntimeEnabled(manager, { id: 'dsh-a', enabled: false })
  assert.equal(disabled.status, 200)
  assert.equal(disabled.body.target.enabled, false)
  assert.equal(manager.state.find(entry => entry.name === 'dsh-a').installed, true, '停用不卸载')
})

test('restart-required is surfaced without being reported as an ordinary applied change', async () => {
  const manager = makeManager({ behavior: 'restart-required' })
  const result = await setRuntimeEnabled(manager, { id: 'dsh-b', enabled: true })
  assert.equal(result.status, 200)
  assert.equal(result.body.ok, true)
  assert.equal(result.body.restartRequired, true)
  assert.equal(result.body.restartReason, '需要重载渲染进程')
  assert.deepEqual(result.body.warnings, ['重启后生效'])
})

test('a host failure returned inside the outcome is never reported as success', async () => {
  const manager = makeManager({ behavior: 'failed' })
  const result = await setRuntimeEnabled(manager, { id: 'dsh-b', enabled: true })
  assert.equal(result.status, 502)
  assert.equal(result.body.ok, false)
  assert.equal(result.body.code, 'E_HOST')
  assert.equal(result.body.application, 'failed')
  assert.equal(result.body.changed, false)
  assert.match(result.body.error, /E_HOST: 写 profile 被拒绝/)
  assert.deepEqual(result.body.warnings, ['W_X: 旧版本缓存'])
  assert.equal(result.body.target.enabled, false)
  assert.equal(result.body.catalog.items.find(item => item.id === 'dsh-b').enabled, false)
})

test('a cancelled host change returns 409 and keeps the real state', async () => {
  const manager = makeManager({ behavior: 'cancelled' })
  const result = await setRuntimeEnabled(manager, { id: 'dsh-b', enabled: true })
  assert.equal(result.status, 409)
  assert.equal(result.body.ok, false)
  assert.equal(result.body.application, 'cancelled')
  assert.match(result.body.error, /E_CANCEL: 用户取消/)
})

test('a thrown host error returns 409 with the original message', async () => {
  const manager = makeManager({ behavior: 'throw' })
  const result = await setRuntimeEnabled(manager, { id: 'dsh-b', enabled: true })
  assert.equal(result.status, 409)
  assert.equal(result.body.ok, false)
  assert.match(result.body.error, /DSH 没有接受这次启停：权限不足/)
  assert.equal(result.body.code, 'E_ACCES')
  assert.equal(result.body.changed, false)
})

test('an applied outcome whose re-read state does not match the request is reported as a failure', async () => {
  const manager = makeManager({ behavior: 'stale' })
  const result = await setRuntimeEnabled(manager, { id: 'dsh-b', enabled: true })
  assert.equal(result.status, 502)
  assert.equal(result.body.ok, false)
  assert.match(result.body.error, /仍是停用状态/)
  assert.equal(result.body.application, 'applied')
})

test('portrait route prefers a local portrait and falls back to the emblem only when the portrait file is absent', async () => {
  const seen = []
  const reader = bytes => async url => { seen.push(url); return bytes }
  const present = await readPortraitBytes('portrait.webp', 'emblem.png', reader('CUSTOM'))
  assert.deepEqual(present, { bytes: 'CUSTOM', contentType: 'image/webp' })
  assert.deepEqual(seen, ['portrait.webp'])
  const missing = Object.assign(new Error('not found'), { code: 'ENOENT' })
  const fallback = await readPortraitBytes('portrait.webp', 'emblem.png', async url => {
    if (url === 'portrait.webp') throw missing
    return 'EMBLEM'
  })
  assert.deepEqual(fallback, { bytes: 'EMBLEM', contentType: 'image/png' })
  const denied = Object.assign(new Error('denied'), { code: 'EACCES' })
  await assert.rejects(() => readPortraitBytes('portrait.webp', 'emblem.png', async () => { throw denied }), /denied/)
})

test.after(() => { fs.rmSync(root, { recursive: true, force: true }) })
