import type { WaybillZpu } from './domain'

export function validateZpu(seals: WaybillZpu[] | undefined, label: string, errors: string[]) {
  seals?.forEach((seal, index) => {
    if (seal.sealTypeId && !seal.zpu.trim()) errors.push(`${label}: укажите номер ЗПУ в строке ${index + 1}`)
  })
}

export function vehicleZpuPayload(seals: WaybillZpu[]) {
  return seals.filter(seal => seal.zpu.trim()).map(seal => ({ zpu: seal.zpu.trim() }))
}

export function zpuPayload(seals: WaybillZpu[]) {
  return seals.filter(seal => seal.zpu.trim() || seal.sealTypeId)
    .map(seal => ({ zpu: seal.zpu.trim(), sealTypeId: seal.sealTypeId || null }))
}
