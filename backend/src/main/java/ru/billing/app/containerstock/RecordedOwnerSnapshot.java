package ru.billing.app.containerstock;

import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class RecordedOwnerSnapshot {
    private final JdbcTemplate jdbc;

    public RecordedOwnerSnapshot(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // A restored working calendar can roll forward across previously completed transfers.
    @EventListener(ApplicationReadyEvent.class)
    @Scheduled(cron = "0 0 0 * * *", zone = "Europe/Moscow")
    public void refresh() {
        jdbc.queryForObject("select refresh_owner_snapshot()", Integer.class);
    }
}
