// Run only through check-ownership-transfer.ps1 on the isolated fixture.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { init, clock, json } = require('./owner-register-check.cjs');

const base = 'http://127.0.0.1:8355/service-order';
const utcTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
async function request(method, path, body, expected = 200) {
    const response = await fetch(base + path, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await response.text();
    assert.equal(response.status, expected, method + ' ' + path + ': ' + text);
    return text ? JSON.parse(text) : null;
}
const page = (path, number = 0, size = 25, filter = {}) =>
    request('POST', path, { pageInfo: { page: number, size }, filter });

function checkTransferRecords(orderId, expectedCount) {
    const counts = json(`select json_build_object(
        'history', (select count(*) from container_owner_history where order_type='SERVICE_ORDER' and order_id='${orderId}'),
        'periods', (select count(*) from container_period where service_order_id='${orderId}'))`);
    assert.deepEqual(counts, { history: expectedCount, periods: expectedCount });
}

async function main() {
    const { a, b, arrival } = await init('billing-register-owner-new');
    const today = '2026-11-25';
    await clock(today);
    const first = await arrival(), second = await arrival();
    const body = { oldClientOwner: { id: a }, newClientOwner: { id: b },
        typeEquipment: 'CONTAINER', transferredAt: today, comment: 'Проверка раздельного сохранения' };
    const draft = await request('POST', '/', body);
    const path = '/' + draft.id, equipment = path + '/container';
    assert.equal(draft.status, 'DRAFT');
    checkTransferRecords(draft.id, 0);
    assert.match(draft.createdAt, utcTimestamp);
    assert.equal(draft.completionAt ?? null, null);
    assert.equal(draft.transferredAt, today);
    assert.equal(draft.quantity, 0);
    assert.equal(draft.oldClientOwner.id, a);
    assert.equal(draft.newClientOwner.id, b);
    const [listedDraft] = (await page('/page', 0, 25, { id: draft.id })).content;
    assert.equal(listedDraft.id, draft.id);
    assert.equal(listedDraft.createdAt, draft.createdAt);
    assert.deepEqual((await page('/page', 0, 25, { id: draft.id, status: ['DONE'] })).content, []);
    assert.equal((await page('/page', 0, 25, { status: { type: 'IN', content: ['DRAFT'] },
        number: { content: draft.number } })).totalElements, 1);
    assert.deepEqual(await request('POST', '/meta/newClientOwner', { filter: { id: draft.id } }),
        [{ ids: [draft.id], code: draft.newClientOwner.name }]);
    assert.deepEqual((await page(equipment + '/page')).content, []);
    async function candidate(id) {
        const result = await page(equipment + '/edit/page', 0, 1, { containerFilter: { id } });
        assert.equal(result.totalElements, 1);
        assert.equal(result.content[0].container.id, id);
        return result.content[0];
    }
    const left = await candidate(first.ktk), right = await candidate(second.ktk);
    assert.ok(!left.id && left.container.code && left.containerOwnerId);
    assert.equal(left.visitPeriods[0].orderId, first.receiving);
    assert.match(left.visitPeriods[0].occurredAt, utcTimestamp);
    assert.deepEqual(await request('POST', equipment + '/edit/meta/container', { filter: { containerFilter: { id: first.ktk } } }),
        [{ ids: [left.containerOwnerId], code: left.container.code }]);
    assert.deepEqual((await request('PUT', equipment, [{ containerOwnerId: left.containerOwnerId }]))
        .map(row => row.container.id), [first.ktk]);
    const existing = await candidate(first.ktk);
    assert.ok(existing.id);
    assert.deepEqual(existing.visitPeriods, left.visitPeriods);
    checkTransferRecords(draft.id, 0);
    const saved = await request('PUT', equipment, [{ id: existing.id }, { containerOwnerId: right.containerOwnerId }]);
    assert.equal(saved.length, 2);
    const firstPage = await page(equipment + '/page', 0, 1), secondPage = await page(equipment + '/page', 1, 1);
    assert.equal(firstPage.totalElements, 2);
    assert.equal(firstPage.totalPages, 2);
    assert.notEqual(firstPage.content[0].id, secondPage.content[0].id);
    await request('PUT', equipment, [{ id: existing.id }, { id: randomUUID() }], 404);
    assert.equal((await page(equipment + '/page')).totalElements, 2);
    assert.deepEqual(await request('PUT', equipment, []), []);
    await request('PUT', equipment, [{ containerOwnerId: right.containerOwnerId }]);
    const update = { id: draft.id, newClientOwner: { id: b }, transferredAt: today, comment: 'Обновлено' };
    await request('PUT', path, { ...update, transferredAt: '2026-11-26' }, 400);
    assert.equal((await request('PUT', path, { ...update, transferredAt: '2026-11-24' })).quantity, 1);
    assert.equal((await page(equipment + '/edit/page', 0, 25, { containerFilter: { id: second.ktk } })).totalElements, 0);
    assert.equal((await page(equipment + '/page', 0, 25, { container: { id: second.ktk } })).totalElements, 1);
    assert.equal((await request('PUT', path, update)).quantity, 1);
    assert.equal((await request('GET', path)).comment, update.comment);
    const done = await request('POST', path + '/accept');
    assert.equal(done.status, 'DONE');
    checkTransferRecords(done.id, 1);
    assert.match(done.completionAt, utcTimestamp);
    assert.equal(done.transferredAt, today);
    const [listedDone] = (await page('/page', 0, 25, { id: done.id })).content;
    assert.equal(listedDone.completionAt, done.completionAt);
    assert.deepEqual(await request('POST', '/meta/completionAt', { filter: { id: done.id } }),
        [{ ids: [done.id], code: new Date(done.completionAt).toISOString() }]);
    await request('PUT', equipment, [], 403);
    await request('PUT', path, update, 403);
    await request('POST', equipment + '/edit/page', { pageInfo: { page: 0, size: 25 } }, 403);
    const [completed] = (await page(equipment + '/page')).content;
    assert.equal(completed.client.id, a);
    assert.deepEqual(completed.visitPeriods.map(p => [p.orderType, p.orderId]),
        [['RECEIVING_ORDER', second.receiving], ['SERVICE_ORDER', draft.id]]);
    for (const period of completed.visitPeriods) {
        assert.equal(period.date, today);
        assert.match(period.occurredAt, utcTimestamp);
        assert.ok(period.orderNumber && period.ownerName);
    }
    const empty = await request('POST', '/', body);
    assert.equal((await request('DELETE', '/' + empty.id)).id, empty.id);
    await request('GET', '/' + empty.id, undefined, 404);
    console.log('PASS: ALIS header, edit/view equipment pages, history, complete replacement, rollback, completion and draft deletion');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
