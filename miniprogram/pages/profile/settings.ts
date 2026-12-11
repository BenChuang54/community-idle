// pages/profile/settings.ts — 设置页（TONG-54 §4.8 编辑资料）
// 头像用 button open-type=chooseAvatar，昵称用 input type=nickname（不额外弹授权）
import { updateProfile, uploadAvatar } from '../../services/user'

Page({
  data: {
    nickname: '',
    avatarUrl: '',
    editing: false,
    saving: false,
  },

  onLoad() {
    const session = getApp<{ globalData: { session: ISession | null } }>().globalData.session
    if (session) this.setData({ nickname: session.nickname || '', avatarUrl: session.avatarUrl || '' })
  },

  onEditOpen() {
    this.setData({ editing: true })
  },
  onEditClose() {
    this.setData({ editing: false })
  },
  onSheetNone() {},

  onChooseAvatar(e: WechatMiniprogram.CustomEvent<{ avatarUrl: string }>) {
    // 临时路径：本页保存时先传云存储，再更新档案
    this.setData({ avatarUrl: e.detail.avatarUrl })
  },

  onNickname(e: WechatMiniprogram.Input) {
    this.setData({ nickname: e.detail.value })
  },

  async onSave() {
    const nickname = this.data.nickname.trim()
    if (!nickname) {
      wx.showToast({ title: '请填写昵称', icon: 'none' })
      return
    }
    if (this.data.saving) return
    this.setData({ saving: true })
    try {
      let avatarUrl = this.data.avatarUrl
      // chooseAvatar 返回临时路径 → 上传云存储换 fileID；云路径直接用
      if (avatarUrl && (avatarUrl.indexOf('wxfile://') === 0 || avatarUrl.indexOf('http://tmp') === 0)) {
        const session = getApp<{ globalData: { session: ISession | null } }>().globalData.session
        avatarUrl = await uploadAvatar(avatarUrl, session ? session.openid : 'u')
      }
      const res = await updateProfile({ nickname, avatarFileID: avatarUrl || undefined })
      if (!res.ok) {
        wx.showToast({ title: res.msg || '保存失败', icon: 'none' })
        this.setData({ saving: false })
        return
      }
      // 同步全局会话缓存
      const app = getApp<{ globalData: { session: ISession | null } }>()
      if (app.globalData.session) {
        app.globalData.session.nickname = nickname
        app.globalData.session.avatarUrl = avatarUrl
      }
      this.setData({ saving: false, editing: false, avatarUrl, nickname })
      wx.showToast({ title: '已保存', icon: 'success' })
    } catch (err) {
      this.setData({ saving: false })
      wx.showToast({ title: '保存失败', icon: 'none' })
    }
  },
})
