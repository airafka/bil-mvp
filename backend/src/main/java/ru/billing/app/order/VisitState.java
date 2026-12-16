package ru.billing.app.order;

import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import ru.billing.app.error.ApiException;
import ru.billing.app.waybill.WaybillZpu;

public record VisitState(UUID id, UUID containerVisitId, int versionNo, String operationType,
                         Instant occurredAt, boolean empty, List<OrderCargoDetails> cargoItems,
                         List<WaybillZpu> zpu) {

    static VisitState current(JdbcTemplate jdbc, UUID containerId) {
        var ids = jdbc.query("select container_visit_state_id from container_visit_state_current where container_id=?",
                (rs,n) -> rs.getObject(1, UUID.class), containerId);
        return ids.isEmpty() ? null : read(jdbc, ids.getFirst());
    }

    static VisitState read(JdbcTemplate jdbc, UUID id) {
        // The empty marker belongs in the register, never in a document's editable cargo list.
        var items = jdbc.query("""
                select i.id, i.etsng_code_id, e.code, i.wight_gross, i.wight_net, i.danger_class_id, d.code
                  from container_visit_state_item i join etsng_code e on e.id=i.etsng_code_id
                  left join danger_class d on d.id=i.danger_class_id
                 where i.container_visit_state_id=? and i.etsng_code_id<>empty_container_etsng_id()
                 order by e.code, i.id
                """, (rs,n) -> new OrderCargoDetails(rs.getObject(1,UUID.class), rs.getObject(2,UUID.class),
                rs.getString(3), rs.getBigDecimal(4), rs.getBigDecimal(5), rs.getObject(6,UUID.class), rs.getString(7)), id);
        var seals = jdbc.query("""
                select z.zpu, z.seal_type_id, t.code
                  from container_visit_state_zpu z left join seal_type t on t.id=z.seal_type_id
                 where z.container_visit_state_id=? order by z.zpu, z.id
                """, (rs,n) -> new WaybillZpu(rs.getString(1), rs.getObject(2,UUID.class), rs.getString(3)), id);
        return jdbc.queryForObject("""
                select container_visit_id, version_no, operation_type, occurred_at,
                       exists(select from container_visit_state_item i where i.container_visit_state_id=s.id
                              and i.etsng_code_id=empty_container_etsng_id())
                  from container_visit_state s where id=?
                """, (rs,n) -> new VisitState(id, rs.getObject(1,UUID.class), rs.getInt(2), rs.getString(3),
                rs.getTimestamp(4).toInstant(), rs.getBoolean(5), items, seals), id);
    }

    static void checkSelection(JdbcTemplate jdbc, UUID containerId, UUID selected) {
        if (selected == null) return; // A manual draft can be prepared before arrival.
        UUID actual = jdbc.queryForObject(
                "select (select container_visit_state_id from container_visit_state_current where container_id=?)",
                UUID.class, containerId);
        if (!Objects.equals(selected, actual)) throw changed();
    }

    static ApiException changed() {
        return new ApiException(HttpStatus.CONFLICT, "CONTAINER_VISIT_STATE_CHANGED",
                "Содержимое КТК изменилось. Выберите КТК заново или обновите груз и ЗПУ в черновике вывоза.");
    }
}
