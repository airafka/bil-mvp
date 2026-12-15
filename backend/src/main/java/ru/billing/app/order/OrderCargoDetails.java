package ru.billing.app.order;

import ru.billing.app.reference.EntityReference;

import com.fasterxml.jackson.annotation.JsonProperty;

import java.math.BigDecimal;
import java.util.UUID;

public record OrderCargoDetails(
        UUID id,
        UUID etsngCodeId,
        String etsngCodeName,
        BigDecimal wightGross,
        BigDecimal wightNet,
        UUID hazardClassId,
        String hazardClassName
) {
    @JsonProperty("dangerClass")
    public EntityReference dangerClass() { return EntityReference.coded(hazardClassId, hazardClassName); }

    @JsonProperty("weight")
    public BigDecimal weight() { return wightGross; }

    @JsonProperty("etsngCode")
    public EntityReference etsngCode() { return EntityReference.coded(etsngCodeId, etsngCodeName); }
}
