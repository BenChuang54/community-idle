// pages/profile/profile.ts — 我的（M1：会话信息 + 重置入口；业务入口 M2 上线）
import { requireAdmitted, clearSession } from '../../utils/auth'

Page({
  data: {
    session: null as ISession | null,
  },

  onShow() {
    this.bootstrap()
  },

  async bootstrap() {
    const session = await requireAdmitted()
    if (!session) return
    this.setData({ session })
  },

  /** 重置本地会话 → 重新走首次进入流程（登录 → 邀请码 → 资料），供验收反复演示 */
  onReset() {
    wx.showModal({
      title: '重置本地数据',
      content: '将清除本机登录态并重新走首次进入流程（云端 users 记录不受影响）',
      confirmText: '重置',
      success: (res) => {
        if (!res.confirm) return
        clearSession()
        wx.reLaunch({ url: '/pages/login/login' })
      },
    })
  },
})
