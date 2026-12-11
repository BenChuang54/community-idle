// pages/profile/profile.ts — 个人中心（TONG-54 §4.6）
// 头部(128rpx头像+昵称+编辑资料) + 统计条3列(在售/已卖出/收藏) + cell 组 + 管理员入口
import { itemStats } from '../../services/item'

Page({
  data: {
    session: null as ISession | null,
    stats: { onSale: 0, sold: 0, favorited: 0 },
    loading: true,
  },

  onShow() {
    const session = getApp<{ globalData: { session: ISession | null } }>().globalData.session
    this.setData({ session })
    if (session && session.admitted) void this.fetch()
  },

  async fetch() {
    try {
      const res = await itemStats()
      if (res.ok) this.setData({ stats: res.data, loading: false })
      else this.setData({ loading: false })
    } catch (err) {
      this.setData({ loading: false })
    }
  },

  /** 未登录/未准入 → 引导页；已登录 → 设置页（含编辑资料） */
  onHeadTap() {
    const s = this.data.session
    if (!s || !s.admitted) {
      wx.navigateTo({ url: '/pages/login/login' })
    } else {
      wx.navigateTo({ url: '/pages/profile/settings' })
    }
  },

  onMyItems() {
    wx.navigateTo({ url: '/pages/profile/my-items' })
  },
  onFavorites() {
    wx.navigateTo({ url: '/pages/profile/favorites' })
  },
  onReports() {
    wx.navigateTo({ url: '/pages/profile/reports' })
  },
  onSettings() {
    wx.navigateTo({ url: '/pages/profile/settings' })
  },
  onAdmin() {
    wx.navigateTo({ url: '/pages/admin/index' })
  },
})
