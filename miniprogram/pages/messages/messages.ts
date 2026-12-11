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

  onShow() {
    void this.fetch()
  },

  onPullDownRefresh() {
    void this.fetch().then(() => wx.stopPullDownRefresh())
  },

  async fetch() {
    try {
      const res = await chatList()
      if (!res.ok) {
        this.setData({ loading: false, error: true })
        return
      }
      const chats = res.data.chats.map((c) =>
        Object.assign({}, c, { timeText: fmtChatTime(c.lastMsg && c.lastMsg.at ? c.lastMsg.at : c.updatedAt) }),
      )
      this.setData({ chats, loading: false, error: false })
    } catch (err) {
      this.setData({ loading: false, error: true })
    }
  },

  onChatTap(e: WechatMiniprogram.TouchEvent) {
    const chatId = e.currentTarget.dataset.id as string
    wx.navigateTo({ url: `/pages/chat/index?chatId=${chatId}` })
  },

  goHome() {
    wx.switchTab({ url: '/pages/index/index' })
  },
})
