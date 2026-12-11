// pages/index/index.ts — 首页（M1 占位：物品瀑布流 M2 上线）
import { requireAdmitted } from '../../utils/auth'
import { setupCheck } from '../../services/user'
import { cloudErrorMessage } from '../../utils/cloud'

Page({
  data: {
    nickname: '',
    avatarUrl: '',
    checking: false,
    checkDone: false,
    checkOk: false,
    checkText: '',
  },

  onShow() {
    this.bootstrap()
  },

  async bootstrap() {
    const session = await requireAdmitted()
    if (!session) return
    this.setData({ nickname: session.nickname, avatarUrl: session.avatarUrl })
  },

  /** 环境自检：云函数 setupCheck 探测并自动补建缺失集合（SETUP.md 第 2 步验证） */
  async runSetupCheck() {
    if (this.data.checking) return
    this.setData({ checking: true })
    try {
      const res = await setupCheck()
      const failed = res.createFailed || []
      const created = res.createdCollections || []
      this.setData({
        checkDone: true,
        checkOk: failed.length === 0,
        checkText: failed.length
          ? `补建失败：${failed.map((f) => f.name).join('、')}（${failed[0].errMsg}）`
          : created.length
            ? `已自动补建 ${created.join('、')}；环境 ${res.env} 就绪，5 个集合齐全，当前用户 ${res.openid.slice(0, 8)}…`
            : `环境 ${res.env} 就绪，5 个集合齐全，当前用户 ${res.openid.slice(0, 8)}…`,
      })
    } catch (err) {
      this.setData({
        checkDone: true,
        checkOk: false,
        checkText: cloudErrorMessage(err),
      })
    } finally {
      this.setData({ checking: false })
    }
  },
})
