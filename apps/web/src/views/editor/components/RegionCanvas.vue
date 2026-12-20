<script setup lang="ts">
import { rectanglePoints, textAdjustmentLimits, type EditorLayer, type Point } from '@toprefs-customizer/design-core'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useEditorStore } from '@/stores/editor'
import { Button } from '@/components/ui/button'
import { Minus, Plus, Redo2, Scan, Undo2 } from 'lucide-vue-next'
import HistoryPanel from './HistoryPanel.vue'
import { RegionCanvasAdapter } from '../canvas-adapter'

const props = defineProps<{ readonly?: boolean }>()
const emit = defineEmits<{ pick: [] }>()
const editor = useEditorStore()
const container = ref<HTMLDivElement>()
const corners = ref<Point[]>([])
const zoom = ref(1)
let adapter: RegionCanvasAdapter | undefined
let observer: ResizeObserver | undefined
const pointers = new Map<number, { x: number; y: number }>()
let pinchDistance = 0
let pinchZoom = 1
function draw(): void {
  if (!container.value || !editor.region || !editor.document) return
  if (!adapter) return
  corners.value = adapter.draw(editor.region, editor.displayed, editor.assets, editor.selectedId, editor.document.color, container.value.clientWidth, container.value.clientHeight, zoom.value, !!props.readonly, editor.productArt?.image)
}
function zoomTo(value: number): void { zoom.value = Math.max(1, Math.min(3, value)) }
function distance(): number {
  const [a, b] = [...pointers.values()]
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
}
interface Gesture {
  pointerId: number
  layer: EditorLayer
  start: Point
  corners: Point[]
  scale: number
  handle: string
}
let gesture: Gesture | undefined
const bending = ref(false)
function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}
function transform(initial: Gesture, pointer: Point): EditorLayer | undefined {
  const { start, handle, corners, scale, layer } = initial
  const dx = pointer.x - start.x
  const dy = pointer.y - start.y
  if (handle === 'curve' && layer.kind === 'text') {
    // Project CSS pixels onto the starting local up axis, independently of zoom.
    const angle = layer.rotationDeg * Math.PI / 180
    const delta = (dx * Math.sin(angle) - dy * Math.cos(angle)) * (layer.flipY ? -1 : 1)
    const degrees = Math.round((layer.curveDeg ?? 0) + delta)
    const { min, max } = textAdjustmentLimits.curveDeg
    return { ...layer, curveDeg: Math.max(min, Math.min(max, degrees)) }
  }
  if (!dx && !dy) return layer
  if (handle === 'move') return { ...layer, xMm: layer.xMm + dx / scale, yMm: layer.yMm + dy / scale }
  const center = midpoint(corners[0], corners[2])
  if (handle === 'rotate') {
    if (pointer.x === center.x && pointer.y === center.y) return
    const angle = (p: Point): number => Math.atan2(p.y - center.y, p.x - center.x)
    const degrees = layer.rotationDeg + (angle(pointer) - angle(start)) * 180 / Math.PI
    return { ...layer, rotationDeg: (degrees + 540) % 360 - 180 }
  }
  // Project onto the original diagonal, fixing the opposite corner even after rotation.
  const index = Number(handle)
  const fixed = corners[(index + 2) % 4]
  const diagonalX = corners[index].x - fixed.x
  const diagonalY = corners[index].y - fixed.y
  const ratio = 1 + (dx * diagonalX + dy * diagonalY) / (diagonalX ** 2 + diagonalY ** 2)
  if (!Number.isFinite(ratio) || ratio <= 0) return
  const side = (end: Point): number => Math.hypot(end.x - corners[0].x, end.y - corners[0].y) / scale
  const xMm = layer.xMm + (ratio - 1) * ((center.x - fixed.x) / scale - side(corners[1]) / 2)
  const yMm = layer.yMm + (ratio - 1) * ((center.y - fixed.y) / scale - side(corners[3]) / 2)
  return layer.kind === 'image'
    ? { ...layer, xMm, yMm, widthMm: layer.widthMm * ratio, heightMm: layer.heightMm * ratio }
    : { ...layer, xMm, yMm, fontSizeMm: layer.fontSizeMm * ratio }
}
const gripRadius = 12
const grips = computed(() => {
  const points = corners.value
  if (!points.length) return []
  // Space only the SVG targets apart. Scaling still uses the true diagonal and fixed corner.
  const center = midpoint(points[0], points[2])
  const span = (end: Point): number => Math.max(2 * gripRadius, Math.hypot(end.x - points[0].x, end.y - points[0].y))
  const width = span(points[1])
  const height = span(points[3])
  const angle = (editor.preview?.layer ?? editor.selected)?.rotationDeg ?? 0
  return rectanglePoints(center.x - width / 2, center.y - height / 2, width, height, angle)
})
const outline = computed(() => corners.value.map(p => [p.x, p.y].join(',')).join(' '))
const fitLabel = computed(() => editor.productArt ? '适应商品' : '适应区域')
const rotationRadius = 14
const rotation = computed(() => {
  const host = container.value
  const points = grips.value
  if (!points.length || !host) return
  const center = midpoint(points[0], points[2])
  const clamp = (value: number, size: number) => Math.min(size - rotationRadius, Math.max(rotationRadius, value))
  // Start above the layer. If clipping would cover a target, try the other edges.
  const candidates = points.map((point, index) => {
    const next = (index + 1) % points.length
    const anchor = midpoint(corners.value[index], corners.value[next])
    const edge = midpoint(point, points[next])
    const dx = edge.x - center.x
    const dy = edge.y - center.y
    const offset = (rotationRadius + gripRadius + 4) / Math.hypot(dx, dy)
    const x = clamp(edge.x + dx * offset, host.clientWidth)
    const y = clamp(edge.y + dy * offset, host.clientHeight)
    const clearance = Math.min(...[center, ...points].map(p => Math.hypot(x - p.x, y - p.y)))
    return { anchor, x, y, clearance }
  })
  // A highly zoomed layer can extend past every viewport edge.
  return candidates.find(p => p.clearance >= rotationRadius + gripRadius)
    ?? candidates.reduce((best, p) => p.clearance > best.clearance ? p : best)
})
const bendRadius = 22
const bendGrip = computed(() => {
  const host = container.value
  const points = grips.value
  const rotate = rotation.value
  const layer = editor.preview?.layer ?? editor.selected
  if (!host || !rotate || layer?.kind !== 'text' || props.readonly) return
  const center = midpoint(points[0], points[2])
  const clamp = (value: number, size: number) => Math.min(size - bendRadius, Math.max(bendRadius, value))
  const candidates = [2, 1, 3, 0].map(index => {
    const next = (index + 1) % 4
    const anchor = midpoint(corners.value[index], corners.value[next])
    const edge = midpoint(points[index], points[next])
    const dx = edge.x - center.x
    const dy = edge.y - center.y
    // A rotated square target can extend its half-diagonal towards a corner grip.
    const offset = (Math.SQRT2 * bendRadius + gripRadius + 4) / Math.hypot(dx, dy)
    const x = clamp(edge.x + dx * offset, host.clientWidth)
    const y = clamp(edge.y + dy * offset, host.clientHeight)
    // Check the distance from each circular control to the square touch target.
    const clearance = Math.min(...[center, ...points, rotate].map(p => {
      const gapX = Math.max(0, Math.abs(p.x - x) - bendRadius)
      const gapY = Math.max(0, Math.abs(p.y - y) - bendRadius)
      return Math.hypot(gapX, gapY) - (p === rotate ? rotationRadius : gripRadius)
    }))
    return { x, y, anchor, clearance }
  })
  const grip = candidates.find(p => p.clearance >= 0)
    ?? candidates.reduce((best, p) => p.clearance > best.clearance ? p : best)
  const degrees = layer.curveDeg ?? 0
  return { ...grip, label: (degrees > 0 ? '+' : '') + degrees + '°',
    labelX: Math.max(32, Math.min(host.clientWidth - 32, grip.x)),
    labelY: grip.y >= 58 ? grip.y - 35 : grip.y + 35 }
})
function local(event: PointerEvent): Point {
  const box = container.value!.getBoundingClientRect()
  return { x: event.clientX - box.left, y: event.clientY - box.top }
}
function cancel(): void {
  gesture = undefined
  if (bending.value) editor.error = ''
  bending.value = false
  if (!editor.readOnly) editor.discardPreview()
}
function escape(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.isComposing || props.readonly) return
  cancel()
  editor.error = ''
}
function pointerDown(event: PointerEvent): void {
  if (!adapter || event.button !== 0) return
  // 画布上的悬浮提示层不参与图层点选。
  if ((event.target as Element).closest('[data-editor-overlay]')) return
  const host = event.currentTarget as HTMLElement
  host.setPointerCapture(event.pointerId)
  const start = local(event)
  pointers.set(event.pointerId, start)
  if (pointers.size > 1) {
    if (gesture) cancel()
    pinchDistance = distance()
    pinchZoom = zoom.value
    return
  }
  if (props.readonly || !editor.confirmPanel()) return
  const grip = (event.target as Element).closest('[data-grip]')?.getAttribute('data-grip')
  if (!grip) editor.select(adapter.hit(start))
  if (!editor.selected) return
  gesture = { pointerId: event.pointerId, layer: editor.selected, start, corners: corners.value, scale: adapter.scale, handle: grip ?? 'move' }
  bending.value = grip === 'curve'
  editor.dragging = true
}
function pointerMove(event: PointerEvent): void {
  if (!pointers.has(event.pointerId)) return
  const point = local(event)
  pointers.set(event.pointerId, point)
  if (pointers.size === 2 && pinchDistance > 0) {
    zoomTo(pinchZoom * distance() / pinchDistance)
    return
  }
  if (!gesture || gesture.pointerId !== event.pointerId || !editor.dragging) return
  const layer = transform(gesture, point)
  if (layer) editor.previewDrag(layer, bending.value)
}
function pointerUp(event: PointerEvent): void {
  if (!pointers.delete(event.pointerId)) return
  if (pointers.size < 2) pinchDistance = 0
  if (gesture?.pointerId !== event.pointerId) return
  if (event.type === 'pointerup') {
    editor.finishDrag(bending.value)
    bending.value = false
    // 面板会改变画布大小，等手势结束再展开。
    emit('pick')
  } else cancel()
  gesture = undefined
}
watch(() => [editor.displayed, editor.document, editor.selectedId, editor.regionId, editor.productArt, zoom.value], draw, { flush: 'post' })
onMounted(() => {
  if (!container.value) return
  window.addEventListener('keydown', escape)
  adapter = new RegionCanvasAdapter(container.value)
  observer = new ResizeObserver(draw)
  observer.observe(container.value)
  draw()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', escape)
  if (gesture) cancel()
  observer?.disconnect()
  adapter?.destroy()
  pointers.clear()
})
</script>

<template>
  <section class="flex min-h-0 min-w-0 flex-col bg-workspace" aria-label="平面编辑区">
    <div class="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1 text-xs text-canvas-label lg:min-h-12 lg:flex-nowrap lg:py-1.5">
      <span class="whitespace-nowrap font-medium tabular-nums text-foreground">{{ editor.region?.name }} · {{ editor.region?.widthMm }} × {{ editor.region?.heightMm }} mm</span>
      <span class="min-w-0 flex-1 truncate">{{ props.readonly ? (editor.productArt ? '当前区域的图文叠加在模拟商品上，位置和尺寸仅供练习。' : '当前区域平面效果，仅展示同一图文与底板配色，不是真实商品、三维或生产效果。') : '实线内为可设计区域' }}</span>
      <slot name="tabs" />
    </div>
    <div class="workspace-dots relative min-h-16 flex-1 lg:h-96 lg:min-h-80 touch-none overflow-hidden select-none" @pointerdown.capture="pointerDown" @pointermove.capture="pointerMove" @pointerup.capture="pointerUp" @pointercancel.capture="pointerUp" @lostpointercapture="pointerUp">
      <div ref="container" data-testid="editor-canvas" role="img" aria-label="当前区域图文画布，图层与属性可通过下方列表及输入编辑" class="absolute inset-0 touch-none" />
      <svg class="pointer-events-none absolute inset-0 size-full text-foreground" aria-hidden="true">
        <!-- 墨色选中框外加白色描边，红、蓝等深色底板上也能看清；不使用品牌红 -->
        <g v-if="rotation && !props.readonly" class="text-foreground">
          <polygon :points="outline" fill="none" class="stroke-card" stroke-width="4" stroke-linejoin="round" />
          <line :x1="rotation.anchor.x" :y1="rotation.anchor.y" :x2="rotation.x" :y2="rotation.y" class="stroke-card" stroke-width="4" />
          <polygon :points="outline" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
          <line :x1="rotation.anchor.x" :y1="rotation.anchor.y" :x2="rotation.x" :y2="rotation.y" stroke="currentColor" stroke-width="1.5" />
          <g v-if="bendGrip">
            <line :x1="bendGrip.anchor.x" :y1="bendGrip.anchor.y" :x2="bendGrip.x" :y2="bendGrip.y" class="stroke-card" stroke-width="4" />
            <line :x1="bendGrip.anchor.x" :y1="bendGrip.anchor.y" :x2="bendGrip.x" :y2="bendGrip.y" stroke="currentColor" stroke-width="1.5" />
            <g :transform="'translate(' + bendGrip.x + ' ' + bendGrip.y + ')'" data-grip="curve" data-testid="handle-curve" class="pointer-events-auto cursor-ns-resize">
              <title>拖动调整文字弯曲</title>
              <rect x="-22" y="-22" width="44" height="44" fill="transparent" />
              <circle r="12" class="fill-card" stroke="currentColor" stroke-width="1.5" />
              <path d="M-7 3 Q0 -9 7 3" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" />
              <circle cy="-3" r="2.5" fill="currentColor" />
            </g>
            <g v-if="bending" :transform="'translate(' + bendGrip.labelX + ' ' + bendGrip.labelY + ')'">
              <rect x="-28" y="-12" width="56" height="24" rx="6" fill="currentColor" />
              <text text-anchor="middle" y="4" class="fill-card text-xs font-medium tabular-nums" data-testid="curve-angle">{{ bendGrip.label }}</text>
            </g>
          </g>
          <g v-for="(corner, index) in grips" :key="index" :transform="'translate(' + corner.x + ' ' + corner.y + ')'"
             :data-grip="index" :data-testid="'handle-' + index" class="pointer-events-auto" :class="index % 2 ? 'cursor-nesw-resize' : 'cursor-nwse-resize'">
            <circle :r="gripRadius" fill="transparent" />
            <rect x="-7" y="-7" width="14" height="14" rx="3" class="fill-card" />
            <rect x="-5" y="-5" width="10" height="10" rx="2" class="fill-card" stroke="currentColor" stroke-width="2" />
          </g>
          <g :transform="'translate(' + rotation.x + ' ' + rotation.y + ')'" data-grip="rotate" data-testid="handle-rotate" class="pointer-events-auto cursor-grab active:cursor-grabbing">
            <circle :r="rotationRadius" fill="transparent" />
            <circle r="10" fill="currentColor" class="stroke-card" stroke-width="2.5" />
            <path d="M4 -2 A4.5 4.5 0 1 0 4 2 M4 -5 V-2 H1" fill="none" class="stroke-card" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
          </g>
        </g>
      </svg>
      <slot name="overlay" />
    </div>
    <div class="flex shrink-0 items-center justify-between border-t border-border bg-card px-1 py-1 max-lg:[&_button]:size-11 lg:max-xl:[&_button]:px-1.5 max-lg:[&_button]:border-transparent max-lg:[&_button]:px-0 lg:gap-x-2 lg:px-4 lg:py-2">
      <div v-if="!props.readonly" class="flex items-center lg:gap-1">
        <Button variant="ghost" :disabled="!editor.undoCount" title="撤销（Ctrl+Z）" aria-label="撤销" data-testid="undo" @click="editor.travel('undo')"><Undo2 aria-hidden="true" /><span class="max-lg:sr-only">撤销</span></Button>
        <Button variant="ghost" :disabled="!editor.redoCount" title="重做（Ctrl+Y）" aria-label="重做" data-testid="redo" @click="editor.travel('redo')"><Redo2 aria-hidden="true" /><span class="max-lg:sr-only">重做</span></Button>
        <HistoryPanel />
        <span class="text-xs tabular-nums text-muted-foreground max-xl:sr-only" data-testid="history-count">{{ editor.undoCount }} / 50 步</span>
      </div>
      <div class="flex items-center lg:gap-1">
        <Button variant="outline" size="icon" aria-label="缩小视口" title="缩小视口" :disabled="zoom <= 1" @click="zoomTo(zoom - 0.25)"><Minus aria-hidden="true" /></Button>
        <span class="w-10 text-center text-xs tabular-nums max-[320px]:sr-only">{{ Math.round(zoom * 100) }}%</span>
        <Button variant="outline" size="icon" aria-label="放大视口" title="放大视口" :disabled="zoom >= 3" @click="zoomTo(zoom + 0.25)"><Plus aria-hidden="true" /></Button>
        <Button variant="ghost" :aria-label="fitLabel" :title="fitLabel" @click="zoomTo(1)"><Scan aria-hidden="true" /><span class="max-xl:sr-only">{{ fitLabel }}</span></Button>
      </div>
    </div>
  </section>
</template>
