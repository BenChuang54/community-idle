// casProbe — 预留交易幂等/并发真实业务接口回归探针（M2 补项修复验证用，临时基建，交付前停用）
// 运行方式：小程序客户端直调 {action:'caseN..'}，每个 case 自建 fixture、自清理、互不依赖；
// 长链路 case 拆 a(准备)/b/c(验证) 段适配 casProbe 3s 超时。双身份经 item/chat 的 E2E 身份注入钩子驱动。
const cloud = require('wx-server-sdk')
const crypto = require('crypto')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const SELLER = 'e2e-seller-s'
const A = 'e2e-buyer-a'
const B = 'e2e-buyer-b'
const NOW = () => Date.now()
const CONFIRM_TEXT = '卖家确认预留，48 小时内有效，请在预留期内面交'
const LOSE_TEXT = '卖家已预留给其他买家'
const EXPIRED_TEXT = '预留已到期，物品重新开放'

// 通知恰一次的确定性 _id 生成（与 item/sweeper 内实现同算法：毫秒级锚点直拼，无分桶）
function ntfMsgId(chatId, from, text, since) {
  return 'ntf-' + crypto.createHash('sha1').update(chatId + '|' + from + '|' + text + '|' + since).digest('hex')
}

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

// 以指定 e2e 身份调用真实业务接口
async function callItem(key, as, data) {
  const res = await cloud.callFunction({ name: 'item', data: Object.assign({ __e2eKey: key, __asOpenid: as }, data) })
  return res.result
}
async function callChat(key, as, data) {
  const res = await cloud.callFunction({ name: 'chat', data: Object.assign({ __e2eKey: key, __asOpenid: as }, data) })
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
// 统计会话内指定来源+文本的消息数（通知恰一次断言用）
async function countMsgs(chatId, from, text) {
  const c = await db.collection('messages').where({ chatId, from, text }).count()
  return c.total
}
// 读预留卡当前状态
async function cardStatus(rid) {
  const r = await getRid(rid)
  if (!r || !r.cardMsgId) return null
  const m = (await db.collection('messages').doc(r.cardMsgId).get()).data
  return m && m.reserve ? m.reserve.status : null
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

  // init — 附带核查：机制上线前遗留的真实用户进行中预留（旧随机 _id 消息，理论重试重复风险面）
  if (action === 'init') {
    let legacy = 0
    try {
      const act = await db.collection('reservations').where({ status: _.in(['pending', 'active']) }).limit(100).get()
      legacy = act.data.filter((r) => !String(r.buyer || '').startsWith('e2e-') && !String(r.seller || '').startsWith('e2e-')).length
    } catch (e) {}
    return { ok: true, keyConfigured: true, legacyActiveReservations: legacy }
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

  // case2 锁定后故障重试（中断点①）：CAS 锁完商品但申请仍 pending → 续跑恢复，重试不重复通知
  if (action === 'case2a') return wrap('case2a-resume-setup', async (a, itemIds) => {
    const it = await addItem('E2E 幂等恢复物品'); itemIds.push(it)
    const ridA = await apply(key, it, A)
    const ridB = await apply(key, it, B)
    const rDoc = await getRid(ridA)
    const deadline = NOW() + 48 * 3600e3
    await db.collection('items').doc(it).update({ data: { status: 'reserved', reservationId: ridA, reservedBy: A, reservedUntil: deadline } })
    const before = await msgCount(rDoc.chatId)
    return { it, ridA, ridB, before, deadline }
  }, { keep: true })()

  if (action === 'case2b') return wrap('case2b-resume-verify', async (a, itemIds) => {
    const { it, ridA, ridB, before, deadline } = event
    if (!it) throw new Error('缺少 case2a 句柄')
    itemIds.push(it)
    const rDoc = await getRid(ridA)
    const r1 = await callItem(key, SELLER, { action: 'reserveRespond', reservationId: ridA, accept: true })
    a('resume.firstOk', r1.ok === true, r1.msg)
    a('resume.deadlinePreserved', r1.ok && r1.data && r1.data.lockedUntil === deadline, r1.data && r1.data.lockedUntil)
    const afterFirst = await getRid(ridA)
    a('resume.activeNow', afterFirst.status === 'active' && afterFirst.lockedUntil > 0, afterFirst.status)
    const loserB = await getRid(ridB)
    a('resume.loserClosed', loserB.status === 'closed', loserB.status)
    const midCount = await msgCount(rDoc.chatId)
    a('resume.notifyOnce', midCount === before + 1, { before, midCount })
    const r2 = await callItem(key, SELLER, { action: 'reserveRespond', reservationId: ridA, accept: true })
    a('resume.retryOk', r2.ok === true, r2.msg)
    const afterRetry = await msgCount(rDoc.chatId)
    a('resume.retryNoDupNotify', afterRetry === midCount, { midCount, afterRetry })
    const itDoc = await getItem(it)
    a('resume.lockIntact', itDoc.status === 'reserved' && itDoc.reservationId === ridA, itDoc.reservationId)
  })()

  // case3 旧取消请求无法释放新预留 + 同会话两轮同文确认事件互不影响（两条确认通知都应在）
  if (action === 'case3a') return wrap('case3a-stale-setup', async (a, itemIds) => {
    const it = await addItem('E2E 迟到取消物品'); itemIds.push(it)
    const rid1 = await apply(key, it, A)
    await confirm(key, rid1)
    const r1doc = await getRid(rid1)
    const c1 = await callItem(key, A, { action: 'reserveCancel', reservationId: rid1 })
    a('stale.firstCancelOk', c1.ok === true, c1.msg)
    const rid2 = await apply(key, it, A)
    await confirm(key, rid2)
    const locked = await getItem(it)
    a('stale.newLockBound', locked.status === 'reserved' && locked.reservationId === rid2, locked.reservationId)
    const r2doc = await getRid(rid2)
    a('stale.sameChatDoubleEvent', (await countMsgs(r2doc.chatId, SELLER, CONFIRM_TEXT)) === 2, { chatId: r2doc.chatId })
    return { it, rid1, rid2 }
  }, { keep: true })()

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

  // case4 到期重新开放 + 旧面交卡失效（兜底读取=懒过期读路径）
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

  // case5 定时函数直调（与 case4 懒过期读取是两项独立证据）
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

  // case6 成交按预留 ID 终结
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

  // case7 阶段注入·确认中断点②：申请已置 active，卡片/确认通知/关闭他人全未做 → 重试补齐且截止时间不重算
  if (action === 'case7a') return wrap('case7a-stage2-setup', async (a, itemIds) => {
    const it = await addItem('E2E 中断点2物品'); itemIds.push(it)
    const ridA = await apply(key, it, A)
    const ridB = await apply(key, it, B)
    const ridC = await apply(key, it, B + 'x')
    const deadline = NOW() + 48 * 3600e3
    await db.collection('items').doc(it).update({ data: { status: 'reserved', reservationId: ridA, reservedBy: A, reservedUntil: deadline } })
    await db.collection('reservations').doc(ridA).update({ data: { status: 'active', confirmedAt: NOW(), lockedUntil: deadline } })
    return { it, ridA, ridB, ridC, deadline }
  }, { keep: true })()

  if (action === 'case7b') return wrap('case7b-stage2-resume', async (a, itemIds) => {
    const { it, ridA, ridB, ridC, deadline } = event
    if (!it || !ridA) throw new Error('缺少 case7a 句柄')
    itemIds.push(it)
    const rA0 = await getRid(ridA)
    const r = await callItem(key, SELLER, { action: 'reserveRespond', reservationId: ridA, accept: true })
    a('stage2.respondOk', r.ok === true, r.msg)
    a('stage2.deadlinePreserved', r.ok && r.data && r.data.lockedUntil === deadline, { want: deadline, got: r.data && r.data.lockedUntil })
    const itDoc = await getItem(it)
    a('stage2.itemDeadlineSame', itDoc.reservedUntil === deadline, itDoc.reservedUntil)
    const rA = await getRid(ridA)
    a('stage2.resDeadlineSame', rA.lockedUntil === deadline, rA.lockedUntil)
    const rB = await getRid(ridB)
    const rC = await getRid(ridC)
    a('stage2.othersClosed', rB.status === 'closed' && rC.status === 'closed', { B: rB.status, C: rC.status })
    a('stage2.sellerMsgOnce', (await countMsgs(rA0.chatId, SELLER, CONFIRM_TEXT)) === 1)
    a('stage2.bNotifiedOnce', (await countMsgs(rB.chatId, B, LOSE_TEXT)) === 1)
    a('stage2.cNotifiedOnce', (await countMsgs(rC.chatId, B + 'x', LOSE_TEXT)) === 1)
    a('stage2.bCardClosed', (await cardStatus(ridB)) === 'closed', await cardStatus(ridB))
    return { counts: { a: await countMsgs(rA0.chatId, SELLER, CONFIRM_TEXT), b: await countMsgs(rB.chatId, B, LOSE_TEXT), c: await countMsgs(rC.chatId, B + 'x', LOSE_TEXT) }, it, ridA, ridB, ridC, deadline }
  }, { keep: true })()

  if (action === 'case7c') return wrap('case7c-stage2-retry', async (a, itemIds) => {
    const { counts, it, ridA, ridB, ridC, deadline } = event
    if (!counts) throw new Error('缺少 case7b 句柄')
    itemIds.push(it)
    const rA0 = await getRid(ridA)
    const rB = await getRid(ridB)
    const rC = await getRid(ridC)
    const r2 = await callItem(key, SELLER, { action: 'reserveRespond', reservationId: ridA, accept: true })
    a('stage2.retryOk', r2.ok === true, r2.msg)
    a('stage2.retryDeadlineSame', r2.ok && r2.data && r2.data.lockedUntil === deadline, r2.data && r2.data.lockedUntil)
    a('stage2.retryNoDupA', (await countMsgs(rA0.chatId, SELLER, CONFIRM_TEXT)) === counts.a, counts.a)
    a('stage2.retryNoDupB', (await countMsgs(rB.chatId, B, LOSE_TEXT)) === counts.b, counts.b)
    a('stage2.retryNoDupC', (await countMsgs(rC.chatId, B + 'x', LOSE_TEXT)) === counts.c, counts.c)
  })()

  // case8 阶段注入·确认中断点③：他人已关闭但卡片/通知未发 → 重试补发且不重复
  if (action === 'case8a') return wrap('case8a-stage3-setup', async (a, itemIds) => {
    const it = await addItem('E2E 中断点3物品'); itemIds.push(it)
    const ridA = await apply(key, it, A)
    const ridB = await apply(key, it, B)
    const deadline = NOW() + 48 * 3600e3
    await db.collection('items').doc(it).update({ data: { status: 'reserved', reservationId: ridA, reservedBy: A, reservedUntil: deadline } })
    await db.collection('reservations').doc(ridA).update({ data: { status: 'active', confirmedAt: NOW(), lockedUntil: deadline } })
    await db.collection('reservations').doc(ridB).update({ data: { status: 'closed', closedAt: NOW(), closedReason: LOSE_TEXT } })
    return { it, ridA, ridB, deadline }
  }, { keep: true })()

  if (action === 'case8b') return wrap('case8b-stage3-resume', async (a, itemIds) => {
    const { it, ridA, ridB, deadline } = event
    if (!it || !ridA) throw new Error('缺少 case8a 句柄')
    itemIds.push(it)
    const rA0 = await getRid(ridA)
    const rB0 = await getRid(ridB)
    const r = await callItem(key, SELLER, { action: 'reserveRespond', reservationId: ridA, accept: true })
    a('stage3.respondOk', r.ok === true, r.msg)
    a('stage3.deadlinePreserved', r.ok && r.data && r.data.lockedUntil === deadline, r.data && r.data.lockedUntil)
    a('stage3.bCardClosed', (await cardStatus(ridB)) === 'closed', await cardStatus(ridB))
    a('stage3.bNotifiedOnce', (await countMsgs(rB0.chatId, B, LOSE_TEXT)) === 1)
    a('stage3.sellerMsgOnce', (await countMsgs(rA0.chatId, SELLER, CONFIRM_TEXT)) === 1)
    return { counts: { b: await countMsgs(rB0.chatId, B, LOSE_TEXT), a: await countMsgs(rA0.chatId, SELLER, CONFIRM_TEXT) }, it, ridA, ridB, deadline }
  }, { keep: true })()

  if (action === 'case8c') return wrap('case8c-stage3-retry', async (a, itemIds) => {
    const { counts, it, ridA, ridB, deadline } = event
    if (!counts) throw new Error('缺少 case8b 句柄')
    itemIds.push(it)
    const rA0 = await getRid(ridA)
    const rB0 = await getRid(ridB)
    const r2 = await callItem(key, SELLER, { action: 'reserveRespond', reservationId: ridA, accept: true })
    a('stage3.retryOk', r2.ok === true, r2.msg)
    a('stage3.retryDeadlineSame', r2.ok && r2.data && r2.data.lockedUntil === deadline, r2.data && r2.data.lockedUntil)
    a('stage3.retryNoDupB', (await countMsgs(rB0.chatId, B, LOSE_TEXT)) === counts.b, counts.b)
    a('stage3.retryNoDupA', (await countMsgs(rA0.chatId, SELLER, CONFIRM_TEXT)) === counts.a, counts.a)
  })()

  // case9 阶段注入·懒过期清理中断：物品已被释放但预留仍 active、面交卡未清理 → 读路径恢复
  if (action === 'case9a') return wrap('case9a-lazy-crash-setup', async (a, itemIds) => {
    const it = await addItem('E2E 清理中断物品'); itemIds.push(it)
    const rid = await apply(key, it, A)
    await confirm(key, rid)
    const rDoc = await getRid(rid)
    const inv = await callChat(key, A, { action: 'meetInvite', chatId: rDoc.chatId, place: 'E2E南门', time: '周日10:00' })
    a('lazy.meetPending', inv.ok === true, inv.msg)
    await db.collection('items').doc(it).update({ data: { status: 'onsale', reservationId: '', reservedBy: '', reservedUntil: 0 } })
    await db.collection('reservations').doc(rid).update({ data: { lockedUntil: NOW() - 1000 } })
    return { it, rid }
  }, { keep: true })()

  if (action === 'case9b') return wrap('case9b-lazy-crash-recover', async (a, itemIds) => {
    const it = event.it, rid = event.rid
    if (!it || !rid) throw new Error('缺少 case9a 句柄')
    itemIds.push(it)
    const rDoc0 = await getRid(rid)
    const det = await callItem(key, A, { action: 'detail', itemId: it })
    a('lazy.detailOk', det.ok === true, det.msg)
    const detMine = det.ok && det.data && det.data.reserve && det.data.reserve.mine
    a('lazy.recoveredExpired', !!(detMine && detMine.status === 'expired'), detMine && detMine.status)
    const rAfter = await getRid(rid)
    a('lazy.docExpired', rAfter.status === 'expired', rAfter.status)
    const meets = await db.collection('messages').where({ chatId: rDoc0.chatId, type: 'meet' }).get()
    a('lazy.meetCleaned', meets.data.length > 0 && meets.data.every((m) => m.meet.status === 'declined'), meets.data.map((m) => m.meet.status))
    const chatDoc = (await db.collection('chats').doc(rDoc0.chatId).get()).data
    a('lazy.chatMeetStatus', chatDoc.meetStatus === 'declined', chatDoc.meetStatus)
    const itDoc = await getItem(it)
    a('lazy.itemStillOnsale', itDoc.status === 'onsale', itDoc.status)
  })()

  // case10 并发重试通知去重：同一确认三发并发（查重窗口竞态），通知仍须恰一次
  if (action === 'case10a') return wrap('case10a-concurrent-setup', async (a, itemIds) => {
    const it = await addItem('E2E 并发通知物品'); itemIds.push(it)
    const ridA = await apply(key, it, A)
    const ridB = await apply(key, it, B)
    const deadline = NOW() + 48 * 3600e3
    await db.collection('items').doc(it).update({ data: { status: 'reserved', reservationId: ridA, reservedBy: A, reservedUntil: deadline } })
    await db.collection('reservations').doc(ridA).update({ data: { status: 'active', confirmedAt: NOW(), lockedUntil: deadline } })
    return { it, ridA, ridB, deadline }
  }, { keep: true })()

  if (action === 'case10b') return wrap('case10b-concurrent-dedupe', async (a, itemIds) => {
    const { it, ridA, ridB, deadline } = event
    if (!it) throw new Error('缺少 case10a 句柄')
    itemIds.push(it)
    const rA0 = await getRid(ridA)
    const rB = await getRid(ridB)
    const rs = await Promise.all([
      callItem(key, SELLER, { action: 'reserveRespond', reservationId: ridA, accept: true }),
      callItem(key, SELLER, { action: 'reserveRespond', reservationId: ridA, accept: true }),
      callItem(key, SELLER, { action: 'reserveRespond', reservationId: ridA, accept: true }),
    ])
    a('concurrent.allOk', rs.every((x) => x.ok === true), rs.map((x) => x.msg))
    a('concurrent.deadlineSame', rs.every((x) => x.ok && x.data && x.data.lockedUntil === deadline), deadline)
    a('concurrent.sellerMsgOnce', (await countMsgs(rA0.chatId, SELLER, CONFIRM_TEXT)) === 1)
    a('concurrent.bNotifiedOnce', (await countMsgs(rB.chatId, B, LOSE_TEXT)) === 1)
    a('concurrent.bCardClosed', (await cardStatus(ridB)) === 'closed', await cardStatus(ridB))
  })()

  // case11 到期已置 expired 但清理中断（无 cleanupDone）：读路径恢复 + sweeper 补扫均不重复通知
  if (action === 'case11a') return wrap('case11a-expired-crash-setup', async (a, itemIds) => {
    const it = await addItem('E2E 过期清理中断物品'); itemIds.push(it)
    const rid = await apply(key, it, A)
    await confirm(key, rid)
    const rDoc = await getRid(rid)
    const inv = await callChat(key, A, { action: 'meetInvite', chatId: rDoc.chatId, place: 'E2E北门', time: '周六09:00' })
    a('exp.meetPending', inv.ok === true, inv.msg)
    await db.collection('items').doc(it).update({ data: { status: 'onsale', reservationId: '', reservedBy: '', reservedUntil: 0 } })
    await db.collection('reservations').doc(rid).update({ data: { status: 'expired', closedAt: NOW(), closedReason: '预留到期', lockedUntil: NOW() - 1000 } })
    return { it, rid }
  }, { keep: true })()

  if (action === 'case11b') return wrap('case11b-expired-crash-recover', async (a, itemIds) => {
    const it = event.it, rid = event.rid
    if (!it || !rid) throw new Error('缺少 case11a 句柄')
    itemIds.push(it)
    const rDoc0 = await getRid(rid)
    const det = await callItem(key, A, { action: 'detail', itemId: it })
    a('exp.detailOk', det.ok === true, det.msg)
    const rAfter = await getRid(rid)
    a('exp.docExpired', rAfter.status === 'expired', rAfter.status)
    a('exp.cleanupDoneMarked', rAfter.cleanupDone === true, rAfter.cleanupDone)
    a('exp.notifiedOnce', (await countMsgs(rDoc0.chatId, A, EXPIRED_TEXT)) === 1)
    a('exp.cardExpired', (await cardStatus(rid)) === 'expired', await cardStatus(rid))
    const meets = await db.collection('messages').where({ chatId: rDoc0.chatId, type: 'meet' }).get()
    a('exp.meetCleaned', meets.data.length > 0 && meets.data.every((m) => m.meet.status === 'declined'), meets.data.map((m) => m.meet.status))
    const chatDoc = (await db.collection('chats').doc(rDoc0.chatId).get()).data
    a('exp.chatMeetDeclined', chatDoc.meetStatus === 'declined', chatDoc.meetStatus)
    return { it, rid }
  }, { keep: true })()

  if (action === 'case11c') return wrap('case11c-sweeper-no-dup', async (a, itemIds) => {
    const it = event.it, rid = event.rid
    if (!it || !rid) throw new Error('缺少 case11b 句柄')
    itemIds.push(it)
    const rDoc0 = await getRid(rid)
    const sw = await cloud.callFunction({ name: 'reserveSweeper', data: {} })
    a('exp.sweeperRan', sw.result && sw.result.ok === true, sw.result && sw.result.summary)
    a('exp.sweeperNoDup', (await countMsgs(rDoc0.chatId, A, EXPIRED_TEXT)) === 1)
    const rAfter = await getRid(rid)
    a('exp.stillClean', rAfter.cleanupDone === true, rAfter.cleanupDone)
  })()

  // case12 消息已写但响应丢失（写入成功后中断）：重试零重复、他人通知照常补齐
  if (action === 'case12a') return wrap('case12a-written-lost-setup', async (a, itemIds) => {
    const it = await addItem('E2E 已写丢失物品'); itemIds.push(it)
    const ridA = await apply(key, it, A)
    const ridB = await apply(key, it, B)
    const rA0 = await getRid(ridA)
    const deadline = NOW() + 48 * 3600e3
    const confirmedAt = NOW()
    await db.collection('items').doc(it).update({ data: { status: 'reserved', reservationId: ridA, reservedBy: A, reservedUntil: deadline } })
    await db.collection('reservations').doc(ridA).update({ data: { status: 'active', confirmedAt, lockedUntil: deadline } })
    const msgId = ntfMsgId(rA0.chatId, SELLER, CONFIRM_TEXT, confirmedAt)
    try {
      await db.collection('messages').add({ data: { _id: msgId, chatId: rA0.chatId, from: SELLER, type: 'text', text: CONFIRM_TEXT, imageFileID: '', meet: null, createdAt: NOW() } })
    } catch (e) {}
    return { it, ridA, ridB, deadline, chatId: rA0.chatId }
  }, { keep: true })()

  if (action === 'case12b') return wrap('case12b-written-lost-verify', async (a, itemIds) => {
    const { it, ridA, ridB, deadline, chatId } = event
    if (!it) throw new Error('缺少 case12a 句柄')
    itemIds.push(it)
    const r = await callItem(key, SELLER, { action: 'reserveRespond', reservationId: ridA, accept: true })
    a('lost.respondOk', r.ok === true, r.msg)
    a('lost.deadlinePreserved', r.ok && r.data && r.data.lockedUntil === deadline, r.data && r.data.lockedUntil)
    a('lost.sellerNoDup', (await countMsgs(chatId, SELLER, CONFIRM_TEXT)) === 1)
    const rB = await getRid(ridB)
    a('lost.otherClosed', rB.status === 'closed', rB.status)
    a('lost.otherNotifiedOnce', (await countMsgs(rB.chatId, B, LOSE_TEXT)) === 1)
    a('lost.otherCardClosed', (await cardStatus(ridB)) === 'closed', await cardStatus(ridB))
  })()

  // case13 摘要修复：消息已写入但会话 lastMsg 更新中断 → 重试补修摘要，且不重复通知
  if (action === 'case13a') return wrap('case13a-lastmsg-setup', async (a, itemIds) => {
    const it = await addItem('E2E 摘要修复物品'); itemIds.push(it)
    const ridA = await apply(key, it, A)
    const ridB = await apply(key, it, B)
    const rA0 = await getRid(ridA)
    const deadline = NOW() + 48 * 3600e3
    const confirmedAt = NOW()
    await db.collection('items').doc(it).update({ data: { status: 'reserved', reservationId: ridA, reservedBy: A, reservedUntil: deadline } })
    await db.collection('reservations').doc(ridA).update({ data: { status: 'active', confirmedAt, lockedUntil: deadline } })
    // 模拟残态：确认通知已按确定性 _id 写入（createdAt=t0），但会话摘要停留在更早的旧消息
    const msgId = ntfMsgId(rA0.chatId, SELLER, CONFIRM_TEXT, confirmedAt)
    const t0 = NOW() - 60000
    await db.collection('messages').add({ data: { _id: msgId, chatId: rA0.chatId, from: SELLER, type: 'text', text: CONFIRM_TEXT, imageFileID: '', meet: null, createdAt: t0 } })
    await db.collection('chats').doc(rA0.chatId).update({ data: { lastMsg: { type: 'text', text: '旧消息', at: t0 - 1000 } } })
    return { it, ridA, ridB, deadline, chatId: rA0.chatId, t0 }
  }, { keep: true })()

  if (action === 'case13b') return wrap('case13b-lastmsg-repair', async (a, itemIds) => {
    const { it, ridA, ridB, deadline, chatId, t0 } = event
    if (!it) throw new Error('缺少 case13a 句柄')
    itemIds.push(it)
    const r = await callItem(key, SELLER, { action: 'reserveRespond', reservationId: ridA, accept: true })
    a('lastmsg.respondOk', r.ok === true, r.msg)
    a('lastmsg.noDup', (await countMsgs(chatId, SELLER, CONFIRM_TEXT)) === 1)
    const chatDoc = (await db.collection('chats').doc(chatId).get()).data
    a('lastmsg.repairedText', !!(chatDoc.lastMsg && chatDoc.lastMsg.text === CONFIRM_TEXT), chatDoc.lastMsg)
    a('lastmsg.repairedAt', !!(chatDoc.lastMsg && chatDoc.lastMsg.at >= t0), { want: t0, got: chatDoc.lastMsg && chatDoc.lastMsg.at })
    const rB = await getRid(ridB)
    a('lastmsg.otherClosed', rB.status === 'closed', rB.status)
    a('lastmsg.otherNotifiedOnce', (await countMsgs(rB.chatId, B, LOSE_TEXT)) === 1)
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
