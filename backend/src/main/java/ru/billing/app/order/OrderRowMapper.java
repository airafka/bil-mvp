package ru.billing.app.order;

import ru.billing.app.waybill.WaybillZpu;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

final class OrderRowMapper {
    private OrderRowMapper() {}

    static OrderSummary summary(ResultSet row, FillingType fillingType) throws SQLException {
        return new OrderSummary(
                row.getObject("id", UUID.class),
                row.getInt("code"),
                row.getObject("client_id", UUID.class),
                row.getString("client_name"),
                terminalArea(row),
                transportType(row.getString("transport_type")),
                fillingType,
                row.getString("status"),
                row.getObject("contract_id", UUID.class),
                row.getString("contract_name"),
                TransportPlanTime.toInstant(row.getObject("plan_receiving_date_time", LocalDateTime.class)),
                TransportPlanTime.toInstant(row.getObject("planned_shipping_date_time", LocalDateTime.class)),
                row.getObject("route_id", UUID.class),
                row.getObject("route_number", Integer.class),
                row.getString("comment")
        );
    }

    static OrderContainerDetails container(ResultSet row) throws SQLException {
        return container(row, null);
    }

    static OrderContainerDetails container(ResultSet row, List<WaybillZpu> zpu) throws SQLException {
        UUID etsngCodeId = row.getObject("etsng_code_id", UUID.class);
        OrderCargoDetails cargo = etsngCodeId == null ? null : new OrderCargoDetails(
                row.getObject("item_id", UUID.class), etsngCodeId, row.getString("etsng_code_name"),
                row.getBigDecimal("wight_gross"), row.getBigDecimal("wight_net"),
                row.getObject("danger_class_id", UUID.class), row.getString("danger_class_name")
        );
        return new OrderContainerDetails(
                row.getObject("container_id", UUID.class),
                row.getString("container_name"),
                row.getBoolean("empty"),
                cargo,
                row.getObject("owner_container_id", UUID.class), row.getString("owner_container_name"),
                row.getString("seal_numbers"),
                zpu == null ? null : row.getObject("seal_type_id", UUID.class),
                zpu == null ? null : row.getString("seal_type_name"),
                cargo == null ? List.of() : List.of(cargo), row.getString("container_status"),
                row.getObject("task_id", UUID.class), row.getString("container_type"), zpu
        );
    }

    static TerminalAreaDetails terminalArea(ResultSet row) throws SQLException {
        return new TerminalAreaDetails(
                row.getObject("area_id", UUID.class),
                row.getString("area_code"),
                row.getString("area_name")
        );
    }

    static TransportType transportType(String value) {
        return value == null ? null : TransportType.valueOf(value);
    }
}
