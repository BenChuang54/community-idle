// cloudfunctions/reserveSweeper/index.js — 预留定时清扫（M2 补项）
// 主动过期兜底：pending 超过 24h → expired；active 超过 48h（lockedUntil）→ 释放物品回在售。
// 正确性不依赖本函数：item 云函数 list/detail/apply 均有懒过期校验，本函数只负责主动及时释放+通知。
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

async function pushMsg(chatId, from, text) {
  if (!chatId) return
  const now = Date.now()
  try {
    await db.collection('messages').add({ data: { chatId, from, type: 'text', text, imageFileID: '', meet: null, createdAt: now } })
    await db.collection('chats').doc(chatId).update({ data: { lastMsg: { type: 'text', text, at: now }, updatedAt: now } })
  } catch (e) {}
}

exports.main = async (event) => {
  const now = Date.now()
  const summary = { expiredPending: 0, releasedActive: 0, errors: [] }

  // 心跳：记录执行来源（Timer=定时触发器触发 / direct=手动直调），供触发器挂载验证用
  const source = event && event.Type === 'Timer' ? 'timer:' + (event.TriggerName || '?') : 'direct'
  let hbError = null
  try {
    // 注意：update 对不存在的文档不抛错、只返回 updated:0，须按返回值走兜底 add
    const hb = await db.collection('config').doc('sweeperHeartbeat').update({ data: { lastRun: now, source, updatedAt: now } })
    if (!(hb.stats && hb.stats.updated === 1)) {
      await db.collection('config').add({ data: { _id: 'sweeperHeartbeat', lastRun: now, source, updatedAt: now } })
    }
  } catch (e) {
    hbError = e.errMsg || e.message || String(e)
  }
  if (hbError) summary.heartbeatError = hbError

  // 1) pending 超时 → expired（未锁定，无需动 items）
  try {
    const pend = await db.collection('reservations').where({ status: 'pending', expiresAt: _.lt(now) }).limit(100).get()
    for (const r of pend.data) {
      await db.collection('reservations').doc(r._id).update({ data: { status: 'expired', closedAt: now } })
      await pushMsg(r.chatId, r.buyer, '预留申请已过期（24小时未确认）')
      summary.expiredPending++
    }
  } catch (e) {
    summary.errors.push('pending: ' + (e.errMsg || e.message))
  }

  // 2) active 超时 → 释放物品（CAS 绑定预留 ID 防并发/防误伤新预留）+ 关闭面交卡 + 通知
  try {
    const act = await db.collection('reservations').where({ status: 'active', lockedUntil: _.lt(now) }).limit(100).get()
    for (const r of act.data) {
      const rel = await db
        .collection('items')
        .where({ _id: r.itemId, status: 'reserved', reservationId: r._id })
        .update({ data: { status: 'onsale', reservationId: '', reservedBy: '', reservedUntil: 0, updatedAt: now } })
      // 预留置 expired 走条件更新：并发清扫/懒过期先行处理时不重复通知
      const done = await db
        .collection('reservations')
        .where({ _id: r._id, status: 'active' })
        .update({ data: { status: 'expired', closedAt: now, closedReason: '预留到期' } })
      if (done.stats && done.stats.updated === 1) {
        // 面交卡清理不依赖本次是否亲手释放物品：懒过期先行释放但清理中断时，此处补做
        try {
          const meets = await db.collection('messages').where({ chatId: r.chatId, type: 'meet', 'meet.status': 'pending' }).get()
          for (const m of meets.data) await db.collection('messages').doc(m._id).update({ data: { 'meet.status': 'declined' } })
          if (meets.data.length) await db.collection('chats').doc(r.chatId).update({ data: { meetStatus: 'declined', updatedAt: now } })
        } catch (e) {
          summary.errors.push('meets: ' + (e.errMsg || e.message))
        }
        await pushMsg(r.chatId, r.buyer, '预留已到期（48小时），物品重新开放')
        summary.releasedActive++
      }
    }
  } catch (e) {
    summary.errors.push('active: ' + (e.errMsg || e.message))
  }

  return { ok: true, summary }
}
