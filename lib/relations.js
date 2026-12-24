// 人工维护的“装配关系”说明。它们只用于在装配台里同时高亮相关零件，
// 不参与红黄绿检测，也不代表宿主自动分析出的依赖或兼容性结论。
//
// kind:
//   compat — 同组零件属于同一套经过人工核对的兼容组合。
//   order  — members 按数组顺序使用；仅在确实知道先后关系时才加入。
export const RELATIONS = [
  {
    id: 'compat-dsh-whale-site',
    kind: 'compat',
    title: '刷站站点兼容组',
    note: 'B站、贴吧、小红书、知乎与知乎登录套件分别服务不同站点或登录环节。若手动修过它们的站内脚本，建议成套核对，不必只保留一个。',
    members: ['dsh-bili-scroll', 'dsh-tieba-scroll', 'dsh-xhs-perch', 'dsh-zhihu-perch', 'dsh-zhihu-perch-login-kit'],
  },
  {
    id: 'compat-memory-injection',
    kind: 'compat',
    title: '记忆与注入兼容组',
    note: '记忆库负责写入与检索；长上下文管理上下文窗口；工具闸门决定模型本轮能看见哪些工具。三者常在同一条注入链上被手动适配。',
    members: ['meow-memory', 'billion-context', 'toolset-gate'],
  },
  {
    id: 'compat-subagent-deck',
    kind: 'compat',
    title: '子代理角色兼容组',
    note: '子代理角色负责派单时的工具面，子代理档案负责把运行记录摆回面板。手动修过角色工具或会话日志解析时，两者一起核对。',
    members: ['dsh-subagent-roles', 'dsh-subagent-deck'],
  },
  {
    id: 'compat-image-entry',
    kind: 'compat',
    title: '图像入口相关组',
    note: '图像工坊与豆包画画都提供图像入口；二者的交集已在检测里单独标出。若你手动修过路由或让其中一个专门负责某一入口，可点选任一方同时查看它们。',
    members: ['dsh-image-gen', 'dsh-doubao-painter'],
  },
  {
    id: 'compat-sidebar-home',
    kind: 'compat',
    title: '右栏入口维护组',
    note: '这些插件都往右栏首页放入口；手动修过入口图标、排序或同时点亮的冲突时，建议一起核对。',
    members: ['dsh-works-tote', 'dsh-drawai', 'dsh-paper-reader', 'dsh-screen-recorder', 'dsh-video-dock'],
  },
  {
    id: 'order-workshop',
    kind: 'order',
    title: '创作链先后参考',
    note: '仅作手工整理时的先后参考：先读题或取素材，再做卡片或界面，最后产出文稿或成片。它们不是硬依赖；你可以按自己的实际流程改顺序。',
    members: ['dsh-paper-reader', 'dsh-drawai', 'dsh-univer-office', 'dsh-video-storyboard'],
  },
]
