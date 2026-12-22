// Opens a canvas query window's SQL in the Focus tab.
import type { CanvasWindow } from '../api/types'
import { useCanvasStore } from '../store/canvasStore'
import { useUiStore } from '../store/uiStore'
import { useFocusStore } from './focusStore'

export function openWindowInFocus(win: CanvasWindow): void {
  useFocusStore.getState().openWindow({
    canvas: useCanvasStore.getState().canvasName,
    windowId: win.id,
    title: win.title,
    sql: win.sql ?? '',
  })
  useUiStore.getState().setView('focus')
}
