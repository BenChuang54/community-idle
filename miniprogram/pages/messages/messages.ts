// pages/messages/messages.ts — 会话列表（TONG-54 §4.5）
// cell 120rpx + 头像 + 昵称 + 最后一条 + 未读角标 + 🤝面交标记
import { chatList } from '../../services/chat'
import { fmtChatTime } from '../../utils/time'

Page({
  data: {
    chats: [] as IChat[],
    loading: true,
    error: false,
  },

  // 首次进入带 loading 视图；返回/切回时静默刷新（stale-while-revalidate），旧列表先渲染
  loaded: false,

  onShow() {
    const first = !this.loaded
    this.loaded = true
    void this.fetch(!first)
  },

  onPullDownRefresh() {
    void this.fetch().then(() => wx.stopPullDownRefresh())
  },

  async fetch(silent = false) {
    try {
      const res = await chatList()
      if (!res.ok) {
        if (silent) return
        this.setData({ loading: false, error: true })
        return
      }
      const chats = res.data.chats.map((c) =>
        Object.assign({}, c, { timeText: fmtChatTime(c.lastMsg && c.lastMsg.at ? c.lastMsg.at : c.updatedAt) }),
      )
      this.setData({ chats, loading: false, error: false })
    } catch (err) {
      if (silent) return
      this.setData({ loading: false, error: true })
    }
  },

  onRetry() {
    // 错误态重试：恢复 loading 视图后按首次进入口径重拉
    this.setData({ error: false, loading: true })
    void this.fetch(false)
  },

  onChatTap(e: WechatMiniprogram.TouchEvent) {
    const chatId = e.currentTarget.dataset.id as string
    wx.navigateTo({ url: `/pages/chat/index?chatId=${chatId}` })
  },

  goHome() {
    wx.switchTab({ url: '/pages/index/index' })
  },
})
