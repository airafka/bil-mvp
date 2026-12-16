import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { ReceivingContainerAttributes } from './ReceivingContainerAttributes'
import { OrderStatusAction } from './OrderStatusAction'
import { historyOrderPath } from '../containerStock'
import { StorageVisitsTable } from './StorageVisitsTable'

describe('учёт собственников и ручные движения', () => {
  it('показывает границы периода в Москве и реквизиты его визита при смене календарного дня', () => {
    const start = '2026-12-31T20:59:59Z', end = '2026-12-31T21:00:00Z'
    const period = { id: 'period', containerId: 'ktk', containerName: 'KTK', arrivalAt: start,
      departureAt: end, status: 'CLOSED', storageDays: 2,
      arrivalForwarder: 'Экспедитор / филиал', arrivalShipper: 'Отправитель',
      departureForwarder: 'Другой экспедитор', departureConsignee: 'Получатель' }
    const visit = { id: 'visit', containerId: 'ktk', containerName: 'KTK', receivingAt: start,
      shippingAt: end, receivingOrderId: 'r', receivingOrderNumber: 1,
      shippingOrderId: 's', shippingOrderNumber: 2, storageDays: 2, periods: [period] }
    const html = renderToStaticMarkup(<MemoryRouter><StorageVisitsTable rows={[visit]}
      emptyText="" selectedPeriodId={period.id} showPeriodDays={false} /></MemoryRouter>)
    expect(html).toContain('Начало периода (МСК)')
    expect(html).toContain('Конец периода (МСК)')
    expect(html).not.toContain('Период хр., дн.')
    expect(html).toContain('31.12.2026, 23:59')
    expect(html).toContain('01.01.2027, 00:00')
    expect(html).toContain('href="/receiving-orders/r"')
    expect(html).toContain('href="/shipping-orders/s"')
    expect(html).toContain('<dt>Экспедитор</dt><dd>Экспедитор / филиал</dd>')
    expect(html).toContain('<dt>Грузоотправитель</dt><dd>Отправитель</dd>')
    expect(html).toContain('<dt>Грузополучатель</dt><dd>Получатель</dd>')
  })
  it('раскрывает указанный период повторного заезда и считает периоды отдельно от дней', () => {
    const period = { id: 'arrival', containerId: 'ktk', containerName: 'KTK', arrivalAt: '2026-12-01T00:00:00Z',
      storageDays: 1, storageDaysInPeriod: 1, status: 'OPEN' }
    const visit = { id: 'earlier', containerId: 'ktk', containerName: 'KTK', receivingAt: period.arrivalAt,
      receivingOrderId: 'r1', receivingOrderNumber: 1, storageDays: 1, storageDaysInPeriod: 1, periods: [period] }
    const repeat = { ...visit, id: 'later', receivingOrderId: 'r2', receivingOrderNumber: 2,
      periods: [{ ...period, id: 'second-arrival', storageDaysInPeriod: 0 }, { ...period, id: 'transfer' }] }
    const html = renderToStaticMarkup(<MemoryRouter><StorageVisitsTable rows={[visit, repeat]}
      emptyText="" selectedPeriodId="transfer" showPeriodDays /></MemoryRouter>)
    expect(html).not.toContain('href="/receiving-orders/r1"')
    expect(html).toContain('href="/receiving-orders/r2"')
    expect(html).toContain('aria-label="Периодов владения: 2. Срок хранения за визит.">2</summary>')
    expect(html).toContain('За визит: 1 дн.')
    expect(html).toContain('Период хр., дн.')
    expect(html).toContain('data-period-id="second-arrival" class="storage-period-row"><td>—</td><td>1</td><td>0</td>')
    expect(html).toContain('data-period-id="transfer" class="storage-period-row storage-period-selected"')
    expect(html).toContain('<dt>Грузополучатель</dt><dd>—</dd>')
  })
  it('показывает собственника вывоза без возможности выбрать другого клиента', () => {
    const html = renderToStaticMarkup(<ReceivingContainerAttributes ownerReadOnly containers={[{ id: 'c', name: 'KTK', ownerClientId: 'owner', ownerClientName: 'Текущий собственник' }]} onChange={() => {}} />)
    expect(html).toContain('Текущий собственник')
    expect(html).not.toContain('aria-label="Собственник КТК — KTK"')
    expect(html).not.toContain('Тип ЗПУ')
    expect(html).toContain('aria-label="Номер ЗПУ 1 — KTK"')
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
