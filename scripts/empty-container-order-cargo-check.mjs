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
const realItems = [
  { etsngCodeId: codes[0].id, wightGross: 123.501, wightNet: 100.125 },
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
await confirm('RECEIVING', receipt.id)
await api(receiptUrl + '/events', 'POST', { eventCode: 'UNLOAD_FINISH' })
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
