import { describe, expect, it } from 'vitest'
import { buildPayload, initialOrderFormState } from './orderForm'
import { buildWaybillPayload, initialWaybillFormState, validateWaybillStep } from './waybillForm'

describe('Container attributes', () => {
  it('preserves seal numbers including leading zeros in receiving and shipping', () => {
    const attributes = { ownerClientId: 'owner', zpu: [{ zpu: '  0001' }, { zpu: '0023  ' }, { zpu: ' ' }] }
    const form = { ...initialOrderFormState, transportType: 'VEHICLE' as const,
      containers: [{ id: 'c', name: 'KTK', empty: true, etsngCodeId: '', weight: '', sealTypeId: 'old', ...attributes }] }
    const expected = [{ zpu: '0001' }, { zpu: '0023' }]
    expect(buildPayload(form).containers[0]).toMatchObject({ zpu: expected, cargo: null })
    expect(buildPayload(form).containers[0]).not.toHaveProperty('sealNumbers')
    expect(buildPayload(form).containers[0]).not.toHaveProperty('sealTypeId')
    expect(buildPayload(form, 'shipping').containers[0]).toHaveProperty('ownerClientId', 'owner')
    expect(buildPayload(form, 'shipping').containers[0].zpu).toEqual(expected)
  })
  it('keeps two independent cargo classes for the same ETSNG on road and rail', () => {
    const cargoItems = ['a', 'b'].map(hazardClassId => ({ etsngCodeId: 'same', weight: '100', hazardClassId }))
    const container = { id: 'c', name: 'KTK', empty: false, etsngCodeId: 'same', weight: '100', cargoItems }
    const form = { ...initialOrderFormState, transportType: 'VEHICLE' as const, containers: [container] }
    const rail = { ...form, transportType: 'RAILWAY' as const, railwayCarriages: [{ key: 1, railwayCarriageId: 'w', containers: [container] }] }
    for (const row of [buildPayload(form).containers[0], buildPayload(form, 'shipping').containers[0],
      buildPayload(rail, 'shipping').railwayCarriages[0].containers[0]]) {
      expect(row).not.toHaveProperty('hazardClassId')
      expect(row.cargoItems?.map(item => item.hazardClassId)).toEqual(['a', 'b'])
      expect(row.cargo?.hazardClassId).toBe('a')
    }
  })
  it('sends types only by rail and excludes legacy seal fields', () => {
    const zpu = [{ zpu: '0001', sealTypeId: 'type-a' }, { zpu: '0002', sealTypeId: 'type-b' }]
    const container = { id: 'c', name: 'KTK', empty: true, etsngCodeId: '', weight: '', zpu, sealNumbers: 'old', sealTypeId: 'old' }
    const form = { ...initialOrderFormState, transportType: 'RAILWAY' as const,
      railwayCarriages: [{ key: 1, railwayCarriageId: 'w', containers: [container] }] }
    const rail = buildPayload(form, 'shipping').railwayCarriages[0].containers[0]
    expect(rail.zpu).toEqual(zpu)
    expect(rail).not.toHaveProperty('sealNumbers')
    expect(rail).not.toHaveProperty('sealTypeId')
    const auto = buildPayload({ ...form, transportType: 'VEHICLE', containers: [container] }, 'shipping').containers[0]
    expect(auto.zpu).toEqual([{ zpu: '0001' }, { zpu: '0002' }])
    expect(auto).not.toHaveProperty('sealNumbers')
    expect(auto).not.toHaveProperty('sealTypeId')
  })
  it('keeps distinct attributes per waybill container and the common cargo', () => {
    const form = { ...initialWaybillFormState, etsngCodeId: 'cargo', railwayCarriages: [{ key: 1, railwayCarriageId: 'w', containers: [
      { containerId: 'c1', grossWeight: '5000', tareWeight: 3200, owner: 'Владелец из накладной', zpu: [
        { zpu: '  001  ', sealTypeId: 'type-a', zpuType: 'закрутка' }, { zpu: '002', sealTypeId: 'type-b' },
        { zpu: '003', sealTypeId: '' }, { zpu: ' ', sealTypeId: null },
      ] },
      { containerId: 'c2', grossWeight: '3200', tareWeight: 3200, owner: 'Произвольное название' },
    ] }] }
    const result = buildWaybillPayload(form)
    expect(result.products[0].etsngCodeId).toBe('cargo')
    expect(result.railwayCarriages[0].containers).toEqual([
      { containerId: 'c1', grossWeight: '5000', netWeight: '1800.000', owner: 'Владелец из накладной', zpu: [
        { zpu: '001', sealTypeId: 'type-a' }, { zpu: '002', sealTypeId: 'type-b' }, { zpu: '003', sealTypeId: null },
      ] },
      { containerId: 'c2', grossWeight: '3200', netWeight: '0.000', owner: 'Произвольное название' },
    ])
  })
  it('requires a number for every entered seal type', () => {
    const form = { ...initialWaybillFormState, railwayCarriages: [{ key: 1, railwayCarriageId: 'w', containers: [
      { containerId: 'c', grossWeight: '5000', tareWeight: 3200, zpu: [{ zpu: '001', sealTypeId: null }, { zpu: ' ', sealTypeId: 'type-a' }] },
    ] }] }
    expect(validateWaybillStep(form, 3)).toContain('КТК 1 вагона 1: укажите номер ЗПУ в строке 2')
  })
})
