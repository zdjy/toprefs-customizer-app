import { describe, expect, test } from 'vitest'
import { curveWithin, polygonWithin } from '@toprefs-customizer/design-core'

const region = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 60, y: 80 }, { x: 60, y: 30 }, { x: 40, y: 30 }, { x: 40, y: 80 }, { x: 0, y: 80 }]
describe('complete concave region policy', () => {
  test('rejects a rectangle whose four corners are legal but whose edges bridge the notch', () => {
    expect(polygonWithin([{ x: 20, y: 20 }, { x: 80, y: 20 }, { x: 80, y: 60 }, { x: 20, y: 60 }], region)).toBe(false)
    expect(polygonWithin([{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 80 }, { x: 0, y: 80 }], region)).toBe(true)
  })
  test('checks whole curves, not endpoints, and permits visible content away from the notch', () => {
    expect(curveWithin([{ x: 20, y: 50 }, { x: 50, y: 100 }, { x: 80, y: 50 }], region)).toBe(false)
    expect(curveWithin([{ x: 5, y: 5 }, { x: 10, y: 10 }, { x: 20, y: 5 }], region)).toBe(true)
  })
})
