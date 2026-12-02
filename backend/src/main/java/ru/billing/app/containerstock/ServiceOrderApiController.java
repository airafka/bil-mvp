package ru.billing.app.containerstock;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.web.bind.annotation.*;
import ru.billing.app.reference.EntityReference;

/** The ALIS ownership form saves the header and its equipment independently. */
@RestController
@RequestMapping("/service-order")
public class ServiceOrderApiController {
    public record OwnerId(@NotNull UUID id) {}
    public record Create(@NotNull @Valid OwnerId oldClientOwner, @NotNull @Valid OwnerId newClientOwner,
            @NotNull OwnershipOrderService.EquipmentType typeEquipment, @NotNull LocalDate transferredAt,
            @Size(max = 1000) String comment) {}
    public record Update(@NotNull UUID id, @NotNull @Valid OwnerId newClientOwner,
            @NotNull LocalDate transferredAt, @Size(max = 1000) String comment) {}

    public record Header(UUID id, long number, EntityReference oldClientOwner, EntityReference newClientOwner,
            String typeEquipment, LocalDate transferredAt, String comment, String status, long quantity,
            OffsetDateTime createdAt, OffsetDateTime completionAt, boolean exportQueued,
            OffsetDateTime exportSentAt, String exportError, UUID outboundDataId, boolean exportExhausted) {
        static Header of(OwnershipOrderService.Header header) {
            return new Header(header.id(), header.number(), header.oldClientOwner(), header.newClientOwner(),
                    header.typeEquipment(), header.transferredAt(), header.comment(), header.status(), header.quantity(),
                    header.createdAt(), header.completionAt(), header.exportQueued(), header.exportSentAt(),
                    header.exportError(), header.outboundDataId(), header.exportExhausted());
        }
    }

    private final OwnershipOrderService orders;
    private final ServiceOrderRegistry registry;

    public ServiceOrderApiController(OwnershipOrderService orders, ServiceOrderRegistry registry) {
        this.orders = orders;
        this.registry = registry;
    }

    @PostMapping("/page")
    public ServiceOrderPage<Header> page(@RequestBody ServiceOrderPage.Request<ServiceOrderRegistry.Filter> request) {
        return registry.page(request);
    }

    @PostMapping("/meta/{fieldName}")
    public List<ServiceOrderRegistry.MetaValue> meta(@PathVariable String fieldName,
            @RequestBody(required = false) ServiceOrderPage.Request<ServiceOrderRegistry.Filter> request) {
        return registry.meta(fieldName, request);
    }

    @GetMapping("/{id}")
    public Header get(@PathVariable UUID id) {
        return Header.of(orders.header(id));
    }

    @PostMapping("/")
    public Header create(@Valid @RequestBody Create request) {
        var header = new OwnershipOrderService.Create(request.newClientOwner().id(), OwnershipOrderService.ServiceType.CHANGE_OWNER,
                request.comment(), List.of(), request.transferredAt(), request.oldClientOwner().id(), request.typeEquipment());
        return Header.of(orders.create(header).order());
    }

    @PutMapping("/{id}")
    public Header update(@PathVariable UUID id, @Valid @RequestBody Update request) {
        var header = new OwnershipOrderService.Update(request.id(), OwnershipOrderService.ServiceType.CHANGE_OWNER,
                request.comment(), request.transferredAt(), request.newClientOwner().id(), null, OwnershipOrderService.EquipmentType.CONTAINER);
        return Header.of(orders.updateHeader(id, header));
    }

    @DeleteMapping("/{id}")
    public Header delete(@PathVariable UUID id) {
        return Header.of(orders.delete(id));
    }

    @PostMapping("/{id}/accept")
    public Header accept(@PathVariable UUID id) {
        return Header.of(orders.accept(id).order());
    }
}
