import { selectContainer } from '../visitAutofill'
import { getOrderContainerOptions, refreshVisitState } from '../api'
import { validateZpu, vehicleZpuPayload, zpuPayload } from '../containerZpu'
import { Notification } from '../components/Notification'
import { RailwayReceivingHierarchy } from '../components/RailwayReceivingHierarchy'
import { withCargoItems } from '../orderForm'
import { AddedContainerCargo } from '../components/AddedContainerCargo'
import { containerAdditionsPayload, type DraftContainerAddition } from '../orderContainerAdditions'
import { RoutePicker } from '../components/RoutePicker'
import { VehicleReceivingCargoTable } from '../components/VehicleReceivingCargoTable'
import { OrderContainerTable } from '../components/OrderContainerTable'
import { ActionIcon } from '../components/ActionIcon'
import { RouteInformation } from '../components/RouteInformation'
import { WaybillCompositionTable } from '../components/WaybillCompositionTable'
import { businessDateTimeToInstant, instantToBusinessDateTime, moscowInstantLabel, useApplicationClock } from '../applicationClock'
import { StatusBadge } from '../components/StatusBadge'
import { OrderStatusAction } from '../components/OrderStatusAction'
import { ShipmentPlanOwner } from '../components/ShipmentPlanOwner'
import { ReceiptWagonOwners } from '../components/ReceiptWagonOwners'
import { TosShipmentDialog } from '../components/TosShipmentDialog'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { updateOrderContainerAttributes, assignRouteOrders, getOrder, getRoutes, getReferenceOptions } from '../api'
import type { OrderConfig, OrderDetails } from '../domain'
import { containerTypeLabel, fillingTypeLabel, transportTypeLabel } from '../domain'
import { getWaybillStationName } from '../waybillOptions'
import type { RouteSummary, RouteType } from '../routes'

import { UiInput, UiSelect } from '../components/FormControls'

const vehicleTabs = ['Основное', 'КТК', 'Груз']

const receivingRailwayTabs = ['Основное', 'Накладные', 'Вагоны', 'КТК', 'Груз']
const shippingRailwayTabs = ['Основное', 'Вагоны', 'КТК', 'Груз']


export function OrderViewPage({ config }: { config: OrderConfig }) {
  const { orderId = '' } = useParams()
  return <OrderCard key={orderId} config={config} orderId={orderId} />
}

function OrderCard({ config, orderId }: { config: OrderConfig; orderId: string }) {
  const { clock } = useApplicationClock()
  const [ownerActionTarget, setOwnerActionTarget] = useState<HTMLDivElement | null>(null)
  const [activeTab, setActiveTab] = useState(1)
  const [order, setOrder] = useState<OrderDetails | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [routes, setRoutes] = useState<RouteSummary[]>([])
  const [selectedRouteId, setSelectedRouteId] = useState('')
  const [routeError, setRouteError] = useState('')
  const [routesLoading, setRoutesLoading] = useState(true)
  const [containerAdditions,setContainerAdditions]=useState<DraftContainerAddition[]>([])
  const [containerOptions,setContainerOptions]=useState<import('../domain').ReferenceOption[]>([])
  const [hazardOptions, setHazardOptions] = useState<import('../domain').ReferenceOption[]>([])
  const [cargoOptions,setCargoOptions]=useState<import('../domain').ReferenceOption[]>([])
  const [additionReferencesLoading,setAdditionReferencesLoading]=useState(false)
  const [containerDraft, setContainerDraft] = useState<OrderDetails['containers']>([])
  const [defaultOwnerDraft, setDefaultOwnerDraft] = useState('')
  const [plannedAtDraft, setPlannedAtDraft] = useState('')
  const [consignorDraft, setConsignorDraft] = useState('')
  const [consigneeDraft, setConsigneeDraft] = useState('')
  const [ownerClients, setOwnerClients] = useState<import('../domain').ReferenceOption[]>([])
  const [editing, setEditing] = useState(false)
  const [saveMessage, setSaveMessage] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const [refreshId, setRefreshId] = useState('')
  const visitPending = containerAdditions.some(({ container }) => container.visitLookup || container.visitError)

  useEffect(() => {
    let active = true
    getOrder(config.apiPath, orderId)
      .then((response) => active && setOrder(response))
      .catch((requestError: unknown) => {
        if (active) setError(requestError instanceof Error ? requestError.message : 'Не удалось загрузить заявку')
      })
      .finally(() => active && setLoading(false))
    return () => { active = false }
  }, [config.apiPath, orderId])

  useEffect(() => {
    let active = true
    getRoutes().then(value => { if (active) setRoutes(value) })
      .catch(() => { if (active) setRouteError('Не удалось загрузить рейсы') })
      .finally(() => { if (active) setRoutesLoading(false) })
    return () => { active = false }
  }, [])

  const isRailwayReceiving = config.kind === 'receiving' && order?.transportType === 'RAILWAY'
  const isRailwayShipping = config.kind === 'shipping' && order?.status !== 'REJECTED' && order?.transportType === 'RAILWAY'

  const isRailway = isRailwayReceiving || isRailwayShipping
  const tabs = isRailwayReceiving
    ? receivingRailwayTabs
    : isRailwayShipping
      ? shippingRailwayTabs
      : vehicleTabs

  const visibleTabs = [tabs[0], 'Рейс', ...tabs.slice(1)]
  const contentTab = activeTab === 2 ? 0 : activeTab > 2 ? activeTab - 1 : activeTab
  const [tosDialogOpen, setTosDialogOpen] = useState(false)
  const [refreshingPacket, setRefreshingPacket] = useState(false)
  const numberedContainers = order ? [...order.containers, ...order.railwayCarriages.flatMap(w => w.containers)] : []
  const canEditDefaultOwner = config.kind === 'receiving' && order?.status === 'DRAFT'
  const canAddContainers = order?.status === 'DRAFT' && order.fillingType === 'ALL'
    && (order.transportType === 'VEHICLE' || (config.kind === 'shipping' && order.transportType === 'RAILWAY'))
  const canEditContainers = order?.status === 'DRAFT' && (numberedContainers.length > 0 || canAddContainers)

  const canEditMetadata = order?.status === 'DRAFT'
  const canEditRoute = order?.status === 'DRAFT' && !order.routeId
  const displayedRouteId = order?.routeId
  const assignedRoute = routes.find(route => route.id === displayedRouteId)
  const packetAction = config.kind === 'shipping' && order?.fillingType === 'NONE_CONTAINER'
    ? <button type="button" className="primary-button" disabled={refreshingPacket} onClick={() => setTosDialogOpen(true)}>Отправить пакет TOS</button>
    : undefined

  async function refreshPlan() { setOrder(await getOrder(config.apiPath,orderId)) }
  function statusChanged(status: string) {
    setOrder(value => value ? { ...value, status } : value)
    getOrder(config.apiPath, orderId).then(setOrder).catch(e => setError(String(e)))
    getRoutes().then(setRoutes).catch(e => setRouteError(String(e)))
  }

  async function packetSent(container: string) {
    setTosDialogOpen(false)
    setRefreshingPacket(true)
    setSaveMessage('')
    setError('')
    try {
      const updated = await getOrder(config.apiPath, orderId)
      setOrder(updated)
      setSaveMessage(updated.status === 'DONE' ? `КТК ${container} вывезен. Заявка выполнена.` : `КТК ${container} вывезен. Можно отправить следующий пакет.`)
      getRoutes().then(setRoutes).catch(e => setRouteError(String(e)))
    } catch {
      setError(`Пакет по КТК ${container} обработан. Обновите страницу, чтобы увидеть актуальный состав заявки.`)
    } finally {
      setRefreshingPacket(false)
    }
  }
  const statusAction = order && <OrderStatusAction key={order.id} apiPath={config.apiPath} id={order.id}
    status={order.status} onChanged={statusChanged} completionAction={packetAction} />
  const plannedAt = config.kind === 'receiving' ? order?.arrivalAt : order?.departureAt
  function startEditing() {
    setContainerAdditions([])
    if (canEditContainers && !isRailwayReceiving) {
      setAdditionReferencesLoading(true)
      Promise.all([getOrderContainerOptions(config.kind === 'shipping'), getReferenceOptions('etsng-codes'), getReferenceOptions('hazard-classes')])
      .then(([containers,cargo,classes])=>{setContainerOptions(containers);setCargoOptions(cargo);setHazardOptions(classes)})
      .catch(e=>setSaveError(e instanceof Error?e.message:'Не удалось загрузить справочники'))
      .finally(()=>setAdditionReferencesLoading(false))}
    setPlannedAtDraft(plannedAt ? instantToBusinessDateTime(plannedAt) : '')
    setConsignorDraft(order?.shipper?.name || order?.consignor || '')
    setConsigneeDraft(order?.consignee?.name || '')
    setDefaultOwnerDraft(order?.defaultContainerOwnerId || '')
    getReferenceOptions('clients').then(setOwnerClients).catch(e => setSaveError(String(e)))
    setContainerDraft(numberedContainers.map(row => ({ ...row })))
    setSelectedRouteId(order?.routeId ?? '')
    setSaveError('')
    setSaveMessage('')
    setEditing(true)
  }
  const cargoRows = editing && canEditContainers ? containerDraft : numberedContainers
  const wagonNames = new Map<string, string>()
  if (isRailwayShipping) {
    for (const wagon of order?.railwayCarriages ?? []) {
      for (const row of wagon.containers) wagonNames.set(row.containerId, wagon.railwayCarriageCode)
      for (const row of containerAdditions) {
        if (row.railwayCarriageId === wagon.railwayCarriageId) wagonNames.set(row.container.id, wagon.railwayCarriageCode)
      }
    }
  }

  function changedCargoClasses(row: OrderDetails['containers'][number]) {
    const saved = numberedContainers.find(container => container.containerId === row.containerId)
    const changes = (row.cargoItems ?? []).flatMap(item => {
      const prior = saved?.cargoItems?.find(other => other.id === item.id)
      if (!item.id || (prior?.hazardClassId ?? null) === (item.hazardClassId ?? null)) return []
      return [{ id: item.id, hazardClassId: item.hazardClassId ?? null }]
    })
    return changes.length ? changes : undefined
  }

  function changeClass(containerId: string, itemId: string, classId: string) {
    setContainerDraft(current => current.map(container => container.containerId !== containerId ? container : {
      ...container,
      cargoItems: container.cargoItems?.map(item => item.id !== itemId ? item : {
        ...item, hazardClassId: classId || null, hazardClassName: hazardOptions.find(option => option.id === classId)?.name,
      }),
    }))
  }

  function containerTable(rows: OrderDetails['containers'], railwayCarriageId?: string) {
    const adding=editing&&canAddContainers
    const pending=adding?containerAdditions.filter(row=>row.railwayCarriageId===railwayCarriageId):[]
    const keys=pending.map(row=>row.key)
    const allRows=[...rows.map(row=>({...(editing&&canEditContainers?containerDraft.find(c=>c.containerId===row.containerId)??row:row),key:row.containerId,name:row.containerName})),
      ...pending.map(row=>({...row.container,key:row.key,containerId:row.container.id}))]
    return <><OrderContainerTable railwayShipping={isRailwayShipping} defaultOwnerId={config.kind==='receiving'?defaultOwnerDraft||order?.defaultContainerOwnerId||undefined:undefined} ownerReadOnly={config.kind==='shipping'} ownerRefreshKey={config.kind==='shipping'&&order?.status==='DRAFT'?clock.date+':'+clock.version:undefined} key={editing?'edit':'view'}
      rows={allRows} options={containerOptions} selectableKeys={keys} removableKeys={keys} allowEmptyEdit={!!adding} addDisabled={additionReferencesLoading}
      selectedIds={[...numberedContainers.map(c=>c.containerId),...containerAdditions.map(row=>row.container.id)]}
      onAdd={adding?()=>setContainerAdditions(current=>[...current,{key:'new:'+crypto.randomUUID(),railwayCarriageId,container:{id:'',name:'',empty:false,etsngCodeId:'',weight:''}}]):undefined}
      onRemove={adding?key=>setContainerAdditions(current=>current.filter(row=>row.key!==key)):undefined}
      onSelect={adding ? (key, id) => {
        const option = containerOptions.find(c => c.id === id)
        const container = selectContainer(id, option?.name ?? '', config.kind === 'shipping', isRailwayShipping,
          resolve => setContainerAdditions(rows => rows.map(row => row.key === key
            ? { ...row, container: resolve(row.container) } : row)))
        setContainerAdditions(rows => rows.map(row => row.key === key ? { ...row, container } : row))
      } : undefined}
      onChange={editing&&canEditContainers?(key,change)=>{
        if(key.startsWith('new:'))setContainerAdditions(current=>current.map(row=>row.key===key?{...row,container:{...row.container,...change,...(change.empty?{etsngCodeId:'',weight:'',cargoItems:undefined}:{})}}:row))
        else setContainerDraft(current=>current.map(row=>row.containerId===key?{...row,...change}:row))
      }:undefined}/>
    </>
  }
  async function applyBulkOwner(ids: string[], owner: import('../domain').ReferenceOption) {
    if (!order || saving || !canEditContainers || !isRailwayReceiving) throw new Error('Собственника можно менять только в черновике поставки')
    const selected = new Set(ids)
    if (editing) {
      setContainerDraft(current => current.map(row => selected.has(row.containerId) ? { ...row, ownerClientId: owner.id, ownerClientName: owner.name } : row))
      return
    }
    setSaving(true); setSaveError(''); setSaveMessage('')
    try {
      const updated = await updateOrderContainerAttributes(config.apiPath, order.id, ids.map(containerId => ({ containerId, ownerClientId: owner.id })))
      setOrder(updated)
    } finally { setSaving(false) }
  }
  async function replaceContents(row: OrderDetails['containers'][number]) {
    if (!order || saving || !row.availableVisitStateId) return
    setSaving(true)
    setSaveMessage('')
    setSaveError('')
    try {
      setOrder(await refreshVisitState(order.id, row.containerId, row.availableVisitStateId))
      setSaveMessage(`Груз и ЗПУ для КТК ${row.containerName} обновлены`)
      setRefreshId('')
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : 'Не удалось обновить груз и ЗПУ')
    } finally { setSaving(false) }
  }

  async function saveOrder() {
    if (!order || saving) return
    setSaving(true)
    setSaveError('')
    try {
      if (isRailwayShipping) {
        const errors: string[] = []
        containerDraft.forEach(row => validateZpu(row.zpu, `КТК ${row.containerName}`, errors))
        if (errors.length) throw new Error(errors.join('. '))
      }
      const additions=containerAdditionsPayload(containerAdditions,numberedContainers.map(c=>c.containerId))
      if (canEditMetadata || (canEditContainers && containerDraft.length) || canEditDefaultOwner || additions.length) {
        const updated = await updateOrderContainerAttributes(config.apiPath, order.id, containerDraft.map(row => ({
          containerId: row.containerId, ownerClientId: row.ownerClientId || null,
          ...(!isRailwayReceiving && row.zpu !== numberedContainers.find(c => c.containerId === row.containerId)?.zpu && {
            zpu: isRailwayShipping ? zpuPayload(row.zpu ?? []) : vehicleZpuPayload(row.zpu ?? []),
          }),
          ...(!isRailwayReceiving && { cargoItems: changedCargoClasses(row) }),
        })), canEditDefaultOwner ? defaultOwnerDraft : undefined, additions, canEditMetadata ? {
          plannedAt: plannedAtDraft ? businessDateTimeToInstant(plannedAtDraft, plannedAt) : null,
          consignor: consignorDraft.trim() || null, consignee: consigneeDraft.trim() || null,
        } : undefined)
        setOrder(updated)
        setContainerAdditions([])
      }
      if (canEditRoute && selectedRouteId) {
        const updated = await assignRouteOrders(selectedRouteId, [order.id])
        setOrder(current => current ? { ...current, routeId: updated.route.id } : current)
        setRoutes(current => current.map(route => route.id === updated.route.id ? updated.route : route))
      }
      setEditing(false)
      setSaveMessage('Заявка сохранена')
    } catch (cause) { setSaveError(cause instanceof Error ? cause.message : 'Не удалось сохранить заявку') }
    finally { setSaving(false) }
  }

  return (
    <section className="form-page view-page">
      <div className="page-header form-page-header">
        <div className="view-title">
          <h1>{config.kind === 'receiving' ? 'Заявка на поставку' : 'Заявка на вывоз'}{order ? ` №${order.code}` : ''}</h1>

        </div>
        <div className="view-header-actions">{editing && order && <div className="header-actions">            <button type="button" className="secondary-button" disabled={saving} onClick={() => { setEditing(false); setSelectedRouteId(''); setSaveError('') }}>Отмена</button>
            <button type="button" className="primary-button" disabled={saving || visitPending} onClick={saveOrder}>{saving ? 'Сохраняем…' : 'Сохранить'}</button></div>}{(canEditMetadata || canEditRoute || canEditContainers || canEditDefaultOwner) && !editing && <button type="button" className="secondary-button icon-button" disabled={saving} onClick={startEditing} aria-label="Редактировать" title="Редактировать"><ActionIcon name="edit" /></button>}{order && !editing && !saving && statusAction}<Link className="close-button" to={config.listPath} aria-label="Вернуться в реестр" title="Закрыть"><ActionIcon name="close" /></Link></div>
      </div>
      {tosDialogOpen && order?.status === 'ACCEPTED' && <TosShipmentDialog order={order} vehicleNumber={assignedRoute?.vehicleNumber}
        onClose={() => setTosDialogOpen(false)} onSent={packetSent} />}
      <div className="form-workspace">
        {loading && <div className="view-loading">Загружаем заявку…</div>}
        {error && <div className="view-error-state"><Notification kind="error">{error}</Notification><Link className="secondary-button" to={config.listPath}>← Вернуться в реестр</Link></div>}

        {order && !loading && <>
          <div className="order-tabs-toolbar">
          <div className="stepper view-tabs" aria-label="Разделы заявки">
            {visibleTabs.map((label, index) => <button type="button" className={`step ${activeTab === index + 1 ? 'current' : ''}`} key={label} onClick={() => setActiveTab(index + 1)}>{label}</button>)}
          </div>

          <div className="order-tabs-actions" ref={setOwnerActionTarget} />
          </div>

          {activeTab === 1 && <div className="form-section">
            <div className="form-section-heading"><h2>Основная информация</h2></div>
            <dl className="details-grid">
              <div><dt>Номер заявки</dt><dd>{order.code}</dd></div>
              {<div><dt>Вид договора</dt><dd>{order.contractType || 'Не указан'}</dd></div>}

              <div><dt>Дата создания</dt><dd>{order.createdAt ? moscowInstantLabel(order.createdAt, 'date') : 'Не указана'}</dd></div>
              <div><dt>Статус</dt><dd><StatusBadge status={order.status} /></dd></div>

              <div><dt>Клиент</dt><dd>{order.clientName}</dd></div>
              <div aria-hidden="true" />
              <div><dt>Договор</dt><dd>{order.contractName ?? 'Не указан (ранее созданная заявка)'}</dd></div>
            </dl>
            <div className="form-section-heading ui-section-divider"><h2>Параметры заявки</h2></div>
            <dl className="details-grid">
              <div><dt>Площадка</dt><dd>{order.terminalArea?.name ?? '—'}</dd></div>
              <div><dt>Валюта стоимости груза</dt><dd>RUB</dd></div>



              <div><dt>Транспорт</dt><dd>{transportTypeLabel(order.transportType)}</dd></div>
              <div><dt>{config.kind === 'receiving' ? 'Дата и время поступления' : 'Дата и время вывоза'}, МСК</dt><dd>{editing && canEditMetadata ? <UiInput type="datetime-local" step={60} aria-label={config.kind === 'receiving' ? 'Дата и время поступления' : 'Дата и время вывоза'} value={plannedAtDraft} disabled={saving} onChange={e => setPlannedAtDraft(e.target.value)} /> : plannedAt ? moscowInstantLabel(plannedAt, 'minute') : 'Не указаны'}</dd></div>
              <div><dt>Номер транспортной накладной</dt><dd>{order.transportWaybillNumber || 'Не указан'}</dd></div>
              {config.kind === 'receiving' && <div><dt>Собственник КТК по умолчанию</dt><dd>{editing && canEditDefaultOwner ? <><UiSelect aria-label="Собственник КТК по умолчанию" value={defaultOwnerDraft} disabled={saving || !ownerClients.length} onChange={event => { const value=event.target.value; setDefaultOwnerDraft(value); setContainerAdditions(current=>current.map(row=>({...row,container:{...row.container,ownerClientId:value,ownerClientName:ownerClients.find(client=>client.id===value)?.name}}))); setContainerDraft(current => current.map(row => ({ ...row, ownerClientId:value, ownerClientName:ownerClients.find(client => client.id===value)?.name }))) }}>{ownerClients.map(client => <option key={client.id} value={client.id}>{client.name}</option>)}</UiSelect><small>Смена значения обновит собственников всех КТК заявки.</small></> : order.defaultContainerOwnerName || 'Не указан'}</dd></div>}
              {config.kind === 'shipping' && <div className="details-wide"><dt>Наличие данных</dt><dd>{fillingTypeLabel(order.fillingType)}</dd></div>}
            </dl>
            {<>
              <div className="form-section-heading ui-section-divider"><h2>Контактная информация</h2></div>
              <dl className="details-grid">
                {config.kind === 'receiving' ? <div><dt>Грузоотправитель</dt><dd>{editing && canEditMetadata ? <UiSelect aria-label="Грузоотправитель" value={consignorDraft} disabled={saving || !ownerClients.length} onChange={e => setConsignorDraft(e.target.value)}><option value="" hidden disabled />{ownerClients.map(client => <option key={client.id} value={client.name}>{client.name}</option>)}</UiSelect> : order.shipper?.name || order.consignor || 'Не указан'}</dd></div> : <div><dt>Грузополучатель</dt><dd>{editing && canEditMetadata ? <UiSelect aria-label="Грузополучатель" value={consigneeDraft} disabled={saving || !ownerClients.length} onChange={e => setConsigneeDraft(e.target.value)}><option value="" hidden disabled />{ownerClients.map(client => <option key={client.id} value={client.name}>{client.name}</option>)}</UiSelect> : order.consignee?.name || 'Не указан'}</dd></div>}
                <div><dt>Телефон</dt><dd>{order.phone || 'Не указан'}</dd></div>
                <div><dt>Уполномоченный представитель</dt><dd>{order.authorizedRepresentative || 'Не указан'}</dd></div>
                <div><dt>Email</dt><dd>{order.email || 'Не указан'}</dd></div>
              </dl>
              <div className="form-section-heading ui-section-divider"><h2>Дополнительная информация</h2></div>
              <dl className="details-grid"><div className="details-wide"><dt>Комментарий</dt><dd className="receiving-comment">{order.comment || 'Не указан'}</dd></div></dl>
            </>}
          </div>}

          {saveMessage && <Notification kind="success">{saveMessage}</Notification>}
        {!editing && canAddContainers && config.kind === 'shipping' && numberedContainers
          .filter(row => row.availableVisitStateId && row.availableVisitStateId !== row.containerVisitStateId)
          .map(row => <div className="form-section" key={row.containerId}>
            {refreshId === row.containerId ? <>
              <p>Заменить груз и ЗПУ для КТК {row.containerName} данными текущего визита? Ручные изменения этих полей будут потеряны.</p>
              <button type="button" className="secondary-button" disabled={saving} onClick={() => setRefreshId('')}>Отмена</button>
              <button type="button" className="primary-button" disabled={saving} onClick={() => replaceContents(row)}>Заменить</button>
            </> : <>
              <p>Для КТК {row.containerName} появились новые данные визита. Обновите их до подтверждения рейса.</p>
              <button type="button" className="secondary-button" disabled={saving} onClick={() => setRefreshId(row.containerId)}>Обновить груз и ЗПУ</button>
            </>}
          </div>)}
          {activeTab === 2 && <div className="order-route-tab">
            {editing && canEditRoute && order.transportType && <div className="form-section"><RoutePicker routes={routes} routeType={config.kind.toUpperCase() as RouteType} transportType={order.transportType} terminalAreaId={order.terminalArea.id}
              selectedId={selectedRouteId} onSelect={setSelectedRouteId} loading={routesLoading} error={routeError} disabled={saving}
              onCreated={route=>setRoutes(current=>[route,...current])}
              /></div>}
            {!editing && <RouteInformation route={assignedRoute} linkNumber transportType={order.transportType} routeType={config.kind.toUpperCase() as RouteType} />}
            {!editing && displayedRouteId && !assignedRoute && (routesLoading ? <p role="status">Загружаем рейс…</p> : <Link to={'/routes/' + displayedRouteId}>Открыть рейс</Link>)}
            {routeError && <Notification kind="error">{routeError}</Notification>}
          </div>}

          {contentTab === 2 && !isRailway && <>
            {order.containerQuantities.length > 0 && <div className="quantity-section"><h3>Плановые группы КТК</h3><div className="view-container-quantity-list">{order.containerQuantities.map((row) => <article className="container-quantity-card" key={row.id}><div className="view-container-quantity-head"><strong>{row.quantity} КТК</strong><span>{containerTypeLabel(row.type)}</span>{row.ownerName && <span>Собственник КТК · {row.ownerName}</span>}<span>{row.empty ? 'Порожние' : 'Гружёные'}</span></div>{order.status === 'DRAFT' && <ShipmentPlanOwner orderId={order.id} rowId={row.id} type={row.type} ownerId={row.ownerClientId} onSaved={refreshPlan}/>}</article>)}</div></div>}
            {containerTable(order.containers)}
          </>}



          {contentTab === 2 && isRailwayReceiving && <section className="form-section composition-section" aria-label="Накладные">
            <div className="table-wrap order-composition-wrap"><table className="order-waybills-table" aria-label="Накладные заявки">
              <thead><tr><th scope="col" className="composition-index">№</th><th scope="col">Номер накладной</th><th scope="col">Станция отправления</th><th scope="col">Станция назначения</th><th scope="col">Плательщик</th></tr></thead>
              <tbody>{order.waybills.length ? order.waybills.map((waybill, index) => <tr key={waybill.id}>
                <td className="composition-index">{index + 1}</td><td>{waybill.number}</td><td>{getWaybillStationName(waybill.departureStation)}</td><td>{getWaybillStationName(waybill.destinationStation)}</td><td>{waybill.payer}</td>
              </tr>) : <tr><td colSpan={5} className="composition-empty">Накладные не найдены</td></tr>}</tbody>
            </table></div>
          </section>}

          {isRailwayReceiving&&contentTab===4&&<RailwayReceivingHierarchy bulkOwnerActionTarget={ownerActionTarget} waybills={order.waybills} onBulkOwnerChange={canEditContainers ? applyBulkOwner : undefined} bulkOwnerDisabled={saving}
            containers={order.containers.map(row=>editing&&canEditContainers?containerDraft.find(c=>c.containerId===row.containerId)??row:row)}
            defaultOwnerId={defaultOwnerDraft||order.defaultContainerOwnerId||undefined}
            onChange={editing&&canEditContainers?(id,change)=>setContainerDraft(current=>current.map(row=>row.containerId===id?{...row,...change}:row)):undefined}/>}  
          {isRailwayReceiving && contentTab === 3 && <ReceiptWagonOwners orderId={order.id} draft={order.status === 'DRAFT'} />}
          {isRailwayReceiving && (contentTab === 3 || contentTab === 5) && (
            <WaybillCompositionTable wagonAttributes key={contentTab} waybills={order.waybills} tab={contentTab === 3 ? 'wagons' : 'cargo'} />
          )}

          {contentTab === 2 && isRailwayShipping && <div className="form-section railway-details">
            {order.railwayCarriages.length > 0 && <div className="shipping-railway-list">{order.railwayCarriages.map((carriage, index) => <article className="shipping-railway-card view-shipping-railway-card" key={carriage.railwayCarriageId}><div className="shipping-railway-card-head"><strong>Вагон {index + 1}</strong><span className="railway-carriage-code">{carriage.railwayCarriageCode}</span>{carriage.ownerName && <span>Собственник вагона · {carriage.ownerName}</span>}</div></article>)}</div>}

            {order.railwayCarriages.length === 0 && <div className="inline-empty">Вагоны не найдены</div>}
          </div>}

          {contentTab === 3 && isRailwayShipping && <div className="form-section railway-details">
            {order.railwayCarriages.length > 0 && <div className="shipping-railway-list">{order.railwayCarriages.map((carriage, index) => <article className="shipping-railway-card view-shipping-railway-card" key={carriage.railwayCarriageId}>
              <div className="shipping-railway-card-head"><strong>Вагон {index + 1}</strong><span className="railway-carriage-code">{carriage.railwayCarriageCode}</span>{carriage.ownerName && <span>Собственник вагона · {carriage.ownerName}</span>}<span className="railway-container-count">{carriage.containers.length} КТК</span></div>
              {containerTable(carriage.containers,carriage.railwayCarriageId)}
            </article>)}</div>}
            {order.railwayCarriages.every((carriage) => carriage.containers.length === 0) && <div className="inline-empty">КТК не найдены</div>}
          </div>}

          {((contentTab === 4 && isRailwayShipping) || (contentTab === 3 && !isRailway)) && <>
            <VehicleReceivingCargoTable containers={cargoRows} wagonNames={wagonNames} hazardOptions={hazardOptions}
              disabled={saving || additionReferencesLoading} onClassChange={editing && canEditContainers ? changeClass : undefined} />
            {editing && canAddContainers && <AddedContainerCargo rows={containerAdditions} options={cargoOptions}
              hazardOptions={hazardOptions} wagonNames={wagonNames} disabled={saving || additionReferencesLoading || visitPending}
              onChange={(id, items) => setContainerAdditions(current => current.map(row => row.container.id === id
                ? { ...row, container: withCargoItems(row.container, items) } : row))} />}
            {!cargoRows.some(row => !row.empty && (row.cargoItems?.length || row.cargo)) &&
              !(editing && containerAdditions.some(row => row.container.id && !row.container.empty)) &&
              <div className="all-empty-message"><span>✓</span><div><strong>В заявке нет гружёных КТК</strong><p>Данные о грузе отсутствуют.</p></div></div>}
          </>}
          {saveError && <Notification kind="error">{saveError}</Notification>}

        </>}
      </div>
    </section>
  )
}
