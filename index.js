import { readFile } from 'node:fs/promises'
import { buildCatalog, CONFLICTS, SLOTS } from './lib/catalog.js'

export const name = 'dsh-loadout-rack'
export const inject = ['webServer', 'tools']

const API_PREFIX = '/dsh-loadout-rack/api'
const MAX_BODY_BYTES = 16 * 1024

function messageOf(error) {
  return error && error.message ? error.message : String(error)
}

function json(res, status, body) {
  const text = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(text)
}

function hostErrorView(error) {
  if (!error) return null
  if (typeof error === 'string') return { code: null, message: error }
  return {
    code: error.code ? String(error.code) : null,
    message: String(error.message || error.diagnostic || error.code || JSON.stringify(error)),
  }
}

function hostErrorText(error) {
  const view = hostErrorView(error)
  if (!view) return '宿主没有给出原因'
  return view.code && view.message !== view.code ? `${view.code}: ${view.message}` : view.message
}

function normalizeWarnings(list) {
  if (!Array.isArray(list)) return []
  return list.map(entry => (typeof entry === 'string' ? entry : hostErrorText(entry) || JSON.stringify(entry))).filter(Boolean)
}

// 立绘优先读自备的 assets/whale-girl.webp；公开仓库不带那张社区投稿图（授权未核实），
// 文件不存在（ENOENT）时退回 DSH 徽标占位，其他读取错误照旧抛出。
export async function readPortraitBytes(portraitUrl, fallbackUrl, reader = readFile) {
  try {
    return { bytes: await reader(portraitUrl), contentType: 'image/webp' }
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error
    return { bytes: await reader(fallbackUrl), contentType: 'image/png' }
  }
}

// 只保留展示/授权判断需要的字段。真实启停始终由宿主 PluginManager 执行。
export function projectRuntime(list) {
  if (!Array.isArray(list)) throw Object.assign(new Error('宿主没有返回插件投影列表'), { status: 503 })
  return list.filter(bundle => bundle && typeof bundle.name === 'string').map(bundle => ({
    name: bundle.name,
    official: Boolean(bundle.official),
    availability: typeof bundle.availability === 'string' ? bundle.availability : 'missing',
    installed: Boolean(bundle.installed),
    enabled: Boolean(bundle.enabled),
    removable: Boolean(bundle.removable),
    readOnlyReason: bundle.readOnlyReason ? String(bundle.readOnlyReason) : null,
    error: bundle.error ? hostErrorView(bundle.error) : null,
  }))
}

export async function readRuntime(manager) {
  if (!manager || typeof manager.listBundles !== 'function') {
    throw Object.assign(new Error('本机 DSH 没有提供 pluginManager 服务，无法读取真实插件状态'), { status: 503 })
  }
  return projectRuntime(await manager.listBundles())
}

export async function runtimeCatalog(manager, options = {}) {
  const bundles = await readRuntime(manager)
  return buildCatalog({ ...options, bundles })
}

function readJsonBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let refused = false
    req.on('data', chunk => {
      if (refused) return
      size += chunk.length
      if (size > limit) {
        refused = true
        reject(Object.assign(new Error('请求体过大'), { status: 413 }))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (refused) return
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        resolve(JSON.parse(raw || '{}'))
      } catch {
        reject(Object.assign(new Error('请求体不是合法 JSON'), { status: 400 }))
      }
    })
    req.on('error', error => { if (!refused) reject(error) })
  })
}

function stateOf(bundle) {
  if (!bundle) return null
  return {
    id: bundle.name,
    installed: Boolean(bundle.installed),
    enabled: Boolean(bundle.enabled),
    manageable: Boolean(bundle.availability === 'profile' && bundle.removable && !bundle.readOnlyReason),
    error: bundle.error || null,
  }
}

// 仅允许切换装备栏目录中列出的外部 profile 插件；每次操作后重读宿主投影核对。
export async function setRuntimeEnabled(manager, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.id !== 'string' || !input.id.trim() || input.id.length > 160 || typeof input.enabled !== 'boolean') {
    return { status: 400, body: { ok: false, error: '请求格式应为 { id: 插件包名, enabled: true|false }' } }
  }
  if (typeof manager?.setBundleEnabled !== 'function') {
    return { status: 503, body: { ok: false, error: '本机 DSH 没有提供 pluginManager 启停能力' } }
  }
  const id = input.id.trim()
  const desired = input.enabled
  let before
  try {
    before = await readRuntime(manager)
  } catch (error) {
    return { status: error.status || 503, body: { ok: false, error: messageOf(error) } }
  }
  const catalogBefore = await buildCatalog({ bundles: before })
  const item = catalogBefore.items.find(entry => entry.id === id)
  const target = before.find(bundle => bundle.name === id)
  if (!item || !target) return { status: 404, body: { ok: false, error: `不在装备栏的外部插件清单里：${id}` } }
  if (item.manageable !== true) {
    const why = target.error ? messageOf(target.error) : (target.readOnlyReason || '只读、内置或当前不可管理')
    return { status: 403, body: { ok: false, error: `${item.title} 不能由装备栏启停：${why}`, target: stateOf(target), catalog: catalogBefore } }
  }
  if (target.installed !== true) {
    return { status: 403, body: { ok: false, error: `${item.title} 当前没有安装到 profile，装备栏不会替你安装新包`, target: stateOf(target), catalog: catalogBefore } }
  }
  if (target.enabled === desired) {
    return { status: 200, body: { ok: true, changed: false, restartRequired: false, restartReason: null, warnings: [], target: stateOf(target), catalog: catalogBefore } }
  }

  let outcome
  try {
    outcome = await manager.setBundleEnabled(id, desired)
  } catch (error) {
    let catalogAfter = null
    let now = null
    try {
      const after = await readRuntime(manager)
      now = after.find(bundle => bundle.name === id) || null
      catalogAfter = await buildCatalog({ bundles: after })
    } catch { /* 宿主错误仍以原始异常为准，下面的响应不声称成功 */ }
    return {
      status: 409,
      body: {
        ok: false,
        error: `DSH 没有接受这次启停：${messageOf(error)}`,
        code: error && error.code ? String(error.code) : null,
        changed: Boolean(now && now.enabled !== target.enabled),
        target: stateOf(now),
        catalog: catalogAfter,
      },
    }
  }

  // 宿主 setBundleEnabled -> change() 把失败收进返回值而不是抛出：application 为 failed / cancelled
  // 时磁盘与运行态都不可信为“已切换”，必须如实失败并透出宿主的错误码与诊断。
  const application = outcome && typeof outcome.application === 'string' ? outcome.application : null
  const hostFailure = application === 'failed' || application === 'cancelled'

  let after
  try {
    after = await readRuntime(manager)
  } catch (error) {
    return {
      status: 502,
      body: {
        ok: false,
        error: hostFailure
          ? `DSH 没有完成这次启停（${hostErrorText(outcome.error)}），重新读取实际状态也失败：${messageOf(error)}`
          : `宿主已响应启停请求，但重新读取实际状态失败：${messageOf(error)}`,
        application,
        restartRequired: Boolean(outcome && outcome.restartReason),
        restartReason: outcome && outcome.restartReason ? String(outcome.restartReason) : null,
        warnings: normalizeWarnings(outcome && outcome.warnings),
      },
    }
  }
  const catalogAfter = await buildCatalog({ bundles: after })
  const now = after.find(bundle => bundle.name === id) || null
  const restartReason = outcome && outcome.restartReason ? String(outcome.restartReason) : null
  const warnings = normalizeWarnings(outcome && outcome.warnings)
  const changed = Boolean(now && now.enabled !== target.enabled)
  if (hostFailure) {
    const code = outcome.error && typeof outcome.error === 'object' && outcome.error.code ? String(outcome.error.code) : null
    return {
      status: application === 'cancelled' ? 409 : 502,
      body: {
        ok: false,
        error: `DSH 没有完成这次${desired ? '启用' : '停用'}：${hostErrorText(outcome.error)}`,
        code,
        application,
        changed,
        restartRequired: restartReason !== null,
        restartReason,
        warnings,
        target: stateOf(now),
        catalog: catalogAfter,
      },
    }
  }
  if (!now || now.enabled !== desired || now.installed !== true) {
    return {
      status: 502,
      body: {
        ok: false,
        error: `启停请求已返回，但重新读取时 ${item.title} 仍是${now && now.enabled ? '启用' : '停用'}状态`,
        application,
        changed,
        restartRequired: Boolean(restartReason),
        restartReason,
        warnings,
        target: stateOf(now),
        catalog: catalogAfter,
      },
    }
  }
  return {
    status: 200,
    body: {
      ok: true,
      changed: true,
      application,
      restartRequired: application === 'restart-required' || Boolean(restartReason),
      restartReason,
      warnings,
      target: stateOf(now),
      catalog: catalogAfter,
    },
  }
}

function managerOf(context) {
  try {
    return context && typeof context.get === 'function' ? context.get('pluginManager') : context?.pluginManager
  } catch {
    return null
  }
}

export function apply(ctx) {
  ctx.inject(['webServer'], webCtx => {
    const server = webCtx.webServer
    if (!server || typeof server.register !== 'function') return
    const emblemUrl = new URL('./assets/dsh-emblem.png', import.meta.url)
    webCtx.effect(() => server.register({
      kind: 'exact',
      path: `${API_PREFIX}/emblem`,
      handler: async (_req, res) => {
        try {
          const bytes = await readFile(emblemUrl)
          res.statusCode = 200
          res.setHeader('content-type', 'image/png')
          res.setHeader('cache-control', 'public, max-age=86400')
          res.end(bytes)
        } catch {
          res.statusCode = 404
          res.end()
        }
      },
    }), 'dsh-loadout-rack.emblem')
    webCtx.effect(() => server.register({
      kind: 'exact',
      path: `${API_PREFIX}/catalog`,
      handler: async (req, res) => {
        try {
          if (req && req.method && req.method !== 'GET') {
            res.setHeader('allow', 'GET')
            json(res, 405, { ok: false, error: '只支持 GET' })
            return
          }
          json(res, 200, await runtimeCatalog(managerOf(webCtx)))
        } catch (error) {
          json(res, error && error.status ? error.status : 500, { ok: false, error: messageOf(error) })
        }
      },
    }), 'dsh-loadout-rack.catalog')
    webCtx.effect(() => server.register({
      kind: 'exact',
      path: `${API_PREFIX}/toggle`,
      handler: async (req, res) => {
        if (!req || req.method !== 'POST') {
          res.setHeader('allow', 'POST')
          json(res, 405, { ok: false, error: '只支持 POST' })
          return
        }
        try {
          const input = await readJsonBody(req)
          const result = await setRuntimeEnabled(managerOf(webCtx), input)
          json(res, result.status, result.body)
        } catch (error) {
          json(res, error && error.status ? error.status : 500, { ok: false, error: messageOf(error) })
        }
      },
    }), 'dsh-loadout-rack.toggle')
    const portraitUrl = new URL('./assets/whale-girl.webp', import.meta.url)
    webCtx.effect(() => server.register({
      kind: 'exact',
      path: `${API_PREFIX}/portrait`,
      handler: async (_req, res) => {
        try {
          const { bytes, contentType } = await readPortraitBytes(portraitUrl, emblemUrl)
          res.statusCode = 200
          res.setHeader('content-type', contentType)
          // 立绘位是给用户自己放图的：不缓存，加入/替换/删除 whale-girl.webp 后刷新即生效。
          res.setHeader('cache-control', 'no-store')
          res.end(bytes)
        } catch {
          res.statusCode = 404
          res.end()
        }
      },
    }), 'dsh-loadout-rack.portrait')
  })

  ctx.inject(['tools'], toolCtx => {
    const tools = toolCtx.tools
    if (!tools || typeof tools.register !== 'function') return
    tools.register({
      name: 'loadout_rack_catalog',
      description: '读取 DSH 装备栏的真实本机插件启用状态、八个部位各自的用途指向、推荐部位与冲突规则。只读，不改配置、不安装、不卸载。',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: String(value && value.text !== undefined ? value.text : JSON.stringify(value)) }],
      },
      async execute() {
        try {
          const catalog = await runtimeCatalog(managerOf(toolCtx))
          const enabled = catalog.items.filter(item => item.enabled).length
          const disabled = catalog.items.filter(item => item.installed && !item.enabled).length
          const starter = catalog.items.filter(item => item.starter).length
          const trinkets = catalog.items.filter(item => item.trinket).length
          const placements = SLOTS.map(slot => `${slot.title}（${slot.role}）：${slot.focus || '未填写用途'}`)
          return {
            ok: true,
            text: `DSH 装备栏目录：${catalog.items.length} 个本机外部插件，${SLOTS.length} 个部位；实际启用 ${enabled} 个，已安装但停用 ${disabled} 个，检测规则 ${CONFLICTS.length} 组。\n各部位用途：\n` + placements.map(line => '· ' + line).join('\n'),
            count: catalog.items.length,
            enabled,
            disabled,
            starter,
            trinkets,
            slots: SLOTS.map(slot => ({ id: slot.id, title: slot.title, role: slot.role, focus: slot.focus || '' })),
          }
        } catch (error) {
          return { ok: false, text: '读取装备栏真实状态失败：' + messageOf(error) }
        }
      },
    })
  })
}
