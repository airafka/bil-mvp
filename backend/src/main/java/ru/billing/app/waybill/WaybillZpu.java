package ru.billing.app.waybill;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import tools.jackson.databind.json.JsonMapper;

public record WaybillZpu(
        @NotBlank(message = "Укажите номер ЗПУ")
        @Size(max = 1000, message = "Номер ЗПУ не должен превышать 1000 символов") String zpu,
        String zpuType
) {
    private static final JsonMapper JSON = JsonMapper.builder().build();

    public WaybillZpu {
        zpu = zpu == null ? null : zpu.strip();
        zpuType = zpuType == null || zpuType.isBlank() ? null : zpuType.strip();
    }

    public static List<WaybillZpu> fromLegacy(String numbers, String type) {
        if (numbers == null) return List.of();
        return java.util.Arrays.stream(numbers.split("[,;\\r\\n]+"))
                .filter(number -> !number.isBlank()).map(number -> new WaybillZpu(number, type)).toList();
    }

    public static List<WaybillZpu> read(ResultSet row) throws SQLException {
        return List.of(JSON.readValue(row.getString("zpu"), WaybillZpu[].class));
    }
}
