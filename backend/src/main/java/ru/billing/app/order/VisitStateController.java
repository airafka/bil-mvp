package ru.billing.app.order;

import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import ru.billing.app.error.ApiException;

@RestController
@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
public class VisitStateController {
    private final JdbcTemplate jdbc;

    public VisitStateController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record Current(VisitState state) {}

    @GetMapping("/api/containers/{id}/visit-state")
    public Current current(@PathVariable UUID id) {
        if (!Boolean.TRUE.equals(jdbc.queryForObject("select exists(select from container where id=?)", Boolean.class, id)))
            throw new ApiException(HttpStatus.NOT_FOUND, "CONTAINER_NOT_FOUND", "КТК не найден");
        return new Current(VisitState.current(jdbc, id));
    }

    @GetMapping("/api/container-visits/{id}/states")
    public List<VisitState> history(@PathVariable UUID id) {
        if (!Boolean.TRUE.equals(jdbc.queryForObject("select exists(select from container_visit where id=?)", Boolean.class, id)))
            throw new ApiException(HttpStatus.NOT_FOUND, "CONTAINER_VISIT_NOT_FOUND", "Визит КТК не найден");
        return jdbc.query("select id from container_visit_state where container_visit_id=? order by version_no",
                (rs,n) -> rs.getObject(1, UUID.class), id).stream().map(state -> VisitState.read(jdbc, state)).toList();
    }
}
