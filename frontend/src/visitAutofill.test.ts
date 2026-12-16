import { expect, it, vi } from 'vitest'
import { getVisitState } from './api'
import type { VisitState } from './domain'
import { containerPayload, type SelectedContainer } from './orderForm'
import { fillFromVisit, selectContainer } from './visitAutofill'

vi.mock('./api', () => ({ getVisitState: vi.fn() }))

const blank = { id: 'container', name: 'KTK', empty: false, etsngCodeId: '', weight: '' }
const state: VisitState = {
  id: 'source', containerVisitId: 'visit', versionNo: 1, operationType: 'ARRIVAL', occurredAt: '2026-01-01T00:00:00Z',
  empty: false,
  cargoItems: [
    { etsngCodeId: 'a', etsngCodeName: '01', wightGross: 12.345, wightNet: 0, hazardClassId: 'class' },
    { etsngCodeId: 'b', etsngCodeName: '02', wightGross: 3.5 },
  ],
  zpu: [{ zpu: '001', sealTypeId: 'x' }, { zpu: '02', sealTypeId: 'y' }],
}

it('copies all positions and each rail seal, strips types on vehicle orders', () => {
  for (const railway of [false, true]) {
    const payload = containerPayload(fillFromVisit(blank, state, railway), railway)
    expect(payload.containerVisitStateId).toBe('source')
    expect(payload.cargoItems).toEqual([
      { etsngCodeId: 'a', wightGross: 12.345, wightNet: 0, hazardClassId: 'class' },
      { etsngCodeId: 'b', wightGross: 3.5 },
    ])
    expect(payload.zpu).toEqual(railway ? state.zpu : [{ zpu: '001' }, { zpu: '02' }])
  }
})

it('keeps empty markers out of cargo inputs and retains seals', () => {
  const payload = containerPayload(fillFromVisit(blank, { ...state, empty: true, cargoItems: [] }, true), true)
  expect(payload).toMatchObject({ empty: true, cargo: null, zpu: state.zpu })
  expect(payload.cargoItems).toBeUndefined()
})

it('ignores a late response after reselection and does not load inbound cargo', async () => {
  const load = vi.mocked(getVisitState)
  let release!: (value: { state: VisitState }) => void
  load.mockReturnValueOnce(new Promise(resolve => { release = resolve })).mockResolvedValueOnce({ state: null })
  let row: SelectedContainer = blank
  const apply = (resolve: (value: SelectedContainer) => SelectedContainer) => { row = resolve(row) }
  row = selectContainer('first', 'first', true, false, apply)
  row = selectContainer('second', 'second', true, false, apply)
  await Promise.resolve()
  release({ state })
  await Promise.resolve()
  expect(row).toEqual({ ...blank, id: 'second', name: 'second' })
  selectContainer('third', 'third', false, false, apply)
  expect(load).toHaveBeenCalledTimes(2)
})
