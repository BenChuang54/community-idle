// services/item.ts — 物品域服务
import { callCloud } from '../utils/cloud'

/** 发布参数（price 单位元，free=true 时忽略 price） */
export interface IPublishPayload {
  title: string
  desc: string
  category: string
  condition: ICondition
  price: number
  free: boolean
  images: string[]
}

// TODO(M3-内容安全): 发布唯一入口，接 msgSecCheck(标题/描述) + mediaCheckAsync(图片)，见 utils/moderation.ts
export function publishItem(payload: IPublishPayload): Promise<ICloudResult<{ itemId: string }>> {
  return callCloud('item', { action: 'publish', ...payload })
}

/** 列表/搜索（首页瀑布流与搜索页共用；category='全部' 时不筛分类） */
export function listItems(params: { category?: string; free?: boolean; keyword?: string; page?: number } = {}): Promise<
  ICloudResult<{ items: IItem[]; hasMore: boolean }>
> {
  return callCloud('item', { action: 'list', ...params })
}

export function itemDetail(itemId: string): Promise<ICloudResult<{ item: IItem; sellerOnSale: number }>> {
  return callCloud('item', { action: 'detail', itemId })
}

export function myItems(page = 1): Promise<ICloudResult<{ items: IItem[]; hasMore: boolean }>> {
  return callCloud('item', { action: 'mine', page })
}

export function markSold(itemId: string, sold: boolean): Promise<ICloudResult<null>> {
  return callCloud('item', { action: 'markSold', itemId, sold })
}

export function favToggle(itemId: string): Promise<ICloudResult<{ favorited: boolean }>> {
  return callCloud('item', { action: 'favToggle', itemId })
}

export function favList(): Promise<ICloudResult<{ items: IItem[] }>> {
  return callCloud('item', { action: 'favList' })
}

export function itemStats(): Promise<ICloudResult<{ onSale: number; sold: number; favorited: number }>> {
  return callCloud('item', { action: 'stats' })
}

/** 上传发布图片到云存储 items/ 目录，返回 fileID */
export function uploadItemImage(filePath: string, openid: string, index: number): Promise<string> {
  const ext = filePath.split('.').pop() || 'jpg'
  return wx.cloud
    .uploadFile({ cloudPath: `items/${openid}-${Date.now()}-${index}.${ext}`, filePath })
    .then((res) => res.fileID)
}

// ---------- 预留交易（M2 补项）：申请 24h 有效，卖家确认后锁定 48h ----------
export function reserveApply(itemId: string, price?: number | null): Promise<ICloudResult<{ reservationId: string }>> {
  return callCloud('item', { action: 'reserveApply', itemId, price: price === undefined ? null : price })
}

export function reserveWithdraw(reservationId: string): Promise<ICloudResult<null>> {
  return callCloud('item', { action: 'reserveWithdraw', reservationId })
}

export function reserveRespond(reservationId: string, accept: boolean): Promise<ICloudResult<{ lockedUntil?: number }>> {
  return callCloud('item', { action: 'reserveRespond', reservationId, accept })
}

export function reserveCancel(reservationId: string): Promise<ICloudResult<null>> {
  return callCloud('item', { action: 'reserveCancel', reservationId })
}
