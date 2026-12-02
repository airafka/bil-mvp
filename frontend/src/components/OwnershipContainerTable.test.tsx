import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { expect, it } from 'vitest'
import type { OwnershipContainer, OwnershipHeader, OwnershipVisitPeriod } from '../containerStock'
import { emptySelectionChanges, toggleSelection, type SelectionChanges } from '../ownershipApi'
import { OwnershipContainerTable } from './OwnershipContainerTable'

const draft: OwnershipHeader = {
  id: 'current', number: 83104, status: 'DRAFT', transferredAt: '2026-11-24', quantity: 1,
  oldClientOwner: { id: 'a', code: null, name: 'Альфа' },
  newClientOwner: { id: 'b', code: null, name: 'Бета' },
  comment: null, completionAt: null, exportQueued: false, exportExhausted: false,
}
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
const badge = 'Текущая заявка'

function render(order: OwnershipHeader, row: OwnershipContainer, selection?: SelectionChanges) {
  return renderToStaticMarkup(<MemoryRouter><OwnershipContainerTable order={order} rows={[row]}
    loading={false} picking={!!selection} selection={selection} busy={false} onToggle={() => {}} />
  </MemoryRouter>)
}

it('при первом подборе галочка меняет выбор, а история КТК содержит только фактические события', () => {
  const initial = emptySelectionChanges()
  expect(render(draft, container, initial)).not.toContain(badge)
  const selected = toggleSelection(initial, container, true)
  const html = render(draft, container, selected)
  expect(html).toContain('checked=""')
  expect(html).not.toContain(badge)
  expect(html).not.toContain(String(draft.number))
  expect(html).toContain(String(receipt.orderNumber))
  expect(html).toContain(String(earlierTransfer.orderNumber))
  expect(html).toContain(String(laterTransfer.orderNumber))
})

it('в просмотре и подборе сохранённого черновика показывает только события из истории визита', () => {
  const saved = { ...container, id: 'line' }
  const view = render(draft, saved)
  const edit = render(draft, saved, emptySelectionChanges())
  for (const html of [view, edit]) {
    expect(html).toContain('href="/receiving-orders/receipt"')
    expect(html).toContain('href="/service-orders/earlier"')
    expect(html).toContain('href="/service-orders/later"')
    expect(html).not.toContain(String(draft.number))
    expect(html).not.toContain(draft.newClientOwner.name)
    expect(html).not.toContain(badge)
  }
  expect(edit).toContain('checked=""')
})

it('оставляет КТК в таблице с пустой историей при изменении выбора', () => {
  const saved = { ...container, id: 'line', visitPeriods: [] }
  const html = render(draft, saved)
  expect(html).toContain(saved.container.code)
  expect(html).toContain('<td>—</td>')
  expect(html).not.toContain(String(draft.number))
  const unchecked = render(draft, saved, toggleSelection(emptySelectionChanges(), saved, false))
  expect(unchecked).not.toContain('checked=""')
  expect(unchecked).not.toContain(badge)
})

it('отображает календарные даты из API и сохраняет порядок сервера у двух передач в один день', () => {
  const periods = [receipt, { ...laterTransfer, date: earlierTransfer.date }, earlierTransfer]
  const html = render(draft, { ...container, id: 'line', visitPeriods: periods })
  expect(html).toContain('<time dateTime="2026-11-22">22.11.2026</time>')
  expect(html.match(/<time dateTime="2026-11-24">24\.11\.2026<\/time>/g)).toHaveLength(2)
  expect(html.indexOf(String(receipt.orderNumber))).toBeLessThan(html.indexOf(String(laterTransfer.orderNumber)))
  expect(html.indexOf(String(laterTransfer.orderNumber))).toBeLessThan(html.indexOf(String(earlierTransfer.orderNumber)))
})

it('помечает только фактическую передачу с типом и идентификатором открытой выполненной заявки', () => {
  const done: OwnershipHeader = { ...draft, status: 'DONE' }
  const periods: OwnershipVisitPeriod[] = [
    { ...receipt, orderId: draft.id },
    earlierTransfer,
    { ...earlierTransfer, orderId: draft.id, orderNumber: draft.number, ownerName: draft.newClientOwner.name },
    laterTransfer,
  ]
  const html = render(done, { ...container, id: 'line', visitPeriods: periods })
  const badgeRows = html.split('</tr>').filter(row => row.includes(badge))
  expect(badgeRows).toHaveLength(1)
  expect(badgeRows[0]).toContain(String(draft.number))
  expect(html.split('</tr>').filter(row => row.includes(String(draft.number)))).toHaveLength(1)
  expect(html).toContain('href="/receiving-orders/current"')
  expect(html).toContain('href="/service-orders/earlier"')
  expect(render(done, { ...container, id: 'line' })).not.toContain(badge)
})
