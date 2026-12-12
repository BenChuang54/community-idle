// pages/index/index.ts — 首页瀑布流 + 分类筛选 + 免费快捷筛选（§4.1）
// L0 近似说明：规范要求按累计高度分配双列，原生小程序无法预渲染测高，实现为奇偶轮转
import { listItems } from '../../services/item'
import { FILTER_CHIPS } from '../../utils/constants'

Page({
  data: {
    chips: FILTER_CHIPS,
    selCat: '全部',
    freeOn: false,
    colA: [] as IItem[],
    colB: [] as IItem[],
    skeleton: true,
    loading: false,
    hasMore: false,
    error: '',
    footerText: '',
  },

  page: 1,
  returnedRefresh: false,

  onLoad() {
    this.reload()
  },

  onShow() {
    // 从发布/详情返回时刷新（新发布 / 卖出状态变化）
    if (this.returnedRefresh) {
      this.returnedRefresh = false
      // 静默刷新（stale-while-revalidate）：旧列表先渲染不清屏，数据回来后原位替换；失败保留旧数据
      this.page = 1
      void this.fetch(true, true)
    }
  },

  onHide() {
    this.returnedRefresh = true
  },

  /** 重置并拉第一页 */
  reload() {
    this.page = 1
    this.setData({ colA: [], colB: [], skeleton: true, error: '', footerText: '' })
    void this.fetch(true)
  },

  async fetch(first: boolean, silent = false) {
    if (this.data.loading) return
    // 静默模式同样占住 loading 锁，挡住静默刷新期间的触底并发请求
    this.setData({ loading: true })
    try {
      const res = await listItems({
        category: this.data.selCat === '全部' ? undefined : this.data.selCat,
        free: this.data.freeOn || undefined,
        page: this.page,
      })
      if (!res.ok) {
        if (silent) {
          // 静默失败：保留旧列表，仅释放 loading 锁
          this.setData({ loading: false })
          return
        }
        this.setData({ error: res.msg, skeleton: false, loading: false })
        return
      }
      const items = res.data.items
      const colA = first ? [] : this.data.colA
      const colB = first ? [] : this.data.colB
      let flip = colA.length === colB.length ? 0 : colA.length > colB.length ? 1 : 0
      for (const it of items) {
        if (flip % 2 === 0) colA.push(it)
        else colB.push(it)
        flip++
      }
      this.setData({
        colA,
        colB,
        skeleton: false,
        loading: false,
        hasMore: res.data.hasMore,
        footerText: res.data.hasMore ? '' : items.length > 0 ? '没有更多了' : '',
      })
    } catch (err) {
      if (silent) {
        // 静默失败：保留旧列表，仅释放 loading 锁
        this.setData({ loading: false })
        return
      }
      this.setData({ error: String(err), skeleton: false, loading: false })
    }
  },

  onCatTap(e: WechatMiniprogram.TouchEvent) {
    const cat = (e.currentTarget.dataset.cat as string) || ''
    if (cat === '免费') {
      // 「免费」是快捷筛选开关，可与任意分类叠加（§4.1）
      this.setData({ freeOn: !this.data.freeOn })
      this.reload()
      return
    }
    if (cat === this.data.selCat) return
    this.setData({ selCat: cat })
    this.reload()
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },

  onSearchTap() {
    wx.navigateTo({ url: '/pages/search/index' })
  },

  onPullDownRefresh() {
    this.reload()
    wx.stopPullDownRefresh()
  },

  onReachBottom() {
    if (!this.data.hasMore || this.data.loading) return
    this.page += 1
    void this.fetch(false)
  },

  onEmptyBtn() {
    wx.switchTab({ url: '/pages/publish/publish' })
  },
})
