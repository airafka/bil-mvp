package ru.billing.app.order;

import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import ru.billing.app.error.ApiException;
import ru.billing.app.waybill.WaybillZpu;
import ru.billing.app.waybill.ZpuStore;

public enum OrderZpuStore {
    RECEIVING("receiving_order"),
    SHIPPING("shipping_order");

    private final String findRow;
    private final String delete;
    private final String insert;

    OrderZpuStore(String order) {
        String parent = order + "_container";
        findRow = "select id from " + parent + " where " + order + "_id = ? and container_id = ?";
        delete = "delete from " + parent + "_zpu where " + parent + "_id = ?";
        insert = "insert into " + parent + "_zpu (id, " + parent + "_id, zpu) values (?, ?, ?)";
    }

    static List<WaybillZpu> vehicleSeals(List<WaybillZpu> seals, String numbers) {
        if (numbers != null && seals != null)
            throw new ApiException(HttpStatus.BAD_REQUEST, "VEHICLE_ZPU_CONFLICT",
                    "Передайте ЗПУ списком или через поле sealNumbers");
        if (numbers != null) return WaybillZpu.fromLegacy(numbers, null);
        if (seals != null && seals.stream().anyMatch(s -> s.sealTypeId() != null || s.zpuType() != null))
            throw new ApiException(HttpStatus.BAD_REQUEST, "VEHICLE_ZPU_TYPE_NOT_ALLOWED",
                    "Для КП-Авто укажите только номера ЗПУ");
        return seals;
    }

    void replace(JdbcTemplate jdbc, UUID orderId, UUID containerId, List<WaybillZpu> seals) {
        if (seals == null) return;
        UUID rowId = jdbc.queryForObject(findRow, UUID.class, orderId, containerId);
        jdbc.update(delete, rowId);
        add(jdbc, rowId, seals);
    }

    void add(JdbcTemplate jdbc, UUID rowId, List<WaybillZpu> seals) {
        if (seals == null) return;
        for (var seal : seals) {
            if (this == SHIPPING && (seal.sealTypeId() != null || seal.zpuType() != null)) {
                ZpuStore.SHIPPING.add(jdbc, rowId, seal);
            } else {
                addNumber(jdbc, rowId, seal.zpu());
            }
        }
    }

    public void addNumber(JdbcTemplate jdbc, UUID rowId, String number) {
        if (number != null && !number.isBlank()) jdbc.update(insert, UUID.randomUUID(), rowId, number.strip());
    }
}
