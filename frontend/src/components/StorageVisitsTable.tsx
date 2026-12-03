import { Fragment, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { historyOrderPath } from '../containerStock'
import { storageBoundaryLabel, storageDate, storageTransport, type StorageVisit } from '../containerStorage'
import { RowActions } from './RowActions'

function OrderLink({ id, type, number }: { id?: string; type?: string; number?: number }) {
  if (!id || !type || number == null) return <>—</>
  return <Link to={historyOrderPath({ orderId: id, orderType: type })}>{number}</Link>
}

function TransportCard({ title, order, transport, client, owner, forwarder, party, cargo }: {
  title: 'Поставка' | 'Вывоз'; order: ReactNode; transport?: string; client?: string; owner?: string
  forwarder?: string; party?: string; cargo?: string
}) {
  return <section className="storage-transport-card">
    <h3>{title}</h3>
    <div className="storage-transport-fields">
      <dl>
        <dt>Заявка</dt><dd>{order}</dd>
        <dt>Транспорт</dt><dd>{storageTransport(transport) || '—'}</dd>
        <dt>Клиент</dt><dd>{client || '—'}</dd>
        <dt>Собственник</dt><dd>{owner || '—'}</dd>
      </dl>
      <dl>
        <dt>Экспедитор</dt><dd>{forwarder || '—'}</dd>
        <dt>{title === 'Поставка' ? 'Грузоотправитель' : 'Грузополучатель'}</dt><dd>{party || '—'}</dd>
        <dt>Груз {title === 'Поставка' ? 'поставки' : 'вывоза'}</dt><dd>{cargo || '—'}</dd>
      </dl>
    </div>
  </section>
}

function VisitDetails({ visit }: { visit: StorageVisit }) {
  const receipt = visit.periods[0]
  const shipment = visit.shippingAt ? visit.periods.at(-1) : undefined
  return <div className="storage-visit-cards">
    <TransportCard title="Поставка" order={<OrderLink type="RECEIVING_ORDER" id={visit.receivingOrderId} number={visit.receivingOrderNumber} />}
      transport={receipt?.arrivalTransport} client={receipt?.receivingClientName} owner={receipt?.receivingOwnerName}
      forwarder={receipt?.arrivalForwarder} party={receipt?.arrivalShipper} cargo={receipt?.arrivalCargo} />
    <TransportCard title="Вывоз" order={<OrderLink type="SHIPPING_ORDER" id={visit.shippingAt ? visit.shippingOrderId : undefined} number={visit.shippingOrderNumber} />}
      transport={shipment?.departureTransport} client={shipment?.shippingClientName} owner={shipment?.shippingOwnerName}
      forwarder={shipment?.departureForwarder} party={shipment?.departureConsignee} cargo={shipment?.departureCargo} />
  </div>
}

export function StorageVisitsTable({ rows, emptyText, selectedPeriodId, showPeriodDays }: {
  rows: StorageVisit[]; emptyText: string; selectedPeriodId?: string; showPeriodDays: boolean
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const widths = [178, 74, ...(showPeriodDays ? [115] : []), 147, 145, 86, 147, 145, 86, 44]
  return <table className="storage-table" aria-label="Периоды хранения КТК">
    <colgroup>{widths.map((width, i) => <col key={i} style={{ width }} />)}</colgroup>
    <thead><tr>
      <th scope="col">Собственник КТК</th><th scope="col" title="Дней хранения">Хр., дн</th>
      {showPeriodDays && <th scope="col" title="Дней хранения в выбранном периоде">Период хр., дн.</th>}
      <th scope="col" title="Начало периода (МСК)">Начало периода</th><th scope="col">Событие</th><th scope="col">Заявка</th>
      <th scope="col" title="Конец периода (МСК)">Конец периода</th><th scope="col">Событие</th><th scope="col">Заявка</th>
      <th scope="col" className="registry-actions" aria-label="Действия" />
    </tr></thead>
    {rows.map((visit, index) => {
      const open = expanded[visit.id] ?? (selectedPeriodId ? visit.periods.some(row => row.id === selectedPeriodId) : index === 0)
      const detailsId = 'storage-periods-' + visit.id
      const historyPath = '/container-owners/' + visit.containerId + '/history'
      return <Fragment key={visit.id}>
        <tbody><tr className="storage-visit-row" data-visit-id={visit.id}>
          <th colSpan={widths.length - 1} scope="row">
            <div className="storage-visit-heading">
              <button type="button" className="storage-expand" aria-expanded={open} aria-controls={detailsId}
                aria-label={(open ? 'Свернуть' : 'Раскрыть') + ' визит ' + visit.containerName + ' от ' + storageDate(visit.receivingAt)}
                onClick={() => setExpanded(value => ({ ...value, [visit.id]: !open }))}>
                <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
              </button>
              <Link to={historyPath} title="История КТК">{visit.containerName}</Link>
              <details className="storage-visit-totals">
                <summary className="storage-period-count" title="Показать срок хранения за визит"
                  aria-label={'Периодов владения: ' + visit.periods.length + '. Срок хранения за визит.'}>{visit.periods.length}</summary>
                <span className="storage-visit-days">
                  За визит: {visit.storageDays} дн.{showPeriodDays && ' · В выбранном периоде: ' + (visit.storageDaysInPeriod ?? '—') + ' дн.'}
                </span>
              </details>
            </div>
          </th>
          <td className="registry-actions"><RowActions label={'Действия с КТК ' + visit.containerName}
            actions={[{ label: 'Карточка КТК', to: '/containers/' + visit.containerId }, { label: 'История КТК', to: historyPath }]} /></td>
        </tr></tbody>
        <tbody id={detailsId} hidden={!open}>{open && <>
          {visit.periods.map(row => <tr key={row.id} data-period-id={row.id}
            className={'storage-period-row' + (row.id === selectedPeriodId ? ' storage-period-selected' : '')}>
            <td>{row.ownerName || '—'}</td><td>{row.storageDays}</td>
            {showPeriodDays && <td>{row.storageDaysInPeriod ?? '—'}</td>}
            <td><time dateTime={row.arrivalAt}>{storageDate(row.arrivalAt)}</time></td>
            <td>{storageBoundaryLabel(row.startOrderType) || '—'}</td><td><OrderLink id={row.startOrderId} type={row.startOrderType} number={row.startOrderNumber} /></td>
            <td>{row.departureAt ? <time dateTime={row.departureAt}>{storageDate(row.departureAt)}</time> : '—'}</td>
            <td>{storageBoundaryLabel(row.endOrderType) || '—'}</td><td><OrderLink id={row.endOrderId} type={row.endOrderType} number={row.endOrderNumber} /></td>
            <td className="registry-actions"><RowActions label={'Действия с периодом ' + (row.ownerName || visit.containerName)}
              actions={[{ label: 'Открыть период', to: '/container-storage?periodId=' + row.id }, { label: 'История КТК', to: historyPath }]} /></td>
          </tr>)}
          <tr className="storage-details-row"><td colSpan={widths.length}><VisitDetails visit={visit} /></td></tr>
        </>}</tbody>
      </Fragment>
    })}
    {!rows.length && <tbody><tr><td colSpan={widths.length} className="table-message">{emptyText}</td></tr></tbody>}
  </table>
}
