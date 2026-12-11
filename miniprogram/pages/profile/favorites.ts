// pages/profile/favorites.ts — 我的收藏（§4.6：favList 倒序，点行回详情）
import { favList } from '../../services/item'

Page({
  data: {
    items: [] as IItem[],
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
      const res = await favList()
      if (!res.ok) {
        this.setData({ loading: false, error: true })
        return
      }
      this.setData({ items: res.data.items, loading: false, error: false })
    } catch (err) {
      this.setData({ loading: false, error: true })
    }
  },

  goHome() {
    wx.switchTab({ url: '/pages/index/index' })
  },
})
