// cloudfunctions/login/index.js — 静默登录：getWXContext 直取 openid，首次进入在 users 建档
// M2：role 由管理员白名单决定——config 集合 _id='admin' 文档 {openids:[...]}，
// 缺文档时视为无管理员（管理页入口不出现）。白名单变更即时生效（每次登录重算）。
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

async function getAdminOpenids() {
  try {
    const res = await db.collection('config').doc('admin').get()
    const openids = res.data && Array.isArray(res.data.openids) ? res.data.openids : []
    return openids.filter((o) => typeof o === 'string' && o.length > 0)
  } catch (e) {
    return []
  }
}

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

  // 管理员身份每次登录按白名单重算（白名单改动即时生效，不依赖 users.role 存量值）
  const admins = await getAdminOpenids()
  const role = admins.includes(OPENID) ? 'admin' : 'user'
  if (role !== user.role) {
    await users.doc(user._id).update({ data: { role, updatedAt: new Date() } })
  }

  return {
    openid: OPENID,
    admitted: !!user.admitted,
    hasProfile: !!(user.nickname && user.avatarUrl),
    nickname: user.nickname || '',
    avatarUrl: user.avatarUrl || '',
    role,
  }
}
