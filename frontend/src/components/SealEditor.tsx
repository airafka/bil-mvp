import type { WaybillZpu } from '../domain'
import { UiInput } from './FormControls'
import './SealEditor.css'

export function SealEditor({ label, seals, typeList, disabled = false, onChange }: {
  label: string; seals?: WaybillZpu[]; typeList: string; disabled?: boolean; onChange: (seals: WaybillZpu[]) => void
}) {
  const blank = { zpu: '', zpuType: null }
  const rows = seals?.length ? seals : [blank]
  const update = (index: number, change: Partial<WaybillZpu>) =>
    onChange(rows.map((seal, i) => i === index ? { ...seal, ...change } : seal))
  return <div className="waybill-seals">
    {rows.map((seal, index) => <div className="waybill-seal-row" key={index}>
      <UiInput disabled={disabled} aria-label={`Номер ЗПУ ${index + 1} — ${label}`} maxLength={1000} value={seal.zpu}
        onChange={e => update(index, { zpu: e.target.value })} />
      <UiInput disabled={disabled} aria-label={`Тип ЗПУ ${index + 1} — ${label}`} list={typeList} value={seal.zpuType ?? ''}
        onChange={e => update(index, { zpuType: e.target.value })} />
      <button type="button" className="row-clear-button" aria-label={`Удалить ЗПУ ${index + 1} — ${label}`}
        disabled={disabled || (rows.length === 1 && !seal.zpu && !seal.zpuType)}
        onClick={() => onChange(rows.filter((_, i) => i !== index))}>×</button>
    </div>)}
    <button type="button" disabled={disabled} className="secondary-button" aria-label={`Добавить ЗПУ — ${label}`}
      onClick={() => onChange([...rows, blank])}>+ ЗПУ</button>
  </div>
}
