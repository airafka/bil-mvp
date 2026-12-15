package ru.billing.app.order;

import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import ru.billing.app.error.ApiException;

enum OrderCargoStore {
    RECEIVING("receiving_order"),
    SHIPPING("shipping_order");

    private final String insert;
    private final String updateClass;

    OrderCargoStore(String order) {
        String parent = order + "_container";
        insert = "insert into " + parent + "_item (id, " + parent + "_id, etsng_code_id, wight_gross, wight_net, danger_class_id) "
                + "values (?, ?, ?, ?, ?, ?)";
        updateClass = "update " + parent + "_item i set danger_class_id = ? from " + parent + " c "
                + "where i.id = ? and i." + parent + "_id = c.id and c." + order + "_id = ? "
                + "and c.container_id = ? and not c.empty and i.etsng_code_id <> empty_container_etsng_id()";
    }

    void insert(JdbcTemplate jdbc, UUID rowId, CargoRequest cargo) {
        checkClass(jdbc, cargo.hazardClassId());
        jdbc.update(insert, UUID.randomUUID(), rowId, cargo.etsngCodeId(), cargo.wightGross(), cargo.wightNet(), cargo.hazardClassId());
    }

    void updateClasses(JdbcTemplate jdbc, UUID orderId, UUID containerId,
                       List<UpdateOrderContainersRequest.CargoClassChange> changes) {
        var seen = new HashSet<UUID>();
        for (var item : changes) {
            if (!seen.add(item.id())) throw new ApiException(HttpStatus.BAD_REQUEST, "DUPLICATE_CARGO_ITEM",
                    "Позиция груза указана дважды");
            checkClass(jdbc, item.hazardClassId());
            if (jdbc.update(updateClass, item.hazardClassId(), item.id(), orderId, containerId) != 1)
                throw new ApiException(HttpStatus.NOT_FOUND, "ORDER_CARGO_ITEM_NOT_FOUND",
                        "Позиция груза не найдена для этого КТК в заявке");
        }
    }

    private static void checkClass(JdbcTemplate jdbc, UUID id) {
        if (id != null && !Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists(select 1 from danger_class where id = ?)", Boolean.class, id))) {
            throw new ApiException(HttpStatus.NOT_FOUND, "HAZARD_CLASS_NOT_FOUND", "Класс опасности не найден");
        }
    }
}
