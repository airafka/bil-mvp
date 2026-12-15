import type { WaybillZpu } from './domain'

export function validateZpu(seals: WaybillZpu[] | undefined, label: string, errors: string[]) {
  seals?.forEach((seal, index) => {
    if (seal.zpuType?.trim() && !seal.zpu.trim()) errors.push(`${label}: укажите номер ЗПУ в строке ${index + 1}`)
  })
}

export function zpuPayload(seals: WaybillZpu[]) {
  return seals.filter(seal => seal.zpu.trim() || seal.zpuType?.trim())
    .map(seal => ({ zpu: seal.zpu.trim(), zpuType: seal.zpuType?.trim() || null }))
}
