package ru.billing.app.containerstock;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import ru.billing.app.error.ApiException;

/** SQL predicates for the filter wrappers used by both ownership lists. */
class ServiceOrderConditions {
    record TextSearch(String type, String content) {}

    private final List<String> predicates = new ArrayList<>();
    final List<Object> args = new ArrayList<>();

    String where() {
        return predicates.isEmpty() ? "" : " where " + String.join(" and ", predicates);
    }

    void add(String sql, Object... values) {
        predicates.add(sql);
        Collections.addAll(args, values);
    }

    void ids(String field, UUID id, List<UUID> anyOfId) {
        if (id != null) add(field + " = ?", id);
        if (anyOfId != null && !anyOfId.isEmpty()) in(field, anyOfId, false);
    }

    void in(String field, List<?> values, boolean exclude) {
        String marks = String.join(",", Collections.nCopies(values.size(), "?"));
        add(field + (exclude ? " not in (" : " in (") + marks + ")", values.toArray());
    }

    static ApiException invalidFilter() {
        return new ApiException(HttpStatus.BAD_REQUEST, "INVALID_SERVICE_ORDER_FILTER", "Некорректный фильтр заявок");
    }

    void text(String field, TextSearch search) {
        if (search == null) return;
        String value = search.content();
        String type = Objects.requireNonNullElse(search.type(), "EXACTLY_MATCHES_IGNORE_CASE");
        if (type.equals("EMPTY")) add(field + " is null");
        else if (type.equals("NOT_EMPTY")) add(field + " <> ''");
        else if (value != null && !value.isBlank()) {
            switch (type) {
                case "EXACTLY_MATCHES" -> add(field + " = ?", value);
                case "EXACTLY_MATCHES_IGNORE_CASE" -> add("lower(" + field + ") = lower(?)", value);
                case "NOT_EQUALS" -> add(field + " <> ?", value);
                case "CONTAINS" -> add("position(lower(?) in lower(" + field + ")) > 0", value);
                case "LIKE" -> add(field + " ilike ? escape '!'", value.replace("!", "!!").replace("%", "!%")
                        .replace("_", "!_").replace("*", "%"));
                default -> throw invalidFilter();
            }
        }
    }
}
