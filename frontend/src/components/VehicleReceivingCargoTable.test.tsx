import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { VehicleReceivingCargoTable } from './VehicleReceivingCargoTable'

it('renders nothing when no containers have cargo', () => {
  const html = renderToStaticMarkup(<VehicleReceivingCargoTable containers={[
    { containerId: 'empty', containerName: 'EMPTY001', empty: true, cargo: null },
    { containerId: 'missing', containerName: 'MISSING001', empty: false, cargo: null },
  ]} />)
  expect(html).toBe('')
  expect(html).not.toContain('MISSING001')
  expect(html).not.toContain('composition-item')
  expect(html).not.toContain('<button')
})

it('renders actual cargo under its container with separate ETSNG code and name', () => {
  const html = renderToStaticMarkup(<VehicleReceivingCargoTable containers={[
    { containerId: 'loaded', containerName: 'LOADED001', empty: false, cargo: { etsngCodeId: 'wheat', etsngCodeName: '011005 — ПШЕНИЦА', wightGross: 250, wightNet: 214 } },
  ]} />)
  expect(html).toContain('aria-expanded="true"')
  expect(html).toContain('composition-item')
  expect(html).toContain('011005</span>')
  expect(html).toContain('<td>ПШЕНИЦА</td>')
  expect(html).toContain('<td>250</td>')
  expect(html).not.toContain('<td>214</td>')
})

it('displays and edits the class on each cargo row independently', () => {
  const cargoItems = ['1', '2'].map(id => ({ id, etsngCodeId: 'wheat', etsngCodeName: '011005 — ПШЕНИЦА',
    wightGross: 250, hazardClassId: id, hazardClassName: 'Класс ' + id }))
  const containers = [{ containerId: 'ktk', containerName: 'KTK0001', empty: false, cargo: null, cargoItems }]
  const view = renderToStaticMarkup(<VehicleReceivingCargoTable containers={containers} />)
  expect(view).toMatch(/>Класс 1<.*>Класс 2</)
  const edit = renderToStaticMarkup(<VehicleReceivingCargoTable containers={containers} onClassChange={() => {}} />)
  expect(edit.match(/<select/g)).toHaveLength(2)
  expect(edit).toContain('Класс опасности груза: KTK0001, груз 2')
})

it('groups all cargoItems under one KTK even when the legacy cargo field is absent', () => {
  const html = renderToStaticMarkup(<VehicleReceivingCargoTable containers={[
    {containerId:'c1',containerName:'KTK001',empty:false,cargo:null,cargoItems:[
      {etsngCodeId:'p1',etsngCodeName:'011005 — ПШЕНИЦА',wightGross:250},
      {etsngCodeId:'p2',etsngCodeName:'021001 — ГРУЗ',wightGross:100},
    ]},
    {containerId:'empty',containerName:'EMPTY001',empty:true,cargo:null},
  ]} />)
  expect(html.match(/<table /g)).toHaveLength(1)
  expect(html.match(/class="composition-group"/g)).toHaveLength(1)
  expect(html.match(/class="composition-item"/g)).toHaveLength(2)
  expect(html).toContain('rowSpan="3"')
  expect(html).toContain('aria-controls=')
  expect(html).toContain('composition-chevron')
  expect(html).toContain('Масса брутто, кг')
  expect(html).not.toContain('EMPTY001')
})
