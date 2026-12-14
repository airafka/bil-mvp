package ru.billing.app.waybill;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class WaybillService {

    private final WaybillValidator validator;
    private final WaybillReferenceValidator referenceValidator;
    private final WaybillStore store;
    private final GroupedWaybillStore groupedStore;

    public WaybillService(
            WaybillValidator validator,
            WaybillReferenceValidator referenceValidator,
            WaybillStore store,
            GroupedWaybillStore groupedStore
    ) {
        this.validator = validator;
        this.referenceValidator = referenceValidator;
        this.store = store;
        this.groupedStore = groupedStore;
    }

    @Transactional
    public CreatedWaybillResponse create(CreateWaybillRequest request) {
        var emptyCode = store.emptyContainerEtsngId();
        CreateWaybillRequest normalized = validator.normalizeAndValidate(request, emptyCode);
        referenceValidator.validate(normalized);
        return store.create(normalized, emptyCode);
    }

    @Transactional(readOnly = true)
    public AvailableWaybillPage findAvailablePage(String search, int page, int size, WaybillFilter filter) {
        return groupedStore.findAvailablePage(search, page, size, filter);
    }

    @Transactional(readOnly = true)
    public java.util.List<WaybillSelectionOption> findAvailableOptions() {
        return groupedStore.findAvailableOptions();
    }

    @Transactional(readOnly = true)
    public GroupedWaybillPage findGroupedPage(GroupedWaybillRequest request) {
        return groupedStore.findPage(request == null
                ? new GroupedWaybillRequest(null, null, null, null, false)
                : request);
    }
}
