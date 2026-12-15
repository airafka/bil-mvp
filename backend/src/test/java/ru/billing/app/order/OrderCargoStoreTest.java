package ru.billing.app.order;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import ru.billing.app.error.ApiException;
import ru.billing.app.order.UpdateOrderContainersRequest.CargoClassChange;

class OrderCargoStoreTest {
    @Test
    void sameCodeCanHaveDifferentClassesWithinOneContainer() {
        for (var store : OrderCargoStore.values()) {
            var jdbc = mock(JdbcTemplate.class);
            UUID row = UUID.randomUUID(), code = UUID.randomUUID();
            for (var hazard : List.of(UUID.randomUUID(), UUID.randomUUID())) {
                when(jdbc.queryForObject(anyString(), eq(Boolean.class), eq(hazard))).thenReturn(true);
                var net = new BigDecimal("0.875");
                store.insert(jdbc, row, new CargoRequest(code, BigDecimal.ONE, net, hazard));
                verify(jdbc).update(contains("wight_gross, wight_net, danger_class_id"), any(UUID.class), eq(row),
                        eq(code), eq(BigDecimal.ONE), eq(net), eq(hazard));
            }
        }
    }

    @Test
    void aClassCanOnlyBeClearedOnAnExistingItemOfThisOrderAndContainer() {
        var jdbc = mock(JdbcTemplate.class);
        UUID order = UUID.randomUUID(), container = UUID.randomUUID(), item = UUID.randomUUID();
        var changes = List.of(new CargoClassChange(item, null));
        assertThatThrownBy(() -> OrderCargoStore.SHIPPING.updateClasses(jdbc, order, container, changes))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException)e).getCode()).isEqualTo("ORDER_CARGO_ITEM_NOT_FOUND");
        verify(jdbc).update(contains("c.shipping_order_id = ?"), isNull(), eq(item), eq(order), eq(container));
    }
}
