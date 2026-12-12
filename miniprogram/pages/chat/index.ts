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
// §4.4 面交地点预设（选 > 输，官方指南减少输入原则）；末项「自定义」切自由输入
const MEET_PLACES = ['小区南门岗亭', '小区北门', '快递柜', '中心花园', '物业前台', '自定义']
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
    meetDate: '',
    meetTimeHM: '',
    meetPlaceCustom: false,
    MEET_PLACES,
    peerAvatar: '',
    myAvatar: '',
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
      // 并发去重：3s 轮询与发送后的 refresh 可能同时拿着同一 lastAt 拉到同一批新消息，
      // 直接 concat 会重复渲染同一条气泡
      const seen = new Set(this.data.msgs.map((m: IMessage) => m._id))
      const fresh = first ? arrived : arrived.filter((m) => !seen.has(m._id))
      const list = first ? arrived : this.data.msgs.concat(fresh)
      // 时间分隔：与上一条间隔 >5min 才显示
      let prev = 0
      const msgs = list.map((m: IMessage) => {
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
      // §3.8 头像：气泡两侧 56rpx，对方取 msgs 回传的 peer 档案，我方取全局 session
      patch.peerAvatar = (res.data.peer && res.data.peer.avatarUrl) || ''
      const session = getApp<{ globalData: { session: ISession | null } }>().globalData.session
      patch.myAvatar = (session && session.avatarUrl) || ''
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
  // §4.4 发起入口：地点 picker（预设 5 项 + 自定义）；选「自定义」切自由输入行
  onMeetPlacePick(e: WechatMiniprogram.PickerChange) {
    const label = MEET_PLACES[Number(e.detail.value)]
    if (label === MEET_PLACES[MEET_PLACES.length - 1]) {
      this.setData({ meetPlaceCustom: true, meetPlace: '' })
    } else {
      this.setData({ meetPlaceCustom: false, meetPlace: label })
    }
  },
  onMeetDate(e: WechatMiniprogram.PickerChange) {
    this.setData({ meetDate: String(e.detail.value) })
    this.syncMeetTime()
  },
  onMeetTimePick(e: WechatMiniprogram.PickerChange) {
    this.setData({ meetTimeHM: String(e.detail.value) })
    this.syncMeetTime()
  },
  // 日期+时间两个原生 picker 组合成 meetTime；E2E 直接 setData({meetTime}) 的契约不变
  syncMeetTime() {
    const d = this.data.meetDate
    const hm = this.data.meetTimeHM
    this.setData({ meetTime: d && hm ? `${d} ${hm}` : d || hm })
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
        this.setData({ panel: '', meetPlace: '', meetTime: '', meetNote: '', meetDate: '', meetTimeHM: '', meetPlaceCustom: false })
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
        // 本地即时回写：轮询是增量拉取（after=lastAt），旧消息的状态更新拉不到，
        // 不 patch 卡片会一直停在待确认（按钮仍可点）
        const status: 'confirmed' | 'declined' = accept ? 'confirmed' : 'declined'
        const patch: WechatMiniprogram.IAnyObject = {
          msgs: this.data.msgs.map((m: IMessage) =>
            m._id === msgId ? Object.assign({}, m, { meet: Object.assign({}, m.meet, { status }) }) : m
          ),
        }
        if (this.data.chat) {
          patch.chat = Object.assign({}, this.data.chat, { meetStatus: status })
        }
        this.setData(patch)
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
