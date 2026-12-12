import '@testing-library/jest-dom/vitest'

// jsdom não tem PointerEvent: sem isto, `pointerType`/`clientX` somem dos eventos de ponteiro dos testes (04.3)
if (typeof window !== 'undefined' && !('PointerEvent' in window)) {
  class PointerEventFalso extends MouseEvent {
    pointerType: string
    pointerId: number
    isPrimary: boolean
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init)
      this.pointerType = init.pointerType ?? 'mouse'
      this.pointerId = init.pointerId ?? 1
      this.isPrimary = init.isPrimary ?? true
    }
  }
  Object.assign(window, { PointerEvent: PointerEventFalso })
}
