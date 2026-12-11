// pages/publish/publish.ts — 发布（M1 占位：发布表单 M2 上线）
import { requireAdmitted } from '../../utils/auth'

Page({
  data: {},

  onShow() {
    // 准入守卫：未通过邀请码不放行
    requireAdmitted()
  },
})
