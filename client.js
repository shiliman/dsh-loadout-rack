/* dsh-loadout-rack · DSH 装备栏
 * 有真实宿主目录时以 DSH 的启用状态为准：拖入启用、拖出停用都经宿主确认；已启用插件换位只改本地摆放。
 * 没有宿主目录的离线演示模式仍按推荐摆法，只有按下「兼容性检测」才给出颜色判定。
 * 检测规则是可解释的静态冲突清单，不改插件文件。
 */
(function () {
  if (typeof window === 'undefined' || !window.__ModuleLoader__) return
  window.__ModuleLoader__.load({
    id: 'dsh-loadout-rack',
    factory(require) {
      const React = require('react')
      const ReactDOM = require('react-dom')
      const h = React.createElement
      const { useState, useEffect, useMemo } = React
      const TAB_KIND = 'dsh-loadout-rack'
      const API = '/dsh-loadout-rack/api/catalog'
      const API_TOGGLE = '/dsh-loadout-rack/api/toggle'
      const STORE_KEY = 'dsh-loadout-rack.layout.v1'
      const EXEMPT_KEY = 'dsh-loadout-rack.exemptions.v1'
      const VIEW_KEY = 'dsh-loadout-rack.view.v1'
      const SLOT_ORDER = ['eyes', 'head', 'ears', 'chest', 'arms', 'legs', 'back', 'waist']
      const SLOT_COLORS = { eyes: '#76c9ff', head: '#ffcf70', ears: '#b79cff', chest: '#ff8d85', arms: '#f4b860', legs: '#8bd58c', back: '#66dcc4', waist: '#ff9fcf' }
      const PORTRAIT_SIZES = [{ id: 1, label: '小', height: 430 }, { id: 2, label: '中', height: 500 }, { id: 3, label: '大', height: 558 }]
      // 落点按 962×2045 的原画像素量出：头、眼、鳍耳、胸、袖、腰、背后蝴蝶结、鞋。
      // 同一侧的卡片按落点高低（ay 从小到大）自上而下排：腰间落点比手臂低，所以双臂卡在上、腰间卡在下，引线不交叉。
      const ORBIT_NODES = {
        head:  { top: 26,  side: 'left',  ax: 472, ay: 165 },
        eyes:  { top: 128, side: 'left',  ax: 417, ay: 319 },
        arms:  { top: 286, side: 'left',  ax: 300, ay: 625 },
        waist: { top: 384, side: 'left',  ax: 448, ay: 730 },
        ears:  { top: 38,  side: 'right', ax: 680, ay: 288 },
        chest: { top: 142, side: 'right', ax: 480, ay: 650 },
        back:  { top: 270, side: 'right', ax: 650, ay: 820 },
        legs:  { top: 374, side: 'right', ax: 430, ay: 1980 },
      }
      const ART_STAGE = { width: 958, height: 560, bottom: 6, nodeHeight: 56, edge: 6 }
      const ART_SOURCE = { width: 962, height: 2045 }
      const ORBIT_BASE_HEIGHT = PORTRAIT_SIZES[PORTRAIT_SIZES.length - 1].height
      // 原画落点随立绘的 430/500/558 档等比缩放，画幅底边中心固定；卡片标题不参与缩放。
      function orbitAnchor(meta, height = ORBIT_BASE_HEIGHT) {
        const cx = ART_STAGE.width / 2
        const floor = ART_STAGE.height - ART_STAGE.bottom
        const k = height / ART_SOURCE.height
        const x = cx + (meta.ax - ART_SOURCE.width / 2) * k
        const y = floor - (ART_SOURCE.height - meta.ay) * k
        return { x: x.toFixed(1), y: y.toFixed(1) }
      }
      // 一条部位引线：先从卡片中线横出一小段，再斜落到立绘上的落点。
      // 单独抽出来，测试才能拿同一套几何去验「引线互不交叉」。
      function orbitLeader(meta, height = ORBIT_BASE_HEIGHT) {
        const sx = meta.side === 'left' ? 198 : 760
        const sy = meta.top + 28
        const stub = meta.side === 'left' ? sx + 16 : sx - 16
        const anchor = orbitAnchor(meta, height)
        const ax = Number(anchor.x)
        const ay = Number(anchor.y)
        return { sx, sy, stub, ax, ay, segments: [[[sx, sy], [stub, sy]], [[stub, sy], [ax, ay]]] }
      }
      // 弹层永远留在 560px 舞台内：下半区向上翻，空间不够就由零件区内部滚动。
      function orbitPopoverPlacement(meta) {
        const up = meta.top + ART_STAGE.nodeHeight + 1 > ART_STAGE.height - ART_STAGE.edge - 280
        const maxHeight = Math.floor(up
          ? meta.top + ART_STAGE.nodeHeight + 1 - ART_STAGE.edge
          : ART_STAGE.height - ART_STAGE.edge - (meta.top - 1))
        return { up, maxHeight }
      }
      // 立绘环绕里每个节点都可能同时被高亮，不能只标当前打开的抽屉。
      function orbitRelatedSlots(catalog, layout, relatedIds) {
        const wanted = new Set(relatedIds || [])
        const slots = new Set()
        for (const item of (catalog && catalog.items) || []) {
          if (wanted.has(item.id) && layout && layout[item.id]) slots.add(layout[item.id])
        }
        return slots
      }
      const ui = {
        open: false, catalog: null, layout: null, selected: null, result: null,
        loading: false, busy: false, error: '', query: '', dragId: null,
        plan: null, planNotice: '', planSlot: 'head', leftView: 'plan', relatedIds: [], relationInfo: null, exemptions: [], orbitSlot: null,
        view: { mode: 'orbit', size: 3 },
      }
      const listeners = new Set()
      function emit() { for (const fn of Array.from(listeners)) fn() }
      function set(patch) { Object.assign(ui, patch); emit() }

      const CSS = `
.lr-side{height:100%;box-sizing:border-box;padding:14px 14px 18px;display:flex;flex-direction:column;gap:9px;color:var(--dsw-alias-label-primary,#edf3fa);font-family:var(--dsw-font-sans,"Segoe UI","Microsoft YaHei UI",system-ui,sans-serif);overflow-y:auto;overflow-x:hidden;scrollbar-width:thin;scrollbar-color:rgba(102,142,172,.42) transparent}
.lr-side *{box-sizing:border-box}
.lr-side button{font:inherit}
.lr-side-head{display:flex;align-items:center;gap:12px;min-height:46px;flex:0 0 auto}
.lr-badge{width:46px;height:46px;flex:0 0 46px;border-radius:14px;display:grid;place-items:center;color:#ffd27a;background:linear-gradient(145deg,rgba(255,207,112,.18),rgba(102,220,196,.08));border:1px solid rgba(255,207,112,.28)}
.lr-side-title{font-size:20px;font-weight:750;letter-spacing:.02em;line-height:1.25}
.lr-side-sub{font-size:12px;color:#98aabb;margin-top:3px;line-height:1.4}
.lr-side-card{border:1px solid rgba(140,173,200,.18);background:rgba(16,27,40,.55);border-radius:16px;padding:12px 13px;flex:0 0 auto}
.lr-side-pick{display:flex;gap:8px;align-items:center;margin-bottom:6px}
.lr-side-pick strong{font-size:14px;color:#ffd27a}
.lr-side-copy{font-size:12.5px;line-height:1.62;color:#a8b9ca}
.lr-side-actions{display:flex;gap:8px;margin-top:10px}
.lr-btn{border:1px solid rgba(151,181,207,.22);border-radius:11px;min-height:36px;padding:0 14px;background:rgba(29,46,64,.72);color:#dce9f6;font-size:13px;font-weight:650;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:7px;transition:transform .12s ease,background .12s ease,border-color .12s ease,box-shadow .12s ease;white-space:nowrap}
.lr-btn:hover:not(:disabled){background:rgba(39,62,85,.92);border-color:rgba(134,203,236,.45)}
.lr-btn:active:not(:disabled){transform:translateY(1px)}
.lr-btn:disabled{opacity:.42;cursor:default}
.lr-btn-gold{background:linear-gradient(135deg,#ffd27a,#f1ad50);border-color:rgba(255,226,165,.58);color:#2b1b08;box-shadow:0 6px 18px rgba(235,156,61,.18)}
.lr-btn-gold:hover:not(:disabled){background:linear-gradient(135deg,#ffe09a,#f6b862);border-color:#ffe8b6}
.lr-btn-detect{background:linear-gradient(135deg,#7ddcff,#54aef0);border-color:rgba(196,235,255,.55);color:#082135;box-shadow:0 6px 18px rgba(65,170,242,.22);font-weight:750}
.lr-btn-detect:hover:not(:disabled){background:linear-gradient(135deg,#9be8ff,#6abcf7);border-color:#d7f4ff}
.lr-side-primary{flex:1}
.lr-side-orbit{position:relative;flex:0 0 auto;min-height:0;overflow:hidden;border:1px solid rgba(140,173,200,.15);border-radius:16px;background:radial-gradient(circle at 50% 45%,rgba(66,155,210,.16),transparent 56%),rgba(12,22,34,.45);padding:8px 12px 9px}
.lr-side-core{display:flex;align-items:center;gap:8px;justify-content:center;padding:2px 0 6px;font-size:11px;font-weight:700;letter-spacing:.12em;color:#6dc6e9}
.lr-side-core img{width:26px;height:26px;border-radius:8px;filter:invert(1) hue-rotate(155deg) brightness(1.55) drop-shadow(0 0 8px rgba(92,202,255,.5))}
.lr-side-row{display:grid;grid-template-columns:12px 76px 1fr auto;align-items:center;gap:8px;padding:4px 8px;border-radius:8px;background:rgba(255,255,255,.025);margin-top:4px;font-size:12px;line-height:1.35}
.lr-side-row.is-red{background:rgba(255,92,92,.10);box-shadow:inset 0 0 0 1px rgba(255,105,105,.35)}
.lr-side-row.is-yellow{background:rgba(255,205,92,.09);box-shadow:inset 0 0 0 1px rgba(255,205,92,.30)}
.lr-side-row.is-exempt{background:rgba(126,196,238,.07);box-shadow:inset 0 0 0 1px rgba(142,205,255,.24)}
.lr-side-row i{width:8px;height:8px;border-radius:50%;display:block}
.lr-side-row b{font-weight:650;color:#d5e4f2}
.lr-side-row span{color:#8fa5ba;font-size:11px}
.lr-side-row em{font-style:normal;font-weight:700;color:#d9e8f5}
.lr-side-row em.red{color:#ff7878}.lr-side-row em.yellow{color:#ffd166}.lr-side-row em.green{color:#70dda4}.lr-side-row em.exempt{color:#9bdcff}
.lr-side-foot{font-size:11px;color:#71879b;line-height:1.55;display:flex;gap:6px;align-items:flex-start;flex:0 0 auto}
.lr-side small.lr-err{color:#ff8a8a;font-size:12px;line-height:1.6;white-space:pre-wrap}

.lr-scrim{position:fixed;inset:0;z-index:2147482900;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(4,9,15,.78);backdrop-filter:blur(8px) saturate(.92);color:#e8f2fb;font-family:var(--dsw-font-sans,"Segoe UI","Microsoft YaHei UI",system-ui,sans-serif);font-size:13px;line-height:1.5;animation:lr-fade .18s ease-out both}
.lr-scrim *{box-sizing:border-box}
.lr-scrim button,.lr-scrim input{font:inherit}
.lr-shell{width:min(1240px,calc(100vw - 36px));height:min(858px,calc(100vh - 36px));display:flex;flex-direction:column;overflow:hidden;border-radius:24px;border:1px solid rgba(163,205,232,.16);background:radial-gradient(900px 360px at 50% 40%,rgba(45,128,183,.16),transparent 66%),radial-gradient(650px 280px at 100% 0%,rgba(255,191,94,.08),transparent 60%),linear-gradient(155deg,#0f1a27,#0b131e 55%,#0a121b);box-shadow:0 36px 100px rgba(0,0,0,.68),inset 0 1px 0 rgba(255,255,255,.06);animation:lr-in .24s cubic-bezier(.2,.8,.2,1) both}
@keyframes lr-fade{from{opacity:0}to{opacity:1}}
@keyframes lr-in{from{opacity:0;transform:translateY(10px) scale(.985)}to{opacity:1;transform:none}}
.lr-head{height:68px;flex:0 0 68px;display:flex;align-items:center;justify-content:space-between;padding:0 20px 0 22px;border-bottom:1px solid rgba(153,191,220,.13);background:rgba(8,15,24,.46)}
.lr-brand{display:flex;align-items:center;gap:12px;min-width:0}
.lr-brand-icon{width:38px;height:38px;border-radius:12px;display:grid;place-items:center;color:#8edcff;background:rgba(73,158,217,.13);border:1px solid rgba(111,197,242,.26)}
.lr-brand-title{font-size:19px;font-weight:760;letter-spacing:.02em;line-height:1.2}
.lr-brand-sub{font-size:11px;color:#8099af;margin-top:3px;letter-spacing:.03em}
.lr-head-actions{display:flex;align-items:center;gap:8px}
.lr-count{font-size:12px;color:#91aec5;padding:0 8px;white-space:nowrap}
.lr-count b{color:#d9edfb;font-weight:700}
.lr-close{padding:0 14px}
.lr-main{flex:1;min-height:0;display:flex;gap:12px;padding:14px 16px 10px}
.lr-rail{width:238px;flex:0 0 238px;min-height:0;display:flex;flex-direction:column;gap:8px}
.lr-tabs{display:flex;gap:6px;flex:0 0 auto}
.lr-tab{flex:1;border:1px solid rgba(130,170,199,.2);border-radius:11px;background:rgba(11,23,36,.72);color:#8fa8bd;font-size:12px!important;font-weight:650;padding:7px 6px;cursor:pointer;transition:all .14s ease}
.lr-tab:hover{border-color:rgba(137,207,240,.45);color:#d9ecfa}
.lr-tab.is-on{color:#ffe2a4;border-color:rgba(255,206,112,.58);background:rgba(96,67,24,.44);box-shadow:0 0 0 1px rgba(255,206,112,.08)}
.lr-rail>.lr-tray{width:auto;flex:1 1 auto;flex-basis:auto}
.lr-plan{flex:1;min-height:0;display:flex;flex-direction:column;border:1px dashed rgba(127,168,199,.28);border-radius:16px;background:rgba(13,24,36,.58);padding:11px 9px 9px;overflow:hidden}
.lr-plan-head{padding:0 3px 6px;flex:0 0 auto}
.lr-plan-head b{display:block;font-size:14px;color:#e3edf7}
.lr-plan-head span{display:block;margin-top:3px;font-size:11px;line-height:1.55;color:#829bb0}
.lr-plan-list{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:7px;padding-right:3px;scrollbar-width:thin;scrollbar-color:rgba(102,142,172,.45) transparent}
.lr-plan-group{flex:0 0 auto;border:1px solid rgba(132,166,192,.18);border-radius:11px;background:rgba(17,31,46,.66);overflow:hidden}
.lr-plan-group.is-open{border-color:rgba(132,166,192,.34);background:rgba(20,36,52,.82)}
.lr-plan-group.is-related{border-color:rgba(106,224,236,.68);box-shadow:0 0 0 1px rgba(106,224,236,.16),0 0 14px rgba(80,208,232,.08)}
.lr-plan-grouphead{appearance:none;width:100%;display:flex;align-items:center;gap:6px;border:0;background:none;color:#d9e9f7;padding:7px 8px;cursor:pointer;text-align:left;font-size:12px!important}
.lr-plan-grouphead:hover{background:rgba(255,255,255,.035)}
.lr-plan-dot{width:7px;height:7px;border-radius:50%;flex:0 0 7px}
.lr-plan-gname{font-weight:720}
.lr-plan-arrow{color:#7895ac;font-size:10px;width:10px;flex:0 0 10px}
.lr-plan-spacer{flex:1}
.lr-plan-badge{font-size:10px;color:#8fa8bd;font-variant-numeric:tabular-nums;white-space:nowrap}
.lr-plan-badge.is-changed{color:#ffd27a}
.lr-plan-caret{font-size:9px;color:#7c98ad;width:10px;text-align:center}
.lr-plan-options{padding:2px 6px 7px 21px;display:flex;flex-direction:column;gap:3px}
.lr-plan-opt{appearance:none;display:flex;align-items:center;gap:6px;width:100%;border:1px solid transparent;border-radius:8px;padding:4px 6px;background:rgba(9,19,30,.42);color:#acc0d1;font-size:11px!important;line-height:1.35;cursor:pointer;text-align:left}
.lr-plan-opt:hover{border-color:rgba(137,207,240,.36);color:#e1effa}
.lr-plan-opt .lr-plan-check{width:15px;height:15px;flex:0 0 15px;border-radius:4px;border:1px solid rgba(133,169,196,.52);display:grid;place-items:center;font-size:10px;font-weight:800;color:transparent;background:rgba(4,11,19,.5)}
.lr-plan-opt.is-on{border-color:rgba(126,196,236,.42);color:#e8f5ff;background:rgba(35,69,95,.55)}
.lr-plan-opt.is-on .lr-plan-check{border-color:#78d5ff;background:linear-gradient(135deg,#8be2ff,#53b9ef);color:#06243a}
.lr-plan-opt.is-will-install{border-color:rgba(255,207,108,.45);background:rgba(88,63,24,.36);color:#ffe9bb}
.lr-plan-opt.is-will-install .lr-plan-check{border-color:#ffd27a}
.lr-plan-opt.is-will-remove{color:#e4b6ba;border-color:rgba(255,120,130,.38);background:rgba(87,32,42,.34)}
.lr-plan-opt.is-will-remove .lr-plan-check{background:rgba(255,112,124,.3);color:#ffd9dc}
.lr-plan-opt.is-will-move{color:#ffe5ac}
.lr-plan-opt.is-will-move .lr-plan-check{background:rgba(255,207,108,.25);color:#ffe5ac}
.lr-plan-opt.is-bold .lr-plan-optname{font-weight:760}
.lr-plan-optnote{margin-left:auto;font-size:9px;opacity:.82;white-space:nowrap}
.lr-plan-add{margin-top:4px;border-top:1px solid rgba(132,166,192,.16);padding-top:4px}
.lr-plan-add>summary{cursor:pointer;font-size:10px;line-height:1.5;color:#7fb8dc;user-select:none}
.lr-plan-add>summary:hover{color:#c2e9ff}
.lr-plan-add-list{margin-top:4px;max-height:128px;overflow:auto;display:flex;flex-direction:column;gap:3px;padding-right:2px;scrollbar-width:thin}
.lr-plan-candidate{appearance:none;display:flex;align-items:center;gap:6px;width:100%;border:1px dashed rgba(132,166,192,.28);border-radius:8px;padding:4px 6px;background:rgba(9,19,30,.32);color:#a9c4d8;font-size:11px!important;line-height:1.35;cursor:pointer;text-align:left}
.lr-plan-candidate:hover{border-color:rgba(255,207,108,.5);color:#ffe9bb;background:rgba(88,63,24,.26)}
.lr-plan-candidate.is-fit-here{border:1px solid rgba(255,207,108,.78);color:#ffe9bb;background:linear-gradient(90deg,rgba(104,76,28,.55),rgba(52,44,28,.32));box-shadow:0 0 0 1px rgba(255,207,108,.12),0 0 12px rgba(255,184,76,.12)}
.lr-plan-candidate.is-fit-here:hover{border-color:rgba(255,224,150,.96);color:#fff3d4;background:rgba(110,80,32,.58)}
.lr-plan-candidate.is-fit-here small{opacity:.95;color:#ffd98f;font-weight:650}
.lr-plan-candidate small{margin-left:auto;font-size:9px;opacity:.68;white-space:nowrap}
.lr-plan-current{margin-top:5px;padding:4px 6px;border-radius:7px;background:rgba(7,15,24,.42);font-size:10px;color:#7895aa;line-height:1.5}
.lr-plan-actions{display:grid;grid-template-columns:1fr auto;gap:6px;margin-top:8px;flex:0 0 auto}
.lr-plan-actions .lr-btn{padding:0 9px;min-height:34px;font-size:12px}
.lr-plan-actions .lr-btn-primary{grid-column:1/-1;min-height:38px}
.lr-plan-actions .lr-btn[disabled]{opacity:.42}
.lr-plan-msg{flex:0 0 auto;border:1px solid rgba(255,207,112,.34);border-radius:10px;background:rgba(96,67,24,.4);color:#ffe2a6;padding:6px 8px;font-size:11px;line-height:1.55;display:flex;gap:6px;align-items:flex-start}
.lr-plan-msg button{margin-left:auto;border:0;background:none;color:#ffd27a;cursor:pointer;padding:0 2px;font-size:12px}
.lr-putback{margin:8px 0 0;flex:0 0 auto}
.lr-tray{width:212px;flex:0 0 212px;min-height:0;display:flex;flex-direction:column;border:1px dashed rgba(127,168,199,.28);border-radius:16px;background:rgba(13,24,36,.58);padding:12px 10px 10px;transition:border-color .16s ease,background .16s ease}
.lr-tray.is-target{border-color:rgba(255,207,112,.62);background:rgba(119,86,32,.18)}
.lr-tray-head{display:flex;align-items:baseline;justify-content:space-between;padding:0 3px}
.lr-tray-head b{font-size:14px;color:#e3edf7}
.lr-tray-head span{font-size:11px;color:#8199ad}
.lr-tray-hint{font-size:11px;color:#70879b;line-height:1.55;padding:4px 3px 8px}
.lr-search{width:100%;height:32px;border-radius:9px;border:1px solid rgba(130,170,199,.21);background:rgba(7,15,24,.72);color:#dbe9f5;padding:0 10px;outline:none;font-size:12px!important;margin-bottom:8px}
.lr-search:focus{border-color:rgba(111,204,242,.62);box-shadow:0 0 0 2px rgba(93,190,237,.12)}
.lr-search::placeholder{color:#627a8f}
.lr-tray-list{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:6px;padding-right:4px;scrollbar-width:thin;scrollbar-color:rgba(102,142,172,.45) transparent}
.lr-tray-empty{padding:22px 8px;text-align:center;color:#748da2;font-size:12px;line-height:1.7}
/* 放错部位：橙色虚线，和检测红黄绿分开；不依赖是否点过兼容性检测 */
.lr-bay-count.has-wrong{color:#ffbf8a;font-weight:700}
.lr-bay.has-misplaced{border-color:rgba(255,159,110,.5);outline:1px dashed rgba(255,159,110,.72);outline-offset:-1px;box-shadow:inset 0 0 0 1px rgba(255,159,110,.1)}
.lr-bay-focus{position:relative;margin:-3px 0 5px;font-size:10px;line-height:1.45;color:#8fb0c8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lr-chip.is-misplaced{border-style:dashed;border-color:rgba(255,159,110,.8);box-shadow:inset 0 0 0 1px rgba(255,159,110,.12)}
.lr-chip.is-misplaced .lr-chip-mark{background:rgba(112,58,24,.9);color:#ffc08f}
.lr-chip.is-misplaced.is-red,.lr-chip.is-misplaced.is-yellow{border-style:dashed}
.lr-chip-wrong{flex:0 0 auto;padding:1px 5px;border-radius:5px;font-size:9px;font-weight:760;line-height:1.45;color:#ffd0a8;background:rgba(120,55,20,.62);border:1px solid rgba(255,159,110,.42);white-space:nowrap}
.lr-misplaced{flex:0 0 auto;display:flex;flex-direction:column;gap:6px;padding:8px 11px;border-radius:12px;border:1px dashed rgba(255,159,110,.6);background:rgba(58,32,20,.55);color:#ffd9bf;font-size:11px;line-height:1.5}
.lr-misplaced-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.lr-misplaced-head b{color:#ffbf8a;font-size:12px;font-weight:760}
.lr-misplaced-head span{color:#c99a7c;font-size:10px}
.lr-misplaced-list{display:flex;flex-wrap:wrap;gap:5px}
.lr-misplaced-item{display:inline-flex;align-items:center;gap:6px;max-width:100%;min-height:26px;padding:2px 5px 2px 8px;border-radius:8px;border:1px solid rgba(255,159,110,.28);background:rgba(35,22,18,.6)}
.lr-misplaced-item b{font-weight:700;color:#ffe8d5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:170px}
.lr-misplaced-item>span{color:#d3a586;white-space:nowrap}
.lr-misplaced-item button{flex:0 0 auto;border:1px solid rgba(255,177,124,.5);background:rgba(100,52,24,.62);color:#ffe0c4;border-radius:6px;padding:1px 7px;font-size:10px!important;cursor:pointer;white-space:nowrap}
.lr-misplaced-item button:hover{border-color:#ffc08f;color:#fff}
.lr-misplaced-item button:disabled{opacity:.5;cursor:default}
.lr-legend i.wrong{background:#ff9f6e}
.lr-node.is-misplaced .lr-node-btn{border-color:rgba(255,159,110,.64);box-shadow:0 0 0 1px rgba(255,159,110,.14),0 8px 22px rgba(0,0,0,.3)}
.lr-node-role.has-wrong{letter-spacing:0;color:#ffb08a;font-weight:700;overflow:hidden;text-overflow:ellipsis}
.lr-node-pop-focus{display:flex;gap:6px;justify-content:space-between;align-items:flex-start;font-size:10px;line-height:1.5;color:#9fc0d6;flex:0 0 auto}
.lr-node-pop-focus.has-wrong{color:#ffc39c;flex-direction:column;gap:2px}
.lr-node-pop-focus b{flex:0 0 auto;color:#ffb27f;font-weight:760;white-space:nowrap}
.lr-side-row em.wrong{color:#ffb08a}
.lr-side-wrong{flex:0 0 auto;margin-top:2px;padding:5px 8px;border-radius:8px;border:1px dashed rgba(255,159,110,.45);background:rgba(58,32,20,.45);color:#ffc9a3;font-size:10px;line-height:1.55}
.lr-chip{appearance:none;border:1px solid rgba(132,166,192,.22);border-radius:9px;background:rgba(26,42,59,.82);color:#d7e6f3;min-height:29px;padding:4px 8px 4px 7px;font-size:12px!important;line-height:1.25;display:inline-flex;align-items:center;gap:6px;cursor:grab;text-align:left;transition:transform .12s ease,border-color .12s ease,background .12s ease,box-shadow .12s ease;user-select:none;max-width:100%}
.lr-chip:hover{border-color:rgba(137,207,240,.55);background:rgba(32,55,77,.95)}
.lr-chip:active{cursor:grabbing}
.lr-chip-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lr-chip-mark{flex:0 0 14px;width:14px;height:14px;border-radius:50%;display:inline-grid;place-items:center;font-style:normal;font-size:9px;font-weight:800;line-height:1;background:rgba(127,157,183,.23);color:#8fa8be}
.lr-chip-tray{width:100%;justify-content:flex-start}
.lr-chip-rec{margin-left:auto;flex:0 0 auto;padding-left:4px;font-size:9px;line-height:1.2;color:#86a4bb;white-space:nowrap;letter-spacing:.02em}
.lr-chip.is-picked .lr-chip-rec{color:#f0d18b}
.lr-chip.is-picked{border-color:#ffd27a;background:rgba(101,71,24,.65);box-shadow:0 0 0 2px rgba(255,207,108,.18),0 0 18px rgba(255,190,82,.12);color:#fff2d2}
.lr-chip.is-green{border-color:rgba(93,213,155,.46);background:rgba(20,66,54,.62);color:#d9f8e9}
.lr-chip.is-green .lr-chip-mark{background:#49c98b;color:#08261a}
.lr-chip.is-red{border-color:rgba(255,108,116,.8);background:rgba(111,30,43,.72);color:#ffe1e3;box-shadow:0 0 0 1px rgba(255,108,116,.14),0 0 14px rgba(255,80,96,.14)}
.lr-chip.is-red .lr-chip-mark{background:#ff6b78;color:#3d080c}
.lr-chip.is-yellow{border-color:rgba(255,206,95,.8);background:rgba(105,73,19,.75);color:#fff0c8;box-shadow:0 0 0 1px rgba(255,206,95,.14)}
.lr-chip.is-yellow .lr-chip-mark{background:#ffd05e;color:#3d2900}
.lr-chip.is-exempt{border-style:dashed;border-color:rgba(142,205,255,.62);background:rgba(24,55,82,.62);color:#d8efff}
.lr-chip.is-exempt .lr-chip-mark{background:#263f58;color:#9bdcff;box-shadow:inset 0 0 0 1px rgba(142,205,255,.55)}
.lr-chip.is-related{border-color:#6fe0ec;box-shadow:0 0 0 2px rgba(103,224,238,.3),0 0 18px rgba(76,202,229,.28);background:rgba(17,69,83,.68);color:#e4fbff}
.lr-chip.is-related .lr-chip-mark{box-shadow:0 0 0 2px #6fe0ec;color:#6fe0ec;background:rgba(8,38,48,.24)}
.lr-chip.is-related.is-green{border-color:#6fe0ec;background:linear-gradient(135deg,rgba(18,86,81,.86),rgba(18,54,76,.86));color:#e8fffb}
.lr-chip.is-related.is-green .lr-chip-mark{background:#62d9a6;color:#062b1e;box-shadow:0 0 0 2px #7df4d5}
.lr-chip.is-related.is-red{border-color:#7ef1ff;background:linear-gradient(135deg,rgba(112,39,62,.9),rgba(24,73,94,.88));color:#effdff;box-shadow:0 0 0 2px rgba(125,232,255,.34),0 0 20px rgba(80,207,238,.38)}
.lr-chip.is-related.is-red .lr-chip-mark{background:#ff7b88;color:#3d080c;box-shadow:0 0 0 2px #8cefff}
.lr-chip.is-related.is-yellow{border-color:#7ef1ff;background:linear-gradient(135deg,rgba(105,76,28,.9),rgba(22,71,86,.88));color:#f4feff;box-shadow:0 0 0 2px rgba(125,232,255,.34),0 0 20px rgba(80,207,238,.34)}
.lr-chip.is-related.is-yellow .lr-chip-mark{background:#ffd05e;color:#3d2900;box-shadow:0 0 0 2px #8cefff}
.lr-relinfo{flex:0 0 auto;border:1px solid rgba(111,224,236,.35);border-radius:12px;background:rgba(12,39,50,.62);padding:8px 11px;display:flex;flex-direction:column;gap:5px;color:#cdeef3;font-size:11px;line-height:1.55}
.lr-relinfo-head{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
.lr-relinfo-head b{color:#8eeefa;font-weight:750}
.lr-relinfo-head span{color:#94b4c0}
.lr-relinfo-group{display:flex;gap:6px;align-items:flex-start;flex-wrap:wrap}
.lr-relinfo-group em{font-style:normal;color:#8de4ee;flex:0 0 auto}
.lr-relinfo-group strong{color:#fff0bd;font-weight:700}
.lr-relinfo-group small{color:#8faeba;font-size:10px}
.lr-relinfo-note{color:#88a9b5;font-size:10px;line-height:1.55}
.lr-relinfo button{margin-left:auto;border:1px solid rgba(130,180,202,.26);background:rgba(10,24,36,.45);color:#a9c4d3;border-radius:8px;padding:1px 8px;font-size:10px!important;cursor:pointer}
.lr-relinfo button:hover{border-color:#8eeefa;color:#e8fbff}
.lr-relinfo-group.is-waived strong{color:#a8d7ee}
      .lr-stage{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;gap:8px;overflow-y:auto;overflow-x:hidden;padding-right:3px;scrollbar-width:thin;scrollbar-color:rgba(102,142,172,.45) transparent}
      .lr-grid{flex:1 0 auto;min-height:544px;display:grid;grid-template-columns:minmax(250px,1fr) minmax(205px,.86fr) minmax(250px,1fr);grid-template-rows:minmax(164px,1fr) minmax(196px,1.13fr) minmax(164px,1fr);grid-template-areas:"eyes head ears" "chest core arms" "legs back waist";gap:10px}
.lr-bay{position:relative;min-width:0;min-height:0;border-radius:16px;border:1px solid rgba(137,177,207,.2);background:linear-gradient(160deg,rgba(23,41,60,.83),rgba(14,27,41,.84));padding:10px 10px 8px;display:flex;flex-direction:column;overflow:hidden;transition:border-color .16s ease,box-shadow .16s ease,background .16s ease}
.lr-bay::before{content:"";position:absolute;left:0;top:14px;bottom:14px;width:3px;border-radius:0 3px 3px 0;background:var(--bay,#6f9abb);opacity:.75}
.lr-bay-bg{position:absolute;inset:0;pointer-events:none;opacity:.075;background:radial-gradient(circle at 15% 0%,var(--bay,#6f9abb),transparent 58%)}
.lr-bay-head{position:relative;display:flex;align-items:center;gap:7px;min-height:26px;margin-bottom:6px}
.lr-bay-code{font-family:Consolas,"Segoe UI Mono",monospace;font-size:9px;font-weight:800;letter-spacing:.1em;color:#091520;background:var(--bay,#6f9abb);border-radius:5px;padding:2px 6px;line-height:1.5;white-space:nowrap}
.lr-bay-name{font-size:14px;font-weight:720;color:#e8f3fc;white-space:nowrap}
.lr-bay-role{font-size:10px;color:#7f9bb1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lr-bay-count{margin-left:auto;font-size:10px;color:#8ba8bf;font-variant-numeric:tabular-nums;white-space:nowrap}
.lr-bay-chips{position:relative;display:flex;flex-wrap:wrap;align-content:flex-start;gap:5px;overflow:auto;min-height:0;padding-right:2px;scrollbar-width:thin;scrollbar-color:rgba(102,142,172,.38) transparent}
.lr-bay-empty{position:relative;color:#607b91;font-size:11px;padding:8px 3px;line-height:1.6}
.lr-bay-head,.lr-bay-chips{grid-area:auto}
.lr-bay[data-slot="eyes"]{grid-area:eyes;--bay:#76c9ff}.lr-bay[data-slot="head"]{grid-area:head;--bay:#ffcf70}.lr-bay[data-slot="ears"]{grid-area:ears;--bay:#b79cff}
.lr-bay[data-slot="chest"]{grid-area:chest;--bay:#ff8d85}.lr-bay[data-slot="arms"]{grid-area:arms;--bay:#f4b860}.lr-bay[data-slot="legs"]{grid-area:legs;--bay:#8bd58c}
.lr-bay[data-slot="back"]{grid-area:back;--bay:#66dcc4}.lr-bay[data-slot="waist"]{grid-area:waist;--bay:#ff9fcf}
.lr-bay[data-slot="waist"]{background:linear-gradient(160deg,rgba(48,29,47,.66),rgba(23,25,40,.84))}
.lr-bay.lr-can-open{cursor:pointer;border-color:rgba(255,210,122,.46);box-shadow:inset 0 0 0 1px rgba(255,210,122,.13),0 0 20px rgba(255,188,88,.07)}
.lr-bay.lr-can-open:hover{border-color:#ffd27a;background:linear-gradient(160deg,rgba(56,52,49,.9),rgba(25,36,47,.9));box-shadow:inset 0 0 0 1px rgba(255,210,122,.32),0 0 24px rgba(255,188,88,.13)}
.lr-bay.is-red{border-color:rgba(255,100,111,.9);box-shadow:inset 0 0 0 1px rgba(255,100,111,.24),0 0 26px rgba(255,72,90,.19);background:linear-gradient(160deg,rgba(75,26,38,.86),rgba(29,23,35,.9));animation:lr-shake .34s ease-out both}
.lr-bay.is-yellow{border-color:rgba(255,205,92,.9);box-shadow:inset 0 0 0 1px rgba(255,205,92,.24),0 0 24px rgba(255,190,72,.14);background:linear-gradient(160deg,rgba(66,52,25,.83),rgba(27,31,37,.9));animation:lr-pulse .45s ease-out both}
.lr-bay.is-green{border-color:rgba(91,205,148,.42)}
.lr-bay.is-exempt{border-color:rgba(132,196,236,.42);box-shadow:inset 0 0 0 1px rgba(132,196,236,.12)}
@keyframes lr-shake{0%{transform:none}25%{transform:translateX(-3px)}55%{transform:translateX(3px)}80%{transform:translateX(-1px)}100%{transform:none}}
@keyframes lr-pulse{0%{filter:brightness(1)}45%{filter:brightness(1.26)}100%{filter:brightness(1)}}
.lr-core{grid-area:core;position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;min-width:0;min-height:0;border-radius:22px;border:1px solid rgba(116,196,238,.24);background:radial-gradient(circle at 50% 45%,rgba(70,160,218,.23),rgba(12,26,41,.86) 69%);overflow:hidden;box-shadow:inset 0 0 32px rgba(69,162,221,.08)}
.lr-orbit{position:absolute;border-radius:50%;border:1px solid rgba(102,195,240,.16);pointer-events:none}
.lr-orbit.one{width:156px;height:156px}.lr-orbit.two{width:208px;height:208px;border-style:dashed;opacity:.6}
.lr-core-mark{position:relative;width:112px;height:112px;border-radius:26px;overflow:hidden;box-shadow:0 0 0 1px rgba(153,223,255,.34),0 0 34px rgba(75,176,238,.25),0 14px 30px rgba(0,0,0,.34);flex:0 0 112px}
.lr-core-mark img{display:block;width:100%;height:100%;object-fit:cover;filter:invert(1) hue-rotate(162deg) brightness(1.28) contrast(.94) drop-shadow(0 0 9px rgba(86,202,255,.45))}
.lr-core-name{position:relative;margin-top:10px;font-family:Consolas,"Segoe UI Mono",monospace;font-size:10px;letter-spacing:.18em;color:#7ad6fa;font-weight:700}
.lr-core-state{position:relative;margin-top:4px;font-size:11px;color:#9ab3c9;display:flex;align-items:center;gap:5px}
.lr-core-state i{width:6px;height:6px;border-radius:50%;background:#6f879e;display:inline-block}
.lr-core-state.red i{background:#ff6b78;box-shadow:0 0 8px #ff6b78}.lr-core-state.yellow i{background:#ffd05e;box-shadow:0 0 8px #ffd05e}.lr-core-state.green i{background:#5ddba0;box-shadow:0 0 8px #5ddba0}
.lr-core-state.exempt i{background:#8edcff;box-shadow:0 0 8px #8edcff}
.lr-core.lr-can-open{cursor:pointer;border-color:rgba(255,210,122,.58);box-shadow:inset 0 0 32px rgba(255,188,88,.10),0 0 26px rgba(255,188,88,.10)}
.lr-core.lr-can-open:hover{border-color:#ffd27a;box-shadow:inset 0 0 36px rgba(255,188,88,.15),0 0 30px rgba(255,188,88,.16)}
.lr-core-hint{position:relative;margin-top:6px;padding:0 10px;font-size:10px;line-height:1.4;color:#6f93ad;text-align:center}
.lr-core.lr-can-open .lr-core-hint{color:#ffd27a}
      .lr-foot{position:relative;flex:0 0 auto;min-height:42px;margin-top:8px;padding:8px 12px;border-radius:13px;border:1px solid rgba(131,168,196,.17);background:rgba(11,22,35,.72);display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.lr-foot-hint{font-size:12px;color:#9cb2c7;flex:1;min-width:240px}
.lr-foot-hint b{color:#ffd27a;font-weight:700}
.lr-legend{display:flex;align-items:center;gap:11px;white-space:nowrap}
.lr-legend span{display:inline-flex;align-items:center;gap:4px;font-size:11px;color:#91aac0}
.lr-legend i{width:8px;height:8px;border-radius:50%;display:inline-block;background:#698197}
.lr-legend i.green{background:#54d69b}.lr-legend i.red{background:#ff6875}.lr-legend i.yellow{background:#ffd05e}
.lr-legend i.exempt{background:#8edcff}
      .lr-report{position:relative;flex:0 0 auto;margin-top:8px;border-radius:14px;border:1px solid rgba(131,168,196,.19);background:rgba(11,22,35,.82);padding:9px 12px;min-height:56px;display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.lr-report.is-idle{border-style:dashed;color:#8ba3b9}
.lr-report.is-red{border-color:rgba(255,102,114,.46);background:linear-gradient(120deg,rgba(66,24,35,.72),rgba(12,22,34,.84))}
.lr-report.is-clean{border-color:rgba(92,214,159,.42);background:linear-gradient(120deg,rgba(18,57,48,.68),rgba(12,22,34,.84))}
.lr-report.is-yellow{border-color:rgba(255,205,92,.46);background:linear-gradient(120deg,rgba(58,46,22,.70),rgba(12,22,34,.84))}
.lr-report.is-exempt{border-color:rgba(142,205,255,.42);background:linear-gradient(120deg,rgba(20,45,66,.72),rgba(12,22,34,.84))}
.lr-finding .lr-exempt-btn{margin-left:6px;border:1px solid rgba(170,215,245,.32);background:rgba(9,22,34,.5);color:#b7d9ef;border-radius:7px;padding:1px 7px;font-size:10px!important;cursor:pointer}
.lr-finding .lr-exempt-btn:hover{border-color:#9bdcff;color:#effaff}
.lr-finding.exempt{border-style:dashed;border-color:rgba(142,205,255,.46);background:rgba(22,48,68,.55);color:#b8d9eb}
.lr-finding.exempt b{color:#a8d7ee}
.lr-num.exempt{color:#9edcff;border-color:rgba(142,205,255,.34)}
.lr-report-title{font-size:13px;font-weight:730;color:#e8f4fd;white-space:nowrap}
.lr-report-note{font-size:11px;color:#8da8be;line-height:1.55}
.lr-report-nums{display:flex;align-items:center;gap:7px;margin-left:auto;white-space:nowrap}
.lr-num{font-size:11px;padding:3px 8px;border-radius:20px;border:1px solid rgba(131,168,196,.22);color:#a9bfd3;background:rgba(10,20,31,.45)}
.lr-num b{font-weight:800;margin-left:3px}.lr-num.green b{color:#69e0a9}.lr-num.red{color:#ffb7bd;border-color:rgba(255,102,114,.4)}.lr-num.red b{color:#ff7783}.lr-num.yellow{color:#ffe5aa;border-color:rgba(255,205,92,.4)}.lr-num.yellow b{color:#ffd05e}
.lr-findings{display:flex;gap:7px;flex-wrap:wrap}
.lr-finding{display:inline-flex;align-items:center;gap:6px;border-radius:9px;padding:4px 8px;font-size:11px;line-height:1.45;border:1px solid;max-width:100%}
.lr-finding.red{border-color:rgba(255,110,121,.48);background:rgba(104,29,41,.55);color:#ffd6d9}.lr-finding.yellow{border-color:rgba(255,207,98,.48);background:rgba(88,65,25,.56);color:#ffeac0}
.lr-finding i{font-style:normal;font-weight:800;font-size:9px;padding:1px 5px;border-radius:5px;white-space:nowrap}
.lr-finding.red i{background:#ff6b78;color:#3a070d}.lr-finding.yellow i{background:#ffd05e;color:#3c2a00}
.lr-finding b{font-weight:720;white-space:nowrap}.lr-finding span{white-space:nowrap;color:inherit;opacity:.83}
.lr-loading{padding:36px;text-align:center;color:#8da7bc;font-size:13px}
.lr-viewbar,.lr-sizebar{display:inline-flex;align-items:center;gap:3px;padding:3px;border-radius:11px;border:1px solid rgba(131,168,196,.18);background:rgba(9,20,32,.62)}
.lr-view-label{font-size:10px;letter-spacing:.08em;color:#7e9cb4;padding:0 4px;white-space:nowrap}
.lr-view-btn,.lr-size-btn{appearance:none;border:1px solid transparent;background:transparent;color:#91abc1;font-size:11px!important;font-weight:650;padding:4px 8px;border-radius:8px;cursor:pointer;white-space:nowrap;transition:color .15s ease,background .15s ease,border-color .15s ease}
.lr-size-btn{padding:4px 7px;min-width:28px}
.lr-view-btn:hover,.lr-size-btn:hover{color:#e5f4ff;background:rgba(47,86,112,.35)}
.lr-view-btn.is-on{color:#ffe2a0;background:rgba(101,71,24,.52);border-color:rgba(255,207,108,.45);box-shadow:inset 0 0 10px rgba(255,196,92,.08)}
.lr-size-btn.is-on{color:#c9f0ff;background:rgba(35,86,118,.55);border-color:rgba(117,203,246,.45)}
.lr-art{position:relative;flex:0 0 auto;height:560px;min-height:560px;border-radius:22px;overflow:hidden;border:1px solid rgba(108,183,226,.24);background:radial-gradient(360px 390px at 50% 44%,rgba(65,158,218,.23),transparent 70%),radial-gradient(430px 210px at 50% 100%,rgba(90,214,200,.10),transparent 72%),linear-gradient(155deg,rgba(14,31,49,.94),rgba(6,15,27,.97));box-shadow:inset 0 0 70px rgba(53,140,199,.10),0 14px 36px rgba(0,0,0,.24);isolation:isolate}
.lr-art::before{content:"";position:absolute;left:50%;top:46%;width:452px;height:452px;transform:translate(-50%,-50%);border-radius:50%;border:1px solid rgba(111,205,246,.15);box-shadow:0 0 0 30px rgba(105,201,244,.032),0 0 0 31px rgba(105,201,244,.075),inset 0 0 80px rgba(66,166,226,.075);pointer-events:none;z-index:0}
.lr-art::after{content:"";position:absolute;left:50%;bottom:18px;width:300px;height:54px;transform:translateX(-50%);border-radius:50%;background:radial-gradient(ellipse,rgba(80,206,255,.28),rgba(80,206,255,.07) 46%,transparent 72%);filter:blur(4px);pointer-events:none;z-index:1}
.lr-art-watermark{position:absolute;left:50%;top:49%;transform:translate(-50%,-50%);font:800 92px/1 "Segoe UI",system-ui,sans-serif;letter-spacing:.13em;color:rgba(119,204,244,.05);white-space:nowrap;z-index:0;pointer-events:none;user-select:none}
.lr-art-lines{position:absolute;inset:0;width:100%;height:100%;z-index:3;pointer-events:none;overflow:visible}
.lr-art-lines path{fill:none;stroke-width:1.25;opacity:.5;transition:opacity .18s ease,stroke-width .18s ease}
.lr-art-lines g.is-hot path{opacity:1;stroke-width:1.9;filter:drop-shadow(0 0 4px currentColor)}
.lr-art-lines circle{opacity:.7}
.lr-art-lines g.is-hot circle{opacity:1;filter:drop-shadow(0 0 5px currentColor)}
.lr-holo{position:absolute;left:50%;bottom:6px;transform:translateX(-50%);z-index:2;height:var(--lr-holo-h,558px);display:flex;align-items:flex-end;justify-content:center;cursor:default;user-select:none;outline:none;transition:filter .18s ease}
.lr-holo img{height:100%;width:auto;display:block;object-fit:contain;pointer-events:none;-webkit-user-drag:none;filter:drop-shadow(0 0 14px rgba(73,175,238,.30)) drop-shadow(0 16px 22px rgba(0,0,0,.52));transition:filter .18s ease}
.lr-holo.is-ready{cursor:pointer;filter:drop-shadow(0 0 22px rgba(255,205,108,.20))}
.lr-holo.is-ready img{filter:drop-shadow(0 0 18px rgba(255,207,108,.44)) drop-shadow(0 16px 24px rgba(0,0,0,.52))}
.lr-holo.is-near img{filter:drop-shadow(0 0 24px rgba(255,207,108,.72)) drop-shadow(0 16px 24px rgba(0,0,0,.52));transform:translateY(-3px)}
.lr-node{position:absolute;width:176px;z-index:6;font-family:var(--dsw-font-sans,"Segoe UI","Microsoft YaHei UI",system-ui,sans-serif)}
.lr-node.is-left{left:22px}.lr-node.is-right{right:22px}
.lr-node-btn{position:relative;display:flex;align-items:center;gap:9px;width:100%;min-height:56px;padding:8px 10px 8px 13px;border-radius:13px;border:1px solid rgba(137,177,207,.28);background:linear-gradient(135deg,rgba(19,38,57,.97),rgba(9,22,37,.95));color:#e8f3fb;cursor:pointer;text-align:left;box-shadow:0 8px 22px rgba(0,0,0,.3);transition:border-color .16s ease,box-shadow .16s ease,background .16s ease,transform .16s ease;overflow:hidden}
.lr-node-btn::before{content:"";position:absolute;left:0;top:9px;bottom:9px;width:3px;border-radius:0 3px 3px 0;background:var(--nc);opacity:.92}
.lr-node-btn:hover,.lr-node-btn:focus-visible,.lr-node.is-active .lr-node-btn{border-color:var(--nc);background:linear-gradient(135deg,rgba(27,56,80,.98),rgba(12,29,46,.97));box-shadow:0 0 0 1px var(--nc-dim),0 0 24px var(--nc-dim),0 10px 26px rgba(0,0,0,.35);outline:none}
.lr-node-btn:hover{transform:translateX(2px)}
.lr-node.is-right .lr-node-btn:hover{transform:translateX(-2px)}
.lr-node-orb{width:10px;height:10px;border-radius:50%;background:var(--nc);box-shadow:0 0 10px var(--nc);flex:0 0 10px}
.lr-node-copy{display:flex;flex-direction:column;gap:1px;min-width:0}
.lr-node-name{font-size:14px;font-weight:760;letter-spacing:.05em;color:#eff7ff;white-space:nowrap;line-height:1.3}
.lr-node-role{font-size:9px;color:#7f9db6;letter-spacing:.13em;white-space:nowrap;line-height:1.35}
.lr-node-count{margin-left:auto;font-size:11px;color:#b0c9dc;font-variant-numeric:tabular-nums;white-space:nowrap}
.lr-node-chev{font-size:9px;color:#7f9db6;margin-left:1px;flex:0 0 auto}
.lr-node.is-red .lr-node-btn{border-color:rgba(255,104,117,.76);box-shadow:0 0 0 1px rgba(255,104,117,.18),0 0 22px rgba(255,104,117,.17)}
.lr-node.is-yellow .lr-node-btn{border-color:rgba(255,208,94,.64);box-shadow:0 0 0 1px rgba(255,208,94,.12),0 0 22px rgba(255,208,94,.12)}
.lr-node.is-exempt .lr-node-btn{border-style:dashed;border-color:rgba(142,205,255,.62);background:linear-gradient(135deg,rgba(19,40,58,.97),rgba(10,24,39,.95))}
.lr-node.is-green .lr-node-btn{border-color:rgba(92,214,159,.38)}
.lr-node.is-related .lr-node-btn{border-color:#6fe0ec;box-shadow:0 0 0 2px rgba(111,224,236,.36),0 0 22px rgba(76,202,229,.34),0 8px 22px rgba(0,0,0,.3)}
.lr-node.is-misplaced .lr-node-btn{outline:1px dashed rgba(255,159,110,.72);outline-offset:-4px}
.lr-node.is-related .lr-node-orb{box-shadow:0 0 0 2px #0a1a2a,0 0 0 4px #6fe0ec,0 0 14px #6fe0ec}
.lr-node.is-related .lr-node-name{color:#b9f6ff}
.lr-node.is-active{z-index:30}
.lr-node-pop{position:absolute;top:-1px;width:262px;max-width:calc(100vw - 60px);max-height:var(--lr-pop-max,420px);overflow:hidden;z-index:24;border-radius:14px;border:1px solid var(--nc);background:linear-gradient(160deg,rgba(11,27,43,.985),rgba(6,16,29,.985));box-shadow:0 18px 46px rgba(0,0,0,.62),0 0 26px var(--nc-dim);padding:10px;display:flex;flex-direction:column;gap:8px;animation:lr-pop-in .14s ease-out both}
.lr-node.is-left .lr-node-pop{left:calc(100% - 2px);transform-origin:left top}
.lr-node.is-right .lr-node-pop{right:calc(100% - 2px);transform-origin:right top}
.lr-node.is-up .lr-node-pop{top:auto;bottom:-1px}
.lr-node.is-up.is-left .lr-node-pop{transform-origin:left bottom}
.lr-node.is-up.is-right .lr-node-pop{transform-origin:right bottom}
@keyframes lr-pop-in{from{opacity:0;transform:translateX(-6px) scale(.985)}to{opacity:1;transform:none}}
.lr-node.is-right .lr-node-pop{animation-name:lr-pop-in-right}
@keyframes lr-pop-in-right{from{opacity:0;transform:translateX(6px) scale(.985)}to{opacity:1;transform:none}}
.lr-node-pop-head{display:flex;align-items:center;justify-content:space-between;gap:10px;border-bottom:1px solid rgba(130,171,202,.16);padding-bottom:6px;flex:0 0 auto}
.lr-node-pop-head b{font-size:12px;font-weight:720;color:#e9f5ff;letter-spacing:.02em;white-space:nowrap}
.lr-node-pop-head span{font-size:10px;color:#86a3ba;white-space:nowrap}
.lr-node-pop-chips{display:flex;flex-wrap:wrap;gap:5px;flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:rgba(102,142,172,.48) transparent;padding-right:2px}
.lr-chip.lr-chip-orbit{font-size:11px!important;min-height:26px;padding:3px 7px 3px 5px;gap:4px;border-radius:7px;max-width:100%}
.lr-chip.lr-chip-orbit .lr-chip-mark{width:16px;height:16px;flex-basis:16px;font-size:9px}
.lr-chip.lr-chip-orbit.is-red{box-shadow:0 0 0 1px rgba(255,104,117,.18)}
/* 「心脏」插件（记忆库 / 长上下文）：小块右上角一颗小星，只是标识，不改推荐位或启停。 */
.lr-chip.is-heart{position:relative;padding-right:18px}
.lr-chip.is-heart .lr-chip-heart{position:absolute;top:1px;right:4px;font:400 11px/1 'Segoe UI Symbol','Cambria Math',sans-serif;color:#ffe08a;text-shadow:0 0 6px rgba(255,214,120,.75);pointer-events:none}
.lr-node-pop-hint{font-size:10px;line-height:1.55;color:#88a6bd;flex:0 0 auto}
.lr-node-pop-empty{font-size:11px;line-height:1.55;color:#7e9bb2;flex:0 0 auto}
@media (max-width:1080px){.lr-tray{width:186px;flex-basis:186px}.lr-grid{grid-template-columns:minmax(220px,1fr) minmax(170px,.8fr) minmax(220px,1fr)}.lr-bay-role{display:none}}
`

      function injectStyle() {
        if (typeof document === 'undefined') return
        let el = document.getElementById('dsh-loadout-rack-style')
        if (!el) {
          el = document.createElement('style')
          el.id = 'dsh-loadout-rack-style'
          document.head.appendChild(el)
        }
        el.textContent = CSS
      }

      function useUi() {
        const [, force] = useState(0)
        useEffect(() => {
          const fn = () => force(v => v + 1)
          listeners.add(fn)
          return () => listeners.delete(fn)
        }, [])
        return ui
      }

      // Keep in sync with lib/evaluate.js (unit-tested from Node).
      function normalizeExemptions(input, conflicts = []) {
        const valid = new Set(conflicts.map(conflict => conflict.id))
        const raw = Array.isArray(input) ? input : (input && typeof input === 'object' ? Object.keys(input).filter(key => input[key]) : [])
        return Array.from(new Set(raw.filter(id => typeof id === 'string' && valid.has(id))))
      }

      function evaluateLoadout(layout, conflicts, items, exemptions = []) {
        const placed = items.map(item => item.id).filter(id => typeof layout[id] === 'string' && layout[id])
        const findings = []
        const exempted = []
        const waived = new Set(normalizeExemptions(exemptions, conflicts))
        for (const conflict of conflicts) {
          const a = layout[conflict.a]
          const b = layout[conflict.b]
          if (!a || !b) continue
          const same = a === b
          const finding = {
            ...conflict,
            color: same ? 'red' : 'yellow',
            reasonLabel: same ? '同一部位冲突' : '跨部位冲突',
            positions: same ? [a] : [a, b],
          }
          if (waived.has(finding.id)) exempted.push(finding)
          else findings.push(finding)
        }
        const marks = {}
        for (const id of placed) {
          if (findings.some(f => f.color === 'red' && (f.a === id || f.b === id))) marks[id] = 'red'
          else if (findings.some(f => f.color === 'yellow' && (f.a === id || f.b === id))) marks[id] = 'yellow'
          else if (exempted.some(f => f.a === id || f.b === id)) marks[id] = 'exempt'
          else marks[id] = 'green'
        }
        const summary = {
          placed: placed.length,
          clear: Object.values(marks).filter(m => m === 'green').length,
          redPairs: findings.filter(f => f.color === 'red').length,
          yellowPairs: findings.filter(f => f.color === 'yellow').length,
          redItems: Object.values(marks).filter(m => m === 'red').length,
          yellowItems: Object.values(marks).filter(m => m === 'yellow').length,
          exemptPairs: exempted.length,
          exemptItems: Object.values(marks).filter(m => m === 'exempt').length,
        }
        return { checked: true, findings, exempted, marks, summary }
      }

      function readSaved() {
        try {
          const raw = window.localStorage.getItem(STORE_KEY)
          if (!raw) return null
          const parsed = JSON.parse(raw)
          return parsed && parsed.layout && typeof parsed.layout === 'object' ? parsed.layout : null
        } catch { return null }
      }

      function saveLayout(layout) {
        try { window.localStorage.setItem(STORE_KEY, JSON.stringify({ version: 1, layout })) } catch { /* storage is optional */ }
      }

      function readExemptions(conflicts) {
        try {
          return normalizeExemptions(JSON.parse(window.localStorage.getItem(EXEMPT_KEY) || '[]'), conflicts)
        } catch { return [] }
      }

      function saveExemptions(list, conflicts) {
        const clean = normalizeExemptions(list, conflicts)
        try { window.localStorage.setItem(EXEMPT_KEY, JSON.stringify(clean)) } catch { /* storage is optional */ }
        return clean
      }

      function normalizeView(value) {
        const raw = value && typeof value === 'object' ? value : {}
        const size = Number(raw.size)
        return {
          mode: raw.mode === 'grid' ? 'grid' : 'orbit',
          size: PORTRAIT_SIZES.some(entry => entry.id === size) ? size : 3,
        }
      }

      function readSavedView() {
        try {
          return normalizeView(JSON.parse(window.localStorage.getItem(VIEW_KEY) || 'null'))
        } catch { return normalizeView(null) }
      }

      function saveView(value) {
        const clean = normalizeView(value)
        try { window.localStorage.setItem(VIEW_KEY, JSON.stringify({ version: 1, ...clean })) } catch { /* storage is optional */ }
        return clean
      }

      function updateView(patch) {
        const next = saveView({ ...ui.view, ...patch })
        set(patch && patch.mode === 'grid' ? { view: next, orbitSlot: null } : { view: next })
        return next
      }

      function defaultLayout(catalog) {
        const valid = new Set(catalog.slots.map(slot => slot.id))
        const saved = readSaved()
        const next = {}
        for (const item of catalog.items) {
          if (catalog.runtime) {
            // 本机真实状态优先：未启用就留在未启用区；已启用则按已保存的合法位置或推荐位摆好。
            if (item.enabled !== true) { next[item.id] = null; continue }
            const kept = saved && typeof saved[item.id] === 'string' && valid.has(saved[item.id]) ? saved[item.id] : null
            next[item.id] = kept || (valid.has(item.slot) ? item.slot : null)
            continue
          }
          const fallback = item.starter ? item.slot : null
          const pick = saved && Object.prototype.hasOwnProperty.call(saved, item.id) ? saved[item.id] : fallback
          if (pick === null) { next[item.id] = null; continue }
          next[item.id] = typeof pick === 'string' && valid.has(pick) ? pick : fallback
        }
        return next
      }

      // 只把宿主确认过的目录投影落到界面；没有真实响应时绝不自行假定启停成功。
      function adoptRuntimeCatalog(cat) {
        const fresh = defaultLayout(cat)
        saveLayout(fresh)
        set({
          catalog: cat, layout: fresh, plan: { ...fresh }, exemptions: readExemptions(cat.conflicts),
          result: null, selected: null, dragId: null, relatedIds: [], relationInfo: null, orbitSlot: null,
        })
        return fresh
      }

      function placeRuntimePart(id, slot) {
        const next = { ...ui.layout, [id]: slot }
        saveLayout(next)
        // 布局变了，旧检测结果就作废，不能让红黄标记挂在已经不存在的摆位上。
        set({ layout: next, plan: { ...next }, result: null, selected: null, dragId: null, relatedIds: [], relationInfo: null })
        return next
      }

      async function requestRuntimeToggle(id, desired) {
        let res
        try {
          res = await fetch(API_TOGGLE, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id, enabled: desired }),
          })
        } catch (error) {
          return { ok: false, error: '无法连接本机 DSH：' + String(error && error.message || error) + '；请点「同步本机」核对实际状态' }
        }
        let data = null
        try { data = await res.json() } catch { /* 下面按未确认处理 */ }
        if (!data || typeof data !== 'object') return { ok: false, error: `本机 DSH 返回了无法识别的结果（HTTP ${res.status}），没有确认改动生效` }
        if (!res.ok || data.ok !== true) return { ...data, ok: false, error: data.error || `本机 DSH 没有接受这次改动（HTTP ${res.status}）` }
        return data
      }

      async function runtimeToggle(id, desired, targetSlot = null) {
        if (ui.busy || ui.loading) return { ok: false, error: '正在同步目录或上一次改动，请稍候。' }
        if (!ui.catalog || !ui.catalog.runtime) return { ok: false, error: '当前还没有读到本机 DSH 的真实插件状态，请先同步。' }
        const item = ui.catalog.items.find(entry => entry.id === id)
        if (!item) return { ok: false, error: '目录里没有这枚零件。' }
        set({ busy: true, error: '', planNotice: `正在${desired ? '启用' : '停用'}「${item.title}」…` })
        const data = await requestRuntimeToggle(id, desired)
        let fresh = ui.layout
        if (data.catalog && Array.isArray(data.catalog.items)) fresh = adoptRuntimeCatalog(data.catalog)
        if (data.ok && desired === true && targetSlot && fresh[id] !== targetSlot) fresh = placeRuntimePart(id, targetSlot)
        if (!data.ok) {
          set({ busy: false, error: data.error || '本机 DSH 没有确认这次改动，请核对实际状态。', planNotice: '', plan: { ...fresh } })
          return { ok: false, error: data.error || '本机 DSH 没有确认这次改动' }
        }
        const placedNow = data.ok && desired === true && targetSlot && ui.layout[id] === targetSlot
        let notice = data.changed === false
          ? `「${item.title}」已经是${desired ? '启用' : '停用'}状态。${placedNow ? `已把它摆进「${slotTitleOf(ui.catalog, targetSlot)}」。` : '无需重复改动。'}`
          : (desired ? `已启用「${item.title}」${targetSlot ? `，放进「${slotTitleOf(ui.catalog, targetSlot)}」` : ''}。` : `已停用「${item.title}」。插件文件没有卸载，可以随时再启用。`)
        if (data.restartRequired) notice += ` DSH 提示需要重新载入后才能完全生效${data.restartReason ? '：' + data.restartReason : ''}。`
        if (Array.isArray(data.warnings) && data.warnings.length) notice += ` 宿主提示：${data.warnings.join('；')}。`
        if (desired === true && ui.layout[id]) {
          const expected = strictRecommendedSlotOf(ui.catalog, id)
          if (expected && expected !== ui.layout[id]) {
            notice += ` 注意：「${item.title}」现在放在「${slotTitleOf(ui.catalog, ui.layout[id])}」，但推荐部位是「${slotTitleOf(ui.catalog, expected)}」（${slotFocusOf(ui.catalog, expected)}）。页面已标为放错部位；点「放回推荐位」只移动摆放，不改启停。`
          }
        }
        set({ busy: false, error: '', planNotice: notice })
        return { ok: true, changed: Boolean(data.changed), restartRequired: Boolean(data.restartRequired) }
      }

      async function loadCatalog() {
        if (ui.loading || ui.busy) return
        set({ loading: true, error: '', planNotice: ui.catalog && ui.catalog.runtime ? '正在同步本机 DSH 的插件状态…' : '' })
        try {
          const res = await fetch(API, { cache: 'no-store' })
          if (!res.ok) throw new Error('HTTP ' + res.status)
          const cat = await res.json()
          if (!cat || !cat.ok || !Array.isArray(cat.items) || !Array.isArray(cat.slots)) throw new Error('目录返回格式不正确')
          adoptRuntimeCatalog(cat)
          set({ loading: false, error: '', planNotice: cat.runtime ? `已同步本机 DSH：${cat.items.filter(item => item.enabled).length} 个外部插件已启用，${cat.items.filter(item => item.installed && !item.enabled).length} 个已安装但停用。` : '', view: readSavedView() })
        } catch (error) {
          set({ loading: false, planNotice: '', error: '读取本机插件目录失败：' + String(error && error.message || error) })
        }
      }

      function movePart(id, slot) {
        if (!ui.catalog || !ui.layout) return
        const exists = ui.catalog.items.some(item => item.id === id)
        if (!exists) return
        if (slot !== null && !ui.catalog.slots.some(entry => entry.id === slot)) return
        const current = ui.layout[id] || null
        if (ui.catalog.runtime) {
          if (ui.busy || ui.loading) return false
          const item = ui.catalog.items.find(entry => entry.id === id)
          if (slot === null) {
            if (item.enabled !== true) { set({ selected: null, dragId: null, orbitSlot: null }); return true }
            return runtimeToggle(id, false)
          }
          if (item.enabled !== true) return runtimeToggle(id, true, slot)
        }
        if (current === slot) { set({ selected: null, dragId: null, orbitSlot: slot }); return }
        const next = { ...ui.layout, [id]: slot }
        saveLayout(next)
        set({ layout: next, plan: { ...next }, planNotice: '', result: null, selected: null, dragId: null, relatedIds: [], relationInfo: null, orbitSlot: slot })
      }

      function resetLayout() {
        if (!ui.catalog || ui.busy || ui.loading) return
        const next = {}
        const runtime = Boolean(ui.catalog.runtime)
        for (const item of ui.catalog.items) next[item.id] = runtime ? (item.enabled === true ? item.slot : null) : (item.starter ? item.slot : null)
        saveLayout(next)
        set({
          layout: next, plan: { ...next }, planNotice: runtime ? `已把当前启用的 ${ui.catalog.items.filter(item => item.enabled === true).length} 件按推荐位置摆好；没有改动 DSH 的启停。` : '',
          result: null, selected: null, dragId: null, relatedIds: [], relationInfo: null, query: '', orbitSlot: null,
        })
      }

      function runDetection() {
        if (!ui.catalog || !ui.layout) return
        set({
          result: evaluateLoadout(ui.layout, ui.catalog.conflicts, ui.catalog.items, ui.exemptions),
          selected: null, relatedIds: [], relationInfo: null, planNotice: '',
        })
      }

      function toggleExemption(id, forced) {
        if (!ui.catalog || !ui.catalog.conflicts.some(conflict => conflict.id === id)) return false
        const active = ui.exemptions.includes(id)
        const next = typeof forced === 'boolean' ? (forced ? [...ui.exemptions, id] : ui.exemptions.filter(x => x !== id)) : (active ? ui.exemptions.filter(x => x !== id) : [...ui.exemptions, id])
        const clean = saveExemptions(next, ui.catalog.conflicts)
        const patch = { exemptions: clean }
        if (ui.result) patch.result = evaluateLoadout(ui.layout, ui.catalog.conflicts, ui.catalog.items, clean)
        if (ui.relationInfo) {
          const groups = relationsFor(ui.catalog, ui.relationInfo.id)
          const ids = []
          for (const group of groups) for (const member of group.others) if (!ids.includes(member)) ids.push(member)
          patch.relationInfo = { id: ui.relationInfo.id, groups }
          patch.relatedIds = ids
        }
        set(patch)
        return true
      }

      // A plan is a draft only. Nothing here writes the visible layout until confirmPlan().
      function cleanPlan(catalog, layout, draft) {
        const valid = new Set(catalog.slots.map(slot => slot.id))
        const out = {}
        for (const item of catalog.items) {
          const actual = layout[item.id] || null
          const raw = draft && Object.prototype.hasOwnProperty.call(draft, item.id) ? draft[item.id] : actual
          out[item.id] = raw === null ? null : (typeof raw === 'string' && valid.has(raw) ? raw : actual)
        }
        return out
      }

      function planSummary(catalog, layout, draft) {
        const changes = []
        if (!catalog || !layout) return { changes, install: 0, remove: 0, move: 0, total: 0 }
        for (const item of catalog.items) {
          const from = layout[item.id] || null
          const to = draft && Object.prototype.hasOwnProperty.call(draft, item.id) ? draft[item.id] : from
          if (to === from) continue
          if (!to) changes.push({ id: item.id, from, to, kind: 'remove' })
          else if (!from) changes.push({ id: item.id, to, kind: 'install' })
          else changes.push({ id: item.id, from, to, kind: 'move' })
        }
        return {
          changes,
          install: changes.filter(entry => entry.kind === 'install').length,
          remove: changes.filter(entry => entry.kind === 'remove').length,
          move: changes.filter(entry => entry.kind === 'move').length,
          total: changes.length,
        }
      }

      // 每个部位只列当前装在这里、或草稿里预选到这里的零件；待装的件留在零件托盘，不按推荐位铺进各组。
      function planEntries(catalog, layout, plan, slotId) {
        return catalog.items.filter(item =>
          (layout && layout[item.id] === slotId)
          || (plan && plan[item.id] === slotId))
      }

      // 候选是否「正适合这个部位」：还没装在任何地方（实际位置为空，启用模式下即已停用），
      // 且它的推荐位就是这里。人工核对过的和关键词猜出来的推荐都只作为候选建议，不触发错位报错。
      function planCandidateFit(catalog, layout, slotId, item) {
        const actual = (layout && layout[item.id]) || null
        return !actual && Boolean(slotId) && recommendedSlotOf(catalog, item.id) === slotId
      }

      // 「＋ 加零件到此部位」的可选来源：当前和草稿都不在本组的零件，供预选装入或换位。
      // 正适合本站的排最上面；同档内保持目录原有顺序，已装在别处的不会被当成«适合这里»提前。
      function planCandidates(catalog, layout, plan, slotId) {
        return catalog.items
          .map((item, order) => {
            const actual = (layout && layout[item.id]) || null
            const desired = (plan && Object.prototype.hasOwnProperty.call(plan, item.id)) ? (plan[item.id] || null) : actual
            return { item, order, eligible: actual !== slotId && desired !== slotId, fit: planCandidateFit(catalog, layout, slotId, item) }
          })
          .filter(entry => entry.eligible)
          .sort((a, b) => (Number(b.fit) - Number(a.fit)) || (a.order - b.order))
          .map(entry => entry.item)
      }

      function togglePlan(id, slot) {
        if (!ui.catalog || !ui.layout || !ui.plan) return
        if (!ui.catalog.items.some(item => item.id === id)) return
        if (!ui.catalog.slots.some(entry => entry.id === slot)) return
        const actual = ui.layout[id] || null
        const desired = ui.plan[id] || null
        // Unchecking a mounted part plans its removal; unchecking a pending change cancels it.
        const nextSlot = desired === slot ? (actual === slot ? null : actual) : slot
        set({ plan: { ...ui.plan, [id]: nextSlot }, planNotice: '', orbitSlot: slot })
      }

      // 左侧预选栏与右侧立绘环绕共用同一个展开位：点哪一侧，另一侧跟着打开；不改动布局草稿。
      function linkOrbit(slotId) {
        const valid = Boolean(ui.catalog && ui.catalog.slots.some(slot => slot.id === slotId))
        set({ orbitSlot: valid ? slotId : null })
      }

      async function confirmPlan() {
        if (!ui.catalog || !ui.layout || !ui.plan || ui.busy || ui.loading) return
        const normalized = cleanPlan(ui.catalog, ui.layout, ui.plan)
        const summary = planSummary(ui.catalog, ui.layout, normalized)
        if (!summary.total) {
          set({ plan: normalized, planNotice: '预选与当前装配一致，没有需要改动的地方。' })
          return
        }
        if (ui.catalog.runtime) {
          set({ busy: true, error: '', planNotice: `正在应用 ${summary.total} 项预选…` })
          let done = 0
          let enabledApplied = 0
          let disabledApplied = 0
          const restart = []
          const warnings = new Set()
          const changes = summary.changes.slice()
          // 先在本地摆放仍处于启用状态、只换位置的插件；它们不触发宿主启停。
          for (const change of changes.filter(entry => entry.kind === 'move')) {
            placeRuntimePart(change.id, change.to)
            done += 1
          }
          // 先停用再启用；任何一步未获宿主确认就停下，保留已完成部分并按真实状态回报。
          const real = changes.filter(entry => entry.kind !== 'move').sort((a, b) => (a.kind === 'remove' ? 0 : 1) - (b.kind === 'remove' ? 0 : 1))
          for (const change of real) {
            const title = titleOf(ui.catalog, change.id) || change.id
            const data = await requestRuntimeToggle(change.id, change.kind === 'install')
            if (data.catalog && Array.isArray(data.catalog.items)) {
              let fresh = adoptRuntimeCatalog(data.catalog)
              if (data.ok && change.kind === 'install' && fresh[change.id] !== change.to) fresh = placeRuntimePart(change.id, change.to)
            }
            if (!data.ok) {
              const message = `同步中断（已完成 ${done}/${summary.total} 项）：「${title}」失败：${data.error || '宿主未确认'}`
              set({ busy: false, error: message, planNotice: '', plan: { ...ui.layout }, result: null })
              return { ok: false, applied: done, total: summary.total, error: message }
            }
            if (data.restartRequired) restart.push(`${title}${data.restartReason ? '：' + data.restartReason : ''}`)
            for (const warning of Array.isArray(data.warnings) ? data.warnings : []) warnings.add(String(warning))
            if (data.changed !== false) {
              if (change.kind === 'install') enabledApplied += 1
              else disabledApplied += 1
            }
            done += 1
          }
          // 换位只写本地摆放；只有宿主真正确认过的启停才计入「已同步到本机 DSH」。
          let notice
          if (enabledApplied + disabledApplied > 0) {
            notice = `已同步到本机 DSH：启用 ${enabledApplied} 项，停用 ${disabledApplied} 项${summary.move > 0 ? `；另有 ${summary.move} 项本地换位（只改摆放位置，没有改动启停）` : ''}。`
          } else if (real.length > 0) {
            notice = `预选里的启停项本机 DSH 已是目标状态，没有重复改动${summary.move > 0 ? `；本地换位 ${summary.move} 项` : ''}。`
          } else {
            notice = `已完成本地摆放：换位 ${summary.move} 项；没有改动 DSH 的启停。`
          }
          if (restart.length) notice += ` 宿主提示部分插件需要重新载入后完全生效：${restart.join('；')}。`
          if (warnings.size) notice += ` 宿主提示：${Array.from(warnings).join('；')}。`
          const stillMisplaced = placementMismatches(ui.catalog, ui.layout)
          if (stillMisplaced.length) {
            const sample = stillMisplaced.slice(0, 3).map(entry => `「${titleOf(ui.catalog, entry.id)}」现在放「${slotTitleOf(ui.catalog, entry.actual)}」→ 应放「${slotTitleOf(ui.catalog, entry.expected)}」`).join('；')
            notice += ` 注意：有 ${stillMisplaced.length} 件放错部位：${sample}${stillMisplaced.length > 3 ? ' 等' : ''}。页面已标出；点提示条里的「放回推荐位」只移动摆放，不改启停。`
          }
          set({ busy: false, error: '', planNotice: notice })
          return { ok: true, applied: done, total: summary.total }
        }
        saveLayout(normalized)
        set({
          layout: normalized, plan: { ...normalized }, result: null, selected: null, dragId: null,
          relatedIds: [], relationInfo: null,
          planNotice: `已按预选装配 ${summary.total} 件：装入 ${summary.install}、移出 ${summary.remove}、换位 ${summary.move}。`,
        })
      }

      function relationsFor(catalog, id) {
        const groups = []
        if (!catalog || !id) return groups
        const has = candidate => catalog.items.some(item => item.id === candidate)
        for (const relation of catalog.relations || []) {
          if (!Array.isArray(relation.members) || !relation.members.includes(id)) continue
          const existing = relation.members.filter(has)
          const others = existing.filter(member => member !== id)
          if (others.length) groups.push({ id: relation.id, kind: relation.kind, title: relation.title, note: relation.note, members: existing, ordered: relation.kind === 'order', others })
        }
        for (const conflict of catalog.conflicts || []) {
          if (conflict.a !== id && conflict.b !== id) continue
          const other = conflict.a === id ? conflict.b : conflict.a
          if (!has(other)) continue
          groups.push({ id: 'conflict:' + conflict.a + ':' + conflict.b, ruleId: conflict.id, kind: 'conflict', title: conflict.reason || '检测规则里的潜在冲突', note: '静态冲突对：两件同时装入时着色；同槽为红，跨槽为黄。', members: [conflict.a, conflict.b], others: [other] })
        }
        return groups
      }

      function selectPart(id) {
        if (!ui.catalog) return
        if (ui.selected === id) {
          set({ selected: null, relatedIds: [], relationInfo: null })
          return
        }
        const groups = relationsFor(ui.catalog, id)
        const ids = []
        for (const group of groups) for (const member of group.others) if (!ids.includes(member)) ids.push(member)
        set({ selected: id, relatedIds: ids, relationInfo: { id, groups } })
      }

      function titleOf(catalog, id) {
        const item = catalog && catalog.items.find(entry => entry.id === id)
        return item ? item.title : id
      }

      function recommendedSlotOf(catalog, id) {
        const item = catalog && catalog.items.find(entry => entry.id === id)
        if (!item) return null
        const slots = catalog.slots || []
        const valid = slot => typeof slot === 'string' && slots.some(entry => entry.id === slot)
        if (valid(item.recommendedSlot)) return item.recommendedSlot
        return valid(item.slot) ? item.slot : null
      }

      // 「放错部位」只对人工核对过的明确推荐（KNOWN）报错；未登记或通用插件的 guessSlot 只用于自动就位建议。
      function strictRecommendedSlotOf(catalog, id) {
        const item = catalog && catalog.items.find(entry => entry.id === id)
        if (!item || item.recommendationExact === false) return null
        return recommendedSlotOf(catalog, id)
      }

      function slotTitleOf(catalog, slotId) {
        const slot = catalog && catalog.slots.find(entry => entry.id === slotId)
        return slot ? slot.title : slotId
      }

      function slotFocusOf(catalog, slotId) {
        const slot = catalog && catalog.slots.find(entry => entry.id === slotId)
        return slot && slot.focus ? slot.focus : ''
      }

      // 放错部位只看「摆在哪里」和「明确推荐的部位」，与冲突检测无关：启用那一刻就能标出来。
      function placementMismatches(catalog, layout) {
        if (!catalog || !Array.isArray(catalog.items) || !catalog.slots || !layout) return []
        const out = []
        for (const item of catalog.items) {
          const actual = layout[item.id]
          if (!actual) continue
          const expected = strictRecommendedSlotOf(catalog, item.id)
          if (expected && expected !== actual) out.push({ id: item.id, title: item.title || item.id, expected, actual })
        }
        return out
      }

      // 把一枚零件自动放进它的推荐部位；没有可用推荐时什么都不做（绝不会误当成卸下）。
      function autoPlace(id) {
        const slot = recommendedSlotOf(ui.catalog, id)
        if (!slot) return null
        movePart(id, slot)
        return slot
      }

      function GuideGlyph({ size = 22, className } = {}) {
        return h('svg', {
          width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
          strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', className, 'aria-hidden': true,
        },
          h('path', { d: 'M12 3.2 19 7v6c0 4.1-2.8 6.8-7 8-4.2-1.2-7-3.9-7-8V7z' }),
          h('path', { d: 'M8.3 10.2h1.4M14.3 10.2h1.4' }),
          h('rect', { x: 10.3, y: 12.5, width: 3.4, height: 3.4, rx: 1 }),
          h('path', { d: 'M9 8.4V6.8M15 8.4V6.8M5.3 14H7M17 14h1.7' }),
        )
      }

      function slotStatus(result, ids) {
        if (!result) return ''
        const marks = ids.map(id => result.marks[id])
        if (marks.includes('red')) return 'red'
        if (marks.includes('yellow')) return 'yellow'
        if (marks.includes('exempt')) return 'exempt'
        if (marks.length) return 'green'
        return ''
      }

      function hexToRgba(hex, alpha) {
        const match = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(String(hex || ''))
        if (!match) return `rgba(143,179,207,${alpha})`
        return `rgba(${parseInt(match[1], 16)},${parseInt(match[2], 16)},${parseInt(match[3], 16)},${alpha})`
      }

      // 立绘环绕：中央是社区拟人立绘；八个部位像游戏天赋盘一样挂在两侧，
      // 悬停或点击标题就地展开该部位的零件抽屉，同样支持悬停链、键盘与拖放。
      function OrbitStage({ catalog, layout, result, relatedIds, movePart, set, selectPart, autoPlace, view, orbitSlot }) {
        const [hover, setHover] = useState(null)
        useEffect(() => {
          if (orbitSlot && (!catalog || !catalog.slots.some(slot => slot.id === orbitSlot))) set({ orbitSlot: null })
        }, [catalog, orbitSlot])
        const activeId = hover || orbitSlot
        const size = PORTRAIT_SIZES.find(entry => entry.id === view.size) || PORTRAIT_SIZES[2]
        const pickedId = ui.dragId || ui.selected || null
        const autoSlot = pickedId ? recommendedSlotOf(catalog, pickedId) : null
        const cuedSlots = orbitRelatedSlots(catalog, layout, relatedIds)
        const mismatches = placementMismatches(catalog, layout)
        const nodes = []
        for (const slotId of SLOT_ORDER) {
          const meta = ORBIT_NODES[slotId]
          const slot = catalog.slots.find(entry => entry.id === slotId)
          if (!meta || !slot) continue
          const color = SLOT_COLORS[slotId] || '#8fb3cf'
          const hot = activeId === slotId || cuedSlots.has(slotId) || (!activeId && Boolean(autoSlot) && autoSlot === slotId)
          const { sx, sy, stub, ax, ay } = orbitLeader(meta, size.height)
          nodes.push(h('g', { key: 'line-' + slotId, className: hot ? 'is-hot' : '', style: { color } },
            h('path', { d: `M ${sx} ${sy} H ${stub} L ${ax} ${ay}`, stroke: color, strokeLinejoin: 'round', strokeLinecap: 'round' }),
            h('circle', { cx: ax, cy: ay, r: hot ? 3.1 : 2.2, fill: color }),
          ))
        }
        const holo = h('div', {
          className: 'lr-holo' + (autoSlot ? ' is-ready' : '') + (ui.dragId && autoSlot ? ' is-near' : ''),
          role: 'button', tabIndex: autoSlot ? 0 : -1,
          'aria-label': autoSlot
            ? `大肥鱼立绘 · 按推荐把「${titleOf(catalog, pickedId)}」放进「${slotTitleOf(catalog, autoSlot)}」`
            : '大肥鱼立绘（先选一枚零件，再点这里按推荐自动就位）',
          title: autoSlot ? `点这里按推荐放进「${slotTitleOf(catalog, autoSlot)}」；也可以拖过来松手。` : '大肥鱼 · 鲸鱼娘拟人立绘',
          onClick: event => {
            event.stopPropagation()
            if (!ui.selected) return
            autoPlace(ui.selected)
          },
          onKeyDown: event => {
            if (event.target !== event.currentTarget) return
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            if (!ui.selected) return
            autoPlace(ui.selected)
          },
          onDragOver: event => {
            if (ui.dragId && autoSlot) {
              event.preventDefault()
              event.dataTransfer.dropEffect = 'move'
            }
          },
          onDrop: event => {
            event.preventDefault()
            event.stopPropagation()
            const id = event.dataTransfer.getData('text/plain') || ui.dragId
            if (!id) return
            autoPlace(id)
          },
        }, h('img', { src: '/dsh-loadout-rack/api/portrait', alt: '大肥鱼 · 鲸鱼娘拟人立绘（社区作品 issue-02-05，作者 hyq13886640）', draggable: false }))

        const cards = []
        for (const slotId of SLOT_ORDER) {
          const meta = ORBIT_NODES[slotId]
          const slot = catalog.slots.find(entry => entry.id === slotId)
          if (!meta || !slot) continue
          const color = SLOT_COLORS[slotId] || '#8fb3cf'
          const ids = catalog.items.filter(item => layout[item.id] === slotId).map(item => item.id)
          const status = slotStatus(result, ids)
          const open = activeId === slotId
          const cued = cuedSlots.has(slotId)
          const placement = orbitPopoverPlacement(meta)
          const wrongs = mismatches.filter(entry => entry.actual === slotId)
          const wrongLine = wrongs.length
            ? `\n放错部位 ${wrongs.length} 件：` + wrongs.map(entry => `「${entry.title}」应放「${slotTitleOf(catalog, entry.expected)}」`).join('；')
            : ''
          cards.push(h('div', {
            key: slotId, 'data-orbit-slot': slotId, 'aria-label': `${slot.title} ${slot.role}${slot.focus ? '：' + slot.focus : ''}`,
            className: 'lr-node is-' + meta.side + (status ? ' is-' + status : '') + (open ? ' is-active' : '') + (cued ? ' is-related' : '') + (wrongs.length ? ' is-misplaced' : '') + (placement.up ? ' is-up' : ''),
            style: { top: meta.top + 'px', '--nc': color, '--nc-dim': hexToRgba(color, 0.25), '--lr-pop-max': placement.maxHeight + 'px' },
            onMouseEnter: () => setHover(slotId),
            onMouseLeave: () => setHover(current => current === slotId ? null : current),
            onFocusCapture: () => setHover(slotId),
            onBlurCapture: event => {
              if (!event.currentTarget.contains(event.relatedTarget)) setHover(current => current === slotId ? null : current)
            },
            onDragOver: event => {
              if (ui.dragId) {
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
              }
            },
            onDrop: event => {
              event.preventDefault()
              const id = event.dataTransfer.getData('text/plain') || ui.dragId
              if (!id) return
              movePart(id, slotId)
            },
          },
            h('button', {
              type: 'button', className: 'lr-node-btn', 'data-orbit-trigger': slotId,
              'aria-expanded': open, 'aria-haspopup': 'true',
              title: `${slot.title} · ${slot.role}${slot.focus ? '：' + slot.focus : ''}${wrongLine}\n${ids.length ? ids.length + ' 件在位；悬停或点一下展开' : '空位；悬停或点一下展开'}${cued ? ' · 含相关零件' : ''}`,
              onClick: event => {
                event.stopPropagation()
                if (ui.selected) {
                  movePart(ui.selected, slotId)
                  return
                }
                set({ orbitSlot: orbitSlot === slotId ? null : slotId })
              },
            },
              h('i', { className: 'lr-node-orb', 'aria-hidden': true }),
              h('span', { className: 'lr-node-copy' },
                h('span', { className: 'lr-node-name' }, slot.title),
                h('span', { className: 'lr-node-role' + (wrongs.length ? ' has-wrong' : '') }, wrongs.length ? `! 错${wrongs.length} 件` : slot.role),
              ),
              h('span', { className: 'lr-node-count' }, ids.length + ' 件'),
              h('span', { className: 'lr-node-chev', 'aria-hidden': true }, open ? '▴' : '▾'),
            ),
            open && h('div', { className: 'lr-node-pop', role: 'region', 'aria-label': `${slot.title} · 本部位零件`, onClick: event => event.stopPropagation() },
              h('div', { className: 'lr-node-pop-head' },
                h('b', null, slot.title + ' · ' + slot.code),
                h('span', null, ids.length ? `${ids.length} 件在位` : '空位'),
              ),
              h('div', { className: 'lr-node-pop-focus' + (wrongs.length ? ' has-wrong' : '') },
                h('span', null, '用途：' + (slot.focus || slot.role)),
                wrongs.length > 0 && h('b', null, `放错 ${wrongs.length} 件`),
              ),
              ids.length > 0
                ? h('div', { className: 'lr-node-pop-chips' },
                  ...ids.map(id => {
                    const item = catalog.items.find(entry => entry.id === id)
                    if (!item) return null
                    const mark = result ? result.marks[id] : ''
                    const symbol = mark === 'red' ? '✕' : mark === 'yellow' ? '!' : mark === 'exempt' ? '免' : mark === 'green' ? '✓' : '·'
                    const expected = strictRecommendedSlotOf(catalog, id)
                    const misplaced = Boolean(expected && expected !== slotId)
                    return h('button', {
                      type: 'button', key: id, draggable: true, 'data-part': id,
                      className: 'lr-chip lr-chip-orbit' + (mark ? ' is-' + mark : '') + (item.heart ? ' is-heart' : '') + (ui.selected === id ? ' is-picked' : '') + (relatedIds.includes(id) ? ' is-related' : '') + (misplaced ? ' is-misplaced' : ''),
                      'aria-pressed': ui.selected === id,
                      title: `${item.title}\n${item.id}${item.version ? ' · v' + item.version : ''}${item.heart ? '\n★ 心脏插件：记忆与上下文的核心' : ''}${item.description ? '\n' + item.description : ''}${misplaced ? `\n放错部位：应放「${slotTitleOf(catalog, expected)}」（${slotFocusOf(catalog, expected)}）` : ''}`,
                      onClick: event => { event.stopPropagation(); selectPart(id) },
                      onDragStart: event => {
                        event.stopPropagation()
                        event.dataTransfer.setData('text/plain', id)
                        event.dataTransfer.effectAllowed = 'move'
                        set({ dragId: id, selected: null, relatedIds: [], relationInfo: null })
                      },
                      onDragEnd: () => set({ dragId: null }),
                    },
                      h('i', { className: 'lr-chip-mark', 'aria-hidden': true }, symbol),
                      h('span', { className: 'lr-chip-title' }, item.title),
                      item.heart && h('span', { className: 'lr-chip-heart', 'aria-hidden': true }, '★'),
                      misplaced && h('span', { className: 'lr-chip-wrong' }, '应放「' + slotTitleOf(catalog, expected) + '」'),
                    )
                  }),
                )
                : h('div', { className: 'lr-node-pop-empty' },
                  ui.selected ? `点上方标题，把「${titleOf(catalog, ui.selected)}」直接放进这里。` : '这个部位现在是空的。从左侧零件托盘拖一枚过来，或先选一枚零件再点标题。'),
              h('div', { className: 'lr-node-pop-hint' },
                idHint(ui.selected)
                  ? `已拿起「${titleOf(catalog, ui.selected)}」：点标题放进这里；点下面的零件可查看它的关联规则。`
                  : '移开就收起；点标题可固定展开，再点一次收起。'),
            ),
          ))
        }
        function idHint(id) { return Boolean(id && layout[id] !== undefined) }
        return h('section', {
          className: 'lr-art', 'data-view': 'orbit', 'aria-label': '立绘环绕装配台',
          style: { '--lr-holo-h': size.height + 'px' },
          onClick: event => { if (event.target === event.currentTarget && orbitSlot) set({ orbitSlot: null }) },
        },
          h('div', { className: 'lr-art-watermark', 'aria-hidden': true }, 'DAFEIYU'),
          h('svg', { className: 'lr-art-lines', viewBox: '0 0 958 560', preserveAspectRatio: 'none', 'aria-hidden': true }, ...nodes),
          holo,
          ...cards,
        )
      }

      function PartsBay({ catalog, layout, result, selected, dragId, movePart, set }) {
        return h('div', { className: 'lr-grid' },
          ...SLOT_ORDER.map(slotId => {
            const slot = catalog.slots.find(entry => entry.id === slotId)
            if (!slot) return null
            const ids = catalog.items.filter(item => layout[item.id] === slotId).map(item => item.id)
            const status = slotStatus(result, ids)
            const canOpen = Boolean(selected)
            return h('section', {
              key: slotId, 'data-slot': slotId,
              className: 'lr-bay' + (canOpen ? ' lr-can-open' : '') + (status ? ' is-' + status : ''),
              'aria-label': `${slot.title} ${slot.role}`,
              onClick: () => { if (ui.selected) movePart(ui.selected, slotId) },
              onDragOver: event => { if (ui.dragId) { event.preventDefault(); event.dataTransfer.dropEffect = 'move' } },
              onDrop: event => {
                event.preventDefault()
                const id = event.dataTransfer.getData('text/plain') || ui.dragId
                if (id) movePart(id, slotId)
              },
            },
              h('i', { className: 'lr-bay-bg' }),
              h('header', { className: 'lr-bay-head' },
                h('span', { className: 'lr-bay-code' }, slot.code),
                h('span', { className: 'lr-bay-name' }, slot.title),
                h('span', { className: 'lr-bay-role' }, slot.role),
                h('span', { className: 'lr-bay-count' }, ids.length + ' 件'),
              ),
              h('div', { className: 'lr-bay-chips' },
                ids.length === 0
                  ? h('div', { className: 'lr-bay-empty' }, canOpen ? '点这里，把选中的零件装进来' : '空位 · 从左侧拖一枚零件进来')
                  : ids.map(id => {
                    const item = catalog.items.find(entry => entry.id === id)
                    const mark = result ? result.marks[id] : ''
                    const picked = selected === id
                    const symbol = mark === 'red' ? '✕' : mark === 'yellow' ? '!' : mark === 'exempt' ? '免' : mark === 'green' ? '✓' : '·'
                    return h('button', {
                      type: 'button', key: id, draggable: true,
                      className: 'lr-chip' + (mark ? ' is-' + mark : '') + (item.heart ? ' is-heart' : '') + (picked ? ' is-picked' : ''),
                      'aria-pressed': picked,
                      'data-part': id,
                      title: `${item.title}\n${item.id}${item.version ? ' · v' + item.version : ''}${item.heart ? '\n★ 心脏插件：记忆与上下文的核心' : ''}${item.description ? '\n' + item.description : ''}`,
                      onClick: event => { event.stopPropagation(); set({ selected: picked ? null : id }) },
                      onDragStart: event => {
                        event.stopPropagation()
                        event.dataTransfer.setData('text/plain', id)
                        event.dataTransfer.effectAllowed = 'move'
                        set({ dragId: id, selected: null })
                      },
                      onDragEnd: () => set({ dragId: null }),
                    },
                      h('i', { className: 'lr-chip-mark', 'aria-hidden': true }, symbol),
                      h('span', { className: 'lr-chip-title' }, item.title),
                      item.heart && h('span', { className: 'lr-chip-heart', 'aria-hidden': true }, '★'),
                    )
                  }),
              ),
            )
          }),
        )
      }

      function DetectionReport({ catalog, result, exemptions, onToggle, misplaced = 0 }) {
        if (!result) {
          return h('div', { className: 'lr-report is-idle', id: 'lr-report' },
            h('span', { className: 'lr-report-title' }, '还没检测'),
            h('span', { className: 'lr-report-note' }, '现在不报冲突错误；放错部位会随时用橙色虚线标出，不用等检测。装好以后点右上角「兼容性检测」，再让红黄绿给冲突结论。'),
          )
        }
        const s = result.summary
        const tone = s.redPairs ? 'red' : s.yellowPairs ? 'yellow' : (s.exemptPairs ? 'exempt' : 'clean')
        const headline = (s.redPairs || s.yellowPairs
          ? `检测完成：未豁免冲突 ${s.redPairs + s.yellowPairs} 组（同槽 ${s.redPairs}，跨槽 ${s.yellowPairs}）` + (s.exemptPairs ? `；已豁免 ${s.exemptPairs} 组` : '')
          : s.exemptPairs ? `检测完成：没有未豁免的冲突；已人工豁免 ${s.exemptPairs} 组，不计入告警` : '检测完成：已装的零件没有发现冲突')
          + (misplaced > 0 ? `；另有 ${misplaced} 件放错部位（橙色虚线，不计入冲突）` : '')
        return h('div', { className: 'lr-report is-' + tone, id: 'lr-report' },
          h('span', { className: 'lr-report-title' }, headline),
          result.findings.length > 0 && h('div', { className: 'lr-findings' },
            ...result.findings.map(f => h('span', { key: f.id, className: 'lr-finding ' + f.color, title: f.explain },
              h('i', null, f.color === 'red' ? '同槽' : '跨槽'),
              h('b', null, f.reason),
              h('span', null, `${titleOf(catalog, f.a)} ↔ ${titleOf(catalog, f.b)}`),
              onToggle && h('button', { type: 'button', className: 'lr-exempt-btn', title: '人工确认已处理这对冲突；只停止本规则报警，不改插件，也不验证修复', onClick: event => { event.stopPropagation(); onToggle(f.id, true) } }, '豁免'),
            )),
          ),
          result.exempted && result.exempted.length > 0 && h('div', { className: 'lr-findings lr-exempted' },
            ...result.exempted.map(f => h('span', { key: 'exempt:' + f.id, className: 'lr-finding exempt', title: f.explain },
              h('i', null, '已豁免'),
              h('b', null, f.reason),
              h('span', null, `${titleOf(catalog, f.a)} ↔ ${titleOf(catalog, f.b)} · 人工确认已处理，不计告警`),
              onToggle && h('button', { type: 'button', className: 'lr-exempt-btn', title: '撤销后这条规则重新参与检测', onClick: event => { event.stopPropagation(); onToggle(f.id, false) } }, '撤销'),
            )),
          ),
          h('div', { className: 'lr-report-nums' },
            h('span', { className: 'lr-num green' }, '无冲突', h('b', null, s.clear)),
            h('span', { className: 'lr-num red' }, '同槽', h('b', null, s.redPairs + ' 组')),
            h('span', { className: 'lr-num yellow' }, '跨槽', h('b', null, s.yellowPairs + ' 组')),
            s.exemptPairs > 0 && h('span', { className: 'lr-num exempt' }, '已豁免', h('b', null, s.exemptPairs + ' 组')),
          ),
        )
      }

      function Tray({ catalog, layout, selected, relatedIds, set, movePart, selectPart, query }) {
        const runtime = Boolean(catalog.runtime)
        const q = (query || '').trim().toLowerCase()
        const unplaced = catalog.items
          .filter(item => !layout[item.id])
          .filter(item => !q || item.title.toLowerCase().includes(q) || item.id.toLowerCase().includes(q))
          .sort((a, b) => Number(b.trinket) - Number(a.trinket) || a.title.localeCompare(b.title, 'zh-Hans-CN'))
        const selectedRec = selected ? recommendedSlotOf(catalog, selected) : null
        return h('aside', {
          className: 'lr-tray' + (selected ? ' is-target' : ''),
          onClick: event => {
            const target = event.target
            if (target && typeof target.closest === 'function' && target.closest('button,input')) return
            if (ui.selected) movePart(ui.selected, null)
          },
          onDragOver: event => { if (ui.dragId) { event.preventDefault(); event.dataTransfer.dropEffect = 'move' } },
          onDrop: event => {
            event.preventDefault()
            const id = event.dataTransfer.getData('text/plain') || ui.dragId
            if (id) movePart(id, null)
          },
          },
          h('div', { className: 'lr-tray-head' }, h('b', null, runtime ? '已停用插件' : '待装零件箱'), h('span', null, `${catalog.items.filter(item => !layout[item.id]).length} 件`)),
          h('div', { className: 'lr-tray-hint' }, selected
            ? (runtime
              ? '已拿起一个插件：拖进具体部位即启用并放在那里；放回这里则停用，文件不卸载。'
              : (selectedRec ? `已拿起一枚零件：点中央角色或拖进去，按推荐自动放进「${slotTitleOf(catalog, selectedRec)}」；放回这里卸下。` : '已拿起一枚零件：拖到具体部位装入，或放回这里卸下。'))
            : (runtime
              ? '这里列出本机已安装、当前停用的插件。拖进具体部位即启用；停用只改 DSH 的启用状态，不卸载文件。'
              : '选中后点中央角色，或直接拖过去：按推荐自动就位。拖进具体部位则由你手动指定。')),
          h('input', {
            className: 'lr-search', type: 'search', value: query, placeholder: '搜标题或包名…',
            onChange: event => set({ query: event.target.value }),
          }),
          h('div', { className: 'lr-tray-list' },
            unplaced.length === 0
              ? h('div', { className: 'lr-tray-empty' }, runtime
                ? (q ? '没有匹配的已停用插件。' : '没有已停用的插件。把已启用的插件拖到这里，就会在本机 DSH 里停用。')
                : (q ? '没有匹配的待装零件。' : '零件都装上了。拖任意一枚到这边，就能把它卸下来。'))
              : unplaced.map(item => {
                const picked = selected === item.id
                const rec = recommendedSlotOf(catalog, item.id)
                const recTitle = rec ? slotTitleOf(catalog, rec) : ''
                return h('button', {
                  type: 'button', key: item.id, draggable: true,
                  className: 'lr-chip lr-chip-tray' + (item.heart ? ' is-heart' : '') + (picked ? ' is-picked' : '') + (relatedIds.includes(item.id) ? ' is-related' : ''), 'aria-pressed': picked, 'data-part': item.id,
                  'data-recommended-slot': rec || '',
                  title: `${item.title}\n${item.id}${item.version ? ' · v' + item.version : ''}${item.heart ? '\n★ 心脏插件：记忆与上下文的核心' : ''}${recTitle ? '\n推荐位置：' + recTitle + (runtime ? '' : '（近似建议）') : ''}${item.trinket ? '\n腰间饰品候选' : ''}${item.description ? '\n' + item.description : ''}`,
                  onClick: event => { event.stopPropagation(); selectPart(item.id) },
                  onDoubleClick: event => { event.stopPropagation(); autoPlace(item.id) },
                  onDragStart: event => {
                    event.stopPropagation()
                    event.dataTransfer.setData('text/plain', item.id)
                    event.dataTransfer.effectAllowed = 'move'
                    set({ dragId: item.id, selected: null, relatedIds: [], relationInfo: null })
                  },
                  onDragEnd: () => set({ dragId: null }),
                },
                  h('i', { className: 'lr-chip-mark', 'aria-hidden': true }, item.trinket ? '✦' : '·'),
                  h('span', { className: 'lr-chip-title' }, item.title),
                  item.heart && h('span', { className: 'lr-chip-heart', 'aria-hidden': true }, '★'),
                  recTitle && h('span', { className: 'lr-chip-rec', title: runtime ? '推荐位置：点中央角色或拖到那里启用并放好' : '推荐位置（近似建议）：点中央角色或拖到那里自动就位' }, '→ ' + recTitle),
                )
              }),
          ),
        )
      }

      function PlanRail({ catalog, layout, plan, planSlot, planNotice, leftView, set, togglePlan, confirmPlan }) {
        const runtime = Boolean(catalog.runtime)
        const [openSlot, setOpenSlot] = useState(planSlot || 'head')
        const placedCount = catalog.items.filter(item => layout[item.id]).length
        const summary = planSummary(catalog, layout, plan)
        const plannedCount = catalog.items.filter(item => plan && plan[item.id]).length
        const toggleGroup = slotId => {
          const next = openSlot === slotId ? null : slotId
          setOpenSlot(next)
          set({ planSlot: slotId, orbitSlot: next })
        }
        return h('aside', { className: 'lr-rail' },
          h('div', { className: 'lr-tabs', role: 'tablist', 'aria-label': '左侧工具' },
            h('button', { type: 'button', role: 'tab', 'aria-selected': leftView === 'plan', className: 'lr-tab' + (leftView === 'plan' ? ' is-on' : ''), onClick: () => set({ leftView: 'plan' }) }, '位置预选'),
            h('button', { type: 'button', role: 'tab', 'aria-selected': leftView === 'tray', className: 'lr-tab' + (leftView === 'tray' ? ' is-on' : ''), onClick: () => set({ leftView: 'tray' }) }, (runtime ? '已停用插件 ' : '零件托盘 ') + (catalog.items.length - placedCount)),
          ),
          openSlot !== undefined && null,
          leftView === 'plan' && h('section', { className: 'lr-plan', 'aria-label': '各部位位置预选' },
            h('div', { className: 'lr-plan-head' },
              h('b', null, '位置预选'),
              h('span', null, runtime
                ? '只列当前或预选在本部位的插件；要启用并放进此部位、或换位，点组内「＋ 启用并加到此部位」。已停用的也可从「已停用插件」一栏直接拖进来。这里只是预选，点底部按钮才会改 DSH。'
                : '只列当前或预选在本部位的零件；要新增预选装入或换位，点组内「＋ 加零件到此部位」。待装的也可去「零件托盘」直接拖，或交给中央鲸鱼按推荐自动就位。'),
            ),
            h('div', { className: 'lr-plan-list' },
              ...catalog.slots.map(slot => {
                const entries = planEntries(catalog, layout, plan, slot.id)
                const candidates = planCandidates(catalog, layout, plan, slot.id)
                const actualIds = entries.filter(item => layout[item.id] === slot.id)
                const wantedIds = entries.filter(item => plan && plan[item.id] === slot.id)
                const dirty = actualIds.length !== wantedIds.length || actualIds.some(item => !wantedIds.includes(item))
                const opened = openSlot === slot.id
                return h('div', { key: slot.id, className: 'lr-plan-group' + (opened ? ' is-open' : ''), 'data-plan-group': slot.id },
                  h('button', { type: 'button', className: 'lr-plan-grouphead', 'aria-expanded': opened, onClick: () => toggleGroup(slot.id) },
                    h('span', { className: 'lr-plan-dot', style: { background: SLOT_COLORS[slot.id] || '#6f9abb' } }),
                    h('span', { className: 'lr-plan-gname' }, slot.title),
                    h('span', { className: 'lr-plan-arrow' }, opened ? '▾' : '▸'),
                    h('span', { className: 'lr-plan-spacer' }),
                    h('span', { className: 'lr-plan-badge' + (dirty ? ' is-changed' : '') }, dirty ? `${actualIds.length} → ${wantedIds.length} 件` : `${actualIds.length} 件`),
                  ),
                  opened && h('div', { className: 'lr-plan-options' },
                    ...entries.map(item => {
                      const actual = layout[item.id] || null
                      const desired = plan && Object.prototype.hasOwnProperty.call(plan, item.id) ? plan[item.id] || null : actual
                      const checked = desired === slot.id
                      const leaving = !checked && actual === slot.id
                      const willRemove = leaving && !desired
                      const willMoveOut = leaving && Boolean(desired)
                      const willInstall = checked && actual !== slot.id && !actual
                      const willMove = checked && actual !== slot.id && Boolean(actual)
                      const note = checked
                        ? (actual === slot.id ? '在位' : actual ? '将移入' : (runtime ? '将启用' : '将装入'))
                        : (willRemove ? (runtime ? '将停用' : '将卸下') : (willMoveOut ? '将移往' + slotTitleOf(catalog, desired) : ''))
                      return h('button', {
                        type: 'button', key: item.id,
                        className: 'lr-plan-opt' + (checked ? ' is-on' : '') + (willInstall ? ' is-will-install is-bold' : '') + (willRemove ? ' is-will-remove' : '') + ((willMove || willMoveOut) ? ' is-will-move' : ''),
                        role: 'checkbox', 'aria-checked': checked, 'data-plan-part': item.id, 'data-plan-slot': slot.id,
                        onClick: event => { event.stopPropagation(); togglePlan(item.id, slot.id) },
                      },
                        h('span', { className: 'lr-plan-check', 'aria-hidden': true }, checked ? '✓' : (willRemove ? '−' : '')),
                        h('span', { className: 'lr-plan-optname' }, item.title),
                        note && h('span', { className: 'lr-plan-optnote' }, note),
                      )
                    }),
                    candidates.length > 0 && h('details', { className: 'lr-plan-add' },
                      h('summary', null, (runtime ? '＋ 启用并加到此部位' : '＋ 加零件到此部位') + `（${candidates.length} 个可选）`),
                      h('div', { className: 'lr-plan-add-list' },
                        ...candidates.map(item => {
                          const actual = (layout && layout[item.id]) || null
                          const fit = planCandidateFit(catalog, layout, slot.id, item)
                          const actionTitle = actual
                            ? `预选：从「${slotTitleOf(catalog, actual)}」换到「${slot.title}」；确认前不改 DSH`
                            : (runtime ? `预选：启用并放进「${slot.title}」；确认前不会改动 DSH` : `预选：装进「${slot.title}」；确认前不会落盘`)
                          return h('button', {
                            type: 'button', key: item.id,
                            className: 'lr-plan-candidate' + (fit ? ' is-fit-here' : ''),
                            'data-plan-add': item.id, 'data-plan-target': slot.id, 'data-plan-fit': fit ? '1' : undefined,
                            title: fit ? `${actionTitle}（它的推荐位置就是「${slot.title}」）` : actionTitle,
                            onClick: event => { event.stopPropagation(); togglePlan(item.id, slot.id) },
                          },
                            h('span', null, '＋ ' + item.title),
                            h('small', null, fit ? '★ 推荐此位' : (actual ? slotTitleOf(catalog, actual) : (runtime ? '已停用' : '待装'))),
                          )
                        }),
                      ),
                    ),
                  ),
                )
              }),
            ),
            h('div', { className: 'lr-plan-current' }, summary.total
              ? (runtime
                ? `预选后合计 ${plannedCount} 个启用，待改动 ${summary.total} 项：启用 ${summary.install} · 停用 ${summary.remove} · 换位 ${summary.move}`
                : `预选后合计 ${plannedCount} 件，将改动 ${summary.total} 件：装入 ${summary.install} · 移出 ${summary.remove} · 换位 ${summary.move}`)
              : `预选与当前一致，共 ${plannedCount} 件；尚未改动。`),
            h('div', { className: 'lr-plan-actions' },
              h('button', {
                type: 'button', className: 'lr-btn lr-btn-gold lr-btn-primary', id: 'lr-confirm-plan', disabled: ui.busy || ui.loading, onClick: confirmPlan,
                title: runtime ? '按列表逐项调用本机 DSH 启停；任一项失败会停下并如实报告' : '一次性应用所有预选改动，然后请重新运行兼容性检测',
              }, runtime
                ? (summary.total ? `确认启停并摆放（${summary.total} 项）` : '没有待确认的改动')
                : (summary.total ? `确定如此进行装配（${summary.total} 项）` : '确定如此进行装配')),
            ),
            planNotice && h('div', { className: 'lr-plan-msg', role: 'status' },
              h('span', null, planNotice),
              h('button', { type: 'button', title: '关闭提示', onClick: () => set({ planNotice: '' }) }, '×'),
            ),
          ),
          leftView === 'tray' && h(Tray, { catalog, layout, selected: ui.selected, relatedIds: ui.relatedIds, set, movePart, selectPart, query: ui.query }),
        )
      }

      function RackModal() {
        const s = useUi()
        useEffect(() => {
          if (s.open && !s.catalog && !s.loading) loadCatalog()
        }, [s.open])
        useEffect(() => {
          if (!s.open) return
          const onKey = event => { if (event.key === 'Escape') set({ open: false, selected: null, dragId: null, relatedIds: [], relationInfo: null }) }
          window.addEventListener('keydown', onKey)
          return () => window.removeEventListener('keydown', onKey)
        }, [s.open])
        if (!s.open) return null
        const cat = s.catalog
        const layout = s.layout || {}
        const result = s.result
        const runtime = Boolean(cat && cat.runtime)
        const enabledCount = cat ? cat.items.filter(item => item.enabled === true).length : 0
        const disabledCount = cat ? cat.items.length - enabledCount : 0
        const placedCount = cat ? cat.items.filter(item => layout[item.id]).length : 0
        const trayCount = cat ? cat.items.length - placedCount : 0
        const selectedTitle = s.selected && cat ? titleOf(cat, s.selected) : ''
        let coreState = '', coreText = 'DSH 机体 · 等待检测', coreTone = ''
        if (result) {
          const sum = result.summary
          coreState = sum.redPairs ? 'red' : sum.yellowPairs ? 'yellow' : (sum.exemptPairs ? 'exempt' : 'green')
          coreText = sum.redPairs ? `${sum.redPairs} 组同槽冲突待处理` : sum.yellowPairs ? `${sum.yellowPairs} 组跨槽冲突需留意` : (sum.exemptPairs ? `没有未豁免冲突 · 已豁免 ${sum.exemptPairs} 组` : '全部检查通过')
          coreTone = coreState
        }
        const autoSlot = (s.dragId || s.selected) ? recommendedSlotOf(cat, s.dragId || s.selected) : null
        const selectedRec = s.selected ? recommendedSlotOf(cat, s.selected) : null
        const centerName = s.view.mode === 'grid' ? '中央鲸鱼' : '中央大肥鱼'
        const mismatches = cat ? placementMismatches(cat, layout) : []
        const body = !cat
          ? h('div', { className: 'lr-loading' }, s.error || '正在读取本机插件目录…')
          : h('div', { className: 'lr-main' },
            h(PlanRail, { catalog: cat, layout, plan: s.plan, planSlot: s.planSlot, planNotice: s.planNotice, leftView: s.leftView, orbitSlot: s.orbitSlot, set, togglePlan, confirmPlan }),
            h('div', { className: 'lr-stage' },
              s.view.mode === 'grid' ? h('div', { className: 'lr-grid' },
                ...(() => {
                  const nodes = []
                  for (const slotId of SLOT_ORDER) {
                    const slot = cat.slots.find(entry => entry.id === slotId)
                    if (!slot) continue
                    const ids = cat.items.filter(item => layout[item.id] === slotId).map(item => item.id)
                    const status = slotStatus(result, ids)
                    const canOpen = Boolean(s.selected)
                    const wrongs = mismatches.filter(entry => entry.actual === slotId)
                    nodes.push(h('section', {
                      key: slotId, 'data-slot': slotId, 'aria-label': `${slot.title} ${slot.role}${slot.focus ? '：' + slot.focus : ''}`,
                      className: 'lr-bay' + (status ? ' is-' + status : '') + (canOpen ? ' lr-can-open' : '') + (wrongs.length ? ' has-misplaced' : ''),
                      onClick: () => { if (ui.selected) movePart(ui.selected, slotId) },
                      onDragOver: event => { if (ui.dragId) { event.preventDefault(); event.dataTransfer.dropEffect = 'move' } },
                      onDrop: event => {
                        event.preventDefault()
                        const id = event.dataTransfer.getData('text/plain') || ui.dragId
                        if (id) movePart(id, slotId)
                      },
                    },
                      h('i', { className: 'lr-bay-bg' }),
                      h('header', { className: 'lr-bay-head' },
                        h('span', { className: 'lr-bay-code' }, slot.code),
                        h('span', { className: 'lr-bay-name' }, slot.title),
                        h('span', { className: 'lr-bay-role', title: slot.focus ? '部位用途：' + slot.focus : undefined }, slot.role),
                        h('span', { className: 'lr-bay-count' + (wrongs.length ? ' has-wrong' : ''), title: wrongs.length ? `放错 ${wrongs.length} 件` : undefined }, ids.length + ' 件' + (wrongs.length ? ` · 错${wrongs.length}` : '')),
                      ),
                      h('div', { className: 'lr-bay-focus', title: slot.focus ? '部位用途：' + slot.focus : undefined }, slot.focus || ''),
                      h('div', { className: 'lr-bay-chips' },
                        ids.length === 0
                          ? h('div', { className: 'lr-bay-empty' }, canOpen ? '点这里，把选中的零件装进来' : '空位 · 从左侧拖一枚零件进来')
                          : ids.map(id => {
                            const item = cat.items.find(entry => entry.id === id)
                            const mark = result ? result.marks[id] : ''
                            const picked = s.selected === id
                            const symbol = mark === 'red' ? '✕' : mark === 'yellow' ? '!' : mark === 'exempt' ? '免' : mark === 'green' ? '✓' : '·'
                            const expected = strictRecommendedSlotOf(cat, id)
                            const misplaced = Boolean(expected && expected !== slotId)
                            return h('button', {
                              type: 'button', key: id, draggable: true,
                              className: 'lr-chip' + (mark ? ' is-' + mark : '') + (item.heart ? ' is-heart' : '') + (picked ? ' is-picked' : '') + (s.relatedIds.includes(id) ? ' is-related' : '') + (misplaced ? ' is-misplaced' : ''),
                              'aria-pressed': picked, 'data-part': id,
                              title: `${item.title}\n${item.id}${item.version ? ' · v' + item.version : ''}${item.heart ? '\n★ 心脏插件：记忆与上下文的核心' : ''}${item.description ? '\n' + item.description : ''}${misplaced ? `\n放错部位：应放「${slotTitleOf(cat, expected)}」（${slotFocusOf(cat, expected)}）` : ''}`,
                              onClick: event => { event.stopPropagation(); selectPart(id) },
                              onDragStart: event => {
                                event.stopPropagation()
                                event.dataTransfer.setData('text/plain', id)
                                event.dataTransfer.effectAllowed = 'move'
                                set({ dragId: id, selected: null, relatedIds: [], relationInfo: null })
                              },
                              onDragEnd: () => set({ dragId: null }),
                            },
                              h('i', { className: 'lr-chip-mark', 'aria-hidden': true }, symbol),
                              h('span', { className: 'lr-chip-title' }, item.title),
                              item.heart && h('span', { className: 'lr-chip-heart', 'aria-hidden': true }, '★'),
                              misplaced && h('span', { className: 'lr-chip-wrong' }, '应放「' + slotTitleOf(cat, expected) + '」'),
                            )
                          }),
                      ),
                    ))
                  }
                  nodes.push(h('div', {
                    key: 'core', className: 'lr-core' + (autoSlot ? ' lr-can-open' : ''), role: 'button', tabIndex: 0,
                    'aria-label': autoSlot ? `按推荐把「${titleOf(cat, s.dragId || s.selected)}」放进「${slotTitleOf(cat, autoSlot)}」` : 'DSH 机体（先选一枚零件，再按回车自动就位）',
                    title: autoSlot ? `点击或松手：按推荐放进「${slotTitleOf(cat, autoSlot)}」` : '把选中的零件拖到这里，按推荐位置自动就位',
                    onClick: () => { if (ui.selected) autoPlace(ui.selected) },
                    onKeyDown: event => {
                      if (event.target !== event.currentTarget) return
                      if (event.key !== 'Enter' && event.key !== ' ') return
                      event.preventDefault()
                      if (ui.selected) autoPlace(ui.selected)
                    },
                    onDragOver: event => { if (ui.dragId) { event.preventDefault(); event.dataTransfer.dropEffect = 'move' } },
                    onDrop: event => {
                      event.preventDefault()
                      const id = event.dataTransfer.getData('text/plain') || ui.dragId
                      if (id) autoPlace(id)
                    },
                  },
                    h('i', { className: 'lr-orbit one' }), h('i', { className: 'lr-orbit two' }),
                    h('div', { className: 'lr-core-mark' }, h('img', { src: '/dsh-loadout-rack/api/emblem', alt: 'DeepSeek Harness 鲸鱼图标', draggable: false })),
                    h('div', { className: 'lr-core-name' }, 'DEEPSEEK HARNESS'),
                    h('div', { className: 'lr-core-state ' + coreTone }, h('i'), coreText),
                    h('div', { className: 'lr-core-hint' }, autoSlot ? `松手 → 自动放进「${slotTitleOf(cat, autoSlot)}」` : '拖到这里 · 按推荐自动就位'),
                  ))
                  return nodes
                })(),
          ) : h(OrbitStage, {
            catalog: cat, layout, result, relatedIds: s.relatedIds, movePart, set, selectPart, autoPlace, view: s.view, orbitSlot: s.orbitSlot,
              }),
              h('footer', { className: 'lr-foot' },
                h('div', { className: 'lr-foot-hint' },
                  s.selected
                    ? h('span', null, '已拿起 ', h('b', null, '「' + selectedTitle + '」'), selectedRec ? `：推荐放进「${slotTitleOf(cat, selectedRec)}」；点${centerName}自动就位，也可点/拖到任意部位手动放。` : '：点一个部位装进去，或拖拽；点它本身可取消。')
                    : (runtime
                      ? `先点一枚零件、再点目标部位，也可以直接拖拽；拖到${centerName}会按推荐位置自动就位。拖进或拖出部位会启用/停用本机插件，需要 DSH 确认、可能失败；已启用插件之间换位只改本地摆放。`
                      : `先点一枚零件、再点目标部位；也可以直接拖拽。拖到${centerName}，按推荐位置自动就位。把零件放到别的槽里，永远不报错。`),
                ),
                h('div', { className: 'lr-legend', 'aria-label': '检测结果图例' },
                  h('span', null, h('i', { className: 'green' }), '无冲突'),
                  h('span', null, h('i', { className: 'red' }), '同部位冲突'),
                  h('span', null, h('i', { className: 'yellow' }), '跨部位冲突'),
                  h('span', null, h('i', { className: 'exempt' }), '已豁免（不计冲突）'),
                  h('span', null, h('i', { className: 'wrong' }), '放错部位'),
                  h('span', null, h('i'), '待检测'),
                ),
              ),
              mismatches.length > 0 && h('div', { className: 'lr-misplaced', id: 'lr-misplaced', role: 'status', 'aria-live': 'polite' },
                h('div', { className: 'lr-misplaced-head' },
                  h('b', null, `放错部位 ${mismatches.length} 件`),
                  h('span', null, '橙色虚线标出。它们已经启用，只是不在推荐的功能区；点「放回推荐位」只移动摆放，不改启停。'),
                ),
                h('div', { className: 'lr-misplaced-list' },
                  ...mismatches.map(entry => {
                    const expectedTitle = slotTitleOf(cat, entry.expected)
                    const actualTitle = slotTitleOf(cat, entry.actual)
                    const focus = slotFocusOf(cat, entry.expected)
                    return h('span', { key: entry.id, className: 'lr-misplaced-item' },
                      h('b', null, entry.title),
                      h('span', { title: focus ? `「${expectedTitle}」用于：${focus}` : undefined }, `现在「${actualTitle}」→ 应放「${expectedTitle}」`),
                      h('button', {
                        type: 'button', disabled: s.busy || s.loading,
                        title: `把「${entry.title}」放回推荐部位「${expectedTitle}」；只改摆放位置，不改动 DSH 启停`,
                        onClick: event => { event.stopPropagation(); autoPlace(entry.id) },
                      }, '放回推荐位'),
                    )
                  }),
                ),
              ),
              s.relationInfo && s.relationInfo.groups.length > 0 && h('div', { className: 'lr-relinfo', role: 'status' },
                h('div', { className: 'lr-relinfo-head' },
                  h('b', null, '正在看「' + titleOf(cat, s.relationInfo.id) + '」'),
                  h('span', null, s.relatedIds.length ? `同时标出 ${s.relatedIds.length} 枚相关零件` : '没有登记相关零件'),
                  h('button', { type: 'button', onClick: () => set({ relatedIds: [], relationInfo: null }) }, '取消高亮'),
                ),
                ...s.relationInfo.groups.map((g, index) => {
                  const isRule = g.kind === 'conflict'
                  const ruleId = isRule ? (g.ruleId || '') : ''
                  const waived = isRule && s.exemptions.includes(ruleId)
                  const kindLabel = g.kind === 'order' ? '人工先后参考' : g.kind === 'compat' ? '人工关联参考' : '静态冲突规则'
                  const note = isRule ? (waived ? '已人工豁免：本规则不再为这对插件报警；插件未改动，修复也未由本工具验证。' : '两件同时装入时按原红/黄规则着色；若人工确认已处理，可豁免这条规则。') : g.note
                  return h('div', { className: 'lr-relinfo-group' + (waived ? ' is-waived' : ''), key: g.id || ('g' + index) },
                    h('em', null, kindLabel),
                    h('strong', null, g.title),
                    h('small', null, g.members.map(id => { const member = cat.items.find(item => item.id === id); return member ? member.title : id }).join(g.kind === 'order' ? ' → ' : ' ↔ ')),
                    h('small', null, '· ' + note),
                    isRule && h('button', { type: 'button', title: waived ? '撤销豁免，让这条规则重新参与检测' : '人工确认已处理；只停用本条静态规则，不改插件也不验证修复', onClick: event => { event.stopPropagation(); toggleExemption(ruleId) } }, waived ? '撤销豁免' : '豁免此规则'),
                  )
                }),
              ),
              h(DetectionReport, { catalog: cat, result, exemptions: s.exemptions, onToggle: toggleExemption, misplaced: mismatches.length }),
            ),
          )
        return ReactDOM.createPortal(h('div', {
          className: 'lr-scrim',
          onMouseDown: event => { if (event.target === event.currentTarget) set({ open: false, selected: null, dragId: null, relatedIds: [], relationInfo: null }) },
        }, h('div', { className: 'lr-shell lr-rack', role: 'dialog', 'aria-label': 'DSH 装备栏装配台' },
          h('header', { className: 'lr-head' },
            h('div', { className: 'lr-brand' },
              h('div', { className: 'lr-brand-icon' }, h(GuideGlyph, { size: 24 })),
              h('div', null,
                h('div', { className: 'lr-brand-title' }, 'DSH 装备栏'),
                h('div', { className: 'lr-brand-sub' }, runtime ? '本机真实启停 · 同槽红 / 跨槽黄' : '先装配 · 再检测 · 同槽红 / 跨槽黄'),
              ),
            ),
            h('div', { className: 'lr-head-actions' },
              h('div', { className: 'lr-viewbar', role: 'group', 'aria-label': '装配台视图' },
                h('span', { className: 'lr-view-label' }, '视图'),
                h('button', {
                  type: 'button', className: 'lr-view-btn' + (s.view.mode === 'grid' ? ' is-on' : ''), 'aria-pressed': s.view.mode === 'grid',
                  title: '九宫格：八个部位格 + 中央鲸鱼', onClick: () => updateView({ mode: 'grid' }),
                }, '九宫格'),
                h('button', {
                  type: 'button', className: 'lr-view-btn' + (s.view.mode === 'orbit' ? ' is-on' : ''), 'aria-pressed': s.view.mode === 'orbit',
                  title: '立绘环绕：中央大肥鱼立绘 + 八个可展开的部位标题', onClick: () => updateView({ mode: 'orbit' }),
                }, '立绘环绕'),
              ),
              s.view.mode === 'orbit' && h('div', { className: 'lr-sizebar', role: 'group', 'aria-label': '立绘大小' },
                h('span', { className: 'lr-view-label' }, '立绘'),
                ...PORTRAIT_SIZES.map(entry => h('button', {
                  key: entry.id, type: 'button', className: 'lr-size-btn' + (s.view.size === entry.id ? ' is-on' : ''), 'aria-pressed': s.view.size === entry.id,
                  title: `立绘大小：${entry.label}（${entry.height}px 高）`, onClick: () => updateView({ size: entry.id }),
                }, entry.label)),
              ),
              cat && h('span', { className: 'lr-count' }, runtime
                ? h(React.Fragment, null, '已启用 ', h('b', null, enabledCount), ` / ${cat.items.length} 个 · 已停用 ${disabledCount}`)
                : h(React.Fragment, null, '已装 ', h('b', null, placedCount), ` / ${cat.items.length} 件 · 待装 ${trayCount}`)),
              runtime && h('button', {
                type: 'button', className: 'lr-btn lr-btn-ghost lr-sync', id: 'lr-sync', disabled: !cat || s.busy || s.loading, onClick: () => loadCatalog(),
                title: '重新读取本机 DSH 的真实插件状态；不改任何启停',
              }, s.loading ? '同步中…' : '同步本机'),
              h('button', { type: 'button', className: 'lr-btn lr-btn-ghost lr-reset', disabled: !cat || s.busy || s.loading, onClick: resetLayout, title: runtime ? '把已启用的插件按推荐位置重新摆好；不改 DSH 的启停' : '把全部零件恢复到推荐位置并清空检测结果' }, runtime ? '按推荐复位' : '复位预装'),
              h('button', { type: 'button', className: 'lr-btn lr-btn-detect', id: 'lr-detect', disabled: !cat || s.busy || s.loading, onClick: runDetection, title: '按当前摆位执行冲突检测' },
                h('span', { 'aria-hidden': true }, '◇'), '兼容性检测'),
              h('button', { type: 'button', className: 'lr-btn lr-close', disabled: s.busy, title: s.busy ? '正在等待本机 DSH 确认上一次改动' : '收起装配台', onClick: () => { if (!ui.busy) set({ open: false, selected: null, dragId: null, relatedIds: [], relationInfo: null }) } }, '收起'),
            ),
          ),
          (s.busy || (runtime && s.planNotice && s.leftView !== 'plan')) && h('div', {
            className: 'lr-runtime-status' + (s.busy ? ' is-busy' : ''), role: 'status', 'aria-live': 'polite',
            style: { padding: '6px 18px', fontSize: '12px', color: s.busy ? '#ffcf70' : '#9fd8c8', borderBottom: '1px solid rgba(255,255,255,0.08)' },
          },
            h('span', null, s.busy ? (s.planNotice || '正在等待本机 DSH 确认…') : s.planNotice),
            !s.busy && h('button', { type: 'button', title: '关闭提示', style: { marginLeft: '10px', background: 'transparent', border: 0, color: 'inherit', cursor: 'pointer' }, onClick: () => set({ planNotice: '' }) }, '×'),
          ),
          body,
          h('div', { className: 'lr-loading', style: { display: s.error && cat ? 'block' : 'none', padding: '4px 16px 8px', textAlign: 'left', color: '#ff8a8a' } }, s.error),
        )), document.body)
      }

      function SidebarTab() {
        const s = useUi()
        useEffect(() => { if (!s.catalog && !s.loading) loadCatalog() }, [])
        const cat = s.catalog
        const layout = s.layout || {}
        const result = s.result
        const runtime = Boolean(cat && cat.runtime)
        const enabled = cat ? cat.items.filter(item => item.enabled === true).length : 0
        const disabled = cat ? cat.items.length - enabled : 0
        const placed = cat ? cat.items.filter(item => layout[item.id]) : []
        const tray = cat ? cat.items.length - placed.length : 0
        const trinkets = cat ? cat.items.filter(item => item.trinket).length : 0
        const mismatches = cat ? placementMismatches(cat, layout) : []
        return h('div', { className: 'lr-side', 'data-plugin': 'dsh-loadout-rack' },
          h('div', { className: 'lr-side-head' },
            h('div', { className: 'lr-badge' }, h(GuideGlyph, { size: 26 })),
            h('div', null, h('div', { className: 'lr-side-title' }, 'DSH 装备栏'), h('div', { className: 'lr-side-sub' }, runtime ? '本机真实启停 · 装完再验' : '给插件找部位，也把冲突摆到明面')),
          ),
          !cat
            ? h('div', { className: 'lr-side-card' }, s.error
              ? h('small', { className: 'lr-err' }, s.error)
              : h('div', { className: 'lr-side-copy' }, '正在读取本机插件目录…'))
            : h(React.Fragment, null,
              h('div', { className: 'lr-side-card' },
                h('div', { className: 'lr-side-pick' }, runtime
                  ? h(React.Fragment, null, h('strong', null, '真实启停'), h('span', { className: 'lr-side-copy' }, '· 拖入启用 / 拖出停用'))
                  : h(React.Fragment, null, h('strong', null, '装配时不拦截'), h('span', { className: 'lr-side-copy' }, '· 装完再验'))),
                h('div', { className: 'lr-side-copy' },
                  runtime
                    ? `本机 ${cat.items.length} 个外部插件：已启用 ${enabled} 个、已停用 ${disabled} 个，${cat.slots.length} 个部位。摆放只是位置；拖进或拖出部位才会改 DSH 启停，停用不卸载文件。`
                    : `本机 ${cat.items.length} 个插件，${cat.slots.length} 个部位。可以先把零件摆进任意部位；只有点「兼容性检测」，才按规则给出颜色。`,
                ),
                h('div', { className: 'lr-side-actions' },
                  h('button', { type: 'button', className: 'lr-btn lr-btn-gold lr-side-primary', onClick: () => set({ open: true }) }, '打开装配台'),
                  h('button', { type: 'button', className: 'lr-btn', onClick: () => { if (ui.catalog && ui.layout) runDetection(); set({ open: true }) }, title: '打开装配台并立即检测当前摆位' }, '检测'),
                  runtime && h('button', { type: 'button', className: 'lr-btn', id: 'lr-side-sync', disabled: s.loading || s.busy, onClick: () => loadCatalog(), title: '重新读取本机 DSH 的真实启用状态；不改任何启停' }, s.loading ? '同步中…' : '同步'),
                ),
              ),
              h('div', { className: 'lr-side-orbit' },
                h('div', { className: 'lr-side-core' },
                  h('img', { src: '/dsh-loadout-rack/api/emblem', alt: 'DSH', draggable: false }),
                  h('span', null, 'DSH · LOADOUT MAP'),
                ),
                ...cat.slots.map(slot => {
                  const ids = placed.filter(item => layout[item.id] === slot.id).map(item => item.id)
                  const st = slotStatus(result, ids)
                  const wrongs = mismatches.filter(entry => entry.actual === slot.id)
                  return h('div', {
                    key: slot.id, className: 'lr-side-row' + (st ? ' is-' + st : '') + (wrongs.length ? ' has-wrong' : ''),
                    title: `${slot.title} · ${slot.role}${slot.focus ? '：' + slot.focus : ''}${wrongs.length ? `\n放错 ${wrongs.length} 件：` + wrongs.map(entry => `「${entry.title}」应放「${slotTitleOf(cat, entry.expected)}」`).join('；') : ''}`,
                  },
                    h('i', { style: { background: slot.color } }),
                    h('b', null, slot.title),
                    h('span', null, slot.role),
                    h('em', { className: (st || '') + (wrongs.length ? ' wrong' : '') }, ids.length + (runtime ? ' 个' : ' 件') + (wrongs.length ? ` · 错${wrongs.length}` : '')),
                  )
                }),
                mismatches.length > 0 && h('div', { className: 'lr-side-wrong', role: 'status' },
                  `放错部位 ${mismatches.length} 件：` + mismatches.slice(0, 4).map(entry => `「${entry.title}」现在「${slotTitleOf(cat, entry.actual)}」应放「${slotTitleOf(cat, entry.expected)}」`).join('；') + (mismatches.length > 4 ? ' 等（打开装配台查看全部）' : ''),
                ),
              ),
              h('div', { className: 'lr-side-card' },
                h('div', { className: 'lr-side-pick' }, h('strong', null, result ? '这次检测：' : '状态：待检测')),
                h('div', { className: 'lr-side-copy' },
                  result
                    ? `无冲突 ${result.summary.clear} 件；同部位冲突 ${result.summary.redPairs} 组（红）；跨部位冲突 ${result.summary.yellowPairs} 组（黄）；已人工豁免 ${result.summary.exemptPairs || 0} 组（不计冲突）。`
                    : '颜色只在检测后出现：红=同一部位冲突，黄=不同部位但相冲，绿=无冲突；豁免只停用该条静态规则。',
                ),
                h('div', { className: 'lr-side-copy', style: { marginTop: '7px', color: '#7f9bb1' } },
                  runtime
                    ? `已停用 ${disabled} 个，其中腰间饰品候选 ${trinkets} 个。饰品不占功能部位。`
                    : `待装 ${tray} 件，其中腰间饰品候选 ${trinkets} 件。饰品不占功能部位。`,
                ),
              ),
              h('div', { className: 'lr-side-foot' },
                h('span', null, '◈'),
                h('span', null, runtime
                  ? '读取本机 DSH 真实插件状态 · 拖入启用 / 拖出停用（不卸载文件）· 只影响本机 profile'
                  : '只读本机插件清单 · 纯前端装配与规则检测 · 不改安装、不调用模型、数据只留本机'),
              ),
            ),
        )
      }

      const OverlayHost = function () { return h(RackModal) }
      OverlayHost.displayName = 'LoadoutRackOverlayHost'

      return {
        name: 'dsh-loadout-rack',
        inject: ['slots', 'sidebarRight', 'sidebarRightTabs'],
        // Pure state hooks for the regression suite in test/. The host ignores this field.
        __test: {
          defaultLayout,
          movePart,
          resetLayout,
          runDetection,
          cleanPlan,
          planSummary,
          planEntries,
        planCandidates,
        planCandidateFit,
        recommendedSlotOf,
        strictRecommendedSlotOf,
        slotTitleOf,
          slotFocusOf,
          placementMismatches,
          autoPlace,
          togglePlan,
          confirmPlan,
          loadCatalog,
          linkOrbit,
          relationsFor,
          selectPart,
          normalizeExemptions,
          readExemptions,
          saveExemptions,
          normalizeView,
          readSavedView,
          saveView,
          updateView,
          ORBIT_NODES,
          ART_STAGE,
          ART_SOURCE,
          PORTRAIT_SIZES,
          orbitAnchor,
          orbitLeader,
          orbitPopoverPlacement,
          orbitRelatedSlots,
          evaluateLoadout,
          toggleExemption,
          getState: () => ({
            open: ui.open, selected: ui.selected, dragId: ui.dragId,
            catalog: ui.catalog,
            relatedIds: [...ui.relatedIds], relationInfo: ui.relationInfo,
            plan: ui.plan ? { ...ui.plan } : null, planNotice: ui.planNotice, leftView: ui.leftView,
            layout: ui.layout ? { ...ui.layout } : null,
            exemptions: [...ui.exemptions],
            view: { ...ui.view },
            orbitSlot: ui.orbitSlot,
            result: ui.result, busy: ui.busy, loading: ui.loading, error: ui.error,
          }),
          setState: patch => set(patch),
        },
        apply(ctx) {
          injectStyle()
          ctx.inject(['sidebarRight', 'sidebarRightTabs'], owner => {
            const tabs = owner.sidebarRightTabs
            owner.effect(() => tabs.register({
              id: TAB_KIND,
              kind: TAB_KIND,
              priority: 'extension',
              title: () => 'DSH 装备栏',
              guide: [{
                id: TAB_KIND,
                order: 47,
                title: () => 'DSH 装备栏',
                icon: GuideGlyph,
                description: () => '先装配，再检测：八个部位与腰间饰品，冲突一眼可见。',
              }],
            }), 'dsh-loadout-rack.tab')
            owner.slots.inject('sidebar.right.pane.tab', () => owner.slots.register({
              name: 'sidebar.right.pane.tab', key: TAB_KIND, label: 'DSH 装备栏', locale: TAB_KIND,
            }, SidebarTab))
          })
          ctx.inject(['slots'], slotCtx => {
            slotCtx.effect(() => slotCtx.slots.register({
              name: 'shell.overlay', id: 'dsh-loadout-rack-overlay', order: 122, label: 'DSH 装备栏装配台',
            }, OverlayHost))
          })
        },
      }
    },
  })
})()
