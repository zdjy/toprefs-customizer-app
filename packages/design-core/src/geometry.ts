export interface Point { x: number; y: number }
// Synthetic millimetre floating-point tolerance, not a production dimension tolerance.
const EPSILON = 1e-7
const cross = (a: Point, b: Point): number => a.x * b.y - a.y * b.x
const subtract = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
const interpolate = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

export function pointWithin(point: Point, polygon: Point[]): boolean {
  let inside = false
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index]
    const b = polygon[(index + 1) % polygon.length]
    const edge = subtract(b, a)
    if (Math.abs(cross(edge, subtract(point, a))) <= EPSILON &&
      point.x >= Math.min(a.x, b.x) - EPSILON && point.x <= Math.max(a.x, b.x) + EPSILON &&
      point.y >= Math.min(a.y, b.y) - EPSILON && point.y <= Math.max(a.y, b.y) + EPSILON) return true
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

function segmentWithin(a: Point, b: Point, polygon: Point[]): boolean {
  if (!pointWithin(a, polygon) || !pointWithin(b, polygon)) return false
  const direction = subtract(b, a)
  const lengthSquared = direction.x ** 2 + direction.y ** 2
  if (lengthSquared <= EPSILON ** 2) return true
  const cuts = [0, 1]
  for (let index = 0; index < polygon.length; index += 1) {
    const c = polygon[index]
    const d = polygon[(index + 1) % polygon.length]
    const edge = subtract(d, c)
    const offset = subtract(c, a)
    const denominator = cross(direction, edge)
    if (Math.abs(denominator) > EPSILON) {
      const t = cross(offset, edge) / denominator
      const u = cross(offset, direction) / denominator
      if (t > 0 && t < 1 && u >= -EPSILON && u <= 1 + EPSILON) cuts.push(t)
    } else if (Math.abs(cross(offset, direction)) <= EPSILON) {
      for (const point of [c, d]) {
        const t = ((point.x - a.x) * direction.x + (point.y - a.y) * direction.y) / lengthSquared
        if (t > 0 && t < 1) cuts.push(t)
      }
    }
  }
  cuts.sort((left, right) => left - right)
  return cuts.every((t, index) => index === 0 || pointWithin(interpolate(a, b, (t + cuts[index - 1]) / 2), polygon))
}

export function polygonWithin(content: Point[], region: Point[]): boolean {
  return content.length > 0 && content.every((point, index) => segmentWithin(point, content[(index + 1) % content.length], region))
}

function convexHull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  const half = (values: Point[]): Point[] => {
    const result: Point[] = []
    for (const point of values) {
      while (result.length >= 2 && cross(subtract(result[result.length - 1], result[result.length - 2]), subtract(point, result[result.length - 1])) <= 0) result.pop()
      result.push(point)
    }
    return result
  }
  const lower = half(sorted)
  const upper = half([...sorted].reverse())
  return [...lower.slice(0, -1), ...upper.slice(0, -1)]
}

/** Bezier convex hull certification; uncertain boundary cases reject rather than sample-and-accept. */
export function curveWithin(points: Point[], region: Point[], depth = 0): boolean {
  if (points.length === 2) return segmentWithin(points[0], points[1], region)
  if (!pointWithin(points[0], region) || !pointWithin(points[points.length - 1], region)) return false
  const hull = convexHull(points)
  if (hull.length === 0 || polygonWithin(hull, region)) return true
  // 16 subdivisions certify small glyph curves while bounding work at an ambiguous boundary.
  if (depth >= 16) return false
  const left = [points[0]]
  const right = [points[points.length - 1]]
  let row = points
  while (row.length > 1) {
    row = row.slice(1).map((point, index) => interpolate(row[index], point, 0.5))
    left.push(row[0])
    right.unshift(row[row.length - 1])
  }
  return curveWithin(left, region, depth + 1) && curveWithin(right, region, depth + 1)
}

export function rectanglePoints(x: number, y: number, width: number, height: number, rotation: number): Point[] {
  const angle = rotation * Math.PI / 180
  return [[0, 0], [width, 0], [width, height], [0, height]].map(([px, py]) => ({
    x: x + width / 2 + Math.cos(angle) * (px - width / 2) - Math.sin(angle) * (py - height / 2),
    y: y + height / 2 + Math.sin(angle) * (px - width / 2) + Math.cos(angle) * (py - height / 2),
  }))
}
