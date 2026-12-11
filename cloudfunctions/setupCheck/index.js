// cloudfunctions/setupCheck/index.js — 环境自检：探测数据库集合是否建齐（SETUP 第 2 步验证）
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const REQUIRED_COLLECTIONS = ['users', 'items', 'chats', 'messages', 'reports']

exports.main = async () => {
  const { OPENID, ENV } = cloud.getWXContext()

  const missing = []
  const present = []
  for (const name of REQUIRED_COLLECTIONS) {
    try {
      await db.collection(name).count()
      present.push(name)
    } catch (err) {
      // -502005 database collection not exists
      missing.push(name)
    }
  }

  return {
    ok: missing.length === 0,
    env: ENV,
    openid: OPENID,
    presentCollections: present,
    missingCollections: missing,
  }
}
