// cloudfunctions/verifyInvite/index.js — 邀请码准入校验
// M2：迁移到 config 集合 doc('invite') = {code, active, usedCount}，支持「一小区一码」
// 兜底：config 无 invite 文档时回落 M1 硬编码 XIAOQU-2026，保证老码不失效
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const FALLBACK_CODES = ['XIAOQU-2026']

async function getActiveCodes() {
  try {
    const res = await db.collection('config').doc('invite').get()
    const d = res.data
    if (d && d.active && typeof d.code === 'string' && d.code) return [String(d.code).toUpperCase()]
    if (d && Array.isArray(d.codes)) return d.codes.map((c) => String(c).toUpperCase()).filter(Boolean)
    return FALLBACK_CODES
  } catch (e) {
    return FALLBACK_CODES
  }
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  const code = String((event && event.code) || '').trim().toUpperCase()

  if (!code) {
    return { ok: false, msg: '请输入邀请码' }
  }

  const codes = await getActiveCodes()
  if (!codes.includes(code)) {
    return { ok: false, msg: '邀请码无效，请向管理员确认' }
  }

  // 封禁用户不得重新准入（与 login 的 banned 拦截对齐，防封禁后用旧码解锁）
  const me = await db.collection('users').where({ openid: OPENID }).limit(1).get()
  const self = me.data[0]
  if (self && self.status === 'banned') {
    return { ok: false, msg: '账号已被封禁，如有疑问请联系管理员' }
  }

  const updated = await db
    .collection('users')
    .where({ openid: OPENID })
    .update({
      data: {
        admitted: true,
        admittedAt: new Date(),
        invitedBy: code,
        updatedAt: new Date(),
      },
    })

  if (!updated.stats || updated.stats.updated === 0) {
    return { ok: false, msg: '用户档案不存在，请重启小程序重新登录' }
  }

  // 使用计数尽力累加，失败不影响准入结果
  try {
    await db.collection('config').doc('invite').update({ data: { usedCount: db.command.inc(1) } })
  } catch (e) {}

  return { ok: true, msg: '准入通过' }
}
