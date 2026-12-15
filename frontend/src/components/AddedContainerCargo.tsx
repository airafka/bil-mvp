import type { DraftContainerAddition } from '../orderContainerAdditions'
import type { ReferenceOption } from '../domain'
import type { SelectedContainerCargo } from '../orderForm'
import { VehicleCargoEditor } from './VehicleCargoEditor'

type Props = {
  rows: DraftContainerAddition[]
  options: ReferenceOption[]
  hazardOptions: ReferenceOption[]
  wagonNames: Map<string, string>
  disabled: boolean
  onChange: (id: string, items: SelectedContainerCargo[]) => void
}

export function AddedContainerCargo({ rows, options, hazardOptions, wagonNames, disabled, onChange }: Props) {
  const loaded = rows.map(row => row.container).filter(row => row.id && !row.empty)
  if (!loaded.length) return null
  return <div className="added-container-cargo">
    <h3>Груз добавляемых КТК</h3>
    <VehicleCargoEditor containers={loaded} cargoOptions={options} hazardOptions={hazardOptions}
      wagonNames={wagonNames} disabled={disabled} onChange={onChange} />
  </div>
}
