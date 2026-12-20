import Konva from 'konva'
import { rectanglePoints, type EditorLayer, type LayerGeometry, type DesignRegion, type Point } from '@toprefs-customizer/design-core'
import type { PreviewAsset } from './image-preview'
type Backdrop = 'shirt' | 'whistle' | HTMLImageElement

// 示意图坐标只参与显示。各区域在商品上的定位与图层、命中框使用同一个变换。
function productBackdrop(image: Backdrop, region: DesignRegion, color: string) {
  if (typeof image !== 'string') {
    // 快照不提供生产定位，练习区域居中并保持图片比例。
    const scale = 220 / Math.min(image.naturalWidth, image.naturalHeight)
    const width = image.naturalWidth * scale
    const height = image.naturalHeight * scale
    const x = (width - region.widthMm) / 2
    const y = (height - region.heightMm) / 2
    const art = new Konva.Image({ image, x: -x, y: -y, width, height, fill: color, listening: false })
    return { art, frame: { width, height, x, y } }
  }
  const shirt = image === 'shirt'
  const small = region.id === 'front-small'
  const back = region.id === 'back-notch'
  const frame = shirt
    ? { width: 260, height: 244, x: small ? 143 : 80, y: small ? 56 : 96 }
    : { width: 300, height: 180, x: small ? 225 : 46, y: small ? 49 : 56 }
  const art = new Konva.Group({ x: -frame.x, y: -frame.y, listening: false })
  const shade = 'rgba(0, 10, 32, 0.22)'
  const trim = color === '#ffffff' || color === '#ebebeb' ? '#334155' : '#f8fafc'
  const panel = (data: string, fill: string, stroke?: string, strokeWidth = 1) => {
    art.add(new Konva.Path({ data, fill, stroke, strokeWidth, lineJoin: 'round' }))
  }
  if (shirt) {
    const body = 'M100 6 Q130 16 160 6 L207 22 Q215 25 220 33 L257 94 L215 119 L194 87 Q191 143 197 232 Q130 243 63 232 Q69 143 66 87 L45 119 L3 94 L40 33 Q45 25 53 22 Z'
    panel(body, color, shade)
    panel('M53 22 Q68 49 66 87 L45 119 L3 94 L40 33 Q45 25 53 22 M207 22 Q192 49 194 87 L215 119 L257 94 L220 33 Q215 25 207 22', 'rgba(0,12,38,0.13)')
    panel('M66 86 L78 114 L70 104 Q78 162 72 231 L63 232 Q69 143 66 86 M194 86 L182 114 L190 104 Q182 162 188 231 L197 232 Q191 143 194 86', shade)
    panel('M63 227 Q130 238 197 227 M54 23 Q68 49 66 87 M206 23 Q192 49 194 87', 'transparent', shade, 1.1)
    panel('M8 87 L49 111 M252 87 L211 111', 'transparent', trim, 3.2)
    panel('M12 81 L53 105 M248 81 L207 105', 'transparent', trim, 1)
    panel('M56 24 L97 10 M204 24 L163 10', 'transparent', trim, 2.5)
    panel(back ? 'M99 6 Q130 16 161 6 Q130 31 99 6' : 'M99 6 Q130 16 161 6 Q155 33 130 39 Q105 33 99 6', shade, shade)
    panel(back ? 'M99 6 Q130 31 161 6' : 'M99 6 Q105 33 130 39 Q155 33 161 6', 'transparent', trim, 4)
    panel('M81 212 Q104 224 130 221 L93 222 Z M170 195 L187 183 L185 189 Z', 'rgba(255,255,255,0.09)')
  } else {
    // 侧视哨体和吹嘴。主区域落在圆形侧板内，小标记位于吹嘴。
    panel('M28 77 C-7 69 -7 123 28 115', 'transparent', '#8794a3', 7)
    panel('M96 14 L141 14 L144 34 L174 34 L180 14 L292 14 L292 79 L174 106 A80 80 0 1 1 96 14 Z', color, shade, 2)
    panel('M180 14 L292 14 L292 26 L177 26 Z M145 34 L174 34 L180 14 L140 14 Z', shade)
    panel('M171 95 L292 70 L292 79 L174 106 Z', 'rgba(127,143,166,0.55)')
    panel('M283 17 V76 M188 32 H276', 'transparent', 'rgba(144,156,172,0.6)', 2.5)
    art.add(new Konva.Circle({ x: 96, y: 96, radius: 72, fill: color, stroke: '#728093', strokeWidth: 4 }))
    art.add(new Konva.Circle({ x: 96, y: 96, radius: 68, fill: 'rgba(128,145,169,0.17)', stroke: shade, strokeWidth: 2 }))
    if (back) panel('M75 39 H117', 'transparent', trim, 2)
  }
  return { art, frame }
}

interface CanvasItem { layer: EditorLayer; geometry: LayerGeometry }
export class RegionCanvasAdapter {
  private stage: Konva.Stage
  private drawing = new Konva.Layer()
  scale = 1
  private offset = { x: 0, y: 0 }
  private nodes = new Map<EditorLayer, Konva.Group>()
  constructor(container: HTMLDivElement) {
    this.stage = new Konva.Stage({ container, width: 100, height: 100 })
    this.stage.add(this.drawing)
  }
  hit(point: Point): string {
    return this.stage.getIntersection(point)?.getParent()?.id() ?? ''
  }
  draw(region: DesignRegion, items: CanvasItem[], assets: Map<string, PreviewAsset>, selectedId: string, color: string, width: number, height: number, zoom: number, readonly: boolean, image?: Backdrop): Point[] {
    let corners: Point[] = []
    this.stage.size({ width, height })
    // 32px margins keep region edges and selection visible at fit; zoom changes viewport only.
    const backdrop = image ? productBackdrop(image, region, color) : undefined
    const frame = backdrop?.frame ?? { width: region.widthMm, height: region.heightMm, x: 0, y: 0 }
    const fit = Math.min(Math.max(1, width - 64) / frame.width, Math.max(1, height - 64) / frame.height)
    this.scale = fit * zoom
    // 从完整商品逐步放大到当前区域，避免小标记区在放大后移出视口。
    const focus = Math.min(1, (zoom - 1) / 2)
    const centerX = (frame.width / 2 - frame.x) * (1 - focus) + region.widthMm / 2 * focus
    const centerY = (frame.height / 2 - frame.y) * (1 - focus) + region.heightMm / 2 * focus
    this.offset = { x: width / 2 - centerX * this.scale, y: height / 2 - centerY * this.scale }
    // Preserve unchanged glyphs and images across pointer moves.
    const previous = this.nodes
    this.nodes = new Map()
    for (const group of previous.values()) group.remove()
    this.drawing.destroyChildren()
    this.drawing.position(this.offset)
    this.drawing.scale({ x: this.scale, y: this.scale })
    const tokens = getComputedStyle(document.documentElement)
    if (backdrop) this.drawing.add(backdrop.art)
    if (!backdrop || !readonly) {
      const outline = region.polygon.flatMap(point => [point.x, point.y])
      if (backdrop) {
        this.drawing.add(new Konva.Line({ points: outline, closed: true, listening: false,
          stroke: 'rgba(0,0,0,0.48)', strokeWidth: 3 / this.scale }))
      }
      this.drawing.add(new Konva.Line({
        points: outline, closed: true, listening: false,
        fill: backdrop ? undefined : color,
        stroke: backdrop ? '#ffffff' : tokens.getPropertyValue('--artboard-line').trim(),
        strokeWidth: 1 / this.scale,
      }))
    }
    for (const item of items) {
      const { layer, geometry } = item
      if (!readonly && layer.id === selectedId) {
        corners = rectanglePoints(layer.xMm, layer.yMm, geometry.widthMm, geometry.heightMm, layer.rotationDeg)
          .map(point => ({ x: point.x * this.scale + this.offset.x, y: point.y * this.scale + this.offset.y }))
      }
      const cached = previous.get(layer)
      if (cached) {
        previous.delete(layer)
        this.nodes.set(layer, cached)
        this.drawing.add(cached)
        continue
      }
      const group = new Konva.Group({ id: layer.id, x: layer.xMm, y: layer.yMm, opacity: layer.opacity })
      this.nodes.set(layer, group)
      const transform = { x: geometry.widthMm / 2, y: geometry.heightMm / 2, offsetX: geometry.widthMm / 2, offsetY: geometry.heightMm / 2, rotation: layer.rotationDeg, scaleX: layer.flipX ? -1 : 1, scaleY: layer.flipY ? -1 : 1 }
      const hit = new Konva.Rect({ ...transform, width: geometry.widthMm, height: geometry.heightMm, fill: 'transparent' })
      group.add(hit)
      if (geometry.outline) {
        for (const glyph of geometry.outline.glyphs) {
          const matrix = [...glyph.matrix]
          matrix[4] -= layer.xMm
          matrix[5] -= layer.yMm
          group.add(new Konva.Path({ data: glyph.path, ...new Konva.Transform(matrix).decompose(), fill: glyph.color, listening: false }))
        }
      } else if (layer.kind === 'image') {
        const asset = assets.get(layer.assetId)
        if (asset) group.add(new Konva.Image({ ...transform, width: geometry.widthMm, height: geometry.heightMm, image: asset.image, listening: false }))
      }
      this.drawing.add(group)
    }
    for (const unused of previous.values()) unused.destroy()
    this.drawing.draw()
    return corners
  }
  destroy(): void { this.stage.destroy() }
}
