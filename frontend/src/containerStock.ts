export const containerStatusLabels: Record<string, string> = {
  EXPECTED: 'Ожидает поставки', ON_TERMINAL: 'В остатках', RESERVED_OUT: 'Ожидает вывоза', DEPARTED: 'Нет в остатках',
}
export const containerStatusLabel = (value: string | null) => value ? containerStatusLabels[value] ?? value : '—'
export type StockOwner = { id: string; containerId: string; containerName: string; containerType: string; clientId?: string | null; clientName?: string | null; status: string; receivingOrderId: string | null; shippingOrderId: string | null }
export type OwnerHistory = { id: string; containerId: string; oldClientName: string | null; newClientName: string | null; oldStatus: string | null; newStatus: string | null; orderId: string; orderType: string; orderNumber: number | null; createdAt: string; cancellation: boolean; operationType?: string; occurredAt?: string; containerPeriodId?: string; previousContainerPeriodId?: string }
type OwnerReference = { id: string; code: string | null; name: string }
export type OwnershipHeader = {
  id: string; number: number; oldClientOwner: OwnerReference | null; newClientOwner: OwnerReference
  transferredAt: string | null; quantity: number; comment: string | null; status: 'DRAFT' | 'DONE'; completionAt: string | null
  exportQueued: boolean; exportSentAt?: string; exportError?: string; outboundDataId?: string; exportExhausted: boolean
}
export type OwnershipVisitPeriod = {
  date: string | null; orderId: string; orderType: 'RECEIVING_ORDER' | 'SERVICE_ORDER'; orderNumber: number
  ownerName: string
}
export type OwnershipContainer = {
  id: string | null; containerOwnerId: string | null; container: { id: string; code: string }
  visitPeriods: OwnershipVisitPeriod[]
}
export type OwnershipSelection = { id: string } | { containerOwnerId: string }
export type OwnershipPageMetadata = { number: number; size: number; totalPages: number; totalElements: number }
export type OwnershipPage<T> = { content: T[] } & OwnershipPageMetadata
export type OwnershipEquipmentPage = { content: OwnershipContainer[]; page: OwnershipPageMetadata }
export function historyOrderPath(row: Pick<OwnerHistory, 'orderId' | 'orderType'>) {
  return (row.orderType === 'RECEIVING_ORDER' ? '/receiving-orders/' : row.orderType === 'SHIPPING_ORDER' ? '/shipping-orders/' : '/service-orders/') + row.orderId
}

export type ContainerStockLookup = { containerId: string; ownerClientId?: string | null; ownerClientName?: string | null; status?: string | null }
