// pages/messages/messages.ts — 消息（M1 占位：会话列表 M2 上线）
import { requireAdmitted } from '../../utils/auth'

Page({
  data: {},

  onShow() {
    requireAdmitted()
  },
})
