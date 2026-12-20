import type { Alignment, EditorLayer, HistoryStep } from '@toprefs-customizer/design-core'

const alignments: Record<Alignment, string> = {
  left: '靠左', center: '水平居中', right: '靠右', top: '靠上', middle: '垂直居中', bottom: '靠下',
}

function excerpt(text: string, difference = 0): string {
  const chars = Array.from(text.replaceAll('\n', '↵'))
  const start = Math.max(0, Math.min(difference - 6, chars.length - 16))
  return `「${start ? '…' : ''}${chars.slice(start, start + 16).join('')}${start + 16 < chars.length ? '…' : ''}」`
}

function textChange(before: string, after: string): string {
  const a = Array.from(before)
  const b = Array.from(after)
  let index = 0
  while (index < a.length && a[index] === b[index]) index++
  return `${excerpt(before, index)} → ${excerpt(after, index)}`
}

function position(layer: EditorLayer): string {
  return `(${layer.xMm}, ${layer.yMm})`
}

export function describeStep({ action, before, after }: HistoryStep, regions: Map<string, string>, objectNumbers: ReadonlyMap<string, number>) {
  if (action.kind === 'color') {
    return { title: '修改底板配色', detail: `${before.color} → ${after.color}`, target: '' }
  }
  const oldLayers = before.regions.find(region => region.regionId === action.regionId)!.layers
  const newLayers = after.regions.find(region => region.regionId === action.regionId)!.layers
  const from = oldLayers.findIndex(layer => layer.id === action.layerId)
  const to = newLayers.findIndex(layer => layer.id === action.layerId)
  const previous = oldLayers[from]
  const next = newLayers[to]
  const layer = next ?? previous
  const type = layer.kind === 'text' ? '文字' : '图片'
  const name = layer.kind === 'text' ? excerpt(layer.text) : ''
  const target = `${regions.get(action.regionId)} · 对象 ${objectNumbers.get(action.layerId)} · 第 ${(to < 0 ? from : to) + 1} 层`
  if (action.kind === 'add' || action.kind === 'duplicate' || action.kind === 'remove') {
    const verb = { add: '添加', duplicate: '复制', remove: '删除' }[action.kind]
    return { title: verb + type + name, detail: '', target }
  }
  if (action.kind === 'reorder') {
    return { title: (to > from ? '上移' : '下移') + type + name, detail: `第 ${from + 1} 层 → 第 ${to + 1} 层`, target }
  }
  const changes: { title: string; value: string }[] = []
  let typographyChanged = false
  if (previous.kind === 'text' && next.kind === 'text') {
    for (const [key, title, unit] of [
      ['paragraphSpacingPct', '调整段落间距', '%'], ['letterSpacingPct', '调整文字间距', '%'],
      ['slantDeg', '调整字体倾斜', '°'], ['curveDeg', '调整文字弯曲', '°'],
    ] as const) {
      if (previous[key] === next[key]) continue
      typographyChanged = true
      changes.push({ title, value: (previous[key] ?? 0) + unit + ' → ' + (next[key] ?? 0) + unit })
    }
    if (previous.text !== next.text) changes.push({ title: '修改文字', value: textChange(previous.text, next.text) })
    if (previous.fontSizeMm !== next.fontSizeMm) {
      changes.push({ title: '修改文字大小', value: `${previous.fontSizeMm} → ${next.fontSizeMm} mm` })
    }
    if (previous.color !== next.color) changes.push({ title: '修改文字颜色', value: `${previous.color} → ${next.color}` })
  }
  if (previous.kind === 'image' && next.kind === 'image' && (previous.widthMm !== next.widthMm || previous.heightMm !== next.heightMm)) {
    changes.push({ title: '修改图片尺寸', value: `${previous.widthMm} × ${previous.heightMm} → ${next.widthMm} × ${next.heightMm} mm` })
  }
  if (previous.rotationDeg !== next.rotationDeg) {
    changes.push({ title: `旋转${type}`, value: `${previous.rotationDeg}° → ${next.rotationDeg}°` })
  }
  if (previous.opacity !== next.opacity) {
    changes.push({ title: `修改${type}不透明度`, value: `${previous.opacity} → ${next.opacity}` })
  }
  for (const axis of ['flipX', 'flipY'] as const) {
    if (previous[axis] !== next[axis]) {
      changes.push({ title: `${axis === 'flipX' ? '水平' : '垂直'}翻转${type}`, value: next[axis] ? '关 → 开' : '开 → 关' })
    }
  }
  if (!typographyChanged && (previous.xMm !== next.xMm || previous.yMm !== next.yMm)) {
    const title = action.kind === 'edit' ? `修改${type}位置` : `${type}对齐 · ${alignments[action.kind]}`
    changes.push({ title, value: `${position(previous)} → ${position(next)} mm` })
  }
  const [first, ...rest] = changes
  const title = first?.title ?? `修改${type}`
  return {
    title: title === '修改文字' ? title : title + name,
    detail: [first?.value, ...rest.map(change => `${change.title} ${change.value}`)].join('；'),
    target,
  }
}
