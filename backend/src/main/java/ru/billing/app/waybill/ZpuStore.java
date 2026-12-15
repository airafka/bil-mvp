package ru.billing.app.waybill;

import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import ru.billing.app.error.ApiException;

public enum ZpuStore {
    WAYBILL("waybill_zpu", "waybill_container_id"),
    SHIPPING("shipping_order_container_zpu", "shipping_order_container_id");

    private final String insert;

    ZpuStore(String table, String parentColumn) {
        insert = "insert into " + table + "(id, " + parentColumn + ", zpu, seal_type_id) ";
    }

    public void add(JdbcTemplate jdbc, UUID parentId, WaybillZpu seal) {
        if (seal.sealTypeId() == null && seal.zpuType() == null) {
            jdbc.update(insert + "values (?, ?, ?, null)", UUID.randomUUID(), parentId, seal.zpu());
            return;
        }
        // Old clients sent the display name. Resolve it only when no ID was supplied.
        boolean byId = seal.sealTypeId() != null;
        String lookup = byId ? "id = ?" : "code = ?";
        int inserted = jdbc.update(insert + "select ?, ?, ?, id from seal_type where " + lookup,
                UUID.randomUUID(), parentId, seal.zpu(), byId ? seal.sealTypeId() : seal.zpuType());
        if (inserted != 1) throw new ApiException(HttpStatus.NOT_FOUND, "SEAL_TYPE_NOT_FOUND",
                "Тип ЗПУ не найден в справочнике. Выберите тип из списка.");
    }
}
