// cloudfunctions/login/index.js — 静默登录：getWXContext 直取 openid，首次进入在 users 建档
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async () => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) {
    return { openid: '', admitted: false, hasProfile: false, nickname: '', avatarUrl: '', role: 'user', msg: '获取 openid 失败' }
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
        admitted: false,
        admittedAt: null,
        role: 'user',
        status: 'active',
        createdAt: now,
        updatedAt: now,
      },
    })
    user = { _id: addRes._id, openid: OPENID, nickname: '', avatarUrl: '', admitted: false, role: 'user' }
  } else {
    user = found.data[0]
  }

  return {
    openid: OPENID,
    admitted: !!user.admitted,
    hasProfile: !!(user.nickname && user.avatarUrl),
    nickname: user.nickname || '',
    avatarUrl: user.avatarUrl || '',
    role: user.role === 'admin' ? 'admin' : 'user',
  }
}
