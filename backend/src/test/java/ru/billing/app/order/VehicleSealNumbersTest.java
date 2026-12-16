package ru.billing.app.order;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.json.JsonMapper;

class VehicleSealNumbersTest {
    private final JsonMapper json = JsonMapper.builder().build();
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);

    @Test
    void bothVehicleOrdersKeepOnlyNumbersEvenWithAnObsoleteType() {
        var container = json.readValue("""
                {"containerId":"%s","empty":true,"sealNumbers":" 0001, 0023 ","sealTypeId":"obsolete"}
                """.formatted(UUID.randomUUID()), OrderContainerRequest.class);
        UUID order = UUID.randomUUID();
        new ReceivingOrderStore(jdbc).insertContainer(order, container, null);
        new ShippingOrderStore(jdbc).insertContainer(order, null, container);

        for (String table : new String[]{"receiving_order_container_zpu", "shipping_order_container_zpu"}) {
            for (String number : new String[]{"0001", "0023"}) {
                verify(jdbc).update(startsWith("insert into " + table), any(UUID.class), any(UUID.class), eq(number));
            }
        }
        verify(jdbc, never()).update(contains("seal_type"), any(Object[].class));
    }

    @Test
    void vehicleListPreservesLeadingZeroesAndDoesNotUseTypes() {
        var container = json.readValue("""
                {"containerId":"%s","empty":true,"zpu":[{"zpu":" 0008 "},{"zpu":"009"}]}
                """.formatted(UUID.randomUUID()), OrderContainerRequest.class);
        UUID order = UUID.randomUUID();
        new ReceivingOrderStore(jdbc).insertContainer(order, container, null);
        UUID shipping = new ShippingOrderStore(jdbc).insertContainer(order, null, container);
        for (String number : new String[]{"0008", "009"}) {
            verify(jdbc).update(startsWith("insert into receiving_order_container_zpu"), any(UUID.class),
                    any(UUID.class), eq(number));
            verify(jdbc).update(startsWith("insert into shipping_order_container_zpu"), any(UUID.class),
                    eq(shipping), eq(number));
        }
        verify(jdbc, never()).update(contains("seal_type"), any(Object[].class));
    }

    @Test
    void legacyRailwayShippingStillResolvesTheTypeForEachSeal() {
        UUID type = UUID.randomUUID();
        var container = json.readValue("""
                {"containerId":"%s","empty":true,"sealNumbers":"0001, 0023","sealType":{"id":"%s"}}
                """.formatted(UUID.randomUUID(), type), OrderContainerRequest.class);
        when(jdbc.update(startsWith("insert into shipping_order_container_zpu"), any(UUID.class),
                any(UUID.class), anyString(), eq(type))).thenReturn(1);
        UUID row = new ShippingOrderStore(jdbc).insertContainer(UUID.randomUUID(), UUID.randomUUID(), container);
        for (String number : new String[]{"0001", "0023"}) {
            verify(jdbc).update(startsWith("insert into shipping_order_container_zpu"), any(UUID.class),
                    eq(row), eq(number), eq(type));
        }
    }
}
