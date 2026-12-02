// Run through check-future-ownership.ps1 on its isolated, restored database.
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { init, api, clock, sql } = require('./owner-register-check.cjs');

const root = '/service-orders';
const orderPath = id => root + '/' + id;
const details = id => api(orderPath(id));
const accept = (id, status = 200) => api(orderPath(id) + '/accept', 'POST', undefined, status);
const actualOwner = id => sql(`select client_id from container_owner where container_id='${id}'`);

function spec(source, target, date, containers, deferred = true) {
    return { service: 'CHANGE_OWNER', sourceClientId: source, clientId: target, effectiveDate: date,
        isDeferred: deferred, containerOwnerIds: containers.map(container => container.ownerId) };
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

async function advance(date, id) {
    await clock(date);
    for (let i = 0; i < 90; i++) {
        if ((await details(id)).order.status === 'DONE') return;
        await delay(1000);
    }
    assert.fail('Scheduled transfer did not complete on ' + date + ': ' + id);
}

async function main() {
    const { a, b, c, arrival } = await init('billing-register-owner-new');
    assert.equal(sql(`select count(*) from information_schema.columns where table_schema='public'
        and table_name='service_order_container' and column_name in ('container_visit_id','expected_client_id',
        'expected_status','result_status','result_reason','container_period_id','plan_at','plan_client_id','withdrawn_at')`), '0');
    const today = '2026-11-16', firstDate = '2026-11-20', returnDate = '2026-11-28';
    await clock(today);
    async function receive() {
        const receipt = await arrival();
        const [ownerId, code] = sql(`select o.id,c.code from container_owner o join container c on c.id=o.container_id
            where c.id='${receipt.ktk}'`).split('|');
        assert.equal(actualOwner(receipt.ktk), a);
        return { ...receipt, ownerId, code };
    }
    const first = await receive(), other = await receive();
    const firstRequest = spec(a, b, firstDate, [first]);
    async function scheduleFirst() {
        const draft = await api(root, 'POST', firstRequest, 201);
        expectOrder(draft, 'DRAFT', a, b, firstDate, first);
        const id = draft.order.id;
        expectOrder(await accept(id), 'ACCEPTED', a, b, firstDate, first);
        expectEvent(id, first, a, b, firstDate);
        return id;
    }

    const reject = id => api(orderPath(id) + '/reject', 'PUT', undefined, 204);
    const cancelledDraft = (await api(root, 'POST', firstRequest, 201)).order.id;
    await reject(cancelledDraft);
    expectOrder(await details(cancelledDraft), 'REJECTED', a, b, firstDate, first);
    await api(orderPath(cancelledDraft) + '/reject', 'PUT', undefined, 409);
    await expectCandidate(first, a, b, firstDate);

    const pending = await scheduleFirst();
    const pendingNumber = (await details(pending)).order.number;
    for (const date of [today, firstDate, returnDate]) {
        assert.deepEqual(await candidates(first, a, c, date), []);
        assert.deepEqual(await candidates(first, b, a, date), []);
    }
    await expectCandidate(other, a, c, returnDate);
    const secondDraft = (await api(root, 'POST', spec(a, c, returnDate, [other]), 201)).order;
    const conflict = await api(orderPath(secondDraft.id) + '/containers', 'PUT',
        [other, first].map(row => ({ containerOwnerId: row.ownerId })), 409);
    assert.equal(conflict.errorCode, 'ServiceOrder.TransferConflictsWithScheduledOwnerChange');
    assert.equal(conflict.contextObject.orderNumber, secondDraft.number);
    assert.deepEqual(conflict.contextObject.blockingOrders, [{orderNumber: pendingNumber, containerNumbers: [first.code]}]);
    expectOrder(await details(secondDraft.id), 'DRAFT', a, c, returnDate, other);
    await reject(secondDraft.id);
    await reject(pending);
    expectOrder(await details(pending), 'REJECTED', a, b, firstDate, first);
    assert.equal(actualOwner(first.ktk), a);
    await expectCandidate(first, a, c, returnDate);

    const replacement = await scheduleFirst();
    await advance(firstDate, replacement);
    expectEvent(replacement, first, a, b, firstDate);
    assert.equal(actualOwner(first.ktk), b);
    assert.equal((await api(orderPath(replacement) + '/reject', 'PUT', undefined, 409)).errorCode,
        'ServiceOrder.CannotRejectCompletedOrder');
    await expectCandidate(first, b, a, returnDate);
    const next = (await api(root, 'POST', spec(b, a, returnDate, [first]), 201)).order.id;
    expectOrder(await accept(next), 'ACCEPTED', b, a, returnDate, first);
    await advance(returnDate, next);
    assert.equal(actualOwner(first.ktk), a);
    assert.equal((await details(pending)).order.status, 'REJECTED');
    expectEvent(next, first, b, a, returnDate);
    await expectCandidate(first, a, c, '2026-11-19');
    await expectCandidate(first, b, c, '2026-11-25');

    const retroDate = '2026-11-19';
    const retro = await api(root, 'POST', spec(a, c, retroDate, [other], false), 201);
    expectOrder(await accept(retro.order.id), 'DONE', a, c, retroDate, other);
    expectEvent(retro.order.id, other, a, c, retroDate);
    assert.equal(actualOwner(other.ktk), c);
    console.log('PASS: one pending transfer per KTK, candidate exclusion, atomic PUT, draft/accepted rejection, release after execution and historical selection');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
