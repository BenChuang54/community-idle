// 全局类型定义（M1 + M2）
/// <reference types="miniprogram-api-typings" />


/** 登录会话（login 云函数返回 + 本地缓存） */
interface ISession {
  openid: string
  admitted: boolean
  hasProfile: boolean
  nickname: string
  avatarUrl: string
  building: string
  role: 'user' | 'admin'
}

/** 云函数统一返回包装 {ok, msg, data} */
interface ICloudResult<T> {
  ok: boolean
  msg: string
  data: T
}

/** 物品新旧程度（发布 picker 与展示共用 4 档，TONG-54 §3.3） */
type ICondition = '全新' | '九成新' | '八成新' | '明显使用'

/** 物品状态 */
type IItemStatus = 'onsale' | 'reserved' | 'sold' | 'off'

/** 物品 */
interface IItem {
  _id: string
  openid: string // 卖家
  nickname: string
  avatarUrl: string
  building: string // 卖家楼栋（item 云函数批量补齐，无档案为空串）
  title: string
  desc: string
  images: string[] // 云存储 fileID，images[0] 为封面
  category: string
  condition: ICondition
  price: number // 元，0 且 free=true 表示免费
  free: boolean
  status: IItemStatus
  hidden: boolean // 违规/管理员下架/卖家被封 → true
  hiddenReason: '' | 'auto_reports' | 'admin' | 'banned'
  reportCount: number
  createdAt: number
  updatedAt: number
  /** 预留（reserved 时下发；非参与方服务端已剔除） */
  reservedBy?: string
  reservedUntil?: number
  /** 客户端展示辅助（列表页计算后填入，不落库） */
  timeText?: string
  favorited?: boolean
}

/** 预留申请 */
interface IReservation {
  _id: string
  itemId: string
  itemTitle: string
  buyer: string
  seller: string
  price: number | null
  status: 'pending' | 'active' | 'withdrawn' | 'rejected' | 'closed' | 'cancelled' | 'expired' | 'done'
  chatId: string
  cardMsgId?: string
  createdAt: number
  expiresAt: number // pending 24h 截止
  confirmedAt: number
  lockedUntil: number // active 48h 截止
  closedAt?: number
  closedReason?: string
  /** 卖家申请列表展示辅助（服务端补齐） */
  nickname?: string
  avatarUrl?: string
  building?: string
}

/** 会话 */
interface IChat {
  _id: string
  itemId: string
  itemTitle: string
  itemImage: string
  itemPrice: number
  itemFree: boolean
  buyer: IPeer
  seller: IPeer
  participants: string[] // [buyerOpenid, sellerOpenid]
  lastMsg: { type: 'text' | 'image' | 'meet' | 'reserve'; text: string; at: number }
  unread: { [openid: string]: number }
  meetStatus: 'none' | 'pending' | 'confirmed' | 'declined'
  createdAt: number
  updatedAt: number
  /** 客户端展示辅助 */
  peer?: IPeer
  timeText?: string
  lastText?: string
}

/** 会话双方信息 */
interface IPeer {
  openid: string
  nickname: string
  avatarUrl: string
}

/** 聊天消息 */
interface IMessage {
  _id: string
  chatId: string
  from: string
  type: 'text' | 'image' | 'meet' | 'reserve'
  text: string
  imageFileID: string
  meet: {
    place: string
    time: string // 展示文本，如「周六 15:00」或「12-14 15:00」
    note: string
    status: 'pending' | 'confirmed' | 'declined'
  }
  reserve?: {
    reservationId: string
    status: 'pending' | 'active' | 'withdrawn' | 'rejected' | 'closed' | 'cancelled' | 'expired' | 'done'
    price: number | null
    expiresAt?: number
    lockedUntil?: number
  }
  createdAt: number
  /** 客户端展示辅助 */
  mine?: boolean
  timeText?: string
  showTime?: boolean
}

/** 举报 */
interface IReport {
  _id: string
  targetType: 'item'
  itemId: string
  itemSnapshot: { title: string; image: string; hidden: boolean; status: IItemStatus }
  reporterOpenid: string
  reporterNickname: string
  reason: string
  status: 'pending' | 'resolved'
  action: '' | 'off' | 'dismiss'
  createdAt: number
  handledAt: number
  timeText?: string
}
