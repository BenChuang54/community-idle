// cloudfunctions/verifyInvite/index.js — 邀请码准入校验（M1 最小实现）
// M1 测试邀请码：XIAOQU-2026（写死在云函数侧，不下发客户端）
// M2 计划：迁移到数据库 config 集合，支持「一小区一码」+ 有效期 + 使用计数
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// 大写比较，避免大小写输入差异
const INVITE_CODES = ['XIAOQU-2026']

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  const code = String((event && event.code) || '').trim().toUpperCase()

  if (!code) {
    return { ok: false, msg: '请输入邀请码' }
  }
  if (!INVITE_CODES.includes(code)) {
    return { ok: false, msg: '邀请码无效，请向管理员确认' }
  }

  const updated = await db
    .collection('users')
    .where({ openid: OPENID })
    .update({
      data: {
        admitted: true,
        admittedAt: new Date(),
        invitedBy: 'm1-test-code',
        updatedAt: new Date(),
      },
    })

  if (!updated.stats || updated.stats.updated === 0) {
    return { ok: false, msg: '用户档案不存在，请重启小程序重新登录' }
  }

  return { ok: true, msg: '准入通过' }
}
