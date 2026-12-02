// Run through check-ownership-transfer.ps1 on its isolated, restored database.
const assert = require('node:assert/strict');
const { init, api, clock, sql } = require('./owner-register-check.cjs');

const root = '/service-orders';
const orderPath = id => root + '/' + id;
const details = id => api(orderPath(id));
const accept = (id, status = 200) => api(orderPath(id) + '/accept', 'POST', undefined, status);
const actualOwner = id => sql(`select client_id from container_owner where container_id='${id}'`);

function spec(source, target, date, containers) {
    return { service: 'CHANGE_OWNER', sourceClientId: source, clientId: target, effectiveDate: date,
        containerOwnerIds: containers.map(container => container.ownerId) };
}

async function candidates(container, source, target, date, draftId) {
    const params = new URLSearchParams({ query: container.code, clientId: target, effectiveDate: date });
    if (!draftId) params.set('sourceClientId', source);
    const prefix = draftId ? orderPath(draftId) : root;
    return (await api(prefix + '/containers/available?' + params)).items;
}

async function expectCandidate(container, source, target, date, draftId) {
    const rows = await candidates(container, source, target, date, draftId);
    assert.deepEqual(rows.map(row => [row.containerId, row.clientId]), [[container.ktk, source]]);
    return rows[0];
}

function expectOrder(result, status, source, target, date, container) {
    assert.equal(result.order.status, status);
    assert.equal(result.order.oldClientOwner.id, source);
    assert.equal(result.order.newClientOwner.id, target);
    assert.equal(result.order.transferredAt, date);
    assert.deepEqual(result.containers.map(row => row.containerId), [container.ktk]);
}

function expectEvent(id, container, source, target, date) {
    const event = sql(`select h.old_client_id || '/' || h.new_client_id || '/' ||
            (h.occurred_at at time zone 'Europe/Moscow')::date || '/' || p.client_id
        from container_owner_history h join container_period p on p.start_container_owner_history_id=h.id
        join container_visit v on v.id=p.container_visit_id and v.container_id=h.container_id
        where h.order_type='SERVICE_ORDER' and h.order_id='${id}' and h.container_id='${container.ktk}'
            and p.service_order_id=h.order_id`);
    assert.equal(event, [source, target, date, target].join('/'));
}

function assertFutureDate(error) {
    assert.equal(error.errorCode, 'ServiceOrder.TransferDateMustNotBeFuture');
    assert.deepEqual(error.contextObject, { field: 'transferredAt' });
}

async function main() {
    const { a, b, c, arrival } = await init('billing-register-owner-new');
    const arrivalDay = '2026-11-16', pastDay = '2026-11-18', today = '2026-11-20', tomorrow = '2026-11-21';
    await clock(arrivalDay);
    async function receive() {
        const receipt = await arrival();
        const [ownerId, code] = sql(`select o.id,c.code from container_owner o join container c on c.id=o.container_id
            where c.id='${receipt.ktk}'`).split('|');
        assert.equal(actualOwner(receipt.ktk), a);
        return { ...receipt, ownerId, code };
    }
    const first = await receive(), other = await receive();
    await clock(today);
    const future = spec(a, b, tomorrow, [first]);
    for (const flag of [undefined, false, true]) {
        assertFutureDate(await api(root, 'POST', { ...future, isDeferred: flag }, 400));
    }
    const create = await api(root, 'POST', spec(a, b, today, [first, other]), 201);
    const id = create.order.id, path = orderPath(id);
    assert.equal(create.order.status, 'DRAFT');
    const update = { id, service: 'CHANGE_OWNER', clientId: b, effectiveDate: tomorrow };
    assertFutureDate(await api(path, 'PUT', update, 400));
    assert.equal((await details(id)).order.transferredAt, today);
    const query = new URLSearchParams({ clientId: b, sourceClientId: a, effectiveDate: tomorrow, query: first.code });
    assertFutureDate(await api(root + '/containers/available?' + query, 'GET', undefined, 400));
    assertFutureDate(await api(path + '/containers/available?' + query, 'GET', undefined, 400));

    // The shared working calendar can roll back between saving and completing a draft.
    await clock(pastDay);
    assertFutureDate(await accept(id, 400));
    const draft = await details(id);
    assert.equal(draft.order.status, 'DRAFT');
    assert.equal(draft.containers.length, 2);
    assert.equal(actualOwner(first.ktk), a);
    const packageCount = () => sql("select count(*) from outbound_data where entity_type='SERVICE_ORDER' and message_type='SERVICE_ORDER_CHAIN_PACKAGE' and root_object_id='" + id + "'");
    assert.equal(packageCount(), '0');
    await clock(today);
    assert.deepEqual(await candidates(first, a, c, today), []);
    assert.equal((await accept(id)).order.status, 'DONE');
    for (const container of [first, other]) {
        assert.equal(actualOwner(container.ktk), b);
        expectEvent(id, container, a, b, today);
    }
    assert.equal(packageCount(), '1');
    assert.equal(sql("select ready_at is not null from outbound_data where root_object_id='" + id + "'"), 't');
    await accept(id, 409);
    assert.equal(packageCount(), '1');

    const retro = (await api(root, 'POST', spec(a, c, pastDay, [first]), 201)).order.id;
    expectOrder(await accept(retro), 'DONE', a, c, pastDay, first);
    expectEvent(retro, first, a, c, pastDay);
    assert.equal(actualOwner(first.ktk), b, 'The later completed transfer still determines the current owner');
    await expectCandidate(first, c, a, pastDay);
    await expectCandidate(first, b, c, today);
    await api(path, 'DELETE', undefined, 403);
    console.log('PASS: only DRAFT and DONE, future dates rejected across entry points, immediate atomic transfer, ready package, and backdated ownership history');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
