import type { ReferenceOption } from '../domain'
import { UiSelect } from './FormControls'

type Props = {
  label: string
  options: ReferenceOption[]
  value?: string | null
  name?: string | null
  disabled?: boolean
  onChange: (id: string) => void
}

export function CargoClassSelect({ label, options, value, name, disabled, onChange }: Props) {
  return <UiSelect aria-label={`Класс опасности груза: ${label}`} disabled={disabled}
    value={value ?? ''} onChange={event => onChange(event.target.value)}>
    <option value="">Не указан</option>
    {value && !options.some(option => option.id === value) && <option value={value}>{name || value}</option>}
    {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
  </UiSelect>
}
