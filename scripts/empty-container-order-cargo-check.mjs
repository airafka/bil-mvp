// Run against the disposable 391498 test stack after applying its migrations.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

const base = 'http://127.0.0.1:18391'
const database = 'billing_marker_391498_test'
const dbContainer = 'billing-etsng-391498-db'
const docker = (...args) => execFileSync(process.env.DOCKER_CLI || 'docker', args, { encoding: 'utf8' }).trim()
const sql = query => docker('exec', dbContainer, 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1', '-U', 'billing', '-d', database, '-c', query)

async function api(path, method = 'GET', body, expected = 200) {
  const reply = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await reply.text()
  assert.equal(reply.status, expected, method + ' ' + path + ' ' + text)
  return text ? JSON.parse(text) : null
}

function verifyTestDatabase() {
  const matches = docker('ps', '--format', '{{.ID}} {{.Ports}}').split('\n')
    .filter(row => /(?:127\.0\.0\.1|0\.0\.0\.0):18391->8080\/tcp/.test(row))
  assert.equal(matches.length, 1, 'Expected one test backend on port 18391')
  const backend = matches[0].split(' ')[0]
  const addresses = docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{println .IPAddress}}{{end}}', backend).split(/\s+/)
  assert.ok(addresses.every(value => /^\d+\.\d+\.\d+\.\d+$/.test(value)))
  const networkAddresses = addresses.map(ip => "'" + ip + "'::inet").join(',')
  assert.equal(sql('select distinct datname from pg_stat_activity where client_addr in (' + networkAddresses + ')'),
    database, 'The backend must have a live connection to the isolated test DB')
}

await api('/actuator/health')
verifyTestDatabase()
const markerId = sql('select empty_container_etsng_id()')
assert.match(markerId, /^[\da-f-]{36}$/)
const contracts = await api('/api/references/contracts')
const [contract] = contracts
const area = (await api('/api/references/terminal-areas')).find(row => row.code === 'CONTAINER')
const [wagon] = await api('/api/references/railway-carriages')
const codes = (await api('/api/references/etsng-codes')).filter(row => row.id !== markerId)
assert.ok(contract && area && wagon && codes.length >= 2)
const available = sql(`select c.id from container c left join container_owner o on o.container_id=c.id
  where c.container_type='STANDARD_20' and (o.id is null or o.status='DEPARTED')
    and not exists(select 1 from container_owner_history h where h.container_id=c.id and h.occurred_at>billing_now())
  order by (o.id is null) desc,c.id limit 2`).split('\n')
assert.equal(available.length, 2, 'Expected two available standard 20-foot containers to receive')
const [emptyId, loadedId] = available.map(id => id.trim())
const empty = { containerId: emptyId, empty: true }
const hazardClassId = sql('select id from danger_class order by id limit 1')
const realItems = [
  { etsngCodeId: codes[0].id, wightGross: 123.501, wightNet: 100.125, hazardClassId },
  { etsngCodeId: codes[1].id, weight: 37.25 }, // legacy gross field, net remains unknown
]
const seals = [{ zpu: '0003' }, { zpu: '0059' }]
const loaded = { containerId: loadedId, empty: false, cargoItems: realItems, zpu: seals }
const common = { clientId: contract.clientId, contractId: contract.id, terminalAreaId: area.id, transportType: 'VEHICLE' }
const clock = await api('/api/application-clock')
const receiving = { ...common, defaultContainerOwnerId: contract.clientId, shipper: { id: contract.clientId }, planReceivingDateTime: clock.now }
const shipping = { ...common, consignee: { id: contract.clientId }, plannedShippingDateTime: clock.now }
const receivingPath = '/api/receiving-orders'
const shippingPath = '/api/shipping-orders'
const rail = containers => ({ ...shipping, transportType: 'RAILWAY', railwayCarriages: [{ railwayCarriageId: wagon.id, containers }] })

function assertEmpty(kind, row) {
  assert.ok(row?.empty)
  assert.equal(row.cargo ?? null, null)
  assert.deepEqual(row.cargoItems, [])
  assert.match(row.taskId, /^[\da-f-]{36}$/)
  const table = kind + '_order_container'
  assert.equal(sql(`select count(*)=1 and bool_and(etsng_code_id=empty_container_etsng_id() and wight_gross=0 and wight_net is null and danger_class_id is null)
    from ${table}_item where ${table}_id='${row.taskId}'`), 't', 'Expected exactly one zero-weight marker')
}
function assertComposition(kind, rows) {
  assert.equal(rows.length, 2)
  assertEmpty(kind, rows.find(row => row.containerId === emptyId))
  const physical = rows.find(row => row.containerId === loadedId)
  assert.equal(physical.empty, false)
  assert.equal(physical.cargoItems.length, 2)
  for (const item of realItems) {
    const saved = physical.cargoItems.find(c => c.etsngCodeId === item.etsngCodeId)
    const gross = item.wightGross ?? item.weight
    assert.equal(saved.wightGross, gross)
    assert.equal(saved.weight, gross)
    assert.equal(saved.wightNet ?? null, item.wightNet ?? null)
    const table = kind + '_order_container'
    assert.equal(sql(`select wight_gross = ${gross} and wight_net is not distinct from ${item.wightNet ?? 'null'}
      from ${table}_item where ${table}_id='${physical.taskId}' and id='${saved.id}'`), 't')
  }
  assert.ok(realItems.some(item => item.etsngCodeId === physical.cargo.etsngCodeId))
}

function assertVehicleSeals(kind, row, expected) {
  assert.deepEqual(row.zpu, expected)
  assert.equal(row.sealNumbers ?? null, expected.map(s => s.zpu).join(', ') || null)
  for (const key of ['sealTypeId', 'sealTypeName', 'sealType']) assert.ok(!(key in row))
  const parent = kind + '_order_container'
  const source = `from ${parent}_zpu where ${parent}_id='${row.taskId}'`
  assert.equal(sql(`select string_agg(zpu, ',' order by zpu) ${source}`), expected.map(s => s.zpu).join(','))
  if (kind === 'shipping') assert.equal(sql(`select count(seal_type_id) ${source}`), '0')
}

async function checkVehicleSeals(kind, url) {
  const load = async () => (await api(url)).containers.find(row => row.containerId === loadedId)
  const patch = (change, status = 200) => api(url + '/containers', 'PATCH',
    { containers: [{ containerId: loadedId, ...change }] }, status)
  assertVehicleSeals(kind, await load(), seals)
  await patch({})
  assertVehicleSeals(kind, await load(), seals)
  await patch({ zpu: [{ zpu: '009', sealTypeId: randomUUID() }] }, 400)
  await patch({ zpu: [{ zpu: '  ' }] }, 400)
  await patch({ zpu: seals, sealNumbers: '009' }, 400)
  assertVehicleSeals(kind, await load(), seals)
  await patch({ zpu: [{ zpu: ' 0008 ' }] })
  assertVehicleSeals(kind, await load(), [{ zpu: '0008' }])
  await patch({ zpu: [] })
  assertVehicleSeals(kind, await load(), [])
  await patch({ sealNumbers: '0003; 0059' })
  assertVehicleSeals(kind, await load(), seals)
  assertComposition(kind, (await api(url)).containers)
}

const receipt = await api(receivingPath, 'POST', { ...receiving, containers: [empty] }, 201)
const receiptUrl = receivingPath + '/' + receipt.id
assertEmpty('receiving', (await api(receiptUrl)).containers[0])
await api(receiptUrl + '/containers', 'PATCH', { containers: [], additions: [{ container: loaded }] })
assertComposition('receiving', (await api(receiptUrl)).containers)

const departure = await api(shippingPath, 'POST', { ...shipping, containers: [empty, loaded] }, 201)
assertComposition('shipping', (await api(shippingPath + '/' + departure.id)).containers)
await checkVehicleSeals('receiving', receiptUrl)
await checkVehicleSeals('shipping', shippingPath + '/' + departure.id)
const [sealType] = await api('/api/references/seal-types')
const railLoaded = { ...loaded, zpu: [{ zpu: '0003', sealTypeId: sealType.id }, { zpu: '0059' }] }
const train = await api(shippingPath, 'POST', rail([empty, railLoaded]), 201)
const railRows = (await api(shippingPath + '/' + train.id)).railwayCarriages[0].containers
const railSeals = railRows.find(row => row.containerId === loadedId).zpu
assert.equal(railSeals[0].sealTypeId, sealType.id)
assert.equal(railSeals[1].sealTypeId ?? null, null)
assertComposition('shipping', railRows)

const missingGross = { ...loaded, cargoItems: [{ etsngCodeId: codes[0].id, wightNet: 50 }] }
await api(receivingPath, 'POST', { ...receiving, containers: [missingGross] }, 400)
await api(shippingPath, 'POST', rail([missingGross]), 400)

const invalid = { ...loaded, cargoItems: [...realItems, { etsngCodeId: markerId, weight: 10 }] }
for (const [url, body] of [[receivingPath, { ...receiving, containers: [invalid] }],
  [shippingPath, { ...shipping, containers: [invalid] }], [shippingPath, rail([invalid])]]) {
  assert.equal((await api(url, 'POST', body, 400)).code, 'EMPTY_CONTAINER_ETSNG_NOT_CARGO')
}

const [carrier, driver, vehicle] = await Promise.all(['carriers', 'drivers', 'vehicles']
  .map(async key => (await api('/api/transport-catalogs/' + key + '?activeOnly=true'))[0]))
async function confirm(routeType, orderId) {
  const { route } = await api('/api/routes', 'POST', { routeType, departureAt: clock.now, terminalAreaId: area.id,
    transportType: 'VEHICLE', orderIds: [orderId], carrierId: carrier.id, driverId: driver.id, vehicleId: vehicle.id }, 201)
  await api('/api/routes/' + route.id + '/confirm', 'POST', {})
}
const stateFor = async id => (await api('/api/containers/' + id + '/visit-state')).state
const history = id => api('/api/container-visits/' + id + '/states')
const refresh = (orderId, id, stateId, expected = 200) =>
  api(shippingPath + '/' + orderId + '/containers/' + id + '/refresh-visit-state', 'POST', { containerVisitStateId: stateId }, expected)
assert.ok(!await stateFor(loadedId))
await confirm('RECEIVING', receipt.id)
assert.ok(!await stateFor(loadedId))
const row = (await api(receiptUrl)).containers.find(c => c.containerId === loadedId)
const unload = { _id: row.taskId, _order: receipt.id, orderNumber: String(receipt.code), site: area.name, source: 'TOS',
  eventName: 'Выгрузка завершена', eventCode: 'UNLOAD_FINISH', eventDateTime: (await api('/api/application-clock')).now,
  cargoResult: [{ cargoNumber: row.containerName, cargoType: 'Контейнер 20', qty: 1, active: true,
    transportType: 'АВТО', transportNumber: vehicle.code }] }
for (let i = 0; i < 2; ++i) {
  const result = await api('/datareon/event', 'POST', unload)
  assert.equal(result.status, 'DONE', result.details)
}
assert.equal((await api(receiptUrl)).status, 'ACCEPTED')
assert.ok(!await stateFor(emptyId))
const arrival = await stateFor(loadedId)
assert.equal(arrival.operationType, 'ARRIVAL')
assert.equal(arrival.versionNo, 1)
assert.equal(Date.parse(arrival.occurredAt), Date.parse(unload.eventDateTime))
assert.deepEqual(arrival.zpu, seals)
assert.equal(arrival.cargoItems.length, 2)
assert.equal(arrival.cargoItems.find(i => i.etsngCodeId === codes[0].id).hazardClassId, hazardClassId)
assert.deepEqual(await history(arrival.containerVisitId), [arrival])
await api(receiptUrl + '/events', 'POST', { eventCode: 'UNLOAD_FINISH' })
assert.equal((await stateFor(loadedId)).id, arrival.id)
const emptyState = await stateFor(emptyId)
assert.ok(emptyState.empty && !emptyState.cargoItems.length)
assert.equal(sql(`select count(*) from container_visit_state_item where container_visit_state_id='${emptyState.id}'
  and etsng_code_id=empty_container_etsng_id() and wight_gross=0 and danger_class_id is null`), '1')
const refreshed = await refresh(departure.id, loadedId, arrival.id)
assertComposition('shipping', refreshed.containers)
assertVehicleSeals('shipping', refreshed.containers.find(c => c.containerId === loadedId), seals)
assert.equal((await refresh(departure.id, loadedId, emptyState.id, 409)).code, 'CONTAINER_VISIT_STATE_CHANGED')
const trainDraft = await refresh(train.id, loadedId, arrival.id)
assertComposition('shipping', trainDraft.railwayCarriages[0].containers)
const draft = await api(shippingPath, 'POST', { ...shipping,
  containers: [{ ...loaded, containerVisitStateId: arrival.id }] }, 201)
assert.equal((await api(shippingPath + '/' + draft.id)).containers[0].containerVisitStateId, arrival.id)
const { route: outgoing } = await api('/api/routes', 'POST', { routeType: 'SHIPPING', departureAt: clock.now,
  terminalAreaId: area.id, transportType: 'VEHICLE', orderIds: [draft.id],
  carrierId: carrier.id, driverId: driver.id, vehicleId: vehicle.id }, 201)
// Simulate a later unstuffing without changing either source document.
const next = randomUUID()
sql(`with version as (insert into container_visit_state (id,container_visit_id,version_no,operation_type,occurred_at)
  values ('${next}','${arrival.containerVisitId}',2,'UNSTUFFING',billing_now()) returning id)
  insert into container_visit_state_item(container_visit_state_id,etsng_code_id,wight_gross)
  select id,empty_container_etsng_id(),0 from version`)
assert.equal((await api('/api/routes/' + outgoing.id + '/confirm', 'POST', {}, 409)).code, 'CONTAINER_VISIT_STATE_CHANGED')
const changed = (await api(shippingPath + '/' + draft.id)).containers[0]
assert.equal(changed.availableVisitStateId, next)
assert.equal(changed.containerVisitStateId, arrival.id)
assert.equal(changed.cargoItems.length, 2)
const updated = await refresh(draft.id, loadedId, next)
assertEmpty('shipping', updated.containers[0])
assert.deepEqual(updated.containers[0].zpu, [])
assert.deepEqual((await history(arrival.containerVisitId)).map(s => s.id), [arrival.id, next])
await api('/api/routes/' + outgoing.id + '/confirm', 'POST', {})
await refresh(draft.id, loadedId, next, 409)
await api(shippingPath + '/' + draft.id + '/events', 'POST', { eventCode: 'LOAD_FINISH' })
assert.ok(!await stateFor(loadedId))
await api(shippingPath + '/' + draft.id + '/cancellation', 'POST', { expectedStatus: 'DONE' })
assert.equal((await stateFor(loadedId)).id, next)
console.log('Passed: per-KTK arrival, duplicate UNLOAD_FINISH, history, version conflict, refresh, departure and reopening.')
const plan = await api(shippingPath, 'POST', { ...shipping, fillingType: 'NONE_CONTAINER',
  containerQuantities: [{ type: 'STANDARD_20', quantity: 1, empty: true, ownerClientId: contract.clientId }] }, 201)
await confirm('SHIPPING', plan.id)
const received = (await api(receiptUrl)).containers.find(row => row.containerId === emptyId)
const event = { _id: randomUUID(), _order: plan.id, orderNumber: String(plan.code), site: area.name, source: 'TOS',
  eventName: 'Погрузка завершена', eventCode: 'LOAD_FINISH', eventDateTime: (await api('/api/application-clock')).now,
  cargoResult: [{ cargoNumber: received.containerName, cargoType: 'Контейнер 20', qty: 1, active: true,
    seals: [{ code: '0003' }, { code: '0059' }], transportType: 'АВТО', transportNumber: vehicle.code }] }
for (let attempt = 0; attempt < 2; attempt++) {
  const result = await api('/datareon/event', 'POST', event)
  assert.equal(result.status, 'DONE', result.details)
}
const actualRows = (await api(shippingPath + '/' + plan.id)).containers
assert.equal(actualRows.length, 1)
assertEmpty('shipping', actualRows[0])
assertVehicleSeals('shipping', actualRows[0], seals)
console.log('Passed: multiple vehicle seals, rail seal types, independent gross/net weights, receiving, numbered vehicle and railway shipping, draft addition, mixed cargo validation, duplicate TOS LOAD_FINISH.')

async function checkRailVisit() {
  const wagonIds = sql(`select id from railway_carriage w where not exists (
    select from waybill_railway_carriage wr where wr.railway_carriage_id=w.id) order by id limit 3`).split('\n').map(x => x.trim())
  const ids = sql(`select c.id from container c where c.container_type='STANDARD_20' and c.weight>0
    and not exists(select from container_owner o where o.container_id=c.id)
    and not exists(select from waybill_container wc where wc.container_id=c.id) order by id limit 5`).split('\n').map(x => x.trim())
  assert.equal(ids.length, 5)
  const types = await api('/api/references/seal-types')
  const typed = [{ zpu: '031', sealTypeId: types[0].id }, { zpu: '042', sealTypeId: types[1].id }]
  const [dangerProductId, classId] = sql('select id,danger_class_id from danger_product where danger_class_id is not null limit 1').split('|')
  const railRow = (index, net, zpu) => ({ containerId: ids[index], zpu,
    grossWeight: Number(sql(`select weight from container where id='${ids[index]}'`)) + net, owner: 'QA' })
  const bill = (railwayCarriageId, containers, products) => api('/api/waybills', 'POST',
    { departureStation: 1001, destinationStation: 2001, payer: 'ФИТ', products,
      railwayCarriages: [{ railwayCarriageId, containers }] }, 201)
  const goods = { etsngCodeId: codes[0].id, dangerProductId }
  const single = await bill(wagonIds[0], [railRow(0, 100.5), railRow(1, 300.75)],
    [{ ...goods, weight: 401.25 }])
  const mixed = await bill(wagonIds[1], [railRow(2, 0), railRow(3, 111.25)],
    [{ etsngCodeId: codes[1].id, weight: 111.25 }])
  const multiId = ids[4]
  const multi = await bill(wagonIds[2], [railRow(4, 30.875, typed)],
    [{ ...goods, weight: 10.125 }, { etsngCodeId: codes[1].id, weight: 20.75 }])
  const receipt = await api(receivingPath, 'POST', { ...receiving, transportType: 'RAILWAY',
    defaultRailwayCarriageOwnerId: contract.clientId, waybillIds: [single.id, mixed.id, multi.id] }, 201)
  const { route } = await api('/api/routes', 'POST', { routeType: 'RECEIVING', departureAt: clock.now,
    terminalAreaId: area.id, transportType: 'RAILWAY', orderIds: [receipt.id] }, 201)
  await api('/api/routes/' + route.id + '/confirm', 'POST', {})
  assert.ok(!await stateFor(multiId))
  await api(receivingPath + '/' + receipt.id + '/events', 'POST', { eventCode: 'UNLOAD_FINISH' })
  const choices = await api('/api/references/containers?limit=1&includeOpenVisits=true')
  assert.ok(ids.every(id => choices.some(c => c.id === id)))
  assert.equal(new Set(choices.map(c => c.id)).size, choices.length)
  const states = await Promise.all(ids.map(stateFor))
  assert.deepEqual(states.map(s => s.cargoItems.map(i => i.wightGross).sort((a,b) => a-b)),
    [[100.5], [300.75], [], [111.25], [10.125, 20.75]])
  assert.equal(states[2].empty, true)
  assert.ok(states.every(s => s.cargoItems.every(i => !('dangerProductId' in i) && i.wightNet == null)))
  const content = states[4]
  assert.equal(content.cargoItems.find(i => i.etsngCodeId === codes[0].id).hazardClassId, classId)
  assert.deepEqual(content.zpu.map(({zpu,sealTypeId}) => ({zpu,sealTypeId})), typed)
  for (const railway of [false, true]) {
    const manual = [{ containerId: multiId, empty: true }]
    const order = await api(shippingPath, 'POST', railway ? rail(manual) : { ...shipping, containers: manual }, 201)
    const updated = await refresh(order.id, multiId, content.id)
    const [row] = railway ? updated.railwayCarriages[0].containers : updated.containers
    assert.equal(row.containerVisitStateId, content.id)
    assert.equal(row.empty, false)
    assert.equal(row.cargoItems.length, 2)
    assert.deepEqual(row.zpu, railway ? content.zpu : typed.map(({ zpu }) => ({ zpu })))
  }
  console.log('Passed: rail per-KTK mass, mixed empty/loaded, two products, hazard class and seal type conversion.')
}
await checkRailVisit()
