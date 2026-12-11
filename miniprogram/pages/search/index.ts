// pages/search/index.ts — 搜索页：顶部实时输入 + 复用首页卡片流（§4.1.1）
import { listItems } from '../../services/item'

Page({
  data: {
    keyword: '',
    colA: [] as IItem[],
    colB: [] as IItem[],
    skeleton: false,
    searched: false,
    loading: false,
    hasMore: false,
    footerText: '',
  },

  page: 1,
  debounceTimer: 0,

  onUnload() {
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
  },

  /** 输入防抖 300ms 实时搜索 */
  onInput(e: WechatMiniprogram.Input) {
    const kw = e.detail.value.trim()
    this.setData({ keyword: kw })
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    if (!kw) {
      this.setData({ colA: [], colB: [], searched: false, footerText: '' })
      return
    }
    this.debounceTimer = setTimeout(() => {
      this.page = 1
      void this.fetch(true)
    }, 300) as unknown as number
  },

  onConfirm() {
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.page = 1
    void this.fetch(true)
  },

  async fetch(first: boolean) {
    if (this.data.loading) return
    this.setData({ loading: true, skeleton: first })
    try {
      const res = await listItems({ keyword: this.data.keyword, page: this.page })
      if (!res.ok) {
        this.setData({ loading: false, skeleton: false })
        wx.showModal({ title: '搜索失败', content: res.msg, showCancel: false })
        return
      }
      const items = res.data.items
      const colA = first ? [] : this.data.colA
      const colB = first ? [] : this.data.colB
      let flip = colA.length === colB.length ? 0 : 1
      for (const it of items) {
        ;(flip++ % 2 === 0 ? colA : colB).push(it)
      }
      this.setData({
        colA,
        colB,
        skeleton: false,
        loading: false,
        searched: true,
        hasMore: res.data.hasMore,
        footerText: res.data.hasMore ? '' : items.length > 0 ? '没有更多了' : '',
      })
    } catch (err) {
      this.setData({ loading: false, skeleton: false })
      wx.showModal({ title: '搜索失败', content: String(err), showCancel: false })
    }
  },

  onReachBottom() {
    if (!this.data.hasMore || this.data.loading) return
    this.page += 1
    void this.fetch(false)
  },
})
