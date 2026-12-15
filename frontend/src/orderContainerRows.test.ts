import { expect, it } from 'vitest'
import { receivingWaybillRows } from './orderContainerRows'
import type { SelectedWaybill } from './orderForm'

const bill: SelectedWaybill = { id:'bill',number:'1',groupKey:'group',departureStation:1,destinationStation:2,payer:'payer',railwayCarriageCount:1,containerCount:1,
  products:[{id:'p',etsngCodeId:'e',code:'1',name:'Груз',weight:100,hazardClassId:'hazard',hazardClassName:'Класс'}],
  containers:[{containerId:'ktk',number:'ABCD',netWeight:100,grossWeight:4000,tareWeight:3900,owner:'Текст накладной',sealNumbers:'0001',sealTypeId:'seal'}] }
it('uses the receipt default owner instead of the waybill owner string and carries source attributes',()=>{
  const rows=receivingWaybillRows([bill,bill],'owner',[{id:'owner',name:'Выбранный собственник'}])
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ownerClientId:'owner',ownerClientName:'Выбранный собственник',hazardClassId:'hazard',sealNumbers:'0001',empty:false})
})
it('keeps every number paired with its own type when a waybill is selected', () => {
  const zpu = [{ zpu: '001', zpuType: 'закрутка' }, { zpu: '002', zpuType: 'Иностранное ЗПУ' }]
  const source = { ...bill.containers![0], zpu }
  const rows = receivingWaybillRows([{ ...bill, railwayCarriages: [{ id: 'wagon', number: '1', containers: [source] }] }], undefined, [])
  expect(rows).toHaveLength(1)
  expect(rows[0].zpu).toEqual(zpu)
})
it('carries the warehouse status for each container selected from a railway waybill', () => {
  const source = bill.containers![0]
  const wagon = {
    id: 'wagon', number: '1',
    containers: [
      { ...source, containerId: 'on-terminal', containerStatus: 'ON_TERMINAL' },
      { ...source, containerId: 'new', containerStatus: null },
    ],
  }
  const rows = receivingWaybillRows([{ ...bill, railwayCarriages: [wagon] }], undefined, [])
  expect(rows.map(row => [row.containerId, row.containerStatus])).toEqual([
    ['on-terminal', 'ON_TERMINAL'],
    ['new', 'DEPARTED'],
  ])
})

it('does not choose one danger class when products have different classes',()=>{
  expect(receivingWaybillRows([{...bill,products:[...bill.products,{...bill.products[0],id:'other',hazardClassId:'different'}]}],'owner',[])[0].hazardClassId).toBeNull()
})

it('keeps individual owners separate from the default and from other containers',()=>{
  const second={...bill.containers![0],containerId:'other',number:'SECOND'}
  const clients=[{id:'default',name:'По умолчанию'},{id:'chosen',name:'Индивидуальный'},{id:'new-default',name:'Новый общий'}]
  const bills=[{...bill,containers:[bill.containers![0],second]}]
  expect(receivingWaybillRows(bills,'default',clients,{ktk:'chosen',removed:'chosen'}).map(row=>[row.containerId,row.ownerClientId,row.ownerClientName])).toEqual([['ktk','chosen','Индивидуальный'],['other','default','По умолчанию']])
  expect(receivingWaybillRows(bills,'new-default',clients,{ktk:'chosen'}).map(row=>row.ownerClientId)).toEqual(['chosen','new-default'])
})
