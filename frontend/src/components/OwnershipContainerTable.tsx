import { Link } from 'react-router'
import { businessDateLabel, moscowInstantLabel } from '../applicationClock'
import { historyOrderPath, type OwnershipContainer, type OwnershipHeader, type OwnershipVisitPeriod } from '../containerStock'
import { isSelected, type SelectionChanges } from '../ownershipApi'
import { UiInput } from './FormControls'

function EntryCells({ entry, order }: { entry?: OwnershipVisitPeriod; order: OwnershipHeader }) {
  if (!entry) return <><td>—</td><td>—</td><td>—</td><td>—</td></>
  const current = order.status === 'DONE' && entry.orderType === 'SERVICE_ORDER' && entry.orderId === order.id
  const eventTime = entry.occurredAt ?? entry.date
  return <>
    <td><span className="ownership-order-type">
      {entry.orderType === 'RECEIVING_ORDER' ? 'Поставка' : 'Смена собственника'}
      {current && <span className="status-badge ownership-current-badge">Текущая заявка</span>}
    </span></td>
    <td><Link to={historyOrderPath(entry)} aria-current={current ? 'page' : undefined}>{entry.orderNumber}</Link></td>
    <td>{eventTime ? <time dateTime={eventTime}>
      {entry.occurredAt ? moscowInstantLabel(entry.occurredAt, 'date') : businessDateLabel(eventTime)}
    </time> : '—'}</td>
    <td>{entry.ownerName}</td>
  </>
}

export function OwnershipContainerTable({ order, rows, loading, picking, selection, busy, onToggle }: {
  order: OwnershipHeader; rows: OwnershipContainer[]; loading: boolean; picking: boolean; selection?: SelectionChanges; busy: boolean
  onToggle: (row: OwnershipContainer, checked: boolean) => void
}) {
  return <div className="table-wrap"><table className="ownership-container-table">
    <thead><tr>
      <th scope="col">КТК</th><th scope="col" className="ownership-order-type-column">Тип заявки</th>
      <th scope="col">Номер заявки</th><th scope="col">Дата события, МСК</th><th scope="col">Собственник КТК</th>
    </tr></thead>
    {!rows.length && <tbody><tr><td colSpan={5}>
      {loading ? 'Загружаем КТК…' : picking ? 'Доступных КТК не найдено' : 'КТК не выбраны'}
    </td></tr></tbody>}
    {rows.map(row => {
      const entries = row.visitPeriods
      return <tbody key={row.container.id}>
        <tr>
          <th scope="rowgroup" rowSpan={Math.max(1, entries.length)}>
            {selection ? <label className="ownership-container-choice">
              <UiInput type="checkbox" aria-label={'Выбрать КТК ' + row.container.code} disabled={busy}
                checked={isSelected(row, selection)} onChange={e => onToggle(row, e.target.checked)} />
              {row.container.code}
            </label> : row.container.code}
          </th>
          <EntryCells entry={entries[0]} order={order} />
        </tr>
        {entries.slice(1).map(entry => <tr key={entry.orderType + '/' + entry.orderId}><EntryCells entry={entry} order={order} /></tr>)}
      </tbody>
    })}
  </table></div>
}
