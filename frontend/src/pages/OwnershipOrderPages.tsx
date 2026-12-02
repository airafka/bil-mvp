import { TableReveal } from '../components/TableReveal'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { StatusBadge } from '../components/StatusBadge'
import { RecordRow } from '../components/RecordRow'
import { Notification } from '../components/Notification'
import { ActionIcon } from '../components/ActionIcon'
import { RowActions } from '../components/RowActions'
import { UiInput, UiSelect, UiTextarea } from '../components/FormControls'
import { ApiError, getReferenceOptions, resendOutboundData } from '../api'
import {
  acceptOwnershipOrder, createOwnershipOrder, deleteOwnershipOrder, emptySelectionChanges, getOwnershipContainers,
  getOwnershipOrder, getOwnershipOrders, isSelected, saveOwnershipSelection, toggleSelection, updateOwnershipOrder,
  type SelectionChanges,
} from '../ownershipApi'
import { businessDateLabel, useApplicationClock } from '../applicationClock'
import { historyOrderPath, type OwnershipContainer, type OwnershipPage, type OwnershipHeader, type OwnershipVisitPeriod } from '../containerStock'
import type { ReferenceOption } from '../domain'
import '../ownership-order.css'

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)
const completedAt = (value: string | null) => value ? new Date(value).toLocaleString('ru-RU', { timeZone: 'UTC' }) : '—'
function CloseLink() {
  return <Link className="close-button" to="/service-orders" aria-label="Закрыть" title="Закрыть"><ActionIcon name="close" /></Link>
}
function OwnershipTabs({ tab, change, disabled = false, beforeCreate = false }: { tab: string; change?: (tab: 'main' | 'containers') => void; disabled?: boolean; beforeCreate?: boolean }) {
  return <div className="stepper view-tabs" role="tablist" aria-label="Разделы смены собственника КТК">
    <button type="button" role="tab" aria-selected={tab === 'main'} className={'step ' + (tab === 'main' ? 'current' : '')} disabled={disabled} onClick={() => change?.('main')}>Основное</button>
    <button type="button" role="tab" aria-selected={tab === 'containers'} className={'step ' + (tab === 'containers' ? 'current' : '')} disabled={disabled || beforeCreate} title={beforeCreate ? 'Сначала создайте заявку' : undefined} onClick={() => change?.('containers')}>Оборудование</button>
  </div>
}
function Pagination({ data, change }: { data: OwnershipPage<unknown>; change: (page: number) => void }) {
  return data.totalPages > 1 && <div className="pagination"><button disabled={!data.number} onClick={() => change(data.number - 1)}>Назад</button><span>{data.number + 1} / {data.totalPages}</span><button disabled={data.number + 1 >= data.totalPages} onClick={() => change(data.number + 1)}>Далее</button></div>
}

export function OwnershipOrderRegistryPage() {
  const { clock } = useApplicationClock()
  const [data, setData] = useState<OwnershipPage<OwnershipHeader> | null>(null)
  const [page, setPage] = useState(0), [error, setError] = useState('')
  const [deleting, setDeleting] = useState<OwnershipHeader | null>(null), [busy, setBusy] = useState(false), [revision, setRevision] = useState(0)
  const [message, setMessage] = useState('')
  useEffect(() => { let active = true; getOwnershipOrders(page).then(v => { if (active) setData(v) }).catch(e => { if (active) setError(errorText(e)) }); return () => { active = false } }, [page, revision, clock.date])
  async function remove() {
    if (!deleting || busy) return
    setBusy(true); setError('')
    try { await deleteOwnershipOrder(deleting.id); setDeleting(null); setData(null); setPage(0); setRevision(v => v + 1); setMessage('Заявка удалена') }
    catch (e) { setError(errorText(e)) } finally { setBusy(false) }
  }
  return <section className="registry-page ownership-page">
    <div className="page-header"><h1>Смена собственника КТК</h1><div className="header-actions"><Link className="secondary-button" to="/container-owners">К остаткам</Link><Link className="primary-button create-action-button" to="/service-orders/new"><ActionIcon name="plus" /> Создать</Link></div></div>
    {error && <Notification kind="error">{error}</Notification>}{message && <Notification kind="success">{message}</Notification>}
    <TableReveal loading={!data && !error}>
      <div className="table-wrap"><table className="ownership-registry-table"><thead><tr><th className="registry-index">№</th><th>Номер заявки</th><th>Новый собственник</th><th>Количество КТК</th><th>Статус</th><th>Дата передачи</th><th>Проведено (UTC)</th><th>Комментарий</th><th className="registry-actions" aria-label="Действия" /></tr></thead><tbody>
        {!data && !error && <tr><td colSpan={9}>Загружаем заявки…</td></tr>}{data?.content.length === 0 && <tr><td colSpan={9}>Заявок пока нет</td></tr>}
        {data?.content.map((row, index) => <RecordRow to={'/service-orders/' + row.id} key={row.id}><td className="registry-index">{data.number * data.size + index + 1}</td><td><Link className="order-code" to={'/service-orders/' + row.id}>{row.number}</Link></td><td>{row.newClientOwner.name}</td><td>{row.quantity}</td><td><StatusBadge status={row.status} /></td><td>{row.transferredAt ? businessDateLabel(row.transferredAt) : '—'}</td><td>{row.status === 'DONE' ? completedAt(row.completionAt) : '—'}</td><td>{row.comment || '—'}</td><td className="registry-actions"><RowActions label={'Действия с заявкой ' + row.number} disabled={busy} actions={[{ label: 'Открыть', to: '/service-orders/' + row.id }, ...(row.status === 'DRAFT' ? [{ label: 'Изменить', to: '/service-orders/' + row.id + '?edit=1' }, { label: 'Удалить', onClick: () => setDeleting(row) }] : [])]} /></td></RecordRow>)}
      </tbody></table></div>{data && <Pagination data={data} change={value => { setPage(value); setData(null) }} />}
    </TableReveal>
    {deleting && <div className="modal-backdrop"><div className="ownership-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="ownership-delete-title"><h2 id="ownership-delete-title">Удалить заявку {deleting.number}?</h2><p>Черновик будет удалён, выбранные КТК освободятся для других заявок.</p><div className="ownership-delete-dialog-actions"><button className="secondary-button" disabled={busy} onClick={() => setDeleting(null)}>Отмена</button><button className="primary-button" disabled={busy} onClick={remove}>{busy ? 'Удаляем…' : 'Удалить'}</button></div></div></div>}
  </section>
}

export function OwnershipOrderCreatePage() {
  const { clock } = useApplicationClock()
  const [enteredDate, setEnteredDate] = useState<string>()
  const effectiveDate = enteredDate ?? clock.date
  const [sourceClient, setSourceClient] = useState('')
  const [clients, setClients] = useState<ReferenceOption[]>([]), [client, setClient] = useState(''), [comment, setComment] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  function checkFields() {
    if (!sourceClient) setError('Выберите прежнего собственника КТК')
    else if (!client || client === sourceClient) setError('Выберите нового собственника, отличного от прежнего')
    else if (!effectiveDate) setError('Укажите дату передачи')
    else if (effectiveDate > clock.date) setError('Дата передачи должна быть не позднее рабочей даты')
    else return true
    return false
  }
  const lock = useRef(false), navigate = useNavigate()
  useEffect(() => { let active = true; getReferenceOptions('clients').then(v => { if (active) setClients(v) }).catch(e => { if (active) setError(errorText(e)) }); return () => { active = false } }, [])
  async function create(chooseEquipment: boolean) {
    if (lock.current) return
    if (!checkFields()) return
    lock.current = true; setBusy(true); setError('')
    try {
      const order = await createOwnershipOrder(sourceClient, client, effectiveDate, comment)
      navigate('/service-orders/' + order.id + (chooseEquipment ? '?edit=1&tab=containers' : ''), { replace: true })
    }
    catch (e) { setError(errorText(e)) } finally { lock.current = false; setBusy(false) }
  }
  return <section className="form-page ownership-page"><div className="page-header"><h1>Новая смена собственника КТК</h1><div className="header-actions"><CloseLink />
      <button className="secondary-button" disabled={busy} onClick={() => create(false)}>Создать</button>
      <button className="primary-button" disabled={busy} onClick={() => create(true)}>{busy ? 'Сохраняем…' : 'Создать и выбрать КТК'}</button></div></div>
    {error && <Notification kind="error">{error}</Notification>}
    <div className="form-workspace"><div className="ownership-tabs-toolbar"><OwnershipTabs tab="main" beforeCreate /></div>
      <section className="form-section ui-form-section"><div className="form-section-heading"><h2>Основная информация</h2></div>
        <div className="form-fields-grid"><div className="form-fields-column">
          <label className="field horizontal-field"><span>Номер заявки</span><UiInput value="" readOnly /></label>
          <label className="field horizontal-field"><span>Количество КТК</span><UiInput value={0} readOnly /></label>
          <label className="field horizontal-field"><span>Прежний собственник <b>*</b></span><UiSelect required disabled={busy} value={sourceClient} onChange={e => {
            const id = e.target.value
            setSourceClient(id)
            if (client === id) setClient('')
            setError('')
          }}><option value="" hidden disabled />{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</UiSelect></label>
          <label className="field horizontal-field"><span>Новый собственник <b>*</b></span><UiSelect required disabled={busy} value={client} onChange={e => { setClient(e.target.value); setError('') }}><option value="" hidden disabled />{clients.filter(c => c.id !== sourceClient).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</UiSelect></label>
          <label className="field horizontal-field"><span>Операция</span><UiInput value="Смена собственника КТК" readOnly /></label>
          <label className="field horizontal-field"><span>Дата передачи <b>*</b></span><UiInput type="date" required max={clock.date} disabled={busy} value={effectiveDate} onChange={e => { setEnteredDate(e.target.value); setError('') }} /></label>
        </div><div className="form-fields-column"><div className="field horizontal-field"><span>Статус</span><div className="ownership-status-field"><StatusBadge status="DRAFT" /></div></div></div></div>
      </section>
      <section className="form-section ui-form-section"><div className="form-section-heading"><h2>Дополнительная информация</h2></div><label className="field horizontal-field ownership-comment"><span>Комментарий</span><UiTextarea disabled={busy} maxLength={1000} value={comment} onChange={e => setComment(e.target.value)} placeholder="Введите комментарий" /></label></section>
    </div>
  </section>
}

export function OwnershipOrderViewPage() {
  const { ownershipOrderId = '' } = useParams()
  return <OwnershipOrderCard key={ownershipOrderId} id={ownershipOrderId} />
}

function OwnershipOrderCard({ id }: { id: string }) {
  const { clock } = useApplicationClock()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'containers' ? 'containers' : 'main'
  const [order, setOrder] = useState<OwnershipHeader | null>(null)
  const [client, setClient] = useState(''), [effectiveDate, setEffectiveDate] = useState(''), [comment, setComment] = useState('')
  const [clients, setClients] = useState<ReferenceOption[]>([])
  const [selection, setSelection] = useState(emptySelectionChanges)
  const [savedOnly, setSavedOnly] = useState(false)
  const [page, setPage] = useState(0), [revision, setRevision] = useState(0)
  const [equipment, setEquipment] = useState<{ key: string; data: OwnershipPage<OwnershipContainer> } | null>(null)
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const draft = order?.status === 'DRAFT', editing = draft && params.get('edit') === '1'
  const headerDirty = !!order && (client !== order.newClientOwner.id || effectiveDate !== (order.transferredAt || '') || comment !== (order.comment || ''))
  const selectionDirty = selection.cleared || selection.added.size > 0 || selection.removed.size > 0
  const selectionCount = (selection.cleared ? 0 : (order?.quantity ?? 0) - selection.removed.size) + selection.added.size
  function applyHeader(value: OwnershipHeader) {
    setOrder(value)
    setClient(value.newClientOwner.id)
    setEffectiveDate(value.transferredAt || '')
    setComment(value.comment || '')
  }
  useEffect(() => {
    let active = true
    getOwnershipOrder(id).then(value => { if (active) applyHeader(value) }).catch(e => { if (active) setError(errorText(e)) })
    return () => { active = false }
  }, [id])
  useEffect(() => {
    if (!editing) return
    let active = true
    getReferenceOptions('clients').then(value => { if (active) setClients(value) }).catch(e => { if (active) setError(errorText(e)) })
    return () => { active = false }
  }, [editing])
  const awaitingDelivery = !!order?.exportQueued && !order.exportSentAt && !order.exportExhausted
  useEffect(() => {
    if (!awaitingDelivery || busy) return
    let active = true
    const refresh = () => {
      if (!document.hidden) getOwnershipOrder(id).then(value => { if (active) setOrder(value) }).catch(e => { if (active) setError(errorText(e)) })
    }
    const timer = window.setInterval(refresh, 5000)
    return () => { active = false; window.clearInterval(timer) }
  }, [id, awaitingDelivery, busy])

  const picking = editing && !savedOnly
  const equipmentKey = [order?.id, picking, page, revision, clock.date].join('/')
  const hasOrder = !!order
  useEffect(() => {
    if (!hasOrder || tab !== 'containers') return
    let active = true
    getOwnershipContainers(id, picking, page)
      .then(value => { if (active) setEquipment({ key: equipmentKey, data: value }) })
      .catch(e => { if (active) setError(errorText(e)) })
    return () => { active = false }
  }, [id, hasOrder, tab, picking, page, equipmentKey])
  const equipmentPage = equipment?.key === equipmentKey ? equipment.data : null

  function changeTab(value: 'main' | 'containers') {
    if (value === tab) return
    setPage(0); setError(''); setMessage('')
    setParams({ ...(editing ? { edit: '1' } : {}), ...(value === 'containers' ? { tab: value } : {}) }, { replace: true })
  }
  function setEditMode(open: boolean) {
    if (!open && tab === 'containers' && headerDirty) {
      setSelection(emptySelectionChanges())
      changeTab('main')
      return
    }
    if (!open && tab === 'main' && selectionDirty && order) {
      applyHeader(order)
      changeTab('containers')
      return
    }
    setParams({ ...(open ? { edit: '1' } : {}), ...(tab === 'containers' ? { tab } : {}) }, { replace: true })
    setPage(0); setSavedOnly(false); setSelection(emptySelectionChanges()); setEquipment(null)
    if (order) applyHeader(order)
    setError(''); setMessage('')
  }
  async function save(accept: boolean) {
    if (lock.current || !order) return
    const savingHeader = !accept && tab === 'main'
    if (savingHeader) {
      if (!effectiveDate) { setError('Укажите дату передачи'); return }
      if (effectiveDate > clock.date) { setError('Дата передачи должна быть не позднее рабочей даты'); return }
      if (!client || client === order.oldClientOwner?.id) { setError('Выберите нового собственника, отличного от прежнего'); return }
    }
    lock.current = true; setBusy(true); setError(''); setMessage('')
    try {
      if (accept) {
        applyHeader(await acceptOwnershipOrder(id))
      } else if (savingHeader) {
        applyHeader(await updateOwnershipOrder(id, client, effectiveDate, comment))
      } else {
        const rows = await saveOwnershipSelection(id, selection)
        setOrder({ ...order, quantity: rows.length })
        setSelection(emptySelectionChanges())
      }
      // The tabs save independently; retain unsaved edits on the other tab.
      if (accept || !(savingHeader ? selectionDirty : headerDirty)) {
        setParams(tab === 'containers' ? { tab } : {}, { replace: true })
      }
      setRevision(v => v + 1); setPage(0)
      setMessage(accept ? 'Смена собственника выполнена.' : savingHeader ? 'Основное сохранено' : 'Состав КТК сохранён')
    } catch (e) {
      if (editing && e instanceof ApiError && e.code === 'OWNERSHIP_DATE_UNAVAILABLE') {
        setError(e.message + '. Измените дату или подберите другой состав на вкладке «Оборудование».')
      } else setError(errorText(e))
    } finally { lock.current = false; setBusy(false) }
  }
  async function resend() {
    if (lock.current || !order?.outboundDataId) return
    lock.current = true; setBusy(true); setError(''); setMessage('')
    try {
      await resendOutboundData(order.outboundDataId)
      setOrder(await getOwnershipOrder(id))
      setMessage('Пакет поставлен в очередь на повторную отправку.')
    } catch (e) { setError(errorText(e)) } finally { lock.current = false; setBusy(false) }
  }
  if (!order) return <section className="form-page"><div className="page-header"><h1>Смена собственника КТК</h1><CloseLink /></div>{error ? <Notification kind="error">{error}</Notification> : <p role="status">Загружаем заявку…</p>}</section>
  const needsDateChange = draft && (order.transferredAt ?? '') > clock.date
  return <section className="form-page ownership-page"><div className="page-header"><h1>Смена собственника КТК №{order.number}</h1><div className="header-actions">
    {editing ? <><button className="secondary-button" disabled={busy} onClick={() => setEditMode(false)}>Отмена</button>{tab === 'containers' && <button className="secondary-button" disabled={busy} onClick={() => changeTab('main')}>← Назад</button>}<button className="primary-button" disabled={busy} onClick={() => save(false)}>{busy ? 'Сохраняем…' : 'Сохранить'}</button>{tab === 'main' && <button className="primary-button" disabled={busy} onClick={() => changeTab('containers')}>Далее →</button>}</> : draft && <><button type="button" className="secondary-button icon-button" aria-label="Редактировать" title="Редактировать" disabled={busy} onClick={() => setEditMode(true)}><ActionIcon name="edit" /></button><button className="primary-button" disabled={busy || !order.quantity || needsDateChange} onClick={() => save(true)}>{busy ? 'Проводим…' : 'Провести'}</button></>}
    <CloseLink />
  </div></div>
    {error && <Notification kind="error" persistent={editing}>{error}</Notification>}{message && <Notification kind="success">{message}</Notification>}
    {needsDateChange && !editing && <Notification kind="error" persistent>Перед проведением измените дату передачи. Последняя допустимая дата — {businessDateLabel(clock.date)}.</Notification>}
    <div className="form-workspace"><div className="ownership-tabs-toolbar"><OwnershipTabs tab={tab} change={changeTab} disabled={busy} />
      {editing && tab === 'containers' && <><label className="ownership-container-choice">
        <UiInput type="checkbox" checked={savedOnly} disabled={busy} onChange={e => { setSavedOnly(e.target.checked); setPage(0); setError('') }} />
        Только сохранённые КТК
      </label>{selectionCount > 0 && <button type="button" className="secondary-button" disabled={busy} onClick={() => setSelection({ ...emptySelectionChanges(), cleared: true })}>Снять выбор КТК</button>}</>}
    </div>
      {tab === 'main' && <><section className="form-section ui-form-section"><div className="form-section-heading"><h2>Основная информация</h2></div><dl className="details-grid">
        <div><dt>Номер заявки</dt><dd>{order.number}</dd></div><div><dt>Статус</dt><dd><StatusBadge status={order.status} /></dd></div>
        {order.exportQueued && <div><dt>Пакет TOS</dt><dd>{order.exportSentAt ? 'Принят Datareon ' + completedAt(order.exportSentAt) + ' UTC' : order.exportError?.replace(/\. Отправка будет повторена\.$/, '') || 'В очереди на отправку'}
          {order.exportExhausted && <><span> Автоматические попытки исчерпаны. </span><button className="secondary-button" disabled={busy} onClick={resend}>Повторить отправку</button></>}
        </dd></div>}
        <div><dt>Количество КТК</dt><dd>{editing ? selectionCount : order.quantity}</dd></div><div><dt>Проведено (UTC)</dt><dd>{order.status === 'DONE' ? completedAt(order.completionAt) : '—'}</dd></div>
        <div><dt><label htmlFor="ownership-effective-date">Дата передачи</label></dt><dd>{editing ? <UiInput id="ownership-effective-date" type="date" required max={clock.date} disabled={busy} value={effectiveDate} onChange={e => { setEffectiveDate(e.target.value); setError('') }} /> : order.transferredAt ? businessDateLabel(order.transferredAt) : '—'}</dd></div>
        <div><dt>Прежний собственник</dt><dd>{order.oldClientOwner?.name || '—'}</dd></div>
        <div><dt><label htmlFor="ownership-new-client">Новый собственник</label></dt><dd>{editing ? <UiSelect id="ownership-new-client" required disabled={busy} value={client} onChange={e => { setClient(e.target.value); setError('') }}>
          {client === order.newClientOwner.id && !clients.some(c => c.id === client) && <option value={client}>{order.newClientOwner.name}</option>}
          {clients.filter(c => c.id !== order.oldClientOwner?.id).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </UiSelect> : order.newClientOwner.name}</dd></div><div className="ownership-service-field"><dt>Операция</dt><dd>Смена собственника КТК</dd></div>
      </dl></section><section className="form-section ui-form-section"><div className="form-section-heading"><h2>Дополнительная информация</h2></div>{editing ? <label className="field horizontal-field ownership-comment"><span>Комментарий</span><UiTextarea disabled={busy} value={comment} maxLength={1000} onChange={e => setComment(e.target.value)} placeholder="Введите комментарий" /></label> : <dl className="details-grid"><div className="details-wide"><dt>Комментарий</dt><dd className="ownership-comment-text">{order.comment || '—'}</dd></div></dl>}</section></>}
      {tab === 'containers' && <>
        {picking && headerDirty && <p className="composition-hint">Подбор использует сохранённые поля вкладки «Основное».</p>}
        <OwnershipContainerTable rows={equipmentPage?.content ?? []} loading={!equipmentPage && !error} picking={picking} selection={editing ? selection : undefined} busy={busy}
          onToggle={(row, checked) => setSelection(previous => toggleSelection(previous, row, checked))} />
        {equipmentPage && <Pagination data={equipmentPage} change={setPage} />}
      </>}
    </div>

  </section>
}

function VisitPeriodCells({ period }: { period?: OwnershipVisitPeriod }) {
  if (!period) return <><td>—</td><td>—</td><td>—</td><td>—</td></>
  return <>
    <td>{period.orderType === 'RECEIVING_ORDER' ? 'Поставка' : 'Смена собственника'}</td>
    <td><Link to={historyOrderPath(period)}>{period.orderNumber}</Link></td>
    <td><time dateTime={period.occurredAt}>{businessDateLabel(period.date)}</time></td>
    <td>{period.ownerName}</td>
  </>
}

function OwnershipContainerTable({ rows, loading, picking, selection, busy, onToggle }: {
  rows: OwnershipContainer[]; loading: boolean; picking: boolean; selection?: SelectionChanges; busy: boolean
  onToggle: (row: OwnershipContainer, checked: boolean) => void
}) {
  return <div className="table-wrap"><table className="ownership-container-table">
    <thead><tr>
      <th scope="col">КТК</th><th scope="col" style={{ width: 190 }}>Тип заявки</th>
      <th scope="col">Номер заявки</th><th scope="col">Дата события, МСК</th><th scope="col">Собственник КТК</th>
    </tr></thead>
    {!rows.length && <tbody><tr><td colSpan={5}>
      {loading ? 'Загружаем КТК…' : picking ? 'Доступных КТК не найдено' : 'КТК не выбраны'}
    </td></tr></tbody>}
    {rows.map(row => <tbody key={row.container.id}>
      <tr>
        <th scope="rowgroup" rowSpan={Math.max(1, row.visitPeriods.length)}>
          {selection ? <label className="ownership-container-choice">
            <UiInput type="checkbox" aria-label={'Выбрать КТК ' + row.container.code} disabled={busy}
              checked={isSelected(row, selection)} onChange={e => onToggle(row, e.target.checked)} />
            {row.container.code}
          </label> : row.container.code}
        </th>
        <VisitPeriodCells period={row.visitPeriods[0]} />
      </tr>
      {row.visitPeriods.slice(1).map(period => <tr key={period.orderId}><VisitPeriodCells period={period} /></tr>)}
    </tbody>)}
  </table></div>
}
