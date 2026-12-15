package ru.billing.app.reference;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import ru.billing.app.error.ApiException;
import ru.billing.app.order.OrderScenarioPolicy;
import ru.billing.app.waybill.WaybillZpu;
import ru.billing.app.waybill.ZpuStore;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class SealTypeCatalogTest {
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final ReferenceDataService catalog = new ReferenceDataService(jdbc, mock(OrderScenarioPolicy.class));

    @Test void rejectsEmptyNamesAndDuplicates() {
        assertThatThrownBy(() -> catalog.saveSealType(null, "  "))
                .isInstanceOf(ApiException.class).hasFieldOrPropertyWithValue("code", "INVALID_SEAL_TYPE");
        verifyNoInteractions(jdbc);
        when(jdbc.queryForObject(startsWith("insert into seal_type"),
                org.mockito.ArgumentMatchers.<RowMapper<ReferenceDataService.SealTypeOption>>any(),
                any(UUID.class), eq("закрутка"))).thenThrow(new DuplicateKeyException("duplicate"));
        assertThatThrownBy(() -> catalog.saveSealType(null, " закрутка "))
                .isInstanceOf(ApiException.class).hasFieldOrPropertyWithValue("code", "SEAL_TYPE_EXISTS");
    }

    @Test void protectsATypeReferencedByADocument() {
        UUID id = UUID.randomUUID();
        when(jdbc.update(startsWith("delete from seal_type"), eq(id))).thenThrow(new DataIntegrityViolationException("fk"));
        assertThatThrownBy(() -> catalog.deleteSealType(id))
                .isInstanceOf(ApiException.class).hasFieldOrPropertyWithValue("code", "SEAL_TYPE_IN_USE");
    }

    @Test void rejectsUnknownReferencesAndNeverCreatesTypesFromDocumentText() {
        UUID parent = UUID.randomUUID();
        for (var target : ZpuStore.values()) {
            for (var seal : java.util.List.of(new WaybillZpu("001", UUID.randomUUID()), new WaybillZpu("002", null, "неизвестный"))) {
                assertThatThrownBy(() -> target.add(jdbc, parent, seal))
                        .isInstanceOf(ApiException.class).hasFieldOrPropertyWithValue("code", "SEAL_TYPE_NOT_FOUND");
            }
        }
        verify(jdbc, never()).update(startsWith("insert into seal_type"), any(Object[].class));
    }
}
