const assert = require('node:assert/strict');
const { init, api, clock, sql } = require('./owner-register-check.cjs');

async function main() {
    const x = await init('billing-register-owner-new');
    await clock('2026-09-15');
    const first = await x.arrival();
    const containerId = first.ktk;
    const code = sql(`select code from container where id='${containerId}'`);
    const ownerId = sql(`select id from container_owner where container_id='${containerId}'`);
    const details = id => api('/service-orders/' + id);
    async function candidates(date, source, target, draftId) {
        const params = new URLSearchParams({ query: code, effectiveDate: date, sourceClientId: source, clientId: target });
        const path = '/service-orders' + (draftId ? '/' + draftId : '') + '/containers/available?';
        return (await api(path + params)).items;
    }
    function expectPeriods(row, expected) {
        assert.equal(row.containerId, containerId);
        assert.deepEqual(row.visitPeriods.map(p => [p.date, p.orderId, p.transferStatus || p.orderType]), expected);
        assert.ok(row.visitPeriods.every(p => p.orderNumber > 0 && p.ownerName));
        const expectedTimes = JSON.parse(sql(`select json_object_agg(h.order_id, to_char(h.occurred_at at time zone 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) from active_container_period p
            join container_owner_history h on h.id=p.start_container_owner_history_id
            where p.container_visit_id='${row.containerVisitId}'`));
        for (const period of row.visitPeriods) {
            const [seconds, fraction = ''] = period.occurredAt.replace(/Z$/, '').split('.');
            assert.equal(seconds + '.' + fraction.padEnd(6, '0') + 'Z', expectedTimes[period.orderId]);
        }
    }
    const receipt = ['2026-09-15', first.receiving, 'RECEIVING_ORDER'];
    assert.deepEqual(await candidates('2026-09-14', x.a, x.b), []);
    await api('/service-orders', 'POST', { clientId: x.b, sourceClientId: x.a, service: 'CHANGE_OWNER',
        effectiveDate: '2026-09-14', containerOwnerIds: [ownerId] }, 400);
    expectPeriods((await candidates('2026-09-15', x.a, x.b))[0], [receipt]);
    const applied = await x.transfer(containerId, x.b, '2026-09-15');
    assert.equal((await details(applied)).order.status, 'DONE');
    const done = ['2026-09-15', applied, 'APPLIED'];
    const pending = await x.transfer(containerId, x.c, '2026-09-18');
    const later = await x.transfer(containerId, x.a, '2026-09-20');
    const plan = ['2026-09-18', pending, 'PLANNED'];
    const sequence = [receipt, done, plan, ['2026-09-20', later, 'PLANNED']];
    expectPeriods((await details(applied)).containers[0], sequence);
    expectPeriods((await candidates('2026-09-16', x.b, x.a))[0], sequence);

    const draft = (await api('/service-orders', 'POST', { clientId: x.a, sourceClientId: x.b,
        service: 'CHANGE_OWNER', effectiveDate: '2026-09-16', containerOwnerIds: [ownerId] }, 201)).order;
    expectPeriods((await candidates('2026-09-16', x.b, x.a, draft.id))[0], sequence);
    expectPeriods((await details(draft.id)).containers[0], sequence);
    await api('/service-orders/' + draft.id, 'DELETE', undefined, 204);
    async function cancelScheduled(id) {
        const path = '/service-orders/' + id;
        await api(path + '/cancellation', 'POST', undefined, 204);
        await api(path, 'GET', undefined, 404);
        const remaining = sql(`select (select count(*) from service_order where id='${id}')
            + (select count(*) from service_order_container where service_order_id='${id}')
            + (select count(*) from container_owner_history where order_type='SERVICE_ORDER' and order_id='${id}')
            + (select count(*) from container_period where service_order_id='${id}')
            + (select count(*) from outbound_data where entity_type='SERVICE_ORDER' and root_object_id='${id}')`);
        assert.equal(remaining, '0', 'Отмена удаляет ожидающий документ и все его записи');
    }
    await api('/service-orders/' + pending + '/cancellation', 'POST', undefined, 409);
    expectPeriods((await details(pending)).containers[0], sequence);
    await cancelScheduled(later);
    expectPeriods((await details(pending)).containers[0], [receipt, done, plan]);
    await cancelScheduled(pending);
    const firstVisit = (await details(applied)).containers[0];
    expectPeriods(firstVisit, [receipt, done]);

    await x.ship(containerId);
    await clock('2026-09-21');
    const second = await x.arrival(containerId, x.a);
    const newVisit = (await candidates('2026-09-21', x.a, x.b))[0];
    assert.notEqual(newVisit.containerVisitId, firstVisit.containerVisitId);
    expectPeriods(newVisit, [['2026-09-21', second.receiving, 'RECEIVING_ORDER']]);
    assert.deepEqual(await candidates('2026-09-20', x.a, x.b), []);
    const newReceipt = ['2026-09-21', second.receiving, 'RECEIVING_ORDER'];
    const newDraft = await api('/service-orders', 'POST', { clientId: x.b, sourceClientId: x.a,
        service: 'CHANGE_OWNER', effectiveDate: '2026-09-23', containerOwnerIds: [ownerId] }, 201);
    const path = '/service-orders/' + newDraft.order.id;
    assert.equal(newDraft.order.status, 'DRAFT');
    expectPeriods(newDraft.containers[0], [newReceipt]);
    const confirmed = await api(path + '/accept', 'POST');
    assert.equal(confirmed.order.status, 'SCHEDULED');
    expectPeriods(confirmed.containers[0], [newReceipt, ['2026-09-23', newDraft.order.id, 'PLANNED']]);
    await cancelScheduled(newDraft.order.id);
    expectPeriods((await candidates('2026-09-23', x.a, x.b))[0], [newReceipt]);
    expectPeriods((await details(applied)).containers[0], [receipt, done]);
    console.log('PASS: receipt-day boundary, applied and multiple planned periods, cancellation, create/edit pickers, separate visits and saved orders');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
