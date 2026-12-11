// pages/chat/index.ts — 聊天页（TONG-54 §4.4）
// 摘要条 sticky + 气泡(文本/图片) + 时间分隔(>5min) + 面交卡片 + 输入区/快捷面板 + 3 秒轮询
// 云开发个人版实时连接数仅 10，实时性用轮询兜底（issue 拍板）
import {
  fetchMsgs,
  markRead,
  sendText,
  sendImageMsg,
  meetInvite,
  meetRespond,
  uploadChatImage,
} from '../../services/chat'
import { fmtChatTime } from '../../utils/time'

const QUICK_REPLIES = ['还在吗？我想看看这个', '可以便宜一点吗？', '什么时候方便面交？', '好的，我考虑一下']
const POLL_MS = 3000
const TIME_GAP_MS = 5 * 60e3

Page({
  data: {
    chatId: '',
    chat: null as IChat | null,
    msgs: [] as IMessage[],
    input: '',
    sending: false,
    uploading: false,
    panel: '' as '' | 'quick' | 'meet',
    meetPlace: '',
    meetTime: '',
    meetNote: '',
    scrollInto: '',
    peerBanned: false,
    QUICK_REPLIES,
  },

  openid: '',
  pollTimer: 0,
  lastAt: 0,

  onLoad(options: Record<string, string | undefined>) {
    this.setData({ chatId: options.chatId || '' })
    const session = getApp<{ globalData: { session: ISession | null } }>().globalData.session
    this.openid = session ? session.openid : ''
  },

  onShow() {
    void this.refresh(true)
    this.startPoll()
  },

  onHide() {
    this.stopPoll()
  },

  onUnload() {
    this.stopPoll()
  },

  // ---------- 数据 ----------
  async refresh(first: boolean) {
    if (!this.data.chatId) return
    try {
      const res = await fetchMsgs(this.data.chatId, first ? 0 : this.lastAt)
      if (!res.ok) return
      const arrived = res.data.messages
      const list = first ? arrived : this.data.msgs.concat(arrived)
      // 时间分隔：与上一条间隔 >5min 才显示
      let prev = 0
      const msgs = list.map((m) => {
        const showTime = !prev || m.createdAt - prev > TIME_GAP_MS
        prev = m.createdAt
        return Object.assign({}, m, {
          timeText: fmtChatTime(m.createdAt),
          showTime,
        })
      })
      this.lastAt = msgs.length ? msgs[msgs.length - 1].createdAt : 0
      // 面交卡状态 / 消息内嵌状态同步到会话
      const chat = Object.assign({}, res.data.chat)
      const patch: WechatMiniprogram.IAnyObject = { msgs, chat }
      // 对方被封禁 → 顶部提示条 + 禁用输入（§5 状态表）
      if (typeof res.data.peerBanned === 'boolean') patch.peerBanned = res.data.peerBanned
      if (first) patch.scrollInto = 'chat-bottom'
      this.setData(patch)
      if (arrived.length) void markRead(this.data.chatId)
    } catch (err) {
      // 静默：轮询失败不打扰，下轮重试
    }
  },

  startPoll() {
    this.stopPoll()
    this.pollTimer = setInterval(() => void this.refresh(false), POLL_MS) as unknown as number
  },
  stopPoll() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = 0
    }
  },

  // ---------- 摘要条 ----------
  onItemTap() {
    if (this.data.chat && this.data.chat.itemId) {
      wx.navigateTo({ url: `/pages/item/detail?id=${this.data.chat.itemId}` })
    }
  },

  // ---------- 发送 ----------
  onInput(e: WechatMiniprogram.Input) {
    this.setData({ input: e.detail.value })
  },

  async onSendText() {
    const text = this.data.input.trim()
    if (!text || this.data.sending) return
    this.setData({ sending: true, input: '', panel: '' })
    try {
      const res = await sendText(this.data.chatId, text)
      if (res.ok) {
        await this.refresh(false)
      } else {
        this.setData({ input: text })
        wx.showToast({ title: res.msg, icon: 'none' })
      }
    } catch (err) {
      this.setData({ input: text })
      wx.showToast({ title: '发送失败', icon: 'none' })
    } finally {
      this.setData({ sending: false })
    }
  },

  onPickImage() {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: (res) => void this.onSendImage(res.tempFiles[0].tempFilePath),
    })
  },

  async onSendImage(filePath: string) {
    if (this.data.uploading) return
    this.setData({ uploading: true })
    try {
      const fileID = await uploadChatImage(filePath, this.openid)
      const res = await sendImageMsg(this.data.chatId, fileID)
      if (!res.ok) wx.showToast({ title: res.msg, icon: 'none' })
      await this.refresh(false)
    } catch (err) {
      wx.showToast({ title: '图片发送失败', icon: 'none' })
    } finally {
      this.setData({ uploading: false })
    }
  },

  onPreviewMsgImage(e: WechatMiniprogram.TouchEvent) {
    const url = e.currentTarget.dataset.url as string
    wx.previewImage({ urls: [url] })
  },

  // ---------- 快捷面板 ----------
  onQuickOpen() {
    this.setData({ panel: this.data.panel === 'quick' ? '' : 'quick' })
  },
  onMeetOpen() {
    this.setData({ panel: this.data.panel === 'meet' ? '' : 'meet' })
  },
  onQuickPick(e: WechatMiniprogram.TouchEvent) {
    const text = e.currentTarget.dataset.text as string
    this.setData({ input: text, panel: '' })
  },
  onMeetPlace(e: WechatMiniprogram.Input) {
    this.setData({ meetPlace: e.detail.value })
  },
  onMeetTime(e: WechatMiniprogram.Input) {
    this.setData({ meetTime: e.detail.value })
  },
  onMeetNote(e: WechatMiniprogram.Input) {
    this.setData({ meetNote: e.detail.value })
  },

  async onMeetSend() {
    const place = this.data.meetPlace.trim()
    const time = this.data.meetTime.trim()
    if (!place || !time) {
      wx.showToast({ title: '请填写地点和时间', icon: 'none' })
      return
    }
    try {
      const res = await meetInvite(this.data.chatId, place, time, this.data.meetNote.trim())
      if (res.ok) {
        this.setData({ panel: '', meetPlace: '', meetTime: '', meetNote: '' })
        await this.refresh(false)
      } else {
        wx.showToast({ title: res.msg, icon: 'none' })
      }
    } catch (err) {
      wx.showToast({ title: '发送失败', icon: 'none' })
    }
  },

  // ---------- 面交响应 ----------
  async onMeetRespond(e: WechatMiniprogram.TouchEvent) {
    const msgId = e.currentTarget.dataset.id as string
    const accept = e.currentTarget.dataset.accept === '1'
    try {
      const res = await meetRespond(this.data.chatId, msgId, accept)
      if (res.ok) {
        wx.showToast({ title: accept ? '已确认面交' : '已婉拒', icon: 'none' })
        await this.refresh(false)
      } else {
        wx.showModal({ title: '操作失败', content: res.msg, showCancel: false })
      }
    } catch (err) {
      wx.showToast({ title: '操作失败', icon: 'none' })
    }
  },
})
