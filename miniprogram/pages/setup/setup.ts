// pages/setup/setup.ts — 首次准入后：设置昵称头像（可跳过 = 惰性获取）
//
// 实现说明：方案原定 wx.getUserProfile，但该接口对 2022-10 之后注册的小程序
// （含测试号）一律返回匿名「微信用户」+ 灰头像，官方已改推「头像昵称填写能力」
// （button open-type=chooseAvatar + input type=nickname），本页按官方现行方案实现。
import { requireAdmitted, patchSession } from '../../utils/auth'
import { updateProfile, uploadAvatar } from '../../services/user'
import { cloudErrorMessage } from '../../utils/cloud'

Page({
  data: {
    avatarTempPath: '',
    avatarFileID: '',
    nickname: '',
    uploading: false,
    saving: false,
    error: '',
  },

  onShow() {
    // 已准入才允许进入本页（未准入会被守卫带回邀请码页）
    requireAdmitted()
  },

  /** 官方头像填写能力：button open-type=chooseAvatar 回调返回临时路径 */
  onChooseAvatar(e: WechatMiniprogram.CustomEvent<{ avatarUrl: string }>) {
    this.setData({ avatarTempPath: e.detail.avatarUrl, error: '' })
  },

  onNicknameInput(e: WechatMiniprogram.Input) {
    this.setData({ nickname: e.detail.value, error: '' })
  },

  /** 保存：先传头像到云存储拿 fileID，再落库 users（头像可空） */
  async onSave(skip = false) {
    if (this.data.saving) return
    const nickname = this.data.nickname.trim()
    if (!skip && !nickname && !this.data.avatarTempPath) {
      this.setData({ error: '至少填写昵称或选择头像，或点「先跳过」' })
      return
    }
    this.setData({ saving: true, uploading: !!this.data.avatarTempPath, error: '' })
    try {
      let avatarFileID = ''
      const session = await requireAdmitted()
      if (this.data.avatarTempPath && session) {
        avatarFileID = await uploadAvatar(this.data.avatarTempPath, session.openid)
        this.setData({ uploading: false, avatarFileID })
      }
      const res = await updateProfile({
        nickname: nickname || undefined,
        avatarFileID: avatarFileID || undefined,
      })
      if (!res.ok) {
        this.setData({ error: res.msg || '保存失败', saving: false })
        return
      }
      patchSession({ nickname, avatarUrl: avatarFileID, hasProfile: true })
      wx.showToast({ title: '已保存', icon: 'success' })
      setTimeout(() => wx.switchTab({ url: '/pages/index/index' }), 600)
    } catch (err) {
      this.setData({ error: cloudErrorMessage(err), saving: false, uploading: false })
    }
  },

  onSaveTap() {
    void this.onSave(false)
  },

  onSkipTap() {
    void this.onSave(true)
  },
})
