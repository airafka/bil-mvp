import { Link } from 'react-router'
import { businessDateLabel } from '../applicationClock'
import { historyOrderPath, type OwnershipContainer, type OwnershipVisitPeriod } from '../containerStock'
import { isSelected, type SelectionChanges } from '../ownershipApi'
import { UiInput } from './FormControls'

function EntryCells({ entry }: { entry?: OwnershipVisitPeriod }) {
  if (!entry) return <><td>—</td><td>—</td><td>—</td><td>—</td></>
  return <>
    <td>{entry.orderType === 'RECEIVING_ORDER' ? 'Поставка' : 'Смена собственника'}</td>
    <td><Link to={historyOrderPath(entry)}>{entry.orderNumber}</Link></td>
    <td>{entry.date ? <time dateTime={entry.date}>{businessDateLabel(entry.date)}</time> : '—'}</td>
    <td>{entry.ownerName}</td>
  </>
}

export function OwnershipContainerTable({ rows, loading, picking, selection, busy, onToggle }: {
  rows: OwnershipContainer[]; loading: boolean; picking: boolean; selection?: SelectionChanges; busy: boolean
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
          <EntryCells entry={entries[0]} />
        </tr>
        {entries.slice(1).map(entry => <tr key={entry.orderType + '/' + entry.orderId}><EntryCells entry={entry} /></tr>)}
      </tbody>
    })}
  </table></div>
}
