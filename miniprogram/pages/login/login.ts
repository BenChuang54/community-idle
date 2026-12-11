// pages/login/login.ts — 首次进入：邀请码准入（M1 最小实现，测试邀请码见云函数 verifyInvite）
import { ensureSession, patchSession } from '../../utils/auth'
import { verifyInvite } from '../../services/user'
import { cloudErrorMessage } from '../../utils/cloud'
import { INVITE_HINT } from '../../utils/config'

Page({
  data: {
    code: '',
    hint: INVITE_HINT,
    openid: '',
    submitting: false,
    error: '',
  },

  onShow() {
    this.bootstrap()
  },

  /** 已准入用户误入此页时直接回首页；否则静默登录建档并展示 openid */
  async bootstrap() {
    try {
      const session = await ensureSession()
      if (session.admitted) {
        wx.reLaunch({ url: '/pages/index/index' })
        return
      }
      this.setData({ openid: session.openid })
    } catch (err) {
      this.setData({ error: cloudErrorMessage(err) })
    }
  },

  onCodeInput(e: WechatMiniprogram.Input) {
    this.setData({ code: e.detail.value, error: '' })
  },

  async onSubmit() {
    const code = this.data.code.trim()
    if (!code) {
      this.setData({ error: '请输入邀请码' })
      return
    }
    if (this.data.submitting) return
    this.setData({ submitting: true, error: '' })
    try {
      const res = await verifyInvite(code)
      if (!res.ok) {
        this.setData({ error: res.msg || '邀请码无效', submitting: false })
        return
      }
      patchSession({ admitted: true })
      wx.redirectTo({ url: '/pages/setup/setup' })
    } catch (err) {
      this.setData({ error: cloudErrorMessage(err), submitting: false })
    }
  },
})
