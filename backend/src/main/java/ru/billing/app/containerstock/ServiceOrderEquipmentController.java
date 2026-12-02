package ru.billing.app.containerstock;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;
import ru.billing.app.containerstock.OwnershipOrderService.Selection;
import ru.billing.app.containerstock.ServiceOrderEquipment.Filter;
import ru.billing.app.containerstock.ServiceOrderEquipment.MetaValue;
import ru.billing.app.containerstock.ServiceOrderEquipment.Page;
import ru.billing.app.containerstock.ServiceOrderEquipment.SavedRow;

@RestController
@RequestMapping("/service-order/{serviceOrderId}/container")
public class ServiceOrderEquipmentController {
    private final ServiceOrderEquipment equipment;
    private final OwnershipOrderService orders;

    public ServiceOrderEquipmentController(ServiceOrderEquipment equipment, OwnershipOrderService orders) {
        this.equipment = equipment;
        this.orders = orders;
    }

    @PostMapping("/page")
    public Page page(@PathVariable UUID serviceOrderId, @RequestBody ServiceOrderPage.Request<Filter> request) {
        return equipment.page(serviceOrderId, request, false);
    }

    @PostMapping("/edit/page")
    public Page editPage(@PathVariable UUID serviceOrderId, @RequestBody ServiceOrderPage.Request<Filter> request) {
        return equipment.page(serviceOrderId, request, true);
    }

    @PostMapping("/meta/{fieldName}")
    public List<MetaValue> meta(@PathVariable UUID serviceOrderId, @PathVariable String fieldName,
            @RequestBody ServiceOrderPage.Request<Filter> request) {
        return equipment.meta(serviceOrderId, fieldName, request, false);
    }

    @PostMapping("/edit/meta/{fieldName}")
    public List<MetaValue> editMeta(@PathVariable UUID serviceOrderId, @PathVariable String fieldName,
            @RequestBody ServiceOrderPage.Request<Filter> request) {
        return equipment.meta(serviceOrderId, fieldName, request, true);
    }

    @PutMapping
    public List<SavedRow> save(@PathVariable UUID serviceOrderId, @RequestBody @Valid List<@NotNull @Valid Selection> selected) {
        var saved = orders.select(serviceOrderId, selected);
        return saved.containers().stream()
                .sorted(Comparator.comparing(link -> link.id().toString()))
                .map(link -> SavedRow.from(link, saved.order()))
                .toList();
    }
}
