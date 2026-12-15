package ru.billing.app.order;

import ru.billing.app.reference.EntityReference;

import tools.jackson.databind.annotation.JsonDeserialize;

import com.fasterxml.jackson.annotation.JsonAlias;

import java.math.BigDecimal;
import java.util.UUID;

import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotNull;

public record CargoRequest(
        @NotNull(message = "Груз обязателен")
        @JsonAlias("etsngCode") @JsonDeserialize(converter = EntityReference.Id.class) UUID etsngCodeId,

        @NotNull(message = "Масса брутто обязательна")
        @DecimalMin(value = "0.001", message = "Масса должна быть больше нуля")
        @Digits(integer = 12, fraction = 3, message = "Масса должна содержать не более трёх знаков после запятой")
        @JsonAlias("weight") BigDecimal wightGross,

        @Digits(integer = 12, fraction = 3, message = "Масса нетто должна содержать не более трёх знаков после запятой")
        BigDecimal wightNet,

        @JsonAlias({"dangerClass", "dangerClassId"}) @JsonDeserialize(converter = EntityReference.Id.class) UUID hazardClassId
) {
    public CargoRequest(UUID etsngCodeId, BigDecimal weight) {
        this(etsngCodeId, weight, null, null);
    }
}

