// cloudfunctions/updateProfile/index.js — 保存昵称 / 头像 fileID 到 users
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()

  const data = { updatedAt: new Date() }
  if (typeof event.nickname === 'string' && event.nickname.trim()) {
    data.nickname = event.nickname.trim().slice(0, 20)
  }
  // 只接受云存储 fileID（cloud:// 开头），防外链注入
  if (typeof event.avatarFileID === 'string' && event.avatarFileID.startsWith('cloud://')) {
    data.avatarUrl = event.avatarFileID
  }
  // 楼栋：选填 ≤16 字，空串=清除
  if (typeof event.building === 'string') {
    data.building = event.building.trim().slice(0, 16)
  }

  // 允许空资料（「先跳过」路径）：仅更新 updatedAt，标志用户看过本页；
  // 必填校验在客户端 onSaveTap（至少昵称或头像，或点跳过），服务端不重复拒绝
  const updated = await db.collection('users').where({ openid: OPENID }).update({ data })
  if (!updated.stats || updated.stats.updated === 0) {
    return { ok: false, msg: '用户档案不存在，请重启小程序重新登录' }
  }

  return { ok: true, msg: '已保存' }
}
