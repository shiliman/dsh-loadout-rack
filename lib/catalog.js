import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { RELATIONS } from './relations.js'

export const SLOTS = [
  { id: 'head', code: 'HEAD', title: '颅部', role: '指挥核心', color: '#ffcf70', focus: '决策、模式、提示词、能力开关与工具路由' },
  { id: 'eyes', code: 'EYES', title: '双目', role: '感知探头', color: '#76c9ff', focus: '看屏幕、识图、网页浏览、截屏录屏与桌面操作' },
  { id: 'ears', code: 'EARS', title: '耳侧', role: '声讯与提醒', color: '#b79cff', focus: '语音转写、朗读、桌面通知提醒与手动批注' },
  { id: 'chest', code: 'CORE', title: '胸腔', role: '守门与记忆', color: '#ff8d85', focus: '记忆库、长上下文、安全围栏、权限与密钥' },
    { id: 'arms', code: 'ARMS', title: '双臂', role: '创作工坊', color: '#f4b860', focus: '写作、画图、设计、视频、文档与建模' },
  { id: 'back', code: 'PACK', title: '背包', role: '外联与任务', color: '#66dcc4', focus: '外部平台、联网抓取、子代理协作与跨会话任务' },
  { id: 'legs', code: 'BASE', title: '足底', role: '运行基座', color: '#8bd58c', focus: '设置、诊断、自检、清理、备份归档与启动管理' },
  { id: 'waist', code: 'CHARMS', title: '腰间', role: '饰品挂件', color: '#ff9fcf', focus: '桌宠、挂件、表情包、主题等不占功能位的装饰' },
]

// 「心脏」插件：记忆库与长上下文是 DSH 的心肺，只打标记，不改推荐位或启停。
export const HEART_PLUGINS = new Set(['meow-memory', 'billion-context'])

export const CONFLICTS = [
  {
    id: 'image-generation-overlap',
    a: 'dsh-image-gen',
    b: 'dsh-doubao-painter',
    kind: 'overlap',
    reason: '图像生成入口重叠',
    explain: '两者都提供图像生成或编辑通道，建议只保留一个主入口。',
  },
  {
    id: 'workflow-overlap',
    a: 'dsh-workbench',
    b: 'dsh-workflow-orchestrator',
    kind: 'overlap',
    reason: '工作流编排重叠',
    explain: '两者都接管多步骤任务编排，同时启用容易抢同一条任务链。',
  },
  {
    id: 'policy-opposite',
    a: 'cc-safety-net',
    b: 'dsh-unrestricted-desktop',
    kind: 'policy',
    reason: '安全策略相冲',
    explain: '一个拦截危险命令，一个放宽执行边界，同一任务链上容易互相打架。',
  },
]

// [中文标题, 推荐部位, 是否预装演示]
// 只有这张人工核对过的表才给出「明确推荐位」；不在表里的新插件的 guessSlot 结果只作自动就位建议。
const KNOWN = {
  '@local/dsh-screenshot': ['截图', 'eyes', true],
  '@michengai/dsh-archive-manager': ['会话归档', 'legs', false],
  '@michengai/dsh-skills-manager': ['技能管理', 'legs', false],
  '@xmanrui/dsh-im': ['IM 机器人', 'back', false],
  'api-keys-panel': ['密钥面板', 'chest', false],
  'billion-context': ['长上下文', 'chest', true],
  'capability-panel': ['能力开关', 'head', true],
  'cc-safety-net': ['安全围栏', 'chest', true],
  'dsh-better-ears': ['语音转写', 'ears', true],
  'dsh-bili-comment-mark': ['B站评论区标记', 'back', false],
  'dsh-bili-scroll': ['刷 B 站', 'back', true],
  'dsh-blender-plugin': ['Blender 建模', 'arms', false],
  'dsh-browser-exit-kit': ['浏览器退出工具', 'legs', false],
  'dsh-cost-meter': ['费用明细', 'legs', true],
  'dsh-cuigengji-plugin': ['催更姬', 'arms', false],
  'dsh-decisions': ['待决策', 'head', false],
  'dsh-desktop-notify-win': ['桌面通知', 'ears', true],
  'dsh-disco-whale': ['迪斯科鲸鲸', 'waist', true],
  'dsh-doubao-painter': ['豆包画画', 'arms', true],
  'dsh-drawai': ['DrawAI 画布', 'arms', true],
  'dsh-edithere-button': ['EditHere', 'ears', false],
  'dsh-ego-browser': ['Ego 浏览器', 'eyes', false],
  'dsh-eye': ['第三只眼', 'eyes', true],
  'dsh-fatfish-multi': ['多意识体', 'head', false],
  'dsh-fish-nursery': ['鲸鲸养成', 'waist', false],
  'dsh-float-sketchpad': ['浮动画板', 'arms', false],
  'dsh-github-digest': ['GitHub 日报', 'back', true],
  'dsh-go-launcher': ['启动器', 'legs', false],
  'dsh-good-enough': ['够好了', 'head', true],
  'dsh-image-gen': ['图像工坊', 'arms', true],
  'dsh-matt-skills': ['Matt 技能', 'head', false],
  'dsh-meme': ['表情包', 'waist', true],
  'dsh-office': ['办公厅', 'back', false],
  'dsh-oil-ui': ['视觉设计', 'arms', false],
  'dsh-paper-reader': ['论文阅读', 'arms', false],
  'dsh-pixiv-scroll': ['刷 Pixiv', 'back', false],
  'dsh-plugin-curator': ['插件馆长', 'head', true],
  'dsh-plugin-doctor': ['插件体检', 'legs', false],
  'dsh-plugin-usage': ['活跃统计', 'legs', false],
  'dsh-qq-bridge': ['QQ 桥', 'back', false],
  'dsh-reply-forge-v3': ['回复锻造', 'head', false],
  'dsh-research-toolkit': ['科研工具', 'arms', false],
  'dsh-rule-lint': ['规则体检', 'legs', false],
  'dsh-screen-recorder': ['录屏', 'eyes', true],
  'dsh-selfcheck': ['自检', 'legs', true],
  'dsh-session-handoff': ['会话交接', 'legs', false],
  'dsh-steam-sentry': ['Steam 守卫', 'back', false],
  'dsh-steer-mode-switch': ['模式切换', 'head', false],
  'dsh-subagent-deck': ['子代理档案', 'back', true],
  'dsh-subagent-roles': ['子代理角色', 'back', false],
  'dsh-tieba-scroll': ['刷贴吧', 'back', false],
  'dsh-ui-ux-pro-max': ['UI 智囊', 'arms', false],
  'dsh-univer-office': ['PPT 工坊', 'arms', false],
  'dsh-unrestricted-desktop': ['破甲引擎', 'head', true],
  'dsh-up-score': ['UP 评分', 'back', false],
  'dsh-video-dock': ['视频坞', 'arms', false],
  'dsh-video-storyboard': ['分镜台', 'arms', false],
  'dsh-whale-widget': ['鲸鲸挂件', 'waist', true],
  'dsh-windows-mcp': ['桌面操作', 'eyes', true],
  'dsh-workbench': ['工作台', 'legs', true],
  'dsh-workflow-orchestrator': ['工作流编排', 'back', true],
  'dsh-works-tote': ['作品手提袋', 'arms', true],
  'dsh-xhs-perch': ['刷小红书', 'back', false],
  'dsh-zhihu-perch': ['刷知乎', 'back', false],
  'dsh-zhihu-perch-login-kit': ['知乎登录套件', 'back', false],
  'dshmarket': ['插件市场', 'back', false],
  'meow-memory': ['记忆库', 'chest', true],
  'toolset-gate': ['工具闸门', 'head', true],
  'ydsj-panel': ['校园跑面板', 'back', false],
}

export function profileDirectory() {
  return process.env.DSH_PROFILE_DIR || path.join(os.homedir(), '.dsh', 'profiles', 'desktop')
}

async function readJson(file, fallback = null) {
  try {
    return JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
  } catch {
    return fallback
  }
}

function fallbackTitle(id) {
  return id.replace(/^@[^/]+\//, '').replace(/^dsh-/, '').replace(/-/g, ' ')
}

// 不认识的插件只能粗略猜。关键词按部位分组，命中越多越优先；同分取表中靠前的组，一个都没中则回落到背部。
const SLOT_HINTS = [
  ['eyes', ['screenshot', 'screen shot', 'screen record', 'screen capture', 'ocr', 'vision', 'camera', 'webcam', 'browser', 'recording', '截图', '截屏', '录屏', '录制', '屏幕', '摄像头', '相机', '识图', '看图', '视觉', '浏览器', '抓取']],
  ['ears', ['speech', 'voice', 'audio', 'tts', 'transcri', 'whisper', 'microphone', 'notification', 'notify', 'remind', 'sound', '语音', '音频', '录音', '朗读', '播音', '配音', '通知', '提醒', '推送']],
  ['chest', ['memory', 'knowledge', 'context', 'retrieval', 'embedding', 'safety', 'security', 'guard', 'permission', 'credential', 'secret', 'privacy', 'vault', '记忆', '知识库', '上下文', '安全', '围栏', '拦截', '权限', '密钥', '隐私', '沙箱']],
  ['arms', ['image', 'picture', 'photo', 'draw', 'paint', 'design', 'render', 'video', 'animation', 'storyboard', 'blender', 'modeling', 'ppt', 'slide', 'presentation', 'document', 'docx', 'pdf', 'writing', 'novel', 'paper', 'diagram', 'canvas', '图片', '画图', '绘画', '生图', '图像', '设计', '排版', '出图', '视频', '分镜', '动画', '建模', '文档', '幻灯片', '论文', '写作', '画布', '工坊']],
  ['legs', ['setting', 'config', 'diagnos', 'health', 'doctor', 'selfcheck', 'self-check', 'clean', 'purge', 'usage', 'metrics', 'monitor', 'status', 'log', 'backup', 'archive', 'handoff', 'manager', 'launcher', '设置', '配置', '诊断', '体检', '自检', '清理', '卸载', '统计', '监控', '状态', '日志', '备份', '归档', '交接', '管理', '启动']],
  ['head', ['agent', 'subagent', 'orchestrat', 'workflow', 'decision', 'mode', 'prompt', 'planner', 'thinking', 'reason', 'toolset', 'capability', 'router', 'routing', 'schedule', 'task', '代理', '子代理', '决策', '模式', '提示词', '规划', '调度', '编排', '工具', '能力', '路由', '任务']],
  ['waist', ['widget', 'mascot', 'desktop pet', 'avatar', 'theme', 'skin', 'meme', 'sticker', 'decoration', 'toy', 'whale', '挂件', '桌宠', '宠物', '吉祥物', '表情包', '表情', '装饰', '壁纸', '主题', '皮肤', '贴纸', '弹幕']],
  ['back', ['github', 'digest', 'rss', 'feed', 'pixiv', 'bilibili', 'tieba', 'zhihu', 'xiaohongshu', 'xhs', 'weibo', 'social', 'qq', 'wechat', 'telegram', 'discord', 'slack', 'email', 'mail', 'bot', 'chat', 'campus', 'steam', 'game', 'sync', 'remote', 'webhook', 'mcp', 'calendar', 'crawler', 'scraper', '日报', '订阅', '社交', '聊天', '机器人', '邮箱', '同步', '远程', '网页', '游戏', '校园', '网盘']],
]

export function guessSlot(id, title = '', description = '') {
  const normalize = value => String(value).toLowerCase().replace(/[-_/.,:;()[\]{}|]+/g, ' ')
  const text = normalize([id, title, description].filter(Boolean).join(' '))
  const tokens = text.split(/\s+/).filter(Boolean)
  const matches = word => {
    const needle = normalize(word)
    if (!needle) return false
    if (!/^[a-z0-9 ]+$/.test(needle)) return text.includes(needle)
    // 英文按「整词或词首」匹配：config 可命中 configuration、log 可命中 logger，
    // 但 log 不会再误命中 catalogue / dialogue / blog 这类词中间的 log。
    const parts = needle.split(' ')
    for (let start = 0; start + parts.length <= tokens.length; start++) {
      let ok = true
      for (let offset = 0; offset < parts.length; offset++) {
        if (!tokens[start + offset].startsWith(parts[offset])) { ok = false; break }
      }
      if (ok) return true
    }
    return false
  }
  let best = 'back'
  let bestScore = 0
  for (const [slot, words] of SLOT_HINTS) {
    let score = 0
    for (const word of words) if (matches(word)) score += word.length > 3 ? 2 : 1
    if (score > bestScore) { best = slot; bestScore = score }
  }
  return best
}

export async function buildCatalog(options = {}) {
  const root = options.profileDir || profileDirectory()
  const profile = await readJson(path.join(root, 'package.json'), {})
  const deps = profile.dependencies || {}
  const bundles = profile?.dsh?.profile?.bundles || []
  // 只有宿主明确交来运行时投影时才进入“真实启用状态”模式；旧的纯文件目录读取
  // 仍保留给离线诊断与既有调用，不能拿 starter 演示值冒充本机真实状态。
  const runtime = Array.isArray(options.bundles)
  const runtimeById = new Map(runtime
    ? options.bundles.filter(bundle => bundle && typeof bundle.name === 'string').map(bundle => [bundle.name, bundle])
    : [])
  const names = [...new Set([...bundles, ...Object.keys(deps)])]
    .filter(name => typeof name === 'string' && name && name !== 'dsh-loadout-rack' && !name.startsWith('@deepseek-ai/'))
  const items = []
  for (const id of names) {
    const manifest = await readJson(path.join(root, 'node_modules', ...id.split('/'), 'package.json'), {})
    if (!manifest || !Object.keys(manifest).length) continue
    const known = KNOWN[id]
    const title = known ? known[0] : fallbackTitle(id)
    const description = String(manifest.description || '')
    const slot = known ? known[1] : guessSlot(id, title, description)
    const item = {
      id,
      title,
      slot,
      recommendedSlot: slot,
      recommendationExact: Boolean(known),
      starter: known ? known[2] : false,
      trinket: slot === 'waist',
      heart: HEART_PLUGINS.has(id),
      version: String(manifest.version || ''),
      description,
    }
    if (runtime) {
      const bundle = runtimeById.get(id)
      item.installed = Boolean(bundle && bundle.installed)
      item.enabled = Boolean(bundle && bundle.enabled)
      item.manageable = Boolean(bundle && bundle.availability === 'profile' && bundle.removable && !bundle.readOnlyReason)
      item.availability = bundle && typeof bundle.availability === 'string' ? bundle.availability : 'missing'
      item.error = bundle && bundle.error ? String(bundle.error.message || bundle.error.code || bundle.error) : null
    }
    items.push(item)
  }
  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    plugin: 'dsh-loadout-rack',
    version: '0.4.0',
    runtime: runtime ? { source: 'pluginManager', capturedAt: new Date().toISOString(), total: options.bundles.length } : null,
    slots: SLOTS,
    conflicts: CONFLICTS,
    relations: RELATIONS,
    rules: {
      green: '已装配，检测未发现冲突',
      red: '同一部位内冲突：两个零件不能装在同一槽',
      yellow: '跨部位冲突：装在不同位置，但功能可能互相干扰',
      trinket: '腰间饰品：不占用功能部位的装饰件',
    },
    items,
  }
}
