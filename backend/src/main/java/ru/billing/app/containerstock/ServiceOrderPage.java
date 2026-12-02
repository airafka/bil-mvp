package ru.billing.app.containerstock;

import java.util.List;

public record ServiceOrderPage<T>(List<T> content, int number, int size, long totalElements,
        int totalPages, int numberOfElements, boolean first, boolean last, boolean empty,
        Pageable pageable, Sort sort) {

    public record PageInfo(Integer page, Integer size) {}

    public record Request<F>(PageInfo pageInfo, F filter) {
        public int page() {
            return pageInfo == null || pageInfo.page() == null ? 0 : Math.max(0, pageInfo.page());
        }

        public int size() {
            return pageInfo == null || pageInfo.size() == null ? 25 : Math.max(1, pageInfo.size());
        }
    }

    public record Sort(boolean sorted, boolean unsorted, boolean empty) {}
    public record Pageable(int pageNumber, int pageSize, long offset, boolean paged, boolean unpaged, Sort sort) {}

    static <T> ServiceOrderPage<T> of(List<T> content, int page, int size, long total) {
        int pages = (int) Math.ceil((double) total / size);
        var sort = new Sort(true, false, false);
        var pageable = new Pageable(page, size, (long) page * size, true, false, sort);
        return new ServiceOrderPage<>(content, page, size, total, pages, content.size(), page == 0,
                (long) page + 1 >= pages, content.isEmpty(), pageable, sort);
    }
}
