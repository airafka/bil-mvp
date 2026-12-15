package ru.billing.app.waybill;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.UUID;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import tools.jackson.databind.json.JsonMapper;

public record WaybillZpu(
        @NotBlank(message = "Укажите номер ЗПУ")
        @Size(max = 1000, message = "Номер ЗПУ не должен превышать 1000 символов") String zpu,
        UUID sealTypeId,
        String zpuType
) {
    private static final JsonMapper JSON = JsonMapper.builder().build();

    public WaybillZpu {
        zpu = zpu == null ? null : zpu.strip();
        zpuType = zpuType == null || zpuType.isBlank() ? null : zpuType.strip();
    }

    public WaybillZpu(String zpu, UUID sealTypeId) {
        this(zpu, sealTypeId, null);
    }

    public static List<WaybillZpu> fromLegacy(String numbers, UUID typeId) {
        if (numbers == null) return List.of();
        return java.util.Arrays.stream(numbers.split("[,;\\r\\n]+"))
                .filter(number -> !number.isBlank()).map(number -> new WaybillZpu(number, typeId)).toList();
    }

    public static List<WaybillZpu> read(ResultSet row) throws SQLException {
        return List.of(JSON.readValue(row.getString("zpu"), WaybillZpu[].class));
    }
}
