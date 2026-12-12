// cloudfunctions/item/index.js — 物品域：发布/列表(含搜索)/详情/我的发布/标记卖出/收藏
// 统一返回 {ok, msg, data}；M2 内容安全审核在客户端 utils/moderation 预检，服务端 msgSecCheck M3 接入
const cloud = require('wx-server-sdk')
const crypto = require('crypto')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const PAGE_SIZE = 20
const CATEGORIES = ['数码', '家电家具', '母婴玩具', '图书文具', '服饰鞋包', '运动户外', '厨房用品', '日用杂货', '其他']
const CONDITIONS = ['全新', '九成新', '八成新', '明显使用']

function fail(msg) {
  return { ok: false, msg, data: null }
}
function ok(data, msg) {
  return { ok: true, msg: msg || 'ok', data: data === undefined ? null : data }
}

// 列表项统一补展示辅助字段（客户端 timeText 由前端算，避免时区/时钟误差难对齐）
function decorate(item) {
  return item
}

// 批量补齐卖家昵称/头像/楼栋（item 卡 B7 与详情卖家卡 B3 展示用；无档案回退空串，一次 in 查询防 N+1）
async function attachSellers(items) {
  const openids = Array.from(new Set(items.map((it) => it.openid).filter(Boolean)))
  if (openids.length === 0) return
  const res = await db.collection('users').where({ openid: _.in(openids) }).limit(100).get()
  const byOpenid = {}
  for (const u of res.data) byOpenid[u.openid] = u
  for (const it of items) {
    const u = byOpenid[it.openid]
    it.nickname = (u && u.nickname) || ''
    it.avatarUrl = (u && u.avatarUrl) || ''
    it.building = (u && u.building) || ''
  }
}


// ---------- 预留交易（M2 补项）：申请 24h 有效，卖家确认后锁定 48h ----------
// 并发只锁一人：卖家确认走条件更新 CAS（where status=onsale → reserved），updated===1 才成功
// 到期释放：懒过期（list/detail/申请入口逐条校验）+ reserveSweeper 定时清扫，两层并存
const APPLY_TTL = 24 * 3600 * 1000
const LOCK_TTL = 48 * 3600 * 1000

// reservations 集合兜底建表（幂等）
async function ensureReservations() {
  try {
    await db.collection('reservations').count()
  } catch (e) {
    try { await db.createCollection('reservations') } catch (e2) {}
  }
}

// 打开（或复用）买家-卖家会话，逻辑对齐 chat.open
async function ensureChat(itemId, item, buyerOpenid) {
  const found = await db.collection('chats').where({ itemId, participants: buyerOpenid }).limit(1).get()
  if (found.data.length > 0) {
    const chat = found.data[0]
    await db.collection('chats').doc(chat._id).update({ data: { ['unread.' + buyerOpenid]: 0 } })
    return { chatId: chat._id, created: false }
  }
  const now = Date.now()
  const addRes = await db.collection('chats').add({
    data: {
      itemId,
      itemTitle: item.title,
      itemImage: (item.images && item.images[0]) || '',
      itemPrice: item.price,
      itemFree: !!item.free,
      buyer: { openid: buyerOpenid, nickname: '', avatarUrl: '' },
      seller: { openid: item.openid, nickname: item.nickname || '', avatarUrl: item.avatarUrl || '' },
      participants: [buyerOpenid, item.openid],
      lastMsg: { type: 'text', text: '', at: now },
      unread: {},
      meetStatus: 'none',
      createdAt: now,
      updatedAt: now,
    },
  })
  return { chatId: addRes._id, created: true }
}

// 会话内写消息（默认文本，extra 可覆盖 type/reserve 等），并回写 lastMsg
async function pushMsg(chatId, from, text, extra) {
  const now = Date.now()
  const data = Object.assign(
    { chatId, from, type: 'text', text, imageFileID: '', meet: null, createdAt: now },
    extra || {}
  )
  const add = await db.collection('messages').add({ data })
  await db
    .collection('chats')
    .doc(chatId)
    .update({ data: { lastMsg: { type: data.type, text, at: now }, updatedAt: now } })
  return add._id
}

// 预留申请卡状态同步（卡片随状态流转更新，双方聊天里即时可见）
async function updateReserveCard(r, status) {
  if (!r.cardMsgId || !r.chatId) return
  try {
    await db.collection('messages').doc(r.cardMsgId).update({
      data: { ['reserve.status']: status, ['reserve.lockedUntil']: r.lockedUntil || 0 },
    })
  } catch (e) {}
}

// 会话内未完结面交邀请统一关闭（预留取消/到期后不留脏 pending 卡）
async function closePendingMeets(chatId) {
  if (!chatId) return
  const res = await db.collection('messages').where({ chatId, type: 'meet', 'meet.status': 'pending' }).get()
  for (const m of res.data) {
    await db.collection('messages').doc(m._id).update({ data: { 'meet.status': 'declined' } })
  }
  if (res.data.length) {
    await db.collection('chats').doc(chatId).update({ data: { meetStatus: 'declined', updatedAt: Date.now() } })
  }
}

// 到期通知统一文本（恰一次去重的 key 之一，多处发送必须同文同源）
const EXPIRED_TEXT = '预留已到期，物品重新开放'

// 通知恰一次（可恢复）：消息本身即占坑——以确定性 _id（含毫秒级事件锚点）直接写消息，写入成功即已发送，
// 任意点中断不留残态。去重只看 _id 存在性：同会话多次同文事件锚点毫秒值不同，_id 不同互不影响；
// _id 冲突判定回查存在性（与错误类型无关，DB 错误不误判）；消息已存在但会话摘要未更新（上次更新中断）
// → 补修 lastMsg；真实写入失败向上抛可重试补发
async function pushMsgOnce(chatId, from, text, since) {
  if (!chatId) return
  if (!since) return pushMsg(chatId, from, text)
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
      if (!msg) throw e // 真实写入失败（非冲突）向上抛，调用方重试可补发
    }
  }
  // 摘要修复：会话 lastMsg 落后于本消息（写入成功但摘要更新中断）→ 补齐
  const chatDoc = (await db.collection('chats').doc(chatId).get()).data
  if (chatDoc && (!chatDoc.lastMsg || (chatDoc.lastMsg.at || 0) < msg.createdAt)) {
    await db.collection('chats').doc(chatId).update({ data: { lastMsg: { type: 'text', text, at: msg.createdAt }, updatedAt: Date.now() } })
  }
}

// 兜底恢复：到期预留的清理中断残留。两种残态均可恢复：
// ① active 已过锁定截止（物品已被他方释放）→ 条件更新终结后清理
// ② 已被上次调用置 expired 但卡片/通知/面交卡未完成（无 cleanupDone 标记）→ 直接补清理
async function recoverStaleReservation(r) {
  if (r.status === 'active') {
    const done = await db
      .collection('reservations')
      .where({ _id: r._id, status: 'active' })
      .update({ data: { status: 'expired', closedAt: Date.now(), closedReason: '预留到期' } })
    if (!(done.stats && done.stats.updated === 1)) return false
  } else if (r.cleanupDone) {
    return false // 已清理完成，无需恢复
  }
  await updateReserveCard(r, 'expired')
  await pushMsgOnce(r.chatId, r.buyer, EXPIRED_TEXT, r.lockedUntil)
  await closePendingMeets(r.chatId)
  await db.collection('reservations').doc(r._id).update({ data: { cleanupDone: true } })
  return true
}

// 结束某物品的预留（lock 释放/成交/取消后调用），发系统消息并清理面交卡。
// reservationId 给定时只终结该预留——避免释放旧锁时误伤释放后新建立的 pending 申请
async function finishReservation(itemId, status, reason, reservationId) {
  await ensureReservations()
  const where = { itemId, status: _.in(['pending', 'active']) }
  if (reservationId) where._id = reservationId
  const res = await db.collection('reservations').where(where).get()
  for (const r of res.data) {
    await db.collection('reservations').doc(r._id).update({
      data: { status, closedAt: Date.now(), ...(reason ? { closedReason: reason } : {}) },
    })
    await updateReserveCard(r, status)
    if (r.chatId) {
      const text =
        status === 'expired'
          ? EXPIRED_TEXT
          : status === 'done'
            ? '已成交，预留完成'
            : '预留已结束' + (reason ? '：' + reason : '')
      // 有稳定事件锚点（锁定/确认时间）走恰一次；无锚点（pending 直接终结）保持普通发送
      await pushMsgOnce(r.chatId, r.buyer, text, r.lockedUntil || r.confirmedAt || 0)
    }
    if (status === 'expired' || status === 'cancelled') await closePendingMeets(r.chatId)
    // 清理完成标记：中断后 sweeper/读路径恢复据此补齐（已标记则不重复清理）
    await db.collection('reservations').doc(r._id).update({ data: { cleanupDone: true } })
  }
}

// 懒过期释放：reserved 且 reservedUntil 已过 → CAS 置回在售 + 结束预留。传引用就地修正字段。
// CAS 绑定 reservationId：物品当前锁必须属于本次预留，防止释放误伤新预留
async function lazyReleaseItem(item) {
  if (item.status !== 'reserved' || !(item.reservedUntil > 0 && item.reservedUntil < Date.now())) return item
  const where = { _id: item._id, status: 'reserved' }
  if (item.reservationId) where.reservationId = item.reservationId
  const upd = await db
    .collection('items')
    .where(where)
    .update({ data: { status: 'onsale', reservationId: '', reservedBy: '', reservedUntil: 0, updatedAt: Date.now() } })
  if (upd.stats && upd.stats.updated === 1) {
    await finishReservation(item._id, 'expired', '', item.reservationId)
    item.status = 'onsale'
    item.reservedBy = ''
    item.reservedUntil = 0
  }
  return item
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return fail('获取 openid 失败')
  const action = event.action

  try {
    // ---------- 发布 ----------
    if (action === 'publish') {
      // 退回项①：封禁用户禁止发布（服务端闭环，防缓存会话/直调云函数绕过 login 拦截）
      const selfRes = await db.collection('users').where({ openid: OPENID }).limit(1).get()
      if (selfRes.data[0] && selfRes.data[0].status === 'banned') {
        return fail('账号已被封禁，无法发布物品，如有疑问请联系管理员')
      }
      const title = String(event.title || '').trim()
      const desc = String(event.desc || '').trim()
      const category = String(event.category || '')
      const condition = String(event.condition || '')
      const images = Array.isArray(event.images) ? event.images.filter((s) => typeof s === 'string' && s) : []
      const free = !!event.free
      const price = Number(event.price)

      if (!title || title.length > 30) return fail('标题需 1-30 字')
      if (desc.length > 500) return fail('描述最多 500 字')
      if (!CATEGORIES.includes(category)) return fail('分类无效')
      if (!CONDITIONS.includes(condition)) return fail('新旧程度无效')
      if (images.length === 0) return fail('至少上传 1 张图片')
      if (images.length > 3) return fail('最多 3 张图片')
      if (!free && (!Number.isFinite(price) || price < 0 || price > 999999)) return fail('价格无效')

      const now = Date.now()
      const addRes = await db.collection('items').add({
        data: {
          openid: OPENID,
          title,
          desc,
          category,
          condition,
          price: free ? 0 : Math.round(price * 100) / 100,
          free,
          images,
          status: 'onsale',
          hidden: false,
          hiddenReason: '',
          reportCount: 0,
          createdAt: now,
          updatedAt: now,
        },
      })
      return ok({ itemId: addRes._id }, '发布成功')
    }

    // ---------- 列表 / 搜索（首页瀑布流 + 搜索页共用） ----------
    if (action === 'list') {
      const where = { status: _.in(['onsale', 'reserved']), hidden: false } // reserved 也进列表，前端打「已预留」标（懒过期在下方逐条校正）
      if (event.category && event.category !== '全部') where.category = String(event.category)
      if (event.free === true) where.free = true
      const kw = String(event.keyword || '').trim()
      let query = db.collection('items')
      if (kw) {
        // 标题或描述模糊匹配（L0：单关键词）；or 分支各自带全量过滤条件
        const esc = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const reg = db.RegExp({ regexp: esc, options: 'i' })
        query = query.where(_.or([Object.assign({}, where, { title: reg }), Object.assign({}, where, { desc: reg })]))
      } else {
        query = query.where(where)
      }
      const page = Math.max(1, Number(event.page) || 1)
      const res = await query
        .orderBy('createdAt', 'desc')
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .get()

      // 补收藏标记（当前用户是否已收藏）
      let favIds = []
      try {
        const u = await db.collection('users').where({ openid: OPENID }).limit(1).get()
        favIds = (u.data[0] && u.data[0].favorites) || []
      } catch (e) {}
      const items = []
      for (const raw of res.data) {
        const it = Object.assign(decorate(raw), { favorited: favIds.includes(raw._id) })
        // 预留懒过期兜底：到期未清扫的 reserved 当场释放，避免列表误显「已预留」
        if (it.status === 'reserved' && it.reservedUntil > 0 && it.reservedUntil < Date.now()) {
          await lazyReleaseItem(it)
        }
        items.push(it)
      }
      await attachSellers(items)
      return ok({ items, hasMore: res.data.length >= PAGE_SIZE })
    }

    // ---------- 详情 ----------
    if (action === 'detail') {
      const itemId = String(event.itemId || '')
      const res = await db.collection('items').doc(itemId).get()
      let item = res.data
      if (!item) return fail('物品不存在或已删除')
      item = await lazyReleaseItem(item)

      let favorited = false
      try {
        const u = await db.collection('users').where({ openid: OPENID }).limit(1).get()
        favorited = ((u.data[0] && u.data[0].favorites) || []).includes(itemId)
      } catch (e) {}

      // 卖家在售数（§4.3 卖家卡片）
      let sellerOnSale = 0
      try {
        const c = await db
          .collection('items')
          .where({ openid: item.openid, status: 'onsale', hidden: false })
          .count()
        sellerOnSale = c.total
      } catch (e) {}
      await attachSellers([item])
      // 预留上下文：卖家=待处理申请列表；买家=自己最新 pending/active 申请；其他人=仅状态
      const mine = item.openid === OPENID
      let reserve = { role: mine ? 'seller' : 'other', pending: [], mine: null }
      const now = Date.now()
      if (mine) {
        const pend = await db.collection('reservations').where({ itemId, status: 'pending' }).orderBy('createdAt', 'desc').limit(20).get()
        const buyers = Array.from(new Set(pend.data.map((r) => r.buyer)))
        const byOpenid = {}
        if (buyers.length) {
          const us = await db.collection('users').where({ openid: _.in(buyers) }).limit(100).get()
          for (const u of us.data) byOpenid[u.openid] = u
        }
        reserve.pending = pend.data.map((r) => {
          const u = byOpenid[r.buyer] || {}
          return Object.assign({}, r, { nickname: u.nickname || '', avatarUrl: u.avatarUrl || '', building: u.building || '' })
        })
      } else {
        const my = await db.collection('reservations').where({ itemId, buyer: OPENID, status: _.in(['pending', 'active']) }).orderBy('createdAt', 'desc').limit(1).get()
        reserve.mine = my.data[0] || null
        // 兜底恢复①：active 已过锁定截止但物品已被他方释放（上次释放的清理阶段中断残留）
        if (
          reserve.mine && reserve.mine.status === 'active' &&
          reserve.mine.lockedUntil > 0 && reserve.mine.lockedUntil < now &&
          item.status !== 'reserved'
        ) {
          await recoverStaleReservation(reserve.mine)
          reserve.mine.status = 'expired'
          reserve.mine.closedReason = '预留到期'
        }
        // 兜底恢复②：expired 但清理未完成（上次清理中断残留，mine 主查询不取）→ 读路径补清理，前端口径不变
        if (!reserve.mine) {
          const stale = await db.collection('reservations')
            .where({ itemId, buyer: OPENID, status: 'expired', cleanupDone: _.neq(true), lockedUntil: _.lt(now) })
            .limit(1).get()
          if (stale.data[0]) await recoverStaleReservation(stale.data[0])
        }
      }
      // 非参与方不下发预留买家身份与截止时间
      const isParticipant = mine || (reserve.mine && reserve.mine.status === 'active')
      const safeItem = Object.assign(decorate(item), { favorited })
      if (!isParticipant) { delete safeItem.reservedBy; delete safeItem.reservedUntil }
      return ok({ item: safeItem, sellerOnSale, reserve, serverNow: now })
    }

    // ---------- 我的发布（全部状态，含被屏蔽的，客户端展示原因） ----------
    if (action === 'mine') {
      const page = Math.max(1, Number(event.page) || 1)
      const res = await db
        .collection('items')
        .where({ openid: OPENID })
        .orderBy('createdAt', 'desc')
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .get()
      const items = res.data.map(decorate)
      await attachSellers(items)
      return ok({ items, hasMore: res.data.length >= PAGE_SIZE })
    }

    // ---------- 标记卖出 / 重新上架 ----------
    if (action === 'markSold') {
      const itemId = String(event.itemId || '')
      const sold = event.sold !== false
      const found = await db.collection('items').doc(itemId).get()
      const item = found.data
      if (!item || item.openid !== OPENID) return fail('只能操作自己的物品')
      const now = Date.now()
      if (item.status === 'reserved') {
        const rid = item.reservationId || ''
        if (sold) {
          // 预留中直接标成交：按预留 ID 终结（只关当前预留，不误伤其他记录）
          await finishReservation(itemId, 'done', '', rid)
        } else {
          // 预留中重新上架 = 取消预留并重新开放（释放 CAS 绑定预留 ID）
          const where = { _id: itemId, status: 'reserved' }
          if (rid) where.reservationId = rid
          const rel = await db.collection('items').where(where).update({ data: { status: 'onsale', reservationId: '', reservedBy: '', reservedUntil: 0, updatedAt: now } })
          if (rel.stats.updated === 1) await finishReservation(itemId, 'cancelled', '卖家取消预留', rid)
        }
      }
      await db.collection('items').doc(itemId).update({
        data: { status: sold ? 'sold' : 'onsale', updatedAt: now },
      })
      return ok(null, sold ? '已标记卖出' : '已重新上架')
    }

    // ---------- 收藏 / 取消收藏 ----------
    if (action === 'favToggle') {
      const itemId = String(event.itemId || '')
      const users = db.collection('users')
      const u = await users.where({ openid: OPENID }).limit(1).get()
      if (u.data.length === 0) return fail('用户档案不存在，请重新登录')
      const uid = u.data[0]._id
      const favorites = (u.data[0].favorites || []).slice()
      const idx = favorites.indexOf(itemId)
      if (idx >= 0) {
        favorites.splice(idx, 1)
        await users.doc(uid).update({ data: { favorites, updatedAt: Date.now() } })
        return ok({ favorited: false }, '已取消收藏')
      }
      favorites.push(itemId)
      await users.doc(uid).update({ data: { favorites, updatedAt: Date.now() } })
      return ok({ favorited: true }, '已收藏')
    }

    // ---------- 收藏列表 ----------
    if (action === 'favList') {
      const u = await db.collection('users').where({ openid: OPENID }).limit(1).get()
      const ids = (u.data[0] && (u.data[0].favorites || [])) || []
      if (ids.length === 0) return ok({ items: [] })
      // 一次 in 查询取回全部收藏（避免逐条 get 的 N+1），按收藏顺序（最新在前）重排
      const wanted = ids.slice().reverse().slice(0, 100)
      const res = await db.collection('items').where({ _id: _.in(wanted) }).get()
      const byId = {}
      for (const it of res.data) byId[it._id] = it
      const items = wanted.map((id) => byId[id]).filter(Boolean)
      await attachSellers(items)
      return ok({ items })
    }

    // ---------- 统计（个人中心头部） ----------
    if (action === 'stats') {
      const onSale = await db.collection('items').where({ openid: OPENID, status: 'onsale', hidden: false }).count()
      const sold = await db.collection('items').where({ openid: OPENID, status: 'sold' }).count()
      const u = await db.collection('users').where({ openid: OPENID }).limit(1).get()
      const favCount = ((u.data[0] && u.data[0].favorites) || []).length
      return ok({ onSale: onSale.total, sold: sold.total, favorited: favCount })
    }


    // ---------- 预留：买家申请（24h 内有效，不锁物品） ----------
    if (action === 'reserveApply') {
      await ensureReservations()
      const itemId = String(event.itemId || '')
      let item = (await db.collection('items').doc(itemId).get()).data
      if (!item) return fail('物品不存在或已删除')
      item = await lazyReleaseItem(item)
      if (item.openid === OPENID) return fail('不能申请自己的物品')
      if (item.status === 'reserved') return fail('物品已被预留，暂时不能申请')
      if (item.status !== 'onsale' || item.hidden) return fail('物品当前不可申请')
      const dupe = await db.collection('reservations').where({ itemId, buyer: OPENID, status: _.in(['pending', 'active']) }).count()
      if (dupe.total > 0) return fail('你已有进行中的预留申请')
      let price = null
      if (event.price !== undefined && event.price !== null && event.price !== '') {
        price = Number(event.price)
        if (!Number.isFinite(price) || price < 0 || price > 999999) return fail('价格无效')
        price = Math.round(price * 100) / 100
      }
      const now = Date.now()
      const chat = await ensureChat(itemId, item, OPENID)
      const add = await db.collection('reservations').add({
        data: {
          itemId,
          itemTitle: item.title,
          buyer: OPENID,
          seller: item.openid,
          price,
          status: 'pending',
          chatId: chat.chatId,
          createdAt: now,
          expiresAt: now + APPLY_TTL,
          confirmedAt: 0,
          lockedUntil: 0,
        },
      })
      const label = price !== null ? '申请预留（约定价 ¥' + price + '）' : '申请预留'
      const cardMsgId = await pushMsg(chat.chatId, OPENID, label, {
        type: 'reserve',
        reserve: { reservationId: add._id, status: 'pending', price, expiresAt: now + APPLY_TTL, lockedUntil: 0 },
      })
      await db.collection('reservations').doc(add._id).update({ data: { cardMsgId } })
      return ok({ reservationId: add._id }, '申请已提交，等待卖家确认（24小时内有效）')
    }

    // ---------- 预留：买家撤回（仅 pending） ----------
    if (action === 'reserveWithdraw') {
      await ensureReservations()
      const id = String(event.reservationId || '')
      const r = (await db.collection('reservations').doc(id).get()).data
      if (!r || r.buyer !== OPENID) return fail('无权操作该申请')
      if (r.status !== 'pending') return fail('该申请已处理')
      if (r.expiresAt < Date.now()) {
        await db.collection('reservations').doc(id).update({ data: { status: 'expired', closedAt: Date.now() } })
        return fail('申请已过期')
      }
      await db.collection('reservations').doc(id).update({ data: { status: 'withdrawn', closedAt: Date.now() } })
      await updateReserveCard(r, 'withdrawn')
      if (r.chatId) await pushMsg(r.chatId, OPENID, '买家撤回了预留申请')
      return ok(null, '已撤回申请')
    }

    // ---------- 预留：卖家确认 / 婉拒（确认 = CAS 锁定唯一节点，幂等可恢复） ----------
    // 幂等设计：锁定→申请置 active→卡片/通知，逐阶段条件更新；中途失败重试时，
    // 商品已由本预留锁定（reservationId 匹配）则跳过 CAS 续跑剩余阶段，通知只发一次
    if (action === 'reserveRespond') {
      await ensureReservations()
      const id = String(event.reservationId || '')
      const accept = event.accept !== false
      const r = (await db.collection('reservations').doc(id).get()).data
      if (!r || r.seller !== OPENID) return fail('无权操作该申请')
      if (r.status !== 'pending' && r.status !== 'active') return fail('该申请已处理')
      if (r.status === 'pending' && r.expiresAt < Date.now()) {
        await db.collection('reservations').where({ _id: id, status: 'pending' }).update({ data: { status: 'expired', closedAt: Date.now() } })
        await updateReserveCard(r, 'expired')
        return fail('该申请已过期')
      }
      const now = Date.now()
      if (!accept) {
        const rej = await db.collection('reservations').where({ _id: id, status: 'pending' }).update({ data: { status: 'rejected', closedAt: now } })
        if (rej.stats && rej.stats.updated === 1) {
          await updateReserveCard(r, 'rejected')
          if (r.chatId) await pushMsg(r.chatId, r.buyer, '卖家婉拒了预留申请')
        }
        return ok(null, '已婉拒')
      }
      // 阶段1 锁定：已由本预留锁定则视为续跑（截止时间以商品锁定时的为准）；否则 CAS 仅当在售才锁定
      const itemDoc = (await db.collection('items').doc(r.itemId).get()).data
      let locked = false
      let lockDeadline = now + LOCK_TTL
      if (itemDoc && itemDoc.status === 'reserved' && itemDoc.reservationId === id) {
        locked = true // 上次调用锁完商品后中断，本次续跑
        if (itemDoc.reservedUntil > 0) lockDeadline = itemDoc.reservedUntil
      } else if (itemDoc && itemDoc.status === 'onsale') {
        const cas = await db
          .collection('items')
          .where({ _id: r.itemId, status: 'onsale' })
          .update({ data: { status: 'reserved', reservationId: id, reservedBy: r.buyer, reservedUntil: now + LOCK_TTL, updatedAt: now } })
        locked = !!(cas.stats && cas.stats.updated === 1)
      }
      if (!locked) return fail('物品状态已变化，请刷新后重试')
      // 阶段2 申请置 active（条件更新）；续跑时截止时间以商品锁定时的 reservedUntil 为准，不重算
      const act = await db
        .collection('reservations')
        .where({ _id: id, status: 'pending' })
        .update({ data: { status: 'active', confirmedAt: now, lockedUntil: lockDeadline } })
      const firstRun = !!(act.stats && act.stats.updated === 1)
      const confirmedAt = firstRun ? now : (r.confirmedAt || now)
      await updateReserveCard(Object.assign({}, r, { lockedUntil: lockDeadline }), 'active')
      // 阶段3 其余申请逐条处理，中断残留也可恢复：
      // pending → 条件更新关闭；上次中断已关闭但卡片/通知未完成的（closedAt 晚于本次确认）→ 补卡片 + 按时间查重补通知
      const others = await db.collection('reservations')
        .where({ itemId: r.itemId, buyer: _.neq(r.buyer), status: _.in(['pending', 'closed']) })
        .get()
      for (const o of others.data) {
        let since
        if (o.status === 'pending') {
          const oc = await db
            .collection('reservations')
            .where({ _id: o._id, status: 'pending' })
            .update({ data: { status: 'closed', closedAt: now, closedReason: '卖家已预留给其他买家' } })
          if (!(oc.stats && oc.stats.updated === 1)) continue
          since = now
        } else {
          if (o.closedReason !== '卖家已预留给其他买家' || !(o.closedAt >= confirmedAt - 1000)) continue
          since = o.closedAt
        }
        await updateReserveCard(o, 'closed')
        if (o.chatId) await pushMsgOnce(o.chatId, o.buyer, '卖家已预留给其他买家', since)
      }
      // 确认通知按 confirmedAt 查重：中断续跑补发漏发的，重试不重发
      if (r.chatId) await pushMsgOnce(r.chatId, r.seller, '卖家确认预留，48 小时内有效，请在预留期内面交', confirmedAt)
      return ok({ lockedUntil: lockDeadline, resumed: !firstRun }, '已确认预留（48小时内有效）')
    }

    // ---------- 预留：取消（双方均可，active 释放回在售，幂等可恢复） ----------
    if (action === 'reserveCancel') {
      await ensureReservations()
      const id = String(event.reservationId || '')
      const r = (await db.collection('reservations').doc(id).get()).data
      if (!r || (r.buyer !== OPENID && r.seller !== OPENID)) return fail('无权操作该申请')
      if (r.status !== 'pending' && r.status !== 'active') return fail('该申请已处理')
      const now = Date.now()
      if (r.status === 'active') {
        // 释放 CAS 绑定预留 ID：迟到的旧取消请求（同买家重新预留后）无法释放新预留
        const rel = await db
          .collection('items')
          .where({ _id: r.itemId, status: 'reserved', reservationId: id })
          .update({ data: { status: 'onsale', reservationId: '', reservedBy: '', reservedUntil: 0, updatedAt: now } })
        if (!rel.stats || rel.stats.updated !== 1) {
          // CAS 未命中：若锁已归别的预留所有，拒绝；若物品已被他方释放（懒过期/清扫先行，
          // 本预留记录因上次清理中断残留 active），仅终结本预留 + 补面交卡清理（幂等恢复）
          const it = (await db.collection('items').doc(r.itemId).get()).data
          if (it && it.status === 'reserved') return fail('物品状态已变化，请刷新后重试')
          await closePendingMeets(r.chatId)
        } else {
          await closePendingMeets(r.chatId)
        }
      }
      await db.collection('reservations').where({ _id: id, status: _.in(['pending', 'active']) }).update({ data: { status: 'cancelled', closedAt: now, closedReason: OPENID === r.buyer ? '买家取消' : '卖家取消' } })
      await updateReserveCard(r, 'cancelled')
      if (r.chatId) await pushMsg(r.chatId, OPENID, '预留已取消，物品重新开放')
      return ok(null, '已取消预留，物品重新开放')
    }

    return fail('未知操作: ' + action)
  } catch (err) {
    console.error('item error', action, err)
    return fail(err.errMsg || err.message || '服务异常')
  }
}
