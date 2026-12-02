import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { ReceivingContainerAttributes } from './ReceivingContainerAttributes'
import { OrderStatusAction } from './OrderStatusAction'
import { historyOrderPath } from '../containerStock'
import { StorageVisitsTable } from '../pages/ContainerStoragePage'

describe('учёт собственников и ручные движения', () => {
  it('показывает границы визита и периода в Москве при смене календарного дня', () => {
    const start = '2026-12-31T20:59:59Z', end = '2026-12-31T21:00:00Z'
    const period = { id: 'period', containerId: 'ktk', containerName: 'KTK', arrivalAt: start,
      departureAt: end, status: 'CLOSED', storageDays: 2 }
    const visit = { id: 'visit', containerId: 'ktk', containerName: 'KTK', receivingAt: start,
      shippingAt: end, receivingOrderId: 'r', receivingOrderNumber: 1, storageDays: 2, periods: [period] }
    const html = renderToStaticMarkup(<MemoryRouter><StorageVisitsTable rows={[visit]}
      emptyText="" selectedPeriodId={period.id} showPeriodDays={false} /></MemoryRouter>)
    expect(html).toContain('Начало периода (МСК)')
    expect(html).toContain('Конец периода (МСК)')
    expect(html).toContain('31.12.2026, 23:59')
    expect(html.match(/01\.01\.2027, 00:00/g)).toHaveLength(2)
  })
  it('показывает собственника вывоза без возможности выбрать другого клиента', () => {
    const html = renderToStaticMarkup(<ReceivingContainerAttributes ownerReadOnly containers={[{ id: 'c', name: 'KTK', ownerClientId: 'owner', ownerClientName: 'Текущий собственник' }]} onChange={() => {}} />)
    expect(html).toContain('Текущий собственник')
    expect(html).not.toContain('aria-label="Собственник КТК — KTK"')
    expect(html).toContain('aria-label="Тип ЗПУ — KTK"')
  })
  it('подтверждение транспортных заявок доступно только через рейс', () => {
    for (const apiPath of ['/api/receiving-orders', '/api/shipping-orders']) {
      expect(renderToStaticMarkup(<OrderStatusAction apiPath={apiPath} id="test" status="DRAFT" onChanged={() => {}} />)).not.toContain('Подтвердить')
      expect(renderToStaticMarkup(<OrderStatusAction apiPath={apiPath} id="test" status="DONE" onChanged={() => {}} />)).not.toContain('Подтвердить')
    }
  })
  it('предлагает вручную завершить разгрузку и погрузку подтверждённых заявок', () => {
    expect(renderToStaticMarkup(<OrderStatusAction apiPath="/api/receiving-orders" id="r" status="ACCEPTED" onChanged={() => {}} />)).toContain('Выполнить')
    expect(renderToStaticMarkup(<OrderStatusAction apiPath="/api/shipping-orders" id="s" status="ACCEPTED" onChanged={() => {}} />)).toContain('Выполнить')
  })
  it('отменённая транспортная заявка не предлагает выполнение и повторную отмену', () => {
    const html = renderToStaticMarkup(<OrderStatusAction apiPath="/api/shipping-orders" id="order" status="REJECTED" onChanged={() => {}} />)
    expect(html).not.toContain('<button')
  })
  it('открывает для истории SERVICE_ORDER процесс смены собственника', () => {
    expect(historyOrderPath({ orderId: 'id', orderType: 'SERVICE_ORDER' })).toBe('/service-orders/id')
  })
})
