// cloudfunctions/login/index.js — 静默登录：getWXContext 直取 openid，首次进入在 users 建档
// M2 裁定：role 读 users.role 存量值（管理员由老板在云开发控制台直接改 users.role='admin'），
// 登录不回写；status='banned' 时拒绝准入（登录页/会话侧给明确文案）。
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async () => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) {
    return { openid: '', admitted: false, hasProfile: false, nickname: '', avatarUrl: '', building: '', role: 'user', msg: '获取 openid 失败' }
  }

  const users = db.collection('users')
  const found = await users.where({ openid: OPENID }).limit(1).get()

  let user
  if (found.data.length === 0) {
    const now = new Date()
    // M1 建档即待验证：admitted=false，等 verifyInvite 通过后置 true
    const addRes = await users.add({
      data: {
        openid: OPENID,
        nickname: '',
        avatarUrl: '',
        building: '',
        admitted: false,
        admittedAt: null,
        role: 'user',
        status: 'active',
        createdAt: now,
        updatedAt: now,
      },
    })
    user = { _id: addRes._id, openid: OPENID, nickname: '', avatarUrl: '', building: '', admitted: false, role: 'user' }
  } else {
    user = found.data[0]
  }

  // 封禁用户：拒绝准入，前端登录页展示 msg（M2 裁定9 补 M1 缺口）
  if (user.status === 'banned') {
    return {
      openid: OPENID,
      admitted: false,
      hasProfile: false,
      nickname: user.nickname || '',
      avatarUrl: user.avatarUrl || '',
      building: user.building || '',
      role: user.role || 'user',
      banned: true,
      msg: '账号已被封禁，如有疑问请联系管理员',
    }
  }

  // role 读存量值：控制台把 users.role 改成 admin 后下次登录生效
  return {
    openid: OPENID,
    admitted: !!user.admitted,
    hasProfile: !!(user.nickname && user.avatarUrl),
    nickname: user.nickname || '',
    avatarUrl: user.avatarUrl || '',
    building: user.building || '',
    role: user.role || 'user',
  }
}
