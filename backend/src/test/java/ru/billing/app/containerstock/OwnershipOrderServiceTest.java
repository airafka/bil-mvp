package ru.billing.app.containerstock;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentMatchers;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import ru.billing.app.containerstock.OwnershipOrderService.Create;
import ru.billing.app.containerstock.OwnershipOrderService.Header;
import ru.billing.app.containerstock.OwnershipOrderService.Link;
import ru.billing.app.containerstock.OwnershipOrderService.ServiceType;
import ru.billing.app.containerstock.OwnershipOrderService.Update;
import ru.billing.app.error.ApiException;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class OwnershipOrderServiceTest {
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final OwnershipOrderService service = new OwnershipOrderService(jdbc, mock(ContainerStockService.class), mock(org.springframework.context.ApplicationEventPublisher.class));
    private final UUID orderId = UUID.randomUUID();
    private final UUID previousOwner = UUID.randomUUID();
    private final UUID nextOwner = UUID.randomUUID();
    private final LocalDate date = LocalDate.of(2026, 11, 24);

    private void withOrder(String status) {
        Header header = new Header(orderId, 12, nextOwner, "Б", "CHANGE_OWNER", null, status, null, 0,
                date, previousOwner, "А", false, null, null, null, false, null);
        when(jdbc.queryForObject("select billing_today()", LocalDate.class)).thenReturn(date);
        when(jdbc.query(contains("for update"), ArgumentMatchers.<RowMapper<UUID>>any(), eq(orderId)))
                .thenReturn(List.of(orderId));
        when(jdbc.queryForObject(contains("from service_order_current"), ArgumentMatchers.<RowMapper<Header>>any(), eq(orderId)))
                .thenReturn(header);
        when(jdbc.query(contains("from service_order_current"), ArgumentMatchers.<RowMapper<Header>>any(), eq(orderId)))
                .thenReturn(List.of(header));
    }

    @Test
    void draftSelectionCanBeClearedButApprovalNeedsEquipment() {
        withOrder("DRAFT");
        UUID linkId = UUID.randomUUID();
        var existing = new Link(linkId, UUID.randomUUID(), UUID.randomUUID(), "КТК", "STANDARD_20",
                previousOwner, "А", "ON_TERMINAL", UUID.randomUUID(), null, "DRAFT", null, List.of());
        when(jdbc.query(contains("from service_order_container_current sc join container c"),
                ArgumentMatchers.<RowMapper<Link>>any(), eq(orderId)))
                .thenReturn(List.of(existing)).thenReturn(List.of());
        assertThat(service.select(orderId, List.of()).containers()).isEmpty();
        verify(jdbc).update("delete from service_order_container where id=?", linkId);
        assertThatExceptionOfType(ApiException.class).isThrownBy(() -> service.accept(orderId))
                .satisfies(error -> {
                    assertThat(error.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST);
                    assertThat(error.getCode()).isEqualTo("SERVICE_ORDER_CONTAINERS_REQUIRED");
                });
    }

    @Test
    void emptyDraftNeedsAnExplicitSourceOwner() {
        assertThatExceptionOfType(ApiException.class)
                .isThrownBy(() -> service.create(new Create(nextOwner, ServiceType.CHANGE_OWNER, null, List.of(), date, null, null)))
                .satisfies(error -> assertThat(error.getCode()).isEqualTo("SOURCE_CLIENT_REQUIRED"));
        verifyNoInteractions(jdbc);
    }

    @Test
    void editingAndRepeatedApprovalHaveSeparateErrors() {
        withOrder("DONE");
        assertThatExceptionOfType(ApiException.class).isThrownBy(() -> service.select(orderId, List.of()))
                .satisfies(error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        assertThatExceptionOfType(ApiException.class).isThrownBy(() -> service.accept(orderId))
                .satisfies(error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.CONFLICT));
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void legacyFlagCannotBypassTheTransferDateCheck(boolean legacyFlag) {
        var json = """
                {"newClientOwner":"%s","oldClientOwner":"%s","typeEquipment":"CONTAINER",
                 "transferredAt":"%s","isDeferred":%s}
                """.formatted(nextOwner, previousOwner, date.plusDays(1), legacyFlag);
        var request = JsonMapper.builder().build().readValue(json, Create.class);
        when(jdbc.queryForObject("select billing_today()", LocalDate.class)).thenReturn(date);
        when(jdbc.queryForObject(contains("select exists(select 1 from client"), eq(Boolean.class),
                any(UUID.class))).thenReturn(true);

        assertFutureDateRejected(() -> service.create(request));
    }

    @Test
    void editedHeaderAndBothCandidateEndpointsRejectTomorrow() {
        withOrder("DRAFT");
        var tomorrow = date.plusDays(1);
        assertFutureDateRejected(() -> service.update(orderId,
                new Update(orderId, ServiceType.CHANGE_OWNER, null, tomorrow, nextOwner, null, null)));
        assertFutureDateRejected(() -> service.available(orderId, nextOwner, tomorrow, "", 0, 10));
        assertFutureDateRejected(() -> service.availableForCreate(nextOwner, previousOwner, tomorrow, "", 0, 10));
    }

    @Test
    void calendarRollbackInvalidatesTheSavedDateBeforeConfirmationOrSelection() {
        withOrder("DRAFT");
        when(jdbc.queryForObject("select billing_today()", LocalDate.class)).thenReturn(date.minusDays(1));

        assertFutureDateRejected(() -> service.accept(orderId));
        assertFutureDateRejected(() -> service.select(orderId, List.of()));
        verify(jdbc, never()).queryForObject("select complete_ownership_order(?)", Object.class, orderId);
    }

    private void assertFutureDateRejected(ThrowingCallable operation) {
        assertThatExceptionOfType(ApiException.class).isThrownBy(operation).satisfies(error -> {
            assertThat(error.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(error.getCode()).isEqualTo("OWNERSHIP_DATE_IN_FUTURE");
            assertThat(error.getContextObject().get("field")).isEqualTo("transferredAt");
        });
    }
}
