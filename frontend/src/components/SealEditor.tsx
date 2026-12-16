import type { ReferenceOption, WaybillZpu } from '../domain'
import { UiInput, UiSelect } from './FormControls'
import './SealEditor.css'

export function SealEditor({ label, seals, sealTypes, disabled = false, onChange }: {
  label: string; seals?: WaybillZpu[]; sealTypes?: ReferenceOption[]; disabled?: boolean; onChange: (seals: WaybillZpu[]) => void
}) {
  const blank = { zpu: '', sealTypeId: null }
  const rows = seals?.length ? seals : [blank]
  const update = (index: number, change: Partial<WaybillZpu>) =>
    onChange(rows.map((seal, i) => i === index ? { ...seal, ...change } : seal))
  return <div className="waybill-seals">
    {rows.map((seal, index) => <div className={sealTypes ? 'waybill-seal-row' : 'waybill-seal-row vehicle-seal-row'} key={index}>
      <UiInput disabled={disabled} aria-label={`Номер ЗПУ ${index + 1} — ${label}`} maxLength={1000} value={seal.zpu}
        onChange={e => update(index, { zpu: e.target.value })} />
      {sealTypes && <UiSelect disabled={disabled} aria-label={`Тип ЗПУ ${index + 1} — ${label}`} value={seal.sealTypeId ?? ''}
        onChange={e => update(index, { sealTypeId: e.target.value || null, zpuType: undefined })}>
        <option value="">Без типа</option>
        {seal.sealTypeId && !sealTypes.some(item => item.id === seal.sealTypeId) &&
          <option value={seal.sealTypeId}>{seal.zpuType || 'Загрузка…'}</option>}
        {sealTypes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </UiSelect>}
      <button type="button" className="row-clear-button" aria-label={`Удалить ЗПУ ${index + 1} — ${label}`}
        disabled={disabled || (rows.length === 1 && !seal.zpu && !seal.sealTypeId)}
        onClick={() => onChange(rows.filter((_, i) => i !== index))}>×</button>
    </div>)}
    <button type="button" disabled={disabled} className="secondary-button" aria-label={`Добавить ЗПУ — ${label}`}
      onClick={() => onChange([...rows, blank])}>+ ЗПУ</button>
  </div>
}
