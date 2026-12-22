// What the picker's three modes share: key handling from the filter box, what a click on an object does, and the type chips.
import { useCallback, type KeyboardEvent, type MutableRefObject } from 'react'
import { openSqlInCanvas } from '../ask/canvasAction'
import { describeFunctionSql } from '../shared/scriptAs'
import { useUiStore } from '../store/uiStore'
import { isFunction, type TypeGroup } from './objectTypes'
import { toggleColumns } from './PickColumns'
import { TypeChips } from './PickerFilter'

/** Lets the filter input hand its key presses to the list that is showing. Returns true when it used the key. */
export type KeyNav = MutableRefObject<((e: KeyboardEvent<HTMLInputElement>) => boolean) | null>

/**
 * A click on a table or view opens or closes its column list; adding to the graph is in the row's right-click menu, in the
 * Graph tab. A function has no columns or graph node, so a click puts DESCRIBE FUNCTION in a new query window (not run).
 */
export type OpenHandler = (fullName: string, type?: string | null) => void

export function useOpenHandler(): OpenHandler {
  return useCallback((fullName: string, type?: string | null) => {
    if (isFunction(type)) openSqlInCanvas(describeFunctionSql(fullName))
    else toggleColumns(fullName)
  }, [])
}

/** The type chips, bound to the remembered selection. */
export function PickerTypes({ present }: { present: ReadonlySet<TypeGroup> | null }) {
  const selected = useUiStore((s) => s.pickTypes)
  const setTypes = useUiStore((s) => s.setPickTypes)
  return <TypeChips selected={selected} present={present} onChange={setTypes} />
}
