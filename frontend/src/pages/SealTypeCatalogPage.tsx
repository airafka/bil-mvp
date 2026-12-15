import { useEffect, useState, type FormEvent } from 'react'
import { deleteSealType, getReferenceOptions, saveSealType } from '../api'
import { ActionIcon } from '../components/ActionIcon'
import { UiInput } from '../components/FormControls'
import { Notification } from '../components/Notification'
import { RowActions } from '../components/RowActions'
import { TableReveal } from '../components/TableReveal'
import type { ReferenceOption } from '../domain'

export default function SealTypeCatalogPage() {
  const [rows, setRows] = useState<ReferenceOption[] | null>(null)
  const [draft, setDraft] = useState<{ id?: string; name: string } | null>(null)
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    getReferenceOptions('seal-types').then(types => { if (active) setRows(types) })
      .catch(e => { if (active) setError(e.message) })
    return () => { active = false }
  }, [attempt])

  const visible = rows?.filter(row => row.name.toLowerCase().includes(search.trim().toLowerCase()))
  function edit(row: ReferenceOption | null) {
    setError('')
    setDraft(row ?? { name: '' })
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!draft || !draft.name.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const saved = await saveSealType(draft.id, draft.name.trim())
      setRows(current => [...(current ?? []).filter(row => row.id !== saved.id), saved]
        .sort((a, b) => a.name.localeCompare(b.name, 'ru')))
      setDraft(null)
      setSearch('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить тип ЗПУ')
    } finally { setBusy(false) }
  }
  async function remove(row: ReferenceOption) {
    if (busy || !window.confirm(`Удалить тип ЗПУ «${row.name}»?`)) return
    setBusy(true)
    setError('')
    try {
      await deleteSealType(row.id)
      setRows(current => current?.filter(item => item.id !== row.id) ?? null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось удалить тип ЗПУ')
    } finally { setBusy(false) }
  }

  return <section className="registry-page">
    <div className="page-header"><h1>Типы ЗПУ</h1>
      {!draft && <button type="button" className="primary-button create-action-button" disabled={!rows || busy}
        onClick={() => edit(null)}><ActionIcon name="plus" /> Создать</button>}
    </div>
    {draft ? <form className="registry-filters" onSubmit={save}>
      <label className="field horizontal-field"><span>Наименование</span>
        <UiInput autoFocus required maxLength={255} value={draft.name} disabled={busy}
          onChange={event => setDraft({ ...draft, name: event.target.value })} />
      </label>
      <div className="filter-actions">
        <button type="submit" className="primary-button" disabled={busy || !draft.name.trim() || draft.name.trim().length > 255}>Сохранить</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => { setDraft(null); setError('') }}>Отмена</button>
      </div>
    </form> : <div className="registry-filters">
      <label className="field horizontal-field"><span>Наименование</span>
        <UiInput type="search" value={search} onChange={event => setSearch(event.target.value)} />
      </label>
    </div>}
    {draft?.id && <p>Новое наименование отобразится во всех заявках и накладных с этим типом ЗПУ.</p>}
    {error && <Notification kind="error">{error}
      {!rows && <button type="button" className="secondary-button" onClick={() => { setError(''); setAttempt(n => n + 1) }}>Повторить</button>}
    </Notification>}
    <TableReveal loading={!rows && !error}><div className="table-wrap"><table>
      <thead><tr><th className="registry-index" scope="col">№</th><th scope="col">Наименование</th>
        <th className="registry-actions" scope="col" aria-label="Действия" /></tr></thead>
      <tbody>
        {!rows && !error && <tr><td className="table-message" colSpan={3}>Загружаем типы ЗПУ…</td></tr>}
        {visible?.length === 0 && <tr><td className="table-message" colSpan={3}>Типы ЗПУ не найдены</td></tr>}
        {visible?.map((row, index) => <tr key={row.id}>
          <td className="registry-index">{index + 1}</td><td>{row.name}
            {row.generatorDefault && <small> · Для генератора накладных</small>}
          </td>
          <td className="registry-actions"><RowActions label={`Действия с типом ЗПУ ${row.name}`} disabled={busy || !!draft}
            actions={[{ label: 'Редактировать', onClick: () => edit(row) }, { label: 'Удалить', onClick: () => remove(row) }]} /></td>
        </tr>)}
      </tbody>
    </table></div></TableReveal>
  </section>
}
