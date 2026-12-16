package ru.billing.app.order;

import ru.billing.app.waybill.WaybillZpu;
import ru.billing.app.reference.EntityReference;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonInclude;

import java.util.UUID;

public record OrderContainerDetails(
        UUID containerId,
        String containerName,
        boolean empty,
        OrderCargoDetails cargo,
        UUID ownerClientId, String ownerClientName,
        String sealNumbers,
        UUID sealTypeId, String sealTypeName,
        java.util.List<OrderCargoDetails> cargoItems, String containerStatus, UUID taskId, String containerType,
        @JsonInclude(JsonInclude.Include.NON_NULL) java.util.List<WaybillZpu> zpu,
        @JsonInclude(JsonInclude.Include.NON_NULL) UUID containerVisitStateId,
        @JsonInclude(JsonInclude.Include.NON_NULL) UUID availableVisitStateId
) {
    public static java.util.List<OrderContainerDetails> merge(java.util.List<OrderContainerDetails> rows) {
        var grouped = new java.util.LinkedHashMap<UUID, java.util.List<OrderContainerDetails>>();
        rows.forEach(row -> grouped.computeIfAbsent(row.containerId(), ignored -> new java.util.ArrayList<>()).add(row));
        return grouped.values().stream().map(values -> {
            var first = values.getFirst();
            var items = values.stream().flatMap(v -> v.cargoItems().stream()).toList();
            return new OrderContainerDetails(first.containerId(), first.containerName(), first.empty(),
                    items.isEmpty() ? null : items.getFirst(), first.ownerClientId(), first.ownerClientName(), first.sealNumbers(),
                    first.sealTypeId(), first.sealTypeName(), items,
                    first.containerStatus(), first.taskId(), first.containerType(), first.zpu(),
                    first.containerVisitStateId(), first.availableVisitStateId());
        }).toList();
    }
    @JsonProperty("container")
    public EntityReference container() { return EntityReference.coded(containerId, containerName); }

    @JsonProperty("ownerContainer")
    public EntityReference ownerContainer() { return EntityReference.named(ownerClientId, ownerClientName); }

    @JsonProperty("containerOwner")
    public EntityReference containerOwner() { return EntityReference.named(ownerClientId, ownerClientName); }

    @JsonProperty("sealType")
    public EntityReference sealType() { return EntityReference.coded(sealTypeId, sealTypeName); }

    @JsonProperty("status")
    public String status() { return containerStatus; }
}
