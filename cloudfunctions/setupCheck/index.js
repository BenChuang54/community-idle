// cloudfunctions/setupCheck/index.js — 环境自检：探测并自动补建缺失集合（SETUP 第 2 步验证 + 建集合一键化）
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const REQUIRED_COLLECTIONS = ['users', 'items', 'chats', 'messages', 'reports']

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

  return {
    ok: createFailed.length === 0,
    env: ENV,
    openid: OPENID,
    presentCollections: present,
    createdCollections: created,
    createFailed,
  }
}
