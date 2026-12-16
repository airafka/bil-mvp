import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { OrderContainerTable } from './OrderContainerTable'

it('shows the full container row with the frozen order owner and register status', () => {
  const html=renderToStaticMarkup(<OrderContainerTable ownerReadOnly rows={[{ key:'1',containerId:'1',name:'ABCD1234567',empty:true,ownerClientName:'Собственник Б',sealNumbers:'0001, 0023',containerStatus:'RESERVED_OUT' }]} />)
  for(const value of ['Номер КТК','Собственник КТК','Номера ЗПУ','Порожний','Статус КТК','Собственник Б','0001, 0023','Ожидает вывоза'])expect(html).toContain(value)
  expect(html).not.toContain('Тип ЗПУ')
  expect(html).not.toContain('Класс опасности груза')
  expect(html).not.toContain('<select')
  expect(html).not.toContain('Номер КТК неизвестен')
})
it('keeps the shipping owner read-only while seal numbers are editable', () => {
  const html=renderToStaticMarkup(<OrderContainerTable ownerReadOnly rows={[{key:'1',containerId:'1',name:'ABCD',empty:false,ownerClientName:'Собственник Б'}]} onChange={()=>{}} />)
  expect(html).toContain('Собственник Б')
  expect(html).not.toContain('aria-label="Собственник КТК —')
  expect(html).not.toContain('Тип ЗПУ')
  expect(html).not.toContain('Класс опасности груза')
  expect(html).toContain('aria-label="Номер ЗПУ 1 — ABCD"')
  expect(html).toContain('Добавить ЗПУ — ABCD')
})
it('edits and shows individual vehicle numbers without a type selector', () => {
  const rows = [{ key: '1', containerId: '1', name: 'AUTO', empty: true, zpu: [{ zpu: '0001' }, { zpu: '009' }] }]
  const edit = renderToStaticMarkup(<OrderContainerTable rows={rows} onChange={() => {}} />)
  expect(edit).toContain('Номер ЗПУ 2 — AUTO')
  expect(edit).toContain('Удалить ЗПУ 1 — AUTO')
  expect(edit).not.toContain('Тип ЗПУ')
  const view = renderToStaticMarkup(<OrderContainerTable rows={rows} />)
  expect(view).toMatch(/>0001<.*>009</)
  expect(view).not.toContain('Добавить ЗПУ')
})
it('edits individual rail shipment seals and renders matching types in read mode', () => {
  const rows = [{ key: '1', containerId: '1', name: 'ABCD', empty: false,
    zpu: [{ zpu: '0001', sealTypeId: 'a', zpuType: 'закрутка' }, { zpu: '0002', sealTypeId: 'b', zpuType: 'Другая пломба' }] }]
  const edit = renderToStaticMarkup(<OrderContainerTable railwayShipping ownerReadOnly rows={rows} onChange={() => {}} />)
  expect(edit).toContain('Номер ЗПУ 2 — ABCD')
  expect(edit).toMatch(/<select[^>]*aria-label="Тип ЗПУ 2 — ABCD"/)
  expect(edit).toContain('value="b" selected="">Другая пломба')
  expect(edit).not.toContain('<datalist')
  expect(edit).toContain('Добавить ЗПУ — ABCD')
  expect(edit).not.toContain('Номера ЗПУ — ABCD')
  const view = renderToStaticMarkup(<OrderContainerTable railwayShipping ownerReadOnly rows={rows} />)
  expect(view).toMatch(/>0001<.*>0002<.*>закрутка<.*>Другая пломба</)
  expect(view).not.toContain('Добавить ЗПУ')
})
it('does not show the previous date owner while loading draft owners, and retains unsaved cells', () => {
  const html=renderToStaticMarkup(<OrderContainerTable ownerReadOnly ownerRefreshKey="2026-09-17:2" rows={[
    {key:'saved',containerId:'saved',name:'SAVED',empty:false,ownerClientName:'Прежний собственник',zpu:[{zpu:'Несохранённая пломба'}]},
    {key:'new:added',containerId:'added',name:'ADDED',empty:true,ownerClientName:'Другой прежний собственник',zpu:[{zpu:'Добавленная пломба'}]},
  ]} onChange={()=>{}} />)
  expect(html).not.toContain('Прежний собственник')
  expect(html).not.toContain('Другой прежний собственник')
  expect(html.match(/Загрузка…/g)).toHaveLength(2)
  expect(html).toContain('Несохранённая пломба')
  expect(html).toContain('Добавленная пломба')
  expect(html).toContain('ADDED')
})
