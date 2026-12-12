// cloudfunctions/reserveSweeper/index.js — 预留定时清扫（M2 补项）
// 主动过期兜底：pending 超过 24h → expired；active 超过 48h（lockedUntil）→ 释放物品回在售；
// expired 但清理中断（无 cleanupDone 标记）→ 补卡片/面交卡/通知。三段均可重复执行（幂等）。
// 正确性不依赖本函数：item 云函数 list/detail/apply 均有懒过期校验与读路径恢复，本函数只负责主动及时释放+通知。
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// 到期通知统一文本（与 item 云函数一致——同一事件多处补发靠同文同源去重）
const EXPIRED_TEXT = '预留已到期，物品重新开放'
const crypto = require('crypto')

// 通知恰一次（可恢复，与 item 云函数同机制）：消息本身即占坑——确定性 _id（含毫秒级事件锚点）直写消息，
// 去重只看 _id 存在性（同会话多次同文事件锚点毫秒值不同，互不影响）；冲突后回查存在性判定（与错误类型
// 无关）；消息已存在但会话摘要未更新（上次更新中断）→ 补修 lastMsg；真实写入失败向上抛可重试。
// since 与 item 恢复路径一致（均用 lockedUntil），同事件恰一次
async function pushMsgOnce(chatId, from, text, since) {
  if (!chatId) return
  const msgId = 'ntf-' + crypto.createHash('sha1').update(chatId + '|' + from + '|' + text + '|' + since).digest('hex')
  const findMsg = async () => {
    const res = await db.collection('messages').where({ _id: msgId }).limit(1).get()
    return res.data[0] || null
  }
  let msg = await findMsg()
  if (!msg) {
    try {
      const now = Date.now()
      await db.collection('messages').add({ data: { _id: msgId, chatId, from, type: 'text', text, imageFileID: '', meet: null, createdAt: now } })
      msg = { chatId, from, type: 'text', text, createdAt: now }
    } catch (e) {
      msg = await findMsg()
      if (!msg) throw e
    }
  }
  const chatDoc = (await db.collection('chats').doc(chatId).get()).data
  if (chatDoc && (!chatDoc.lastMsg || (chatDoc.lastMsg.at || 0) < msg.createdAt)) {
    await db.collection('chats').doc(chatId).update({ data: { lastMsg: { type: 'text', text, at: msg.createdAt }, updatedAt: Date.now() } })
  }
}

// 过期预留清理（幂等，可重复执行）：补卡片状态、关闭面交卡、补通知（恰一次）、打 cleanupDone 标记
async function cleanupExpiredReservation(r, now) {
  if (r.cardMsgId) {
    try { await db.collection('messages').doc(r.cardMsgId).update({ data: { ['reserve.status']: 'expired', ['reserve.lockedUntil']: r.lockedUntil || 0 } }) } catch (e) {}
  }
  try {
    const meets = await db.collection('messages').where({ chatId: r.chatId, type: 'meet', 'meet.status': 'pending' }).get()
    for (const m of meets.data) await db.collection('messages').doc(m._id).update({ data: { 'meet.status': 'declined' } })
    if (meets.data.length) await db.collection('chats').doc(r.chatId).update({ data: { meetStatus: 'declined', updatedAt: now } })
  } catch (e) {}
  // 去重锚点与 item 恢复路径一致（均用 lockedUntil）——同一到期事件两条路径命中同一坑位，恰一次
  await pushMsgOnce(r.chatId, r.buyer, EXPIRED_TEXT, r.lockedUntil)
  await db.collection('reservations').doc(r._id).update({ data: { cleanupDone: true } })
}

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
  const summary = { expiredPending: 0, releasedActive: 0, cleanedStale: 0, errors: [] }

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
      await db.collection('reservations').doc(r._id).update({ data: { cleanupDone: true } })
      summary.expiredPending++
    }
  } catch (e) {
    summary.errors.push('pending: ' + (e.errMsg || e.message))
  }

  // 2) active 超时 → 释放物品（CAS 绑定预留 ID 防并发/防误伤新预留）+ 清理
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
        // 清理不依赖本次是否亲手释放物品：懒过期先行释放但清理中断时，此处补做；再中断则段 3 补齐
        await cleanupExpiredReservation(r, now)
        summary.releasedActive++
      }
    }
  } catch (e) {
    summary.errors.push('active: ' + (e.errMsg || e.message))
  }

  // 3) expired 但清理未完成（上次中断残留）→ 补卡片/面交卡/通知（重复执行幂等：通知同文同源）
  try {
    const stale = await db.collection('reservations')
      .where({ status: 'expired', lockedUntil: _.lt(now), cleanupDone: _.neq(true) })
      .limit(100).get()
    for (const r of stale.data) {
      await cleanupExpiredReservation(r, now)
      summary.cleanedStale++
    }
  } catch (e) {
    summary.errors.push('stale: ' + (e.errMsg || e.message))
  }

  return { ok: true, summary }
}
