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
  occurredAt: '2026-11-22T10:00:00Z', ownerName: 'Альфа',
}
const earlierTransfer: OwnershipVisitPeriod = {
  orderType: 'SERVICE_ORDER', orderId: 'earlier', orderNumber: 83102, date: '2026-11-24',
  occurredAt: '2026-11-24T10:00:00Z', ownerName: 'Дельта',
}
const laterTransfer: OwnershipVisitPeriod = {
  orderType: 'SERVICE_ORDER', orderId: 'later', orderNumber: 83103, date: '2026-11-25',
  occurredAt: '2026-11-25T10:00:00Z', ownerName: 'Гамма',
}
const container: OwnershipContainer = {
  id: null, containerOwnerId: 'registry', container: { id: 'ktk', code: 'TKRU9000460' },
  client: null, visitPeriods: [receipt, earlierTransfer, laterTransfer],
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

it('показывает сохранённый КТК в текущем черновике после событий его дня и до более поздних передач', () => {
  const html = render(draft, { ...container, id: 'line' }, emptySelectionChanges())
  expect(html).toContain(badge)
  expect(html.indexOf(String(earlierTransfer.orderNumber))).toBeLessThan(html.indexOf(String(draft.number)))
  expect(html.indexOf(String(draft.number))).toBeLessThan(html.indexOf(String(laterTransfer.orderNumber)))
  expect(html).toContain('href="/service-orders/later"')
})

it('при снятии галочки строка черновика исчезает только после сохранения состава', () => {
  const saved = { ...container, id: 'line', visitPeriods: [] }
  const html = render(draft, saved)
  expect(html).toContain(badge)
  expect(html).toContain(String(draft.number))
  expect(html).toContain('24.11.2026')
  expect(html).toContain(draft.newClientOwner.name)
  const unchecked = render(draft, saved, toggleSelection(emptySelectionChanges(), saved, false))
  expect(unchecked).not.toContain('checked=""')
  expect(unchecked).toContain(badge)
  expect(render(draft, { ...saved, id: null }, emptySelectionChanges())).not.toContain(badge)
})

it('берёт московский день фактического события из UTC и сохраняет календарную дату черновика', () => {
  const period = { ...receipt, date: '2026-11-22', occurredAt: '2026-11-22T21:05:08.000001Z' }
  const html = render(draft, { ...container, id: 'line', visitPeriods: [period] })
  expect(html).toContain('23.11.2026')
  expect(html).toContain(period.occurredAt)
  expect(html).toContain('24.11.2026')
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
