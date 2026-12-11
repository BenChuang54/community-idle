// pages/profile/reports.ts — 我的举报记录（§4.6）
import { myReports } from '../../services/report'
import { fmtRelative } from '../../utils/time'

Page({
  data: {
    reports: [] as IReport[],
    loading: true,
    error: false,
  },

  onShow() {
    void this.fetch()
  },

  onPullDownRefresh() {
    void this.fetch().then(() => wx.stopPullDownRefresh())
  },

  async fetch() {
    try {
      const res = await myReports()
      if (!res.ok) {
        this.setData({ loading: false, error: true })
        return
      }
      const reports = res.data.reports.map((r) =>
        Object.assign({}, r, {
          timeText: fmtRelative(r.createdAt),
          statusText: r.status === 'pending' ? '待处理' : r.action === 'off' ? '已下架' : '已驳回',
          statusClass: r.status === 'pending' ? 'pending' : r.action === 'off' ? 'resolved' : 'dismissed',
        }),
      )
      this.setData({ reports, loading: false, error: false })
    } catch (err) {
      this.setData({ loading: false, error: true })
    }
  },

  /** 点快照图回物品详情（可能已下架：详情页自行报错） */
  goHome() {
    wx.switchTab({ url: '/pages/index/index' })
  },

  onReportTap(e: WechatMiniprogram.TouchEvent) {
    const itemId = e.currentTarget.dataset.itemid as string
    if (!itemId) return
    wx.navigateTo({ url: `/pages/item/detail?id=${itemId}` })
  },
})
