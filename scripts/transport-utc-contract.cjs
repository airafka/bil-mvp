// Run only through check-ownership-transfer.ps1 with its isolated database.
const assert = require('node:assert/strict');
const { init, api, clock, sql } = require('./owner-register-check.cjs');

const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

async function main() {
    const fixture = await init('billing-register-owner-new');
    await clock('2026-11-25');
    const state = await api('/application-clock');
    assert.equal(state.date, '2026-11-25');
    assert.equal(state.timeZone, 'Europe/Moscow');
    assert.match(state.now, utc);
    assert.match(state.systemNow, utc);

    const containerId = await fixture.generated();
    const created = await fixture.transport('receiving', containerId);
    const receiving = '/receiving-orders/' + created.id;
    const header = await api(receiving);
    // The fixture uses the earlier, unqualified Moscow 12:00 contract.
    assert.equal(header.arrivalAt, '2026-09-15T09:00:00Z');
    assert.equal(header.planReceivingDateTime, header.arrivalAt);
    assert.match(header.createdAt, utc);
    const plan = '2026-11-24T21:10:12.123456Z';
    const updated = await api(receiving + '/containers', 'PATCH', {
        containers: [], metadata: { plannedAt: plan, consignor: header.consignor }
    });
    assert.equal(updated.arrivalAt, plan);
    const [listed] = (await api('/receiving-orders?query=' + created.number)).items;
    assert.equal(listed.plannedAt, plan);
    assert.equal(listed.planReceivingDateTime, plan);
    assert.equal(sql(`select plan_receiving_date_time from receiving_order where id='${created.id}'`),
        '2026-11-25 00:10:12.123456');

    const routeId = await fixture.confirm('receiving', created.id);
    const route = (await api('/routes/' + routeId)).route;
    assert.equal(route.departureAt, '2026-09-15T09:00:00Z');
    assert.equal(route.dataTime, route.departureAt);
    await fixture.finish('receiving', created.id);
    const ship = await api('/shipping-orders', 'POST', {
        clientId: fixture.a, contractId: header.contractId, terminalAreaId: header.terminalArea.id,
        transportType: 'VEHICLE', fillingType: 'ALL', plannedShippingDateTime: '2026-11-25T02:10:12.123456+05:00',
        consigneeName: header.consignor, containers: [{ containerId, empty: true, ownerClientId: fixture.a }]
    }, 201);
    const shipping = '/shipping-orders/' + ship.id;
    const shippingHeader = await api(shipping);
    assert.equal(shippingHeader.departureAt, plan);
    assert.equal(shippingHeader.plannedShippingDateTime, plan);
    const [listedShipping] = (await api('/shipping-orders?query=' + ship.number)).items;
    assert.equal(listedShipping.plannedAt, plan);
    const patch = await api(shipping + '/containers', 'PATCH', {
        containers: [], metadata: { plannedShippingDateTime: '2026-11-25T00:10:12.123456', consigneeName: header.consignor }
    });
    assert.equal(patch.departureAt, plan);
    console.log('PASS: clock, routes and transport plans in UTC, explicit offsets, Moscow midnight, legacy local input and unchanged DB wall time');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
