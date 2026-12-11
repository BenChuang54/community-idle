// pages/profile/my-items.ts — 我的发布（TONG-54 §4.6）
// segmented 在售/已卖出 + item-row 列表 + 标记卖出/重新上架（confirm modal，§3.7）
import { myItems, markSold } from '../../services/item'

const SEGMENTS = ['在售', '已卖出'] as const

Page({
  data: {
    segments: SEGMENTS,
    segIndex: 0,
    items: [] as IItem[],
    loading: true,
    error: false,
    emptyText: '还没有在售物品',
  },

  page: 1,
  hasMore: false,
  loadingMore: false,

  onShow() {
    this.page = 1
    void this.fetch(true)
  },

  onPullDownRefresh() {
    this.page = 1
    void this.fetch(true).then(() => wx.stopPullDownRefresh())
  },

  async fetch(first: boolean) {
    const seg = this.data.segIndex === 0 ? 'onsale' : 'sold'
    try {
      const res = await myItems(this.page)
      if (!res.ok) {
        this.setData({ loading: false, error: true })
        return
      }
      // 云端 mine 返回全部状态；这里按 segment 过滤（数据量小，L0 从简）
      const filtered = res.data.items.filter((it) => it.status === seg)
      this.hasMore = res.data.hasMore
      this.setData({
        items: first ? filtered : this.data.items.concat(filtered),
        loading: false,
        error: false,
        emptyText: this.data.segIndex === 0 ? '还没有在售物品' : '还没有已卖出的物品',
      })
    } catch (err) {
      this.setData({ loading: false, error: true })
    }
  },

  onSegChange(e: WechatMiniprogram.TouchEvent) {
    const idx = Number(e.currentTarget.dataset.index)
    if (idx === this.data.segIndex) return
    this.setData({ segIndex: idx, items: [], loading: true })
    this.page = 1
    void this.fetch(true)
  },

  onReachBottom() {
    if (!this.hasMore || this.loadingMore) return
    this.loadingMore = true
    this.page += 1
    void this.fetch(false).then(() => {
      this.loadingMore = false
    })
  },

  onRowAction(e: WechatMiniprogram.CustomEvent<{ itemId: string }>) {
    const itemId = e.detail.itemId
    const toSold = this.data.segIndex === 0
    const that = this
    wx.showModal({
      title: toSold ? '标记为已卖出' : '重新上架',
      content: toSold ? '确认已经线下成交？标记后邻居不能再发起聊一聊' : '确认重新上架该物品？',
      success(res) {
        if (!res.confirm) return
        void (async () => {
          const r = await markSold(itemId, toSold)
          if (r.ok) {
            wx.showToast({ title: toSold ? '已标记卖出' : '已重新上架', icon: 'success' })
            that.page = 1
            void that.fetch(true)
          } else {
            wx.showToast({ title: r.msg, icon: 'none' })
          }
        })()
      },
    })
  },

  onEmptyBtn() {
    wx.switchTab({ url: '/pages/publish/publish' })
  },
})
