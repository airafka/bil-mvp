import type { OwnershipContainer, OwnershipEquipmentPage, OwnershipHeader, OwnershipPage, OwnershipSelection } from './containerStock'
import { request } from './http'

function pageRequest<T>(url: string, page: number, size: number, sortingColumn: string, sortingDirection: 'ASC' | 'DESC') {
  return request<T>(url, {
    method: 'POST',
    body: JSON.stringify({ pageInfo: { page, size }, filter: { sortingColumn, sortingDirection } }),
  })
}

export function getOwnershipOrders(page: number) {
  return pageRequest<OwnershipPage<OwnershipHeader>>('/service-order/page', page, 20, 'number', 'DESC')
}

export function getOwnershipOrder(id: string) {
  return request<OwnershipHeader>('/service-order/' + id)
}

export function createOwnershipOrder(oldClientId: string, newClientId: string, transferredAt: string, comment: string) {
  return request<OwnershipHeader>('/service-order/', {
    method: 'POST',
    body: JSON.stringify({ oldClientOwner: { id: oldClientId }, newClientOwner: { id: newClientId }, typeEquipment: 'CONTAINER', transferredAt, comment }),
  })
}

export function updateOwnershipOrder(id: string, newClientId: string, transferredAt: string, comment: string) {
  return request<OwnershipHeader>('/service-order/' + id, {
    method: 'PUT',
    body: JSON.stringify({ id, newClientOwner: { id: newClientId }, transferredAt, comment }),
  })
}

export function acceptOwnershipOrder(id: string) {
  return request<OwnershipHeader>('/service-order/' + id + '/accept', { method: 'POST' })
}

export function deleteOwnershipOrder(id: string) {
  return request<OwnershipHeader>('/service-order/' + id, { method: 'DELETE' })
}

export function getOwnershipContainers(id: string, editing: boolean, page: number, size = 20) {
  const path = '/service-order/' + id + '/container/' + (editing ? 'edit/page' : 'page')
  return pageRequest<OwnershipEquipmentPage>(path, page, size, 'container.code', 'ASC')
}

export type SelectionChanges = {
  cleared: boolean
  added: Map<string, OwnershipSelection>
  removed: Set<string>
}

export function emptySelectionChanges(): SelectionChanges {
  return { cleared: false, added: new Map(), removed: new Set() }
}

export function isSelected(row: OwnershipContainer, changes: SelectionChanges) {
  return changes.added.has(row.container.id) || (!changes.cleared && !!row.id && !changes.removed.has(row.id))
}

export function toggleSelection(changes: SelectionChanges, row: OwnershipContainer, checked: boolean) {
  const added = new Map(changes.added), removed = new Set(changes.removed)
  added.delete(row.container.id)
  if (row.id && !changes.cleared) {
    if (checked) removed.delete(row.id)
    else removed.add(row.id)
  } else if (checked && row.id) {
    added.set(row.container.id, { id: row.id })
  } else if (checked && row.containerOwnerId) {
    added.set(row.container.id, { containerOwnerId: row.containerOwnerId })
  }
  return { cleared: changes.cleared, added, removed }
}

export async function saveOwnershipSelection(id: string, changes: SelectionChanges) {
  const selection = new Map(changes.added)
  // PUT replaces the whole composition, including saved rows no longer eligible for the picker.
  if (!changes.cleared) {
    let page = 0, totalPages: number
    do {
      const saved = await getOwnershipContainers(id, false, page, 100)
      for (const row of saved.content) {
        if (row.id && !changes.removed.has(row.id)) selection.set(row.container.id, { id: row.id })
      }
      totalPages = saved.page.totalPages
      page++
    } while (page < totalPages)
  }
  return request<OwnershipContainer[]>('/service-order/' + id + '/container', {
    method: 'PUT', body: JSON.stringify([...selection.values()]),
  })
}
