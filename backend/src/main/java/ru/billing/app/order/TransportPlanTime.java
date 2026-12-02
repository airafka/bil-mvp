package ru.billing.app.order;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import tools.jackson.databind.util.StdConverter;

/** Transport order plan columns contain terminal-local wall time. */
public final class TransportPlanTime {
    private static final ZoneId TERMINAL_ZONE = ZoneId.of("Europe/Moscow");

    private TransportPlanTime() {}

    static Instant toInstant(LocalDateTime local) {
        return local == null ? null : local.atZone(TERMINAL_ZONE).toInstant();
    }

    public static final class FromJson extends StdConverter<String, LocalDateTime> {
        @Override
        public LocalDateTime convert(String value) {
            if (value == null || value.isBlank()) return null;
            var time = DateTimeFormatter.ISO_DATE_TIME.parseBest(value.trim(), OffsetDateTime::from, LocalDateTime::from);
            if (time instanceof OffsetDateTime absolute) return absolute.atZoneSameInstant(TERMINAL_ZONE).toLocalDateTime();
            // Earlier form versions sent a datetime-local value in terminal time.
            return LocalDateTime.from(time);
        }
    }
}
