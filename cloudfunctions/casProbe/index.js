// casProbe — 预留交易幂等/并发真实业务接口回归探针（M2 补项修复验证用）
// 运行方式：小程序客户端直调 {action:'case1'..'case6'}，每个 case 自建 fixture、自清理、互不依赖。
// 双身份经 item 云函数的 E2E 身份注入钩子（config/e2e 密钥 + e2e- 前缀 openid）驱动真实业务接口。
const cloud = require('wx-server-sdk')
const crypto = require('crypto')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const SELLER = 'e2e-seller-s'
const A = 'e2e-buyer-a'
const B = 'e2e-buyer-b'
const NOW = () => Date.now()

// 读取（必要时生成）E2E 注入密钥，存云端 config/e2e，不进代码库
async function e2eKey() {
  try {
    const cfg = (await db.collection('config').doc('e2e').get()).data
    if (cfg && cfg.key) return cfg.key
  } catch (e) {}
  const key = crypto.randomBytes(24).toString('hex')
  try {
    await db.collection('config').add({ data: { _id: 'e2e', key, createdAt: NOW() } })
  } catch (e) {
    await db.collection('config').doc('e2e').update({ data: { key } })
  }
  return key
}

// 以指定 e2e 身份调用真实 item 业务接口
async function callItem(key, as, data) {
  const res = await cloud.callFunction({
    name: 'item',
    data: Object.assign({ __e2eKey: key, __asOpenid: as }, data),
  })
  return res.result
}
async function callChat(key, as, data) {
  const res = await cloud.callFunction({
    name: 'chat',
    data: Object.assign({ __e2eKey: key, __asOpenid: as }, data),
  })
  return res.result
}

async function addItem(title) {
  const now = NOW()
  const add = await db.collection('items').add({
    data: {
      openid: SELLER, title, desc: 'e2e fixture', category: '其他', condition: '九成新',
      price: 100, free: false, images: ['cloud://e2e-fake.jpg'], status: 'onsale',
      hidden: false, hiddenReason: '', reportCount: 0, createdAt: now, updatedAt: now,
    },
  })
  return add._id
}
async function apply(key, itemId, as) {
  const r = await callItem(key, as, { action: 'reserveApply', itemId })
  if (!r.ok) throw new Error('apply failed: ' + r.msg)
  return r.data.reservationId
}
async function confirm(key, rid) {
  const r = await callItem(key, SELLER, { action: 'reserveRespond', reservationId: rid, accept: true })
  if (!r.ok) throw new Error('confirm failed: ' + r.msg)
}
async function msgCount(chatId) {
  const c = await db.collection('messages').where({ chatId }).count()
  return c.total
}
async function getRid(rid) { return (await db.collection('reservations').doc(rid).get()).data }
async function getItem(id) { return (await db.collection('items').doc(id).get()).data }

// fixture 清理：按物品 ID 删 items/reservations，按会话删 messages/chats
async function cleanup(itemIds) {
  if (!itemIds.length) return
  await db.collection('items').where({ _id: _.in(itemIds) }).remove()
  await db.collection('reservations').where({ itemId: _.in(itemIds) }).remove()
  const chats = await db.collection('chats').where({ itemId: _.in(itemIds) }).get()
  const chatIds = chats.data.map((c) => c._id)
  if (chatIds.length) {
    await db.collection('messages').where({ chatId: _.in(chatIds) }).remove()
    await db.collection('chats').where({ _id: _.in(chatIds) }).remove()
  }
}

function wrap(name, fn, opts) {
  return async () => {
    const R = []
    const a = (n, cond, extra) => { R.push({ name: n, pass: !!cond, extra: extra === undefined ? null : extra }); }
    const itemIds = []
    let err = null, data = null
    try { data = await fn(a, itemIds) } catch (e) { err = e.errMsg || e.message || String(e) }
    // 准备段（keep=true）保留 fixture 给验证段，由验证段统一清理
    if (!(opts && opts.keep)) {
      try { await cleanup(itemIds) } catch (e) { a('cleanup.error', false, e.message) }
    }
    return { ok: !err && R.every((x) => x.pass), case: name, error: err, asserts: R, data: data || null }
  }
}

exports.main = async (event) => {
  const key = await e2eKey()
  const action = event.action

  if (action === 'init') {
    return { ok: true, keyConfigured: true }
  }

  // purge — 清理历史遗留的 E2E fixture（按卖家 openid 圈定，绝不触碰真实用户数据）
  if (action === 'purge') {
    const orphans = await db.collection('items').where({ openid: SELLER }).get()
    await cleanup(orphans.data.map((x) => x._id))
    return { ok: true, removed: orphans.data.length }
  }

  // case1 双买家竞争：并发确认恰一人胜，败者申请 closed + 通知
  if (action === 'case1') return wrap('case1-competition', async (a, itemIds) => {
    const it = await addItem('E2E 竞争物品'); itemIds.push(it)
    const ridA = await apply(key, it, A)
    const ridB = await apply(key, it, B)
    const [ra, rb] = await Promise.all([
      callItem(key, SELLER, { action: 'reserveRespond', reservationId: ridA, accept: true }),
      callItem(key, SELLER, { action: 'reserveRespond', reservationId: ridB, accept: true }),
    ])
    const wins = [ra, rb].filter((x) => x.ok === true)
    a('dual.exactlyOneWinner', wins.length === 1, { okA: ra.ok, okB: rb.ok })
    const itDoc = await getItem(it)
    const winnerRid = ra.ok ? ridA : ridB
    a('dual.lockBoundToWinner', itDoc.status === 'reserved' && itDoc.reservationId === winnerRid, itDoc.reservationId)
    const loserRid = ra.ok ? ridB : ridA
    const loser = await getRid(loserRid)
    a('dual.loserClosed', loser.status === 'closed' && loser.closedReason === '卖家已预留给其他买家', loser.status)
    const winner = await getRid(winnerRid)
    a('dual.winnerActive', winner.status === 'active' && winner.lockedUntil > 0, winner.status)
  })()

  // case2 锁定后故障重试：模拟「CAS 锁完商品后进程中断」残态 → 业务接口续跑恢复，重试不重复通知
  if (action === 'case2') return wrap('case2-idempotent-resume', async (a, itemIds) => {
    const it = await addItem('E2E 幂等恢复物品'); itemIds.push(it)
    const ridA = await apply(key, it, A)
    const ridB = await apply(key, it, B)
    const rDoc = await getRid(ridA)
    // 构造中断残态：商品已按 ridA 锁定，但申请仍是 pending（卡片也未更新）
    await db.collection('items').doc(it).update({
      data: { status: 'reserved', reservationId: ridA, reservedBy: A, reservedUntil: NOW() + 48 * 3600e3 },
    })
    const before = await msgCount(rDoc.chatId)
    // 第一次确认（续跑）：应成功，补齐申请置 active + 关闭他人 + 发一次确认通知
    const r1 = await callItem(key, SELLER, { action: 'reserveRespond', reservationId: ridA, accept: true })
    a('resume.firstOk', r1.ok === true, r1.msg)
    const afterFirst = await getRid(ridA)
    a('resume.activeNow', afterFirst.status === 'active' && afterFirst.lockedUntil > 0, afterFirst.status)
    const loserB = await getRid(ridB)
    a('resume.loserClosed', loserB.status === 'closed', loserB.status)
    const midCount = await msgCount(rDoc.chatId)
    a('resume.notifyOnce', midCount === before + 1, { before, midCount })
    // 重试同一次确认：幂等，通知数不变
    const r2 = await callItem(key, SELLER, { action: 'reserveRespond', reservationId: ridA, accept: true })
    a('resume.retryOk', r2.ok === true, r2.msg)
    const afterRetry = await msgCount(rDoc.chatId)
    a('resume.retryNoDupNotify', afterRetry === midCount, { midCount, afterRetry })
    const itDoc = await getItem(it)
    a('resume.lockIntact', itDoc.status === 'reserved' && itDoc.reservationId === ridA, itDoc.reservationId)
  })()

  // case3a 旧取消请求准备段：锁定→取消→重新锁定（不清理，返回句柄给 3b）
  if (action === 'case3a') return wrap('case3a-stale-setup', async (a, itemIds) => {    const it = await addItem('E2E 迟到取消物品'); itemIds.push(it)
    const rid1 = await apply(key, it, A)
    await confirm(key, rid1)
    const c1 = await callItem(key, A, { action: 'reserveCancel', reservationId: rid1 })
    a('stale.firstCancelOk', c1.ok === true, c1.msg)
    const rid2 = await apply(key, it, A)
    await confirm(key, rid2)
    const locked = await getItem(it)
    a('stale.newLockBound', locked.status === 'reserved' && locked.reservationId === rid2, locked.reservationId)
    return { it, rid1, rid2 }
  }, { keep: true })()

  // case3b 迟到旧取消验证段：模拟旧申请残留 active（上次取消在途/中断），旧取消请求必须被预留 ID CAS 拒绝
  if (action === 'case3b') return wrap('case3b-stale-cancel', async (a, itemIds) => {
    const it = event.it, rid1 = event.rid1, rid2 = event.rid2
    if (!it || !rid1 || !rid2) throw new Error('缺少 case3a 句柄')
    itemIds.push(it)
    await db.collection('reservations').doc(rid1).update({ data: { status: 'active' } })
    const c2 = await callItem(key, A, { action: 'reserveCancel', reservationId: rid1 })
    a('stale.oldCancelRejected', c2.ok === false, c2.msg)
    const after = await getItem(it)
    a('stale.newLockSurvives', after.status === 'reserved' && after.reservationId === rid2 && after.reservedBy === A, after.reservationId)
    const r2doc = await getRid(rid2)
    a('stale.newReservationActive', r2doc.status === 'active', r2doc.status)
  })()

  // case4a 到期释放准备段：锁定→面交邀请→回写到期（不清理，返回句柄给 4b）
  if (action === 'case4a') return wrap('case4a-expiry-setup', async (a, itemIds) => {
    const it = await addItem('E2E 到期释放物品'); itemIds.push(it)
    const rid = await apply(key, it, A)
    await confirm(key, rid)
    const rDoc = await getRid(rid)
    const inv = await callChat(key, A, { action: 'meetInvite', chatId: rDoc.chatId, place: 'E2E花园', time: '明天14:00' })
    a('expiry.meetPending', inv.ok === true, inv.msg)
    await db.collection('items').doc(it).update({ data: { reservedUntil: NOW() - 1000 } })
    await db.collection('reservations').doc(rid).update({ data: { lockedUntil: NOW() - 1000 } })
    return { it, rid }
  }, { keep: true })()

  // case4b 到期释放验证段：兜底读取（detail 读路径懒过期）→ 物品重开/旧面交卡失效/可重新申请
  if (action === 'case4b') return wrap('case4b-expiry-lazy-read', async (a, itemIds) => {
    const it = event.it, rid = event.rid
    if (!it || !rid) throw new Error('缺少 case4a 句柄')
    itemIds.push(it)
    const rDoc = await getRid(rid)
    const chatId = rDoc.chatId
    const det = await callItem(key, A, { action: 'detail', itemId: it })
    a('expiry.detailOk', det.ok === true, det.msg)
    const itDoc = await getItem(it)
    a('expiry.itemReopened', itDoc.status === 'onsale' && !itDoc.reservationId && !itDoc.reservedBy, itDoc.status)
    const rAfter = await getRid(rid)
    a('expiry.reservationExpired', rAfter.status === 'expired', rAfter.status)
    const meets = await db.collection('messages').where({ chatId, type: 'meet' }).get()
    a('expiry.oldMeetInvalid', meets.data.length > 0 && meets.data.every((m) => m.meet.status === 'declined'), meets.data.map((m) => m.meet.status))
    const chatDoc = (await db.collection('chats').doc(chatId).get()).data
    a('expiry.chatMeetStatus', chatDoc.meetStatus === 'declined', chatDoc.meetStatus)
    const re = await callItem(key, B, { action: 'reserveApply', itemId: it })
    a('expiry.reopenAcceptsApply', re.ok === true, re.msg)
  })()

  // case5a 定时清扫准备段：锁定→面交邀请→回写到期（不清理，返回句柄给 5b）
  if (action === 'case5a') return wrap('case5a-sweeper-setup', async (a, itemIds) => {
    const it = await addItem('E2E 清扫物品'); itemIds.push(it)
    const rid = await apply(key, it, A)
    await confirm(key, rid)
    const rDoc = await getRid(rid)
    const inv = await callChat(key, A, { action: 'meetInvite', chatId: rDoc.chatId, place: 'E2E东门', time: '周五18:00' })
    a('sweeper.meetPending', inv.ok === true, inv.msg)
    await db.collection('items').doc(it).update({ data: { reservedUntil: NOW() - 1000 } })
    await db.collection('reservations').doc(rid).update({ data: { lockedUntil: NOW() - 1000 } })
    return { it, rid }
  }, { keep: true })()

  // case5b 定时函数直调：sweeper 主动释放到期预留 + 关闭面交卡（与 case4 懒过期读取是两项独立证据）
  if (action === 'case5b') return wrap('case5b-sweeper-direct', async (a, itemIds) => {
    const it = event.it, rid = event.rid
    if (!it || !rid) throw new Error('缺少 case5a 句柄')
    itemIds.push(it)
    const rDoc = await getRid(rid)
    const sw = await cloud.callFunction({ name: 'reserveSweeper', data: {} })
    const summary = sw.result && sw.result.summary
    a('sweeper.ran', sw.result && sw.result.ok === true, summary)
    a('sweeper.released', summary && summary.releasedActive >= 1, summary)
    const itDoc = await getItem(it)
    a('sweeper.itemReopened', itDoc.status === 'onsale' && !itDoc.reservationId, itDoc.status)
    const rAfter = await getRid(rid)
    a('sweeper.reservationExpired', rAfter.status === 'expired', rAfter.status)
    const meets = await db.collection('messages').where({ chatId: rDoc.chatId, type: 'meet' }).get()
    a('sweeper.meetClosed', meets.data.length > 0 && meets.data.every((m) => m.meet.status === 'declined'), meets.data.map((m) => m.meet.status))
  })()

  // case6 成交按预留 ID 终结：卖家标记成交后当前预留 done、物品 sold
  if (action === 'case6') return wrap('case6-mark-sold', async (a, itemIds) => {
    const it = await addItem('E2E 成交物品'); itemIds.push(it)
    const rid = await apply(key, it, A)
    await confirm(key, rid)
    const ms = await callItem(key, SELLER, { action: 'markSold', itemId: it, sold: true })
    a('sold.ok', ms.ok === true, ms.msg)
    const itDoc = await getItem(it)
    a('sold.itemSold', itDoc.status === 'sold', itDoc.status)
    const rAfter = await getRid(rid)
    a('sold.reservationDone', rAfter.status === 'done', rAfter.status)
  })()

  // heartbeat — 读取 sweeper 心跳（验证定时触发器是否真实挂载并触发）
  if (action === 'heartbeat') {
    try {
      const h = (await db.collection('config').doc('sweeperHeartbeat').get()).data
      return { ok: true, heartbeat: h }
    } catch (e) {
      return { ok: false, msg: 'no heartbeat yet' }
    }
  }

  return { ok: false, msg: '未知 action: ' + action }
}
