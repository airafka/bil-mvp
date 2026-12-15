package ru.billing.app.waybill;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class GroupedWaybillStore {

    private static final Map<String, String> SORT_COLUMNS = Map.of(
            "departureStation", "departure_station",
            "destinationStation", "destination_station",
            "payer", "payer",
            "railwayCarriageCount", "railway_carriage_count",
            "containerCount", "container_count",
            "waybillCount", "waybill_count"
    );

    private final JdbcTemplate jdbcTemplate;

    public GroupedWaybillStore(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    public AvailableWaybillPage findAvailablePage(String search, int requestedPage, int requestedSize, WaybillFilter selection) {
        int page = Math.max(0, requestedPage), size = Math.max(1, Math.min(100, requestedSize));
        String query = search == null ? "" : search.strip();
        SqlFilter selectionFilter = filter(selection, true);
        String condition = selectionFilter.sql() + " and position(lower(?) in lower(w.number)) > 0";
        List<Object> parameters = new ArrayList<>(selectionFilter.parameters());
        parameters.add(query);
        long total = jdbcTemplate.queryForObject("select count(*) from waybill_details w " + condition, Long.class, parameters.toArray());
        parameters.add(size);
        parameters.add((long) page * size);
        List<UUID> ids = jdbcTemplate.query("select w.id from waybill_details w " + condition + " order by w.number, w.id limit ? offset ?",
                (rs, row) -> rs.getObject("id", UUID.class), parameters.toArray());
        if (ids.isEmpty()) return new AvailableWaybillPage(List.of(), total, (int) Math.ceil((double) total / size), page, size);
        BatchFilter filter = new BatchFilter("w.receiving_order_id is null and w.id in (" + String.join(",", java.util.Collections.nCopies(ids.size(), "?")) + ")", new ArrayList<Object>(ids));
        var products = loadProducts(filter);
        var groups = loadWaybills(filter, products.byWaybill());
        Map<UUID, AvailableWaybillPage.Row> rows = new LinkedHashMap<>();
        groups.forEach((key, bills) -> bills.forEach(bill -> rows.put(bill.id(), new AvailableWaybillPage.Row(
                key.departureStation() + "|" + key.destinationStation() + "|" + key.payer(), key.departureStation(), key.destinationStation(), key.payer(), bill))));
        return new AvailableWaybillPage(ids.stream().map(rows::get).filter(java.util.Objects::nonNull).toList(), total, (int) Math.ceil((double) total / size), page, size);
    }

    public List<WaybillSelectionOption> findAvailableOptions() {
        return jdbcTemplate.query("""
                select distinct departure_station, destination_station, payer
                  from waybill_details where receiving_order_id is null
                 order by departure_station, destination_station, payer
                """, (rs, row) -> new WaybillSelectionOption(rs.getInt("departure_station"),
                rs.getInt("destination_station"), rs.getString("payer")));
    }

    public GroupedWaybillPage findPage(GroupedWaybillRequest request) {
        int page = request.pageInfo() == null || request.pageInfo().page() == null
                ? 0 : Math.max(0, request.pageInfo().page());
        int size = request.pageInfo() == null || request.pageInfo().size() == null
                ? 20 : Math.max(1, Math.min(100, request.pageInfo().size()));
        boolean availableOnly = Boolean.TRUE.equals(request.availableForReceivingOrderOnly());
        SqlFilter filter = filter(request.filter(), availableOnly);
        String availableCorrelated = availableOnly ? " and cw.receiving_order_id is null" : "";

        long total = jdbcTemplate.queryForObject(
                "select count(*) from (select 1 from waybill_details w " + filter.sql()
                        + " group by w.departure_station, w.destination_station, w.payer) grouped",
                Long.class,
                filter.parameters().toArray()
        );
        if (total == 0) return new GroupedWaybillPage(List.of(), 0, 0, page, size);

        String sortColumn = request.sortingColumn() == null
                ? "departure_station"
                : SORT_COLUMNS.getOrDefault(request.sortingColumn(), "departure_station");
        String sortDirection = "DESC".equalsIgnoreCase(request.sortingDirection()) ? "desc" : "asc";
        List<Object> pageParameters = new ArrayList<>(filter.parameters());
        pageParameters.add(size);
        pageParameters.add(page * size);

        List<GroupCandidate> candidates = jdbcTemplate.query(
                """
                select w.departure_station, w.destination_station, w.payer,
                       count(*) as waybill_count,
                       (select count(*)
                          from waybill_railway_carriage wrc
                          join waybill_details cw on cw.id = wrc.waybill_id
                         where cw.departure_station = w.departure_station
                           and cw.destination_station = w.destination_station
                           and cw.payer = w.payer
                """ + availableCorrelated + """
                       ) as railway_carriage_count,
                       (select count(*)
                          from waybill_container_details wc
                          join waybill_railway_carriage wrc on wrc.id = wc.waybill_railway_carriage_id
                          join waybill_details cw on cw.id = wrc.waybill_id
                         where cw.departure_station = w.departure_station
                           and cw.destination_station = w.destination_station
                           and cw.payer = w.payer
                """ + availableCorrelated + """
                       ) as container_count
                  from waybill_details w
                """ + filter.sql() + """
                 group by w.departure_station, w.destination_station, w.payer
                 order by 
                """ + sortColumn + " " + sortDirection
                        + ", departure_station asc, destination_station asc, payer asc limit ? offset ?",
                (resultSet, rowNumber) -> new GroupCandidate(
                        new GroupKey(
                                resultSet.getInt("departure_station"),
                                resultSet.getInt("destination_station"),
                                resultSet.getString("payer")
                        ),
                        resultSet.getLong("railway_carriage_count"),
                        resultSet.getLong("container_count"),
                        resultSet.getLong("waybill_count")
                ),
                pageParameters.toArray()
        );

        int totalPages = (int) Math.ceil((double) total / size);
        if (candidates.isEmpty()) {
            return new GroupedWaybillPage(List.of(), total, totalPages, page, size);
        }

        BatchFilter batchFilter = batchFilter(candidates, availableOnly);
        ProductIndex products = loadProducts(batchFilter);
        Map<GroupKey, List<WaybillLink>> waybills = loadWaybills(batchFilter, products.byWaybill());

        List<GroupedWaybillRow> content = candidates.stream().map(candidate -> {
            GroupKey key = candidate.key();
            return new GroupedWaybillRow(
                    key.departureStation() + "|" + key.destinationStation() + "|" + key.payer(),
                    key.departureStation(),
                    key.destinationStation(),
                    key.payer(),
                    products.byGroup().getOrDefault(key, List.of()),
                    candidate.railwayCarriageCount(),
                    candidate.containerCount(),
                    candidate.waybillCount(),
                    waybills.getOrDefault(key, List.of())
            );
        }).toList();

        return new GroupedWaybillPage(content, total, totalPages, page, size);
    }

    private Map<GroupKey, List<WaybillLink>> loadWaybills(
            BatchFilter batchFilter,
            Map<UUID, List<WaybillProductSummary>> productsByWaybill
    ) {
        Map<GroupKey, List<WaybillLink>> result = new LinkedHashMap<>();
        ContainerIndex containers = loadContainers(batchFilter);
        Map<UUID, List<WaybillCarriageSummary>> carriages = loadCarriages(batchFilter, containers.byCarriage());
        jdbcTemplate.query(
                "select w.id, w.number, w.departure_station, w.destination_station, w.payer, b.waybill_created_at, b.shipment_type, b.status "
                        + "from waybill_details w join waybill b on b.id=w.id where "
                        + batchFilter.sql() + " order by w.number, w.id",
                resultSet -> {
                    GroupKey key = new GroupKey(
                            resultSet.getInt("departure_station"),
                            resultSet.getInt("destination_station"),
                            resultSet.getString("payer")
                    );
                    result.computeIfAbsent(key, ignored -> new ArrayList<>()).add(new WaybillLink(
                            resultSet.getObject("id", UUID.class),
                            resultSet.getString("number"),
                            carriages.getOrDefault(resultSet.getObject("id", UUID.class), List.of()).size(),
                            containers.byWaybill().getOrDefault(resultSet.getObject("id", UUID.class), List.of()).size(),
                            productsByWaybill.getOrDefault(resultSet.getObject("id", UUID.class), List.of()),
                            containers.byWaybill().getOrDefault(resultSet.getObject("id", UUID.class), List.of()),
                            carriages.getOrDefault(resultSet.getObject("id", UUID.class), List.of()),
                            resultSet.getObject("waybill_created_at", java.time.OffsetDateTime.class), resultSet.getString("shipment_type"), resultSet.getString("status")
                    ));
                },
                batchFilter.parameters().toArray()
        );
        return result;
    }

    private ProductIndex loadProducts(BatchFilter batchFilter) {
        Map<GroupKey, List<WaybillProductSummary>> byGroup = new LinkedHashMap<>();
        Map<UUID, List<WaybillProductSummary>> byWaybill = new LinkedHashMap<>();
        jdbcTemplate.query(
                """
                select case when p.etsng_code_id = empty_container_etsng_id() then 0 else
                       (select coalesce(sum(wc.weight), 0) from waybill_railway_carriage rc join waybill_container_details wc on wc.waybill_railway_carriage_id = rc.id where rc.waybill_id = p.waybill_id and wc.net_weight > 0)
                       end as product_gross_weight, p.danger_class_id, p.danger_class_name, p.sign_danger, p.danger_product_id, p.danger_product_identifier, p.danger_product_name, p.code_danger_class, p.id, p.etsng_code_id, e.code as etsng_display, p.weight, w.id as waybill_id,
                       w.departure_station, w.destination_station, w.payer
                  from waybill_product_details p
                  join waybill_details w on w.id = p.waybill_id
                  join etsng_code e on e.id = p.etsng_code_id
                 where 
                """ + batchFilter.sql() + " order by p.id",
                resultSet -> {
                    GroupKey key = new GroupKey(
                            resultSet.getInt("departure_station"),
                            resultSet.getInt("destination_station"),
                            resultSet.getString("payer")
                    );
                    String[] display = splitEtsngDisplay(resultSet.getString("etsng_display"));
                    WaybillProductSummary product = new WaybillProductSummary(
                            resultSet.getObject("id", UUID.class),
                            resultSet.getObject("etsng_code_id", UUID.class),
                            display[0],
                            display[1],
                            resultSet.getBigDecimal("weight"), resultSet.getBigDecimal("product_gross_weight"), resultSet.getObject("danger_class_id", UUID.class), resultSet.getString("danger_class_name"), resultSet.getString("sign_danger"), resultSet.getObject("danger_product_id", UUID.class), resultSet.getObject("danger_product_identifier", Integer.class), resultSet.getString("danger_product_name"), resultSet.getString("code_danger_class")
                    );
                    byGroup.computeIfAbsent(key, ignored -> new ArrayList<>()).add(product);
                    byWaybill.computeIfAbsent(
                            resultSet.getObject("waybill_id", UUID.class),
                            ignored -> new ArrayList<>()
                    ).add(product);
                },
                batchFilter.parameters().toArray()
        );
        return new ProductIndex(byGroup, byWaybill);
    }

    private ContainerIndex loadContainers(BatchFilter filter) {
        Map<UUID, List<WaybillContainerSummary>> byWaybill = new LinkedHashMap<>();
        Map<UUID, List<WaybillContainerSummary>> byCarriage = new LinkedHashMap<>();
        jdbcTemplate.query("""
                select w.id as waybill_id, rc.id as carriage_id, wc.container_id, c.code as container_number, c.container_type as container_type, c.lifting_capacity,
                       wc.weight as gross_weight, c.weight as tare_weight, wc.net_weight as net_weight, p.etsng_code_id, e.code as etsng_name, wc.owner_container_id, wc.owner_container_name, wc.owner, task.status as task_status, stock.status as stock_status,
                       wc.seal_numbers, wc.seal_type_id, wc.seal_type_name, wc.zpu
                from waybill_container_details wc
                  join waybill_container task on task.id=wc.id
                  left join container_owner_current stock on stock.container_id=wc.container_id
                join container c on c.id = wc.container_id
                join waybill_railway_carriage rc on rc.id = wc.waybill_railway_carriage_id
                join waybill_details w on w.id = rc.waybill_id
                left join lateral (
                    select wp.etsng_code_id from waybill_product_details wp
                    where wp.waybill_id = w.id and (wp.etsng_code_id = empty_container_etsng_id()) = (wc.net_weight = 0)
                    order by wp.etsng_code_id, wp.id limit 1
                ) p on true
                left join etsng_code e on e.id = p.etsng_code_id
                where
                """ + filter.sql() + " order by w.number, c.code",
                (org.springframework.jdbc.core.RowCallbackHandler) rs -> {
                    WaybillContainerSummary container = new WaybillContainerSummary(rs.getObject("container_id", UUID.class), rs.getString("container_number"),
                                rs.getBigDecimal("gross_weight"), rs.getBigDecimal("tare_weight"), rs.getBigDecimal("net_weight"),
                                rs.getObject("etsng_code_id", UUID.class), rs.getString("etsng_name"),
                                rs.getObject("owner_container_id", UUID.class), rs.getString("owner_container_name"),
                                rs.getString("seal_numbers"), rs.getObject("seal_type_id", UUID.class), rs.getString("seal_type_name"), rs.getString("container_type"), rs.getBigDecimal("lifting_capacity"), rs.getString("owner"), rs.getString("task_status"), rs.getString("stock_status"),
                                WaybillZpu.read(rs));
                    byWaybill.computeIfAbsent(rs.getObject("waybill_id", UUID.class), key -> new ArrayList<>()).add(container);
                    byCarriage.computeIfAbsent(rs.getObject("carriage_id", UUID.class), key -> new ArrayList<>()).add(container);
                }, filter.parameters().toArray());
        return new ContainerIndex(byWaybill, byCarriage);
    }

    private Map<UUID, List<WaybillCarriageSummary>> loadCarriages(BatchFilter filter,
            Map<UUID, List<WaybillContainerSummary>> containers) {
        Map<UUID, List<WaybillCarriageSummary>> result = new LinkedHashMap<>();
        jdbcTemplate.query("""
                select w.id as waybill_id, rc.id, rc.railway_carriage_id, c.code as number, t.name as type_name, m.code as model_name,
                       c.lifting_capacity, c.date_depot_repair
                  from waybill_railway_carriage rc
                  join railway_carriage c on c.id = rc.railway_carriage_id
                  left join railway_carriage_model m on m.id = c.model_id
                  left join railway_carriage_type t on t.id = c.type_id
                  join waybill_details w on w.id = rc.waybill_id
                 where
                """ + filter.sql() + " order by w.number, c.code, rc.id",
                (org.springframework.jdbc.core.RowCallbackHandler) rs -> {
                    UUID id = rs.getObject("id", UUID.class);
                    result.computeIfAbsent(rs.getObject("waybill_id", UUID.class), key -> new ArrayList<>())
                            .add(new WaybillCarriageSummary(id, rs.getString("number"), containers.getOrDefault(id, List.of()),
                                    rs.getString("type_name"), rs.getString("model_name"), rs.getBigDecimal("lifting_capacity"),
                                    rs.getObject("date_depot_repair", java.time.LocalDate.class), rs.getObject("railway_carriage_id", UUID.class)));
                }, filter.parameters().toArray());
        return result;
    }

    private record ContainerIndex(Map<UUID, List<WaybillContainerSummary>> byWaybill,
                                  Map<UUID, List<WaybillContainerSummary>> byCarriage) {}

    private SqlFilter filter(WaybillFilter filter, boolean availableOnly) {
        StringBuilder sql = new StringBuilder("where 1 = 1");
        List<Object> parameters = new ArrayList<>();
        if (availableOnly) {
            sql.append(" and w.receiving_order_id is null");
        }
        if (filter != null && filter.departureStation() != null) {
            sql.append(" and w.departure_station = ?");
            parameters.add(filter.departureStation());
        }
        if (filter != null && filter.destinationStation() != null) {
            sql.append(" and w.destination_station = ?");
            parameters.add(filter.destinationStation());
        }
        if (filter != null && filter.payer() != null && !filter.payer().trim().isEmpty()) {
            sql.append(" and w.payer = ?");
            parameters.add(filter.payer().trim());
        }
        return new SqlFilter(sql.toString(), parameters);
    }

    private BatchFilter batchFilter(List<GroupCandidate> candidates, boolean availableOnly) {
        List<String> clauses = new ArrayList<>();
        List<Object> parameters = new ArrayList<>();
        candidates.forEach(candidate -> {
            clauses.add("(w.departure_station = ? and w.destination_station = ? and w.payer = ?)");
            parameters.add(candidate.key().departureStation());
            parameters.add(candidate.key().destinationStation());
            parameters.add(candidate.key().payer());
        });
        String grouped = "(" + String.join(" or ", clauses) + ")";
        return new BatchFilter(
                availableOnly ? grouped + " and w.receiving_order_id is null" : grouped,
                parameters
        );
    }

    private String[] splitEtsngDisplay(String display) {
        String[] parts = display.split("\\s+—\\s+", 2);
        return parts.length == 2 ? parts : new String[] { display, display };
    }

    private record SqlFilter(String sql, List<Object> parameters) {
    }

    private record BatchFilter(String sql, List<Object> parameters) {
    }

    private record ProductIndex(
            Map<GroupKey, List<WaybillProductSummary>> byGroup,
            Map<UUID, List<WaybillProductSummary>> byWaybill
    ) {
    }

    private record GroupKey(int departureStation, int destinationStation, String payer) {
    }

    private record GroupCandidate(
            GroupKey key,
            long railwayCarriageCount,
            long containerCount,
            long waybillCount
    ) {
    }
}
