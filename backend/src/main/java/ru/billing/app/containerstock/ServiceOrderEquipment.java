package ru.billing.app.containerstock;

import com.fasterxml.jackson.annotation.JsonIgnore;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import ru.billing.app.containerstock.OwnershipOrderService.Header;
import ru.billing.app.containerstock.OwnershipOrderService.Link;
import ru.billing.app.containerstock.OwnershipOrderService.VisitPeriod;
import ru.billing.app.containerstock.ServiceOrderConditions.TextSearch;
import ru.billing.app.error.ApiException;

@Service
class ServiceOrderEquipment {
    record Reference(UUID id, String code) {}
    record Row(UUID id, UUID containerOwnerId, Reference container, Reference client,
            @JsonIgnore UUID containerVisitId, List<VisitPeriod> visitPeriods) implements OwnershipOrderService.VisitItem {
        static Row saved(Link row, Header header) {
            return new Row(row.id(), row.containerOwnerId(), new Reference(row.containerId(), row.containerName()),
                    new Reference(header.sourceClientId(), header.sourceClientName()), row.containerVisitId(), row.visitPeriods());
        }
    }
    record MetaValue(UUID[] ids, String code) {}
    // ALIS uses ContainerFilter for saved rows and SearchString for the edit-page 'container' field.
    record ContainerFilter(UUID id, List<UUID> anyOfId, TextSearch code, List<String> codes, String containerType,
            String type, String content) {}
    record ClientFilter(UUID id, List<UUID> anyOfId, TextSearch code, TextSearch name) {}
    record Filter(UUID id, List<UUID> anyOfId, ContainerFilter container, ContainerFilter containerFilter,
            TextSearch client, ClientFilter clientFilter, String sortingColumn, List<String> sortingColumns,
            String sortingDirection) {}

    private static final String SAVED = """
            from (
                select sc.id as link_id, o.id as owner_id, sc.container_id, c.code as container_code,
                       c.container_type, s.old_client_owner_id as client_id, cl.name as client_code, sc.container_visit_id
                from service_order_container_current sc join container c on c.id=sc.container_id
                join service_order s on s.id=sc.service_order_id
                left join client cl on cl.id=s.old_client_owner_id
                left join container_owner o on o.container_id=sc.container_id
                where sc.service_order_id=?
            ) r
            """;
    private static final String AVAILABLE = """
            from (
                select sc.id as link_id, o.id as owner_id, o.container_id, c.code as container_code,
                       c.container_type, o.client_id, cl.name as client_code, eligible.container_visit_id
                from ownership_transfer_candidates(?::date,?::uuid,?::uuid) eligible
                join container_owner o on o.id=eligible.owner_id
                join container c on c.id=o.container_id
                left join client cl on cl.id=o.client_id
                left join service_order_container sc on sc.container_id=o.container_id and sc.service_order_id=?
            ) r
            """;

    private final JdbcTemplate jdbc;
    private final OwnershipOrderService orders;

    ServiceOrderEquipment(JdbcTemplate jdbc, OwnershipOrderService orders) {
        this.jdbc = jdbc;
        this.orders = orders;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ServiceOrderPage<Row> page(UUID id, ServiceOrderPage.Request<Filter> request, boolean edit) {
        var query = query(id, request.filter(), edit, false);
        long total = jdbc.queryForObject("select count(*) " + query.from(), Long.class, query.args().toArray());
        String sql = "select r.* " + query.from() + " order by " + sorting(request.filter(), edit) + " limit ? offset ?";
        List<Row> rows = jdbc.query(sql, (rs, n) -> row(rs), query.withPagination(request));
        return ServiceOrderPage.of(orders.withVisitPeriods(rows), request.page(), request.size(), total);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<MetaValue> meta(UUID id, String field, ServiceOrderPage.Request<Filter> request, boolean edit) {
        var query = query(id, request.filter(), edit, true);
        String cleanField = field.replaceAll("[^a-zA-Z0-9]", "").toLowerCase(Locale.ROOT);
        String column;
        if (cleanField.equals("client")) column = "r.client_code";
        else if (edit && cleanField.equals("container")) column = "r.container_code";
        else throw ApiException.fromSourceCode(HttpStatus.NOT_FOUND, "SERVICE_ORDER_FIELD_NOT_FOUND",
                    "Поле фильтра не найдено", "NotFound");
        String itemId = edit ? "r.owner_id" : "r.link_id";
        String sql = "select array_agg(" + itemId + " order by " + itemId + ") as ids, " + column + " as code "
                + query.from() + " group by " + column + " order by " + column + direction(request.filter());
        Object[] args = query.args().toArray();
        if (request.pageInfo() != null) {
            sql += " limit ? offset ?";
            args = query.withPagination(request);
        }
        return jdbc.query(sql, (rs, n) -> new MetaValue((UUID[]) rs.getArray("ids").getArray(), rs.getString("code")), args);
    }

    private record Query(String from, List<Object> args) {
        Object[] withPagination(ServiceOrderPage.Request<?> request) {
            var paged = new ArrayList<>(args);
            paged.add(request.size());
            paged.add((long) request.page() * request.size());
            return paged.toArray();
        }
    }

    private Query query(UUID id, Filter filter, boolean edit, boolean meta) {
        var header = orders.header(id);
        var args = new ArrayList<Object>();
        if (edit) {
            orders.draft(header);
            args.add(orders.date(header.effectiveDate()));
            args.add(header.clientId());
            args.add(id);
        }
        args.add(id);
        var predicates = new ServiceOrderConditions();
        if (filter != null) {
            boolean registryFilter = edit || meta;
            predicates.ids(registryFilter ? "r.owner_id" : "r.link_id", filter.id(), filter.anyOfId());
            if (registryFilter) {
                predicates.text("r.client_code", filter.client());
                if (filter.container() != null) {
                    predicates.text("r.container_code", new TextSearch(filter.container().type(), filter.container().content()));
                }
                var client = filter.clientFilter();
                if (client != null) {
                    predicates.ids("r.client_id", client.id(), client.anyOfId());
                    predicates.text("r.client_code", client.name());
                    predicates.text("r.client_code", client.code());
                }
            }
            var container = registryFilter ? filter.containerFilter() : filter.container();
            if (container != null) {
                predicates.ids("r.container_id", container.id(), container.anyOfId());
                predicates.text("r.container_code", container.code());
                if (container.codes() != null && !container.codes().isEmpty()) {
                    predicates.in("r.container_code", container.codes(), false);
                }
                if (container.containerType() != null) predicates.add("r.container_type = ?", container.containerType());
            }
        }
        args.addAll(predicates.args);
        return new Query((edit ? AVAILABLE : SAVED) + predicates.where(), args);
    }

    private static String direction(Filter filter) {
        return filter != null && "DESC".equalsIgnoreCase(filter.sortingDirection()) ? " desc nulls last" : " asc nulls first";
    }

    private static String sorting(Filter filter, boolean edit) {
        List<String> columns = filter == null ? null : filter.sortingColumns();
        if (columns == null || columns.isEmpty() || columns.equals(List.of("id"))) {
            columns = List.of(filter == null ? "id" : Objects.requireNonNullElse(filter.sortingColumn(), "id"));
        }
        var order = new ArrayList<String>();
        if (edit) order.add("(r.link_id is not null) desc");
        for (String name : columns) {
            String column = switch (name) {
                case "container.code" -> "r.container_code";
                case "client.code" -> "r.client_code";
                case "id" -> "r.link_id";
                default -> edit ? "r.owner_id" : "r.link_id";
            };
            order.add(column + direction(filter));
        }
        order.add(edit ? "r.owner_id" : "r.link_id");
        return String.join(", ", order);
    }

    private static Row row(ResultSet rs) throws SQLException {
        return new Row(rs.getObject("link_id", UUID.class), rs.getObject("owner_id", UUID.class),
                new Reference(rs.getObject("container_id", UUID.class), rs.getString("container_code")),
                new Reference(rs.getObject("client_id", UUID.class), rs.getString("client_code")),
                rs.getObject("container_visit_id", UUID.class), new ArrayList<>());
    }
}
