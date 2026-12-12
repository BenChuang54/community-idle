// pages/item/detail.ts — 物品详情页（TONG-54 §4.3）
// 图集轮播 + 价格/描述/新旧 + 卖家卡片 + ♡收藏 + 💬聊一聊 + ⋯举报
import { itemDetail, favToggle, markSold, reserveApply, reserveWithdraw, reserveRespond, reserveCancel } from '../../services/item'
import { createReport } from '../../services/report'
import { fmtRelative } from '../../utils/time'
import { ensureSession } from '../../utils/auth'

const REPORT_REASONS = ['虚假信息', '违禁品', '描述与实物不符', '已卖出未标记', '其他']

Page({
  data: {
    itemId: '',
    item: null as IItem | null,
    sellerOnSale: 0,
    favorited: false,
    loading: true,
    current: 0,
    mine: false,
    blocked: false,
    btnState: 'chat',
    timeText: '',
    priceInt: '',
    priceDec: '',
    reportSheet: false,
    reasons: REPORT_REASONS,
    // 预留交易
    reserveRole: 'other',
    pendingList: [] as IReservation[],
    myReservation: null as IReservation | null,
    reservedUntilText: '',
    applyDeadlineText: '',
    showReserveApply: false,
  },

  onLoad(options: Record<string, string | undefined>) {
    this.setData({ itemId: options.id || '' })
  },

  onShow() {
    if (this.data.itemId) void this.fetch()
  },

  async fetch() {
    try {
      const res = await itemDetail(this.data.itemId)
      if (!res.ok) {
        this.setData({ loading: false })
        wx.showModal({ title: '加载失败', content: res.msg, showCancel: false })
        return
      }
      const it = res.data.item
      const reserveData = (res.data as { reserve?: { role?: string; pending?: IReservation[]; mine?: IReservation | null } }).reserve || {}
      const pend = reserveData.pending || []
      const myRes = reserveData.mine || null
      const fmtDeadline = (ts: number) => {
        const d = new Date(ts)
        const p2 = (n: number) => String(n).padStart(2, '0')
        return `${d.getMonth() + 1}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`
      }
      const pi = it.free ? '0' : String(Math.floor(it.price))
      const pd = it.free ? '' : (it.price % 1).toFixed(2).slice(2)
      // ensureSession 兜底：分享卡冷启动直达详情时 onLaunch 的会话可能未回填，
      // 不能直接读 globalData（否则自己的物品会误判成他人、显示「聊一聊」）
      const session = await ensureSession().catch(() => null)
      const mine = session ? session.openid === it.openid : false
      // 按钮四态（§5 状态表）：自己物品/已卖出/已下架(被屏蔽)/可聊
      const btnState = mine
        ? 'mine'
        : it.hidden || it.status === 'off'
          ? 'off'
          : it.status === 'sold'
            ? 'sold'
            : it.status === 'reserved' && !(myRes && myRes.status === 'active')
              ? 'reserved'
              : 'chat'
      const showReserveApply = !mine && !it.hidden && it.status !== 'sold' && it.status !== 'off' && it.status !== 'reserved' && !(myRes && (myRes.status === 'pending' || myRes.status === 'active'))
      this.setData({
        item: it,
        favorited: !!it.favorited,
        sellerOnSale: res.data.sellerOnSale,
        mine,
        // 被屏蔽且非本人 → 受限展示横幅（§5：被屏蔽）
        blocked: !!it.hidden && !mine,
        btnState,
        loading: false,
        timeText: fmtRelative(it.createdAt),
        priceInt: pi,
        priceDec: pd,
        reserveRole: reserveData.role || 'other',
        pendingList: pend,
        myReservation: myRes,
        reservedUntilText: it.reservedUntil ? fmtDeadline(it.reservedUntil) : '',
        applyDeadlineText: myRes && myRes.status === 'pending' ? fmtDeadline(myRes.expiresAt) : '',
        showReserveApply,
      })
    } catch (err) {
      this.setData({ loading: false })
      wx.showModal({ title: '加载失败', content: String(err), showCancel: false })
    }
  },

  onSwiper(e: WechatMiniprogram.SwiperChange) {
    this.setData({ current: e.detail.current })
  },

  onPreview(e: WechatMiniprogram.TouchEvent) {
    const idx = e.currentTarget.dataset.index as number
    if (!this.data.item) return
    wx.previewImage({ current: this.data.item.images[idx], urls: this.data.item.images })
  },

  async onFav() {
    if (!this.data.item) return
    try {
      const res = await favToggle(this.data.itemId)
      if (res.ok) {
        this.setData({ favorited: res.data.favorited })
        wx.showToast({ title: res.data.favorited ? '已收藏' : '已取消收藏', icon: 'none' })
      }
    } catch (err) {
      wx.showToast({ title: '操作失败', icon: 'none' })
    }
  },

  /** 聊一聊：打开会话并跳聊天页（卖家自己 → 跳我的发布） */
  async onChat() {
    if (!this.data.item) return
    if (this.data.mine) {
      wx.navigateTo({ url: '/pages/profile/my-items' })
      return
    }
    if (this.data.item.status === 'sold') {
      wx.showModal({ title: '提示', content: '该物品已卖出', showCancel: false })
      return
    }
    try {
      wx.showLoading({ title: '' })
      const { openChat } = await import('../../services/chat')
      const res = await openChat(this.data.itemId)
      wx.hideLoading()
      if (!res.ok) {
        wx.showModal({ title: '提示', content: res.msg, showCancel: false })
        return
      }
      wx.navigateTo({ url: `/pages/chat/index?chatId=${res.data.chatId}` })
    } catch (err) {
      wx.hideLoading()
      wx.showToast({ title: '打开会话失败', icon: 'none' })
    }
  },

  // ---------- 举报 ----------
  onReportOpen() {
    this.setData({ reportSheet: true })
  },
  onReportClose() {
    this.setData({ reportSheet: false })
  },
  onSheetNone() {},
  async onReportPick(e: WechatMiniprogram.TouchEvent) {
    const reason = e.currentTarget.dataset.reason as string
    this.setData({ reportSheet: false })
    try {
      const res = await createReport(this.data.itemId, reason)
      if (res.ok) {
        wx.showModal({
          title: '已提交举报',
          content: res.data && res.data.autoHidden
            ? '该物品已被多人举报，暂时隐藏，等待管理员处理'
            : '管理员会尽快核实处理，感谢反馈',
          showCancel: false,
        })
      } else {
        wx.showModal({ title: '举报失败', content: res.msg, showCancel: false })
      }
    } catch (err) {
      wx.showToast({ title: '提交失败', icon: 'none' })
    }
  },

  // ---------- 卖家操作（自己的物品） ----------
  async onMarkSold() {
    const that = this
    wx.showModal({
      title: '标记为已卖出',
      content: '确认该物品已经成交？标记后邻居不能再聊一聊',
      success(res) {
        if (!res.confirm) return
        void (async () => {
          const r = await markSold(that.data.itemId, true)
          if (r.ok) {
            wx.showToast({ title: '已标记卖出', icon: 'success' })
            void that.fetch()
          } else {
            wx.showToast({ title: r.msg, icon: 'none' })
          }
        })()
      },
    })
  },

  // ---------- 预留交易 ----------
  /** 买家申请预留（可直接申请，约定价可选填，留空按标价面议） */
  onReserveApply() {
    const that = this
    wx.showModal({
      title: '申请预留',
      content: '卖家确认后为你预留 48 小时，线下面交付款。可填写约定价（不填按标价）',
      editable: true,
      placeholderText: '约定价（元，可留空）',
      success(res) {
        if (!res.confirm) return
        const raw = (res.content || '').trim()
        const price = raw === '' ? null : Number(raw)
        void (async () => {
          wx.showLoading({ title: '提交中' })
          const r = await reserveApply(that.data.itemId, price)
          wx.hideLoading()
          if (r.ok) {
            wx.showToast({ title: '已提交，等待卖家确认', icon: 'success' })
            void that.fetch()
          } else {
            wx.showModal({ title: '申请失败', content: r.msg, showCancel: false })
          }
        })()
      },
    })
  },

  /** 买家撤回 pending 申请 */
  onReserveWithdraw() {
    const that = this
    const rsv = this.data.myReservation
    if (!rsv) return
    wx.showModal({
      title: '撤回申请',
      content: '撤回后可重新申请，确定撤回？',
      success(res) {
        if (!res.confirm) return
        void (async () => {
          const r = await reserveWithdraw(rsv._id)
          if (r.ok) {
            wx.showToast({ title: '已撤回', icon: 'success' })
            void that.fetch()
          } else {
            wx.showModal({ title: '撤回失败', content: r.msg, showCancel: false })
          }
        })()
      },
    })
  },

  /** 卖家确认预留（CAS 锁定，并发只锁一人） */
  onReserveConfirm(e: WechatMiniprogram.TouchEvent) {
    const that = this
    const id = e.currentTarget.dataset.id as string
    wx.showModal({
      title: '确认预留',
      content: '确认预留给该买家？其他申请将结束，物品锁定 48 小时',
      success(res) {
        if (!res.confirm) return
        void (async () => {
          const r = await reserveRespond(id, true)
          if (r.ok) {
            wx.showToast({ title: '已确认预留', icon: 'success' })
            void that.fetch()
          } else {
            wx.showModal({ title: '确认失败', content: r.msg, showCancel: false })
          }
        })()
      },
    })
  },

  /** 卖家婉拒单个申请 */
  onReserveReject(e: WechatMiniprogram.TouchEvent) {
    const that = this
    const id = e.currentTarget.dataset.id as string
    void (async () => {
      const r = await reserveRespond(id, false)
      if (r.ok) {
        wx.showToast({ title: '已婉拒', icon: 'success' })
        void that.fetch()
      } else {
        wx.showToast({ title: r.msg, icon: 'none' })
      }
    })()
  },

  /** 双方取消预留（active → 释放物品） */
  onReserveCancel() {
    const that = this
    const rsv = this.data.myReservation
    if (!rsv) return
    wx.showModal({
      title: '取消预留',
      content: '取消后物品将重新开放申请，确定取消？',
      success(res) {
        if (!res.confirm) return
        void (async () => {
          const r = await reserveCancel(rsv._id)
          if (r.ok) {
            wx.showToast({ title: '已取消', icon: 'success' })
            void that.fetch()
          } else {
            wx.showModal({ title: '取消失败', content: r.msg, showCancel: false })
          }
        })()
      },
    })
  },

  onShareAppMessage() {
    const it = this.data.item
    return {
      title: it ? `${it.title}${it.free ? '（免费送）' : ` ¥${it.price}`}` : '小区闲置',
      path: `/pages/item/detail?id=${this.data.itemId}`,
    }
  },
})
