import { businessDateLabel, useApplicationClock } from '../applicationClock'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { request } from '../http'
import type { PagedResponse, ReferenceOption } from '../domain'
import { StoragePeriodDialog } from '../components/StoragePeriodDialog'
import { allDates, monthBounds, validMonth, wholeMonths, type StorageDateRange } from '../storageDateRange'
import { StorageContainerFilter } from '../components/StorageContainerFilter'
import { TableReveal } from '../components/TableReveal'
import type { StorageVisit } from '../containerStorage'
import { StorageVisitsTable } from '../components/StorageVisitsTable'
import './ContainerStoragePage.css'

type StorageFilters = { query: string; month: string; storedFrom: string; storedTo: string }

function StorageFilterForm({ initial, containers, onApply, onReset }: {
  initial: StorageFilters; containers: ReferenceOption[]; onApply: (filters: StorageFilters) => void; onReset: () => void
}) {
  const [query, setQuery] = useState(initial.query)
  const [dates, setDates] = useState<StorageDateRange>(() => validMonth(initial.month)
    ? wholeMonths(initial.month) : { from: initial.storedFrom, to: initial.storedTo })
  const [choosingPeriod, setChoosingPeriod] = useState(false)
  const periodLabel = [dates.from, dates.to].map(businessDateLabel).join(' — ')
  function apply() {
    const bounds = monthBounds(dates)
    const month = bounds.length === 1 ? bounds[0] : ''
    onApply({ query: query.trim(), month, storedFrom: month ? '' : dates.from, storedTo: month ? '' : dates.to })
  }
  return <><form className="storage-filters" aria-label="Фильтры хранения" onSubmit={event => { event.preventDefault(); apply() }}>
    <StorageContainerFilter value={query} containers={containers} onChange={setQuery} />
    <label className="field storage-period-field">Период<button type="button" className="ui-control ui-select storage-period-trigger"
      aria-haspopup="dialog" aria-expanded={choosingPeriod} onClick={() => setChoosingPeriod(true)}>
      {dates.from || dates.to ? periodLabel : 'За всё время'}
    </button></label>
    <div className="storage-actions"><button type="submit" className="primary-button">Сформировать</button>
      <button type="button" className="secondary-button" onClick={() => {
        setQuery(''); setDates(allDates); onReset()
      }}>Сбросить</button></div>
  </form>
    {choosingPeriod && <StoragePeriodDialog initial={dates} onClose={range => {
      if (range) setDates(range)
      setChoosingPeriod(false)
    }} />}
  </>
}

export default function ContainerStoragePage() {
  const { clock } = useApplicationClock()
  const [params, setParams] = useSearchParams()
  const [attempt, setAttempt] = useState(0)
  const [optionsAttempt, setOptionsAttempt] = useState(0)
  const [containers, setContainers] = useState<ReferenceOption[]>([])
  const [optionsError, setOptionsError] = useState(false)
  const periodId = params.get('periodId') || ''
  const initial = { query: params.get('query') || '', month: params.get('month') || '',
    storedFrom: params.get('storedFrom') || '', storedTo: params.get('storedTo') || '' }
  const applied = new URLSearchParams()
  for (const [name, value] of Object.entries(initial)) if (value) applied.set(name, value)
  const generated = params.has('report') || !!periodId || applied.size > 0
  const page = Math.max(0, Number(params.get('page')) || 0)
  const pageSize = 20
  if (periodId) applied.set('periodId', periodId)
  const url = '/api/container-periods/visits?' + applied + '&page=' + page + '&size=' + pageSize
  const requestKey = url + ':' + attempt + ':' + clock.date + ':' + clock.version
  const [result, setResult] = useState<{ key: string; data: PagedResponse<StorageVisit> } | null>(null)
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null)
  const error = failure?.key === requestKey ? failure.message : ''
  const loading = generated && result?.key !== requestKey && !error
  const data = generated && result?.key === requestKey ? result.data : null

  useEffect(() => {
    let active = true
    request<ReferenceOption[]>('/api/container-periods/containers')
      .then(rows => { if (active) { setContainers(rows); setOptionsError(false) } })
      .catch(() => { if (active) setOptionsError(true) })
    return () => { active = false }
  }, [clock.date, clock.version, optionsAttempt])

  useEffect(() => {
    if (!generated) return
    const controller = new AbortController()
    request<PagedResponse<StorageVisit>>(url, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) { setResult({ key: requestKey, data }); setFailure(null) } })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setFailure({ key: requestKey, message: cause instanceof Error ? cause.message : 'Не удалось загрузить хранение' }) })
    return () => controller.abort()
  }, [generated, url, requestKey])

  useEffect(() => {
    if (!data || page < Math.max(1, data.totalPages)) return
    setParams(current => {
      const next = new URLSearchParams(current)
      if (data.totalPages > 1) next.set('page', String(data.totalPages - 1)); else next.delete('page')
      return next
    }, { replace: true })
  }, [data, page, setParams])

  function apply(filters: StorageFilters) {
    const next = new URLSearchParams({ report: '1' })
    for (const [name, value] of Object.entries(filters)) if (value) next.set(name, value)
    setParams(next)
    setAttempt(a => a + 1)
  }
  function goToPage(value: number) {
    const next = new URLSearchParams(params)
    if (value) next.set('page', String(value)); else next.delete('page')
    setParams(next)
  }

  return <section className="registry-page storage-page">
    <div className="page-header"><h1>Хранение КТК</h1></div>
    <StorageFilterForm key={String(generated) + applied.toString()} initial={initial} containers={containers} onApply={apply} onReset={() => setParams({})} />
    {optionsError && <div role="alert" className="storage-review">Не удалось загрузить номера КТК. <button onClick={() => setOptionsAttempt(a => a + 1)}>Повторить</button></div>}
    {periodId && <p>Показан визит с выбранным периодом хранения.</p>}
    {generated && <>
      {error && <div role="alert" className="storage-review">{error} <button onClick={() => setAttempt(a => a + 1)}>Повторить</button></div>}
      <TableReveal loading={loading}><div className="table-wrap" data-page-size={pageSize}><StorageVisitsTable key={applied.toString()} rows={data?.items || []} selectedPeriodId={periodId || undefined}
        showPeriodDays={!!(initial.month || initial.storedFrom || initial.storedTo)} emptyText={error ? 'Данные не загружены' : 'Визиты хранения не найдены'} /></div></TableReveal>
      <div className="pagination"><span>Всего визитов: {data?.totalElements ?? '—'}</span>
        <button disabled={loading || page === 0} onClick={() => goToPage(page - 1)}>Назад</button><span>{page + 1} / {Math.max(1, data?.totalPages ?? 1)}</span>
        <button disabled={loading || !data || page + 1 >= data.totalPages} onClick={() => goToPage(page + 1)}>Далее</button></div>
    </>}
  </section>
}
