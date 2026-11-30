package ru.billing.app.containerstock;

import java.util.UUID;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import ru.billing.app.error.ApiException;

/** Updates the visit and ownership inside the same locked stock/document transaction. */
@Service
public class ContainerStorageService {
    private final JdbcTemplate jdbc;
    public ContainerStorageService(JdbcTemplate jdbc) { this.jdbc=jdbc; }
    @Transactional(propagation=Propagation.MANDATORY)
    public void onHistory(UUID history, UUID container, UUID order, String type, String newStatus) {
        try {
            jdbc.queryForObject("select apply_container_history(?)",Object.class,history);
        } catch (DataAccessException failure) {
            if (failure.getMostSpecificCause() instanceof java.sql.SQLException sql
                    && ("55P03".equals(sql.getSQLState()) || "P8801".equals(sql.getSQLState()))) {
                throw new ApiException(HttpStatus.CONFLICT, "OWNERSHIP_TRANSFER_BUSY",
                        "Параллельно изменяется связанная заявка на смену собственника. Повторите операцию.");
            }
            throw failure;
        }
    }
}
