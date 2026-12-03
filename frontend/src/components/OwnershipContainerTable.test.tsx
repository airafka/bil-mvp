import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { expect, it } from 'vitest'
import type { OwnershipContainer, OwnershipVisitPeriod } from '../containerStock'
import { emptySelectionChanges, toggleSelection, type SelectionChanges } from '../ownershipApi'
import { OwnershipContainerTable } from './OwnershipContainerTable'

const receipt: OwnershipVisitPeriod = {
  orderType: 'RECEIVING_ORDER', orderId: 'receipt', orderNumber: 83101, date: '2026-11-22',
  ownerName: 'Альфа',
}
const earlierTransfer: OwnershipVisitPeriod = {
  orderType: 'SERVICE_ORDER', orderId: 'earlier', orderNumber: 83102, date: '2026-11-24',
  ownerName: 'Дельта',
}
const laterTransfer: OwnershipVisitPeriod = {
  orderType: 'SERVICE_ORDER', orderId: 'later', orderNumber: 83103, date: '2026-11-25',
  ownerName: 'Гамма',
}
const container: OwnershipContainer = {
  id: null, containerOwnerId: 'registry', container: { id: 'ktk', code: 'TKRU9000460' },
  visitPeriods: [receipt, earlierTransfer, laterTransfer],
}
function render(row: OwnershipContainer, selection?: SelectionChanges) {
  return renderToStaticMarkup(<MemoryRouter initialEntries={['/service-orders/current']}><OwnershipContainerTable rows={[row]}
    loading={false} picking={!!selection} selection={selection} busy={false} onToggle={() => {}} />
  </MemoryRouter>)
}

it('при первом подборе галочка меняет выбор, а история КТК содержит только фактические события', () => {
  const initial = emptySelectionChanges()
  expect(render(container, initial)).not.toContain('checked=""')
  const selected = toggleSelection(initial, container, true)
  const html = render(container, selected)
  expect(html).toContain('checked=""')
  expect(html.match(/<a /g)).toHaveLength(container.visitPeriods.length)
  expect(html).toContain(String(receipt.orderNumber))
  expect(html).toContain(String(earlierTransfer.orderNumber))
  expect(html).toContain(String(laterTransfer.orderNumber))
})

it('в просмотре и подборе сохранённого черновика показывает только события из истории визита', () => {
  const saved = { ...container, id: 'line' }
  const view = render(saved)
  const edit = render(saved, emptySelectionChanges())
  for (const html of [view, edit]) {
    expect(html).toContain('href="/receiving-orders/receipt"')
    expect(html).toContain('href="/service-orders/earlier"')
    expect(html).toContain('href="/service-orders/later"')
    expect(html.match(/<a /g)).toHaveLength(saved.visitPeriods.length)
  }
  expect(edit).toContain('checked=""')
})

it('оставляет КТК в таблице с пустой историей при изменении выбора', () => {
  const saved = { ...container, id: 'line', visitPeriods: [] }
  const html = render(saved)
  expect(html).toContain(saved.container.code)
  expect(html).toContain('<td>—</td>')
  expect(html).not.toContain('<a ')
  const unchecked = render(saved, toggleSelection(emptySelectionChanges(), saved, false))
  expect(unchecked).not.toContain('checked=""')
  expect(unchecked).not.toContain('<a ')
})

it('отображает календарные даты из API и сохраняет порядок сервера у двух передач в один день', () => {
  const periods = [receipt, { ...laterTransfer, date: earlierTransfer.date }, earlierTransfer]
  const html = render({ ...container, id: 'line', visitPeriods: periods })
  expect(html).toContain('<time dateTime="2026-11-22">22.11.2026</time>')
  expect(html.match(/<time dateTime="2026-11-24">24\.11\.2026<\/time>/g)).toHaveLength(2)
  expect(html.indexOf(String(receipt.orderNumber))).toBeLessThan(html.indexOf(String(laterTransfer.orderNumber)))
  expect(html.indexOf(String(laterTransfer.orderNumber))).toBeLessThan(html.indexOf(String(earlierTransfer.orderNumber)))
})

it('показывает фактическую передачу открытой заявки обычной строкой со ссылкой', () => {
  const current = { ...laterTransfer, orderId: 'current' }
  const html = render({ ...container, id: 'line', visitPeriods: [receipt, earlierTransfer, current] })
  expect(html.match(/<td>Смена собственника<\/td>/g)).toHaveLength(2)
  expect(html).toContain('href="/service-orders/current"')
  expect(html.split('</tr>').filter(row => row.includes(String(current.orderNumber)))).toHaveLength(1)
  expect(html).not.toContain('Текущая заявка')
})
