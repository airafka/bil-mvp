import { getVisitState } from './api'
import type { VisitState } from './domain'
import { type SelectedContainer, withCargoItems } from './orderForm'

export function fillFromVisit(row: SelectedContainer, state: VisitState, railway: boolean): SelectedContainer {
  const filled = {
    ...row, containerVisitStateId: state.id, empty: state.empty,
    zpu: state.zpu.map(seal => railway ? { ...seal } : { zpu: seal.zpu }),
  }
  if (state.empty) return { ...filled, cargoItems: undefined, etsngCodeId: '', weight: '' }
  return withCargoItems(filled, state.cargoItems.map(item => ({
    etsngCodeId: item.etsngCodeId, weight: String(item.wightGross),
    ...(item.wightNet != null && { wightNet: item.wightNet }),
    hazardClassId: item.hazardClassId,
  })))
}

type ResolveSelection = (row: SelectedContainer) => SelectedContainer

// A selection belongs to a row, even if rows are reordered or the same KTK is picked again.
export function selectContainer(id: string, name: string, shipping: boolean, railway: boolean,
  apply: (resolve: ResolveSelection) => void): SelectedContainer {
  const blank: SelectedContainer = { id, name, empty: false, etsngCodeId: '', weight: '' }
  if (!shipping || !id) return blank
  const token = Symbol(id)
  const settle = (result: SelectedContainer) => apply(row => row.visitLookup === token ? result : row)
  getVisitState(id).then(({ state }) => settle(state ? fillFromVisit(blank, state, railway) : blank))
    .catch(() => settle({ ...blank, visitError: `Не удалось загрузить груз и ЗПУ для ${name}. Выберите КТК заново.` }))
  return { ...blank, visitLookup: token }
}
