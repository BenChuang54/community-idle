// cloudfunctions/setupCheck/index.js — 环境自检：探测并自动补建缺失集合 + 播种 config 文档
// M2 新增：config 集合（邀请码 invite 文档 / 管理员白名单 admin 文档），缺省自动播种默认值
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const REQUIRED_COLLECTIONS = ['users', 'items', 'chats', 'messages', 'reports', 'config']

exports.main = async () => {
  const { OPENID, ENV } = cloud.getWXContext()

  const present = []
  const missing = []
  for (const name of REQUIRED_COLLECTIONS) {
    try {
      await db.collection(name).count()
      present.push(name)
    } catch (err) {
      // -502005 database collection not exists
      missing.push(name)
    }
  }

  // 云函数端自动补建缺失集合（幂等：已存在的不动，失败的如实上报）
  const created = []
  const createFailed = []
  for (const name of missing) {
    try {
      await db.createCollection(name)
      created.push(name)
      present.push(name)
    } catch (err) {
      createFailed.push({ name, errMsg: err.errMsg || String(err) })
    }
  }

  // 播种 config 默认文档（幂等）：invite=默认邀请码 XIAOQU-2026；admin=空白名单
  const seeded = []
  const seedFailed = []
  const seed = async (id, data) => {
    try {
      await db.collection('config').doc(id).get()
    } catch (e) {
      try {
        await db.collection('config').add({ data: Object.assign({ _id: id }, data) })
        seeded.push(id)
      } catch (err) {
        seedFailed.push({ id, errMsg: err.errMsg || String(err) })
      }
    }
  }
  if (present.includes('config')) {
    await seed('invite', { code: 'XIAOQU-2026', active: true, usedCount: 0 })
    await seed('admin', { openids: [] })
  }

  return {
    ok: createFailed.length === 0 && seedFailed.length === 0,
    env: ENV,
    openid: OPENID,
    presentCollections: present,
    createdCollections: created,
    createFailed,
    seeded,
    seedFailed,
  }
}
