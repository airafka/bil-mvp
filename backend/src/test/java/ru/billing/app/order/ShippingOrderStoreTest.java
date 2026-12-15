package ru.billing.app.order;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import ru.billing.app.waybill.WaybillZpu;

class ShippingOrderStoreTest {

    @Test
    void railwaySealsBelongToTheOrderContainerAndKeepIndependentTypeReferences() {
        var jdbc = mock(JdbcTemplate.class);
        var store = new ShippingOrderStore(jdbc);
        UUID first = UUID.randomUUID(), second = UUID.randomUUID();
        when(jdbc.update(startsWith("insert into shipping_order_container_zpu"), any(UUID.class), any(UUID.class), anyString(), any(UUID.class))).thenReturn(1);
        var seals = List.of(new WaybillZpu("001", first), new WaybillZpu("002", second));
        var container = new OrderContainerRequest(UUID.randomUUID(), true, null, null, null, null, null, List.of(), seals);
        UUID row = store.insertContainer(UUID.randomUUID(), UUID.randomUUID(), container);

        verify(jdbc).update(startsWith("insert into shipping_order_container_zpu"), any(UUID.class), eq(row), eq("001"), eq(first));
        verify(jdbc).update(startsWith("insert into shipping_order_container_zpu"), any(UUID.class), eq(row), eq("002"), eq(second));
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> store.insertContainer(UUID.randomUUID(), null, container))
                .isInstanceOf(ru.billing.app.error.ApiException.class)
                .extracting(e -> ((ru.billing.app.error.ApiException)e).getCode()).isEqualTo("ZPU_RAILWAY_SHIPPING_ONLY");
    }

    @Test
    void storesUnnumberedVehicleContainerInExistingQuantityTable() {
        JdbcTemplate jdbcTemplate = mock(JdbcTemplate.class);
        ShippingOrderStore store = new ShippingOrderStore(jdbcTemplate);
        CreateOrderRequest request = new CreateOrderRequest(
                UUID.randomUUID(),
                UUID.randomUUID(),
                UUID.randomUUID(),
                TransportType.VEHICLE,
                List.of(),
                List.of(),
                List.of(),
                FillingType.NONE_CONTAINER,
                List.of(new ContainerQuantityRequest(1, ContainerType.STANDARD_40, true, List.of()))
        );
        when(jdbcTemplate.queryForObject(anyString(), eq(Integer.class), any(Object[].class))).thenReturn(101);

        CreatedOrderResponse response = store.create(request);

        assertThat(response.code()).isEqualTo(101);
        verify(jdbcTemplate).update(
                startsWith("insert into shipping_order_container_qty"),
                any(), any(), eq(1), eq("STANDARD_40"), eq(true), eq(request.containerQuantities().getFirst().ownerClientId())
        );
        verify(jdbcTemplate, never()).update(
                startsWith("insert into shipping_order_container "),
                any(), any(), any(), any(), any()
        );
    }
}
