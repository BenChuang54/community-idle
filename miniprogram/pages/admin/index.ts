// pages/admin/index.ts — 极简管理后台（TONG-54 §4.7）
// 三段 segmented：举报处理 / 下架物品 / 封禁用户；详细操作记录走云开发控制台兜底
import {
  adminReports,
  adminOffShelf,
  adminDismiss,
  adminOffList,
  adminRestore,
  adminBan,
  adminUnban,
  adminBanList,
} from '../../services/admin'
import { fmtRelative } from '../../utils/time'

type AdminUser = { _id: string; openid: string; nickname?: string; avatarUrl?: string; status: string; timeText: string }

Page({
  data: {
    segments: ['举报处理', '下架物品', '封禁用户'],
    segIndex: 0,
    reports: [] as IReport[],
    offItems: [] as IItem[],
    banned: [] as AdminUser[],
    loading: true,
    error: '',
  },

  onShow() {
    void this.load()
  },

  onPullDownRefresh() {
    void this.load().then(() => wx.stopPullDownRefresh())
  },

  async load() {
    this.setData({ loading: true, error: '' })
    try {
      const r1 = await adminReports()
      if (!r1.ok) {
        this.setData({ loading: false, error: r1.msg })
        return
      }
      const reports = r1.data.reports.map((r) =>
        Object.assign({}, r, { timeText: fmtRelative(r.createdAt) }),
      )
      const r2 = await adminOffList()
      const offItems = r2.ok ? r2.data.items : []
      const r3 = await adminBanList()
      const banned = r3.ok
        ? r3.data.users.map((u) =>
            Object.assign({}, u, { timeText: fmtRelative(u.updatedAt || Date.now()) }),
          )
        : []
      this.setData({ reports, offItems, banned, loading: false })
    } catch (err) {
      this.setData({ loading: false, error: String(err) })
    }
  },

  onSegChange(e: WechatMiniprogram.TouchEvent) {
    this.setData({ segIndex: Number(e.currentTarget.dataset.index) })
  },

  // ---------- 举报处理 ----------
  onOff(e: WechatMiniprogram.TouchEvent) {
    const itemId = e.currentTarget.dataset.itemid as string
    void this.act('确认下架该物品？', () => adminOffShelf(itemId), '已下架')
  },
  onDismiss(e: WechatMiniprogram.TouchEvent) {
    const reportId = e.currentTarget.dataset.reportid as string
    void this.act('驳回该举报？', () => adminDismiss(reportId), '已驳回')
  },
  /** 封禁卖家（spec 微扩展：下架物品行一键封禁发布者） */
  onBan(e: WechatMiniprogram.TouchEvent) {
    const openid = e.currentTarget.dataset.openid as string
    void this.act('确认封禁该卖家？封禁后其全部在售物品将隐藏', () => adminBan(openid), '已封禁')
  },

  // ---------- 下架物品 ----------
  onRestore(e: WechatMiniprogram.TouchEvent) {
    const itemId = e.currentTarget.dataset.itemid as string
    void this.act('确认恢复上架该物品？', () => adminRestore(itemId), '已恢复')
  },

  // ---------- 封禁用户 ----------
  onUnban(e: WechatMiniprogram.TouchEvent) {
    const openid = e.currentTarget.dataset.openid as string
    void this.act('确认解除封禁？其被封禁物品将一并恢复', () => adminUnban(openid), '已解封')
  },

  /** 统一 confirm + 执行 + toast + 局部刷新 */
  async act(question: string, fn: () => Promise<ICloudResult<null>>, doneText: string) {
    const that = this
    wx.showModal({
      title: '确认操作',
      content: question,
      success(res) {
        if (!res.confirm) return
        void (async () => {
          try {
            const r = await fn()
            if (r.ok) {
              wx.showToast({ title: doneText, icon: 'success' })
              await that.load()
            } else {
              wx.showModal({ title: '操作失败', content: r.msg, showCancel: false })
            }
          } catch (err) {
            wx.showModal({ title: '操作失败', content: String(err), showCancel: false })
          }
        })()
      },
    })
  },
})
