package ru.billing.app.order;

import ru.billing.app.reference.EntityReference;
import ru.billing.app.waybill.WaybillZpu;

import tools.jackson.databind.annotation.JsonDeserialize;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonProperty;
import tools.jackson.databind.JsonNode;

import java.util.UUID;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;

public record OrderContainerRequest(
        @NotNull(message = "КТК обязателен")
        @JsonAlias("container") @JsonDeserialize(converter = EntityReference.Id.class) UUID containerId,

        @NotNull(message = "Признак порожнего КТК обязателен")
        Boolean empty,

        @Valid
        CargoRequest cargo,
        @JsonAlias({"ownerContainer", "containerOwner"}) @JsonDeserialize(converter = EntityReference.Id.class) UUID ownerClientId,
        @jakarta.validation.constraints.Size(max = 1000, message = "Номера ЗПУ: не более 1000 символов")
        String sealNumbers,
        @JsonProperty(value = "sealTypeId", access = JsonProperty.Access.WRITE_ONLY) @JsonAlias("sealType") JsonNode legacyRailwaySealType,
        java.util.List<@Valid CargoRequest> cargoItems,
        java.util.List<@NotNull @Valid WaybillZpu> zpu,
        UUID containerVisitStateId
) {
    public OrderContainerRequest {
        sealNumbers = sealNumbers == null || sealNumbers.isBlank() ? null : sealNumbers.trim();
        cargoItems = cargoItems == null ? (cargo == null ? java.util.List.of() : java.util.List.of(cargo)) : java.util.List.copyOf(cargoItems);
        if (cargo == null && !cargoItems.isEmpty()) cargo = cargoItems.getFirst();
    }
    public OrderContainerRequest(UUID containerId, Boolean empty, CargoRequest cargo, UUID ownerClientId,
                                 String sealNumbers, JsonNode legacyRailwaySealType,
                                 java.util.List<CargoRequest> cargoItems, java.util.List<WaybillZpu> zpu) {
        this(containerId, empty, cargo, ownerClientId, sealNumbers, legacyRailwaySealType, cargoItems, zpu, null);
    }
    public OrderContainerRequest(UUID containerId, Boolean empty, CargoRequest cargo) {
        this(containerId, empty, cargo, null, null, null, null, null);
    }
}

