package ru.billing.app.containerstock;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeFormatterBuilder;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import ru.billing.app.error.ApiException;
import tools.jackson.databind.JsonNode;
import ru.billing.app.containerstock.ServiceOrderConditions.TextSearch;
import static ru.billing.app.containerstock.ServiceOrderConditions.invalidFilter;

@Repository
class ServiceOrderRegistry {
    record NumberSearch(String type, Long content) {}
    record DateSearch<T>(String type, T start, T end) {}
    record ClientFilter(UUID id, List<UUID> anyOfId, TextSearch name) {}
    record Filter(UUID id, List<UUID> anyOfId, ClientFilter newClientOwner, NumberSearch number,
            JsonNode typeEquipment, TextSearch comment, JsonNode status, DateSearch<OffsetDateTime> completionAt,
            DateSearch<LocalDate> transferredAt, NumberSearch quantity, DateSearch<OffsetDateTime> createdAt,
            DateSearch<OffsetDateTime> updatedAt, TextSearch createdBy, TextSearch updatedBy,
            String sortingColumn, List<String> sortingColumns, String sortingDirection) {}
    record MetaValue(UUID[] ids, String code) {}

    private static final DateTimeFormatter META_INSTANT = new DateTimeFormatterBuilder().appendInstant(3).toFormatter();

    private static final Map<String, String> COLUMNS = Map.ofEntries(
            Map.entry("id", "h.id"), Map.entry("number", "h.number"), Map.entry("status", "h.status"),
            Map.entry("quantity", "h.quantity"), Map.entry("comment", "h.comment"),
            Map.entry("newclientowner", "h.client_name"), Map.entry("newclientowner.name", "h.client_name"),
            Map.entry("oldclientowner", "h.source_client_name"), Map.entry("oldclientowner.name", "h.source_client_name"),
            Map.entry("transferredat", "h.transferred_at"), Map.entry("createdat", "h.creation_instant"),
            Map.entry("updatedat", "(h.updated_at at time zone 'UTC')"), Map.entry("createdby", "h.created_by"),
            Map.entry("updatedby", "h.updated_by"),
            Map.entry("completionat", "h.confirmation_instant"), Map.entry("typeequipment", "'CONTAINER'::text"));

    private final JdbcTemplate jdbc;
    private final OwnershipOrderService orders;

    ServiceOrderRegistry(JdbcTemplate jdbc, OwnershipOrderService orders) {
        this.jdbc = jdbc;
        this.orders = orders;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ServiceOrderPage<ServiceOrderApiController.Header> page(ServiceOrderPage.Request<Filter> request) {
        var query = new Query(request.filter());
        long total = jdbc.queryForObject("select count(*)" + query.from(), Long.class, query.args.toArray());
        String sql = "select h.*" + query.from() + " order by " + sorting(request.filter()) + query.pagination(request);
        var content = jdbc.query(sql, (rs, n) -> ServiceOrderApiController.Header.of(orders.header(rs)), query.args.toArray());
        return ServiceOrderPage.of(content, request.page(), request.size(), total);
    }

    public List<MetaValue> meta(String field, ServiceOrderPage.Request<Filter> request) {
        String key = field.replaceAll("[^a-zA-Z0-9]", "").toLowerCase(Locale.ROOT);
        String column = COLUMNS.get(key);
        if (column == null) throw new ApiException(HttpStatus.NOT_FOUND, "FIELD_NOT_FOUND", "Поле фильтра не найдено");
        if (key.equals("oldclientowner")) throw invalidFilter();
        Filter filter = request == null ? null : request.filter();
        var query = new Query(filter);
        String sql = "select array_agg(h.id order by h.id) as ids, " + column + " as value" + query.from()
                + " group by value order by value " + direction(filter);
        if (request != null && request.pageInfo() != null) sql += query.pagination(request);
        return jdbc.query(sql, (rs, n) -> {
            String code;
            if (List.of("createdat", "updatedat", "completionat").contains(key)) {
                var date = rs.getObject("value", OffsetDateTime.class);
                code = date == null ? null : META_INSTANT.format(date);
            } else {
                code = rs.getString("value");
            }
            return new MetaValue((UUID[]) rs.getArray("ids").getArray(), code);
        }, query.args.toArray());
    }

    private static String sorting(Filter f) {
        List<String> fields = f == null ? null : f.sortingColumns();
        if (fields == null || fields.isEmpty() || fields.equals(List.of("id"))) {
            fields = List.of(f == null || f.sortingColumn() == null || f.sortingColumn().isBlank() ? "id" : f.sortingColumn());
        }
        var result = new StringJoiner(", ");
        for (String field : fields) {
            String column = COLUMNS.get(field.toLowerCase(Locale.ROOT));
            if (column == null) throw invalidFilter();
            result.add(column + " " + direction(f));
        }
        if (!fields.contains("id")) result.add("h.id");
        return result.toString();
    }

    private static String direction(Filter f) {
        if (f == null || f.sortingDirection() == null || "ASC".equals(f.sortingDirection())) return "asc nulls first";
        if ("DESC".equals(f.sortingDirection())) return "desc nulls last";
        throw invalidFilter();
    }

    private static final class Query extends ServiceOrderConditions {
        Query(Filter f) {
            if (f == null) return;
            ids("h.id", f.id(), f.anyOfId());
            if (f.newClientOwner() != null) {
                ids("h.new_client_owner_id", f.newClientOwner().id(), f.newClientOwner().anyOfId());
                text("h.client_name", f.newClientOwner().name());
            }
            number("h.number", f.number());
            number("h.quantity", f.quantity());
            text("h.comment", f.comment());
            enums("h.status", f.status());
            enums("'CONTAINER'::text", f.typeEquipment());
            date("h.transferred_at", f.transferredAt());
            date("h.confirmation_instant", f.completionAt());
            date("h.creation_instant", f.createdAt());
            date(COLUMNS.get("updatedat"), f.updatedAt());
            text("h.created_by", f.createdBy());
            text("h.updated_by", f.updatedBy());
        }

        String from() {
            return " from (" + OwnershipOrderService.HEADER + ") h" + where();
        }

        String pagination(ServiceOrderPage.Request<?> request) {
            args.add(request.size());
            args.add((long) request.size() * request.page());
            return " limit ? offset ?";
        }

        private void enums(String field, JsonNode search) {
            if (search == null || search.isNull()) return;
            JsonNode values = search.isArray() ? search : search.path("content");
            JsonNode typeNode = search.get("type");
            String type = typeNode == null || typeNode.isNull() ? "IN" : typeNode.asString();
            if (!values.isArray() || !List.of("IN", "NOT_IN").contains(type)) throw invalidFilter();
            var content = new ArrayList<String>();
            values.forEach(value -> {
                if (!value.isString()) throw invalidFilter();
                content.add(value.asString());
            });
            if (content.isEmpty()) add("false");
            else in(field, content, type.equals("NOT_IN"));
        }

        private void number(String field, NumberSearch search) {
            if (search == null || search.content() == null) return;
            if ("CONTAINS".equals(search.type())) add("position(? in " + field + "::text) > 0", search.content().toString());
            else add(field + operator(Objects.requireNonNullElse(search.type(), "EQUALS")) + "?", search.content());
        }

        private void date(String field, DateSearch<?> search) {
            if (search == null) return;
            String type = Objects.requireNonNullElse(search.type(), search.end() == null ? "GREATER_THEN" : "BETWEEN");
            if (type.equals("IS_NULL")) add(field + " is null");
            else if (type.equals("IS_NOT_NULL")) add(field + " is not null");
            else if (search.start() != null) {
                if (type.equals("BETWEEN")) {
                    if (search.end() == null) throw invalidFilter();
                    add(field + " between ? and ?", search.start(), search.end());
                } else add(field + operator(type) + "?", search.start());
            }
        }

        private String operator(String type) {
            return switch (type) {
                case "EQUALS" -> " = ";
                case "NOT_EQUALS" -> " <> ";
                case "GREATER_THEN" -> " > ";
                case "GREATER_OR_EQUAL" -> " >= ";
                case "LESS_THEN" -> " < ";
                case "LESS_OR_EQUAL" -> " <= ";
                default -> throw invalidFilter();
            };
        }
    }
}
