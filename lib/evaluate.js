// Keep these functions in sync with client.js. Exemptions only silence a
// known static rule by id; they never change the layout or the plugins.
export function normalizeExemptions(input, conflicts = []) {
  const valid = new Set(conflicts.map(conflict => conflict.id))
  const raw = Array.isArray(input) ? input : (input && typeof input === 'object' ? Object.keys(input).filter(key => input[key]) : [])
  return Array.from(new Set(raw.filter(id => typeof id === 'string' && valid.has(id))))
}

export function evaluateLoadout(layout, conflicts, items, exemptions = []) {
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
