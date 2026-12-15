package ru.billing.app.waybill;

import java.math.BigDecimal;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import ru.billing.app.error.ApiException;

@Repository
public class WaybillStore {
    private final JdbcTemplate jdbc;
    public WaybillStore(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    public UUID emptyContainerEtsngId() {
        return jdbc.queryForObject("select empty_container_etsng_id()", UUID.class);
    }

    public CreatedWaybillResponse create(CreateWaybillRequest request, UUID emptyCode) {
        jdbc.execute("select pg_advisory_xact_lock(1743125938)");
        UUID id = UUID.randomUUID();
        UUID departure = reference("railway_station", "esr_code", request.departureStation().toString());
        UUID destination = reference("railway_station", "esr_code", request.destinationStation().toString());
        UUID payer = reference("payer", "name", request.payer());
        String number = jdbc.queryForObject("insert into waybill (id, receiving_order_id, departure_station_id, destination_station_id, payer_id, number) values (?, ?, ?, ?, ?, coalesce(?, nextval('waybill_number_seq')::text)) returning number",
                String.class, id, request.receivingOrderId(), departure, destination, payer, request.number());
        BigDecimal cargoWeight = BigDecimal.ZERO;
        boolean hasEmptyContainer = false;
        for (var carriage : request.railwayCarriages()) {
            UUID carriageId = UUID.randomUUID();
            jdbc.update("insert into waybill_railway_carriage (id, waybill_id, railway_carriage_id) values (?, ?, ?)", carriageId, id, carriage.railwayCarriageId());
            for (var container : carriage.containers()) {
                BigDecimal tare = jdbc.queryForObject("select weight from container where id = ? for share", BigDecimal.class, container.containerId());
                BigDecimal net = container.netWeight() == null ? container.grossWeight().subtract(tare) : container.netWeight();
                if (net.signum() < 0 || net.compareTo(container.grossWeight()) > 0) throw error("INVALID_NET_WEIGHT", "Нетто КТК должно быть от нуля до брутто");
                if (net.signum() > 0 && emptyCode.equals(container.etsngCodeId()))
                    throw error("EMPTY_CONTAINER_ETSNG_CONFLICT", "Код порожнего КТК применим только при нулевой массе нетто");
                if (net.signum() == 0) hasEmptyContainer = true;
                cargoWeight = cargoWeight.add(net);
                UUID containerRowId = UUID.randomUUID();
                String owner = container.owner();
                jdbc.update("insert into waybill_container (id, waybill_railway_carriage_id, container_id, weight, net_weight, owner) values (?, ?, ?, ?, ?, ?)",
                        containerRowId, carriageId, container.containerId(), container.grossWeight(), net, owner);
                for (WaybillZpu seal : seals(container)) {
                    jdbc.update("insert into waybill_zpu(id, waybill_container_id, zpu, zpu_type) values (?, ?, ?, ?)",
                            UUID.randomUUID(), containerRowId, seal.zpu(), seal.zpuType());
                }
            }
        }
        var goods = request.products().stream().filter(p -> !emptyCode.equals(p.etsngCodeId())).toList();
        boolean onlyEmptyContainers = hasEmptyContainer && cargoWeight.signum() == 0;
        if (!hasEmptyContainer && goods.size() != request.products().size())
            throw error("EMPTY_CONTAINER_ETSNG_CONFLICT", "В накладной нет порожнего КТК для кода 391498");
        if (!onlyEmptyContainers && goods.isEmpty()) throw error("WAYBILL_PRODUCTS_REQUIRED", "Выберите груз по ЕТСНГ");
        if (onlyEmptyContainers && (goods.size() > 1 || goods.stream().anyMatch(p -> p.weight() != null && p.weight().signum() > 0)))
            throw error("EMPTY_CONTAINER_CARGO_CONFLICT", "У порожних КТК не может быть физического груза");
        if (!onlyEmptyContainers) {
            for (var product : goods) insertProduct(id, product, product.weight() == null ? cargoWeight : product.weight());
        }
        if (hasEmptyContainer) insertProduct(id, new WaybillProductRequest(emptyCode, BigDecimal.ZERO, null), BigDecimal.ZERO);
        return new CreatedWaybillResponse(id, number);
    }

    private List<WaybillZpu> seals(WaybillContainerRequest container) {
        if (container.zpu() != null) return container.zpu();
        if (container.sealNumbers() == null) return List.of();
        // Older clients send a delimited list of numbers and a single reference.
        String type = container.sealTypeId() == null ? null : jdbc.queryForObject(
                "select code from seal_type where id = ?", String.class, container.sealTypeId());
        return Arrays.stream(container.sealNumbers().split("[,;\\r\\n]+"))
                .filter(number -> !number.isBlank()).map(number -> new WaybillZpu(number, type)).toList();
    }

    private void insertProduct(UUID waybillId, WaybillProductRequest product, BigDecimal weight) {
        UUID dangerProductId = new DangerProductResolver(jdbc).resolve(product);
        jdbc.update("insert into waybill_product (id, waybill_id, etsng_code_id, sign_danger, weight, danger_product_id) values (?, ?, ?, ?, ?, ?)",
                UUID.randomUUID(), waybillId, product.etsngCodeId(), product.signDanger(), weight, dangerProductId);
    }
    private UUID reference(String table, String column, String value) {
        return jdbc.queryForObject("insert into " + table + "(id, " + column + ") values (?, ?) on conflict (" + column
                + ") do update set " + column + " = excluded." + column + " returning id", UUID.class, UUID.randomUUID(), value);
    }
    private ApiException error(String code, String message) { return new ApiException(HttpStatus.BAD_REQUEST, code, message); }
}
