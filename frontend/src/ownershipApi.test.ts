import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OwnershipContainer } from './containerStock'
import { emptySelectionChanges, isSelected, saveOwnershipSelection, toggleSelection } from './ownershipApi'

afterEach(() => vi.unstubAllGlobals())

function container(code: string, link: string | null, stock: string | null): OwnershipContainer {
  return { id: link, containerOwnerId: stock, container: { id: code, code }, visitPeriods: [] }
}

describe('сохранение состава заявки на смену собственника', () => {
  const removed = container('A', 'link-a', 'stock-a')
  const unavailable = container('B', 'link-b', null)
  const added = container('C', null, 'stock-c')

  it('сохраняет выбранные строки со всех страниц, включая КТК, исчезнувший из подбора', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ content: [removed], page: { number: 0, totalPages: 2 } }))
      .mockResolvedValueOnce(Response.json({ content: [unavailable], page: { number: 1, totalPages: 2 } }))
      .mockResolvedValueOnce(Response.json([]))
    vi.stubGlobal('fetch', fetcher)
    let changes = toggleSelection(emptySelectionChanges(), removed, false)
    changes = toggleSelection(changes, added, true)
    expect(isSelected(removed, changes)).toBe(false)
    expect(isSelected(unavailable, changes)).toBe(true)
    expect(isSelected(added, changes)).toBe(true)
    await saveOwnershipSelection('order', changes)
    const [first, second, write] = fetcher.mock.calls
    expect([first[0], second[0]]).toEqual(Array(2).fill('/service-order/order/container/page'))
    expect([first, second].map(call => JSON.parse(call[1].body).pageInfo.page)).toEqual([0, 1])
    expect(write[0]).toBe('/service-order/order/container')
    expect(write[1].method).toBe('PUT')
    expect(JSON.parse(write[1].body)).toEqual([{ containerOwnerId: 'stock-c' }, { id: 'link-b' }])
  })

  it('снимает один недоступный КТК по сохранённому id, сохраняя остальные строки', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ content: [unavailable, removed], page: { number: 0, totalPages: 1 } }))
      .mockResolvedValueOnce(Response.json([removed]))
    vi.stubGlobal('fetch', fetcher)
    const changes = toggleSelection(emptySelectionChanges(), unavailable, false)
    expect(isSelected(unavailable, changes)).toBe(false)
    await saveOwnershipSelection('order', changes)
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual([{ id: 'link-a' }])
  })

  it('после снятия всего выбора возвращает сохранённый КТК по идентификатору строки', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json([]))
    vi.stubGlobal('fetch', fetcher)
    const cleared = { ...emptySelectionChanges(), cleared: true }
    expect(isSelected(removed, cleared)).toBe(false)
    await saveOwnershipSelection('order', toggleSelection(cleared, removed, true))
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual([{ id: 'link-a' }])
  })

  it('при ошибке чтения страницы сохраняет возможность повтора без отправки неполного состава', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ content: [removed], page: { number: 0, totalPages: 2 } }))
      .mockResolvedValueOnce(Response.json({ detail: 'Ошибка чтения' }, { status: 500 }))
    vi.stubGlobal('fetch', fetcher)
    await expect(saveOwnershipSelection('order', emptySelectionChanges())).rejects.toThrow('Ошибка чтения')
    expect(fetcher.mock.calls.map(call => call[1].method)).toEqual(['POST', 'POST'])
  })
})
