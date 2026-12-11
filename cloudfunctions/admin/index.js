// cloudfunctions/admin/index.js — 极简管理域（每个 action 都过管理员守卫）
// M2 裁定：管理员 = users.role==='admin'（老板在云开发控制台直接改 users 文档，无白名单文档）
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

function fail(msg) {
  return { ok: false, msg, data: null }
}
function ok(data, msg) {
  return { ok: true, msg: msg || 'ok', data: data === undefined ? null : data }
}

async function isAdmin(openid) {
  try {
    const res = await db.collection('users').where({ openid }).limit(1).get()
    const u = res.data[0]
    return !!u && u.role === 'admin'
  } catch (e) {
    return false
  }
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return fail('获取 openid 失败')
  if (!(await isAdmin(OPENID))) return fail('无管理员权限')
  const action = event.action

  try {
    // ---------- 待处理举报队列 ----------
    if (action === 'reports') {
      const res = await db
        .collection('reports')
        .where({ status: 'pending' })
        .orderBy('createdAt', 'desc')
        .limit(50)
        .get()
      return ok({ reports: res.data })
    }

    // ---------- 下架（处理举报：物品隐藏 + 关联举报标记 resolved/off） ----------
    if (action === 'offShelf') {
      const itemId = String(event.itemId || '')
      await db.collection('items').doc(itemId).update({
        data: { hidden: true, hiddenReason: 'admin', updatedAt: Date.now() },
      })
      await db
        .collection('reports')
        .where({ itemId, status: 'pending' })
        .update({ data: { status: 'resolved', action: 'off', handledAt: Date.now() } })
      return ok(null, '已下架')
    }

    // ---------- 驳回举报（物品不动） ----------
    if (action === 'dismissReport') {
      const reportId = String(event.reportId || '')
      const r = await db.collection('reports').doc(reportId).get()
      if (!r.data || r.data.status !== 'pending') return fail('举报不存在或已处理')
      await db.collection('reports').doc(reportId).update({
        data: { status: 'resolved', action: 'dismiss', handledAt: Date.now() },
      })
      return ok(null, '已驳回')
    }

    // ---------- 被屏蔽/下架物品列表 ----------
    if (action === 'offList') {
      const res = await db
        .collection('items')
        .where({ hidden: true })
        .orderBy('updatedAt', 'desc')
        .limit(50)
        .get()
      return ok({ items: res.data })
    }

    // ---------- 恢复上架 ----------
    if (action === 'restore') {
      const itemId = String(event.itemId || '')
      await db.collection('items').doc(itemId).update({
        data: { hidden: false, hiddenReason: '', updatedAt: Date.now() },
      })
      return ok(null, '已恢复')
    }

    // ---------- 封禁（用户 + 其在售物品全部隐藏） ----------
    if (action === 'ban') {
      const openid = String(event.openid || '')
      if (!openid) return fail('缺少用户')
      const u = await db.collection('users').where({ openid }).limit(1).get()
      if (u.data.length === 0) return fail('用户档案不存在')
      await db.collection('users').doc(u.data[0]._id).update({
        data: { status: 'banned', updatedAt: Date.now() },
      })
      await db
        .collection('items')
        .where({ openid, hidden: false })
        .update({ data: { hidden: true, hiddenReason: 'banned', updatedAt: Date.now() } })
      return ok(null, '已封禁')
    }

    // ---------- 解封（恢复其因封禁隐藏的物品） ----------
    if (action === 'unban') {
      const openid = String(event.openid || '')
      const u = await db.collection('users').where({ openid }).limit(1).get()
      if (u.data.length === 0) return fail('用户档案不存在')
      await db.collection('users').doc(u.data[0]._id).update({
        data: { status: 'active', updatedAt: Date.now() },
      })
      await db
        .collection('items')
        .where({ openid, hidden: true, hiddenReason: 'banned' })
        .update({ data: { hidden: false, hiddenReason: '', updatedAt: Date.now() } })
      return ok(null, '已解封')
    }

    // ---------- 被封禁用户列表 ----------
    if (action === 'banList') {
      const res = await db
        .collection('users')
        .where({ status: 'banned' })
        .orderBy('updatedAt', 'desc')
        .limit(50)
        .get()
      return ok({ users: res.data })
    }

    // ---------- 测试辅助：播种 E2E fixture（单账号环境走查聊天/四态用，仅管理员可调） ----------
    if (action === 'seedChat') {
      const PEER = 'e2e-peer-openid'
      const now = Date.now()
      // 幂等：先清旧 fixture 再种新的
      const oldItems = await db.collection('items').where({ openid: PEER }).get()
      for (const it of oldItems.data) {
        await db.collection('reports').where({ itemId: it._id }).remove()
        await db.collection('items').doc(it._id).remove()
      }
      const buyerChats = (await db.collection('chats').where({ 'buyer.openid': PEER }).get()).data
      const oldChats = buyerChats.concat((await db.collection('chats').where({ 'seller.openid': PEER }).get()).data)
      for (const c of oldChats) {
        await db.collection('messages').where({ chatId: c._id }).remove()
        await db.collection('chats').doc(c._id).remove()
      }
      await db.collection('users').where({ openid: PEER }).remove()

      const itemA = await db.collection('items').add({
        data: {
          openid: PEER, title: '[E2E] 测试物品·聊天', desc: 'E2E fixture，可在管理后台清理',
          category: '其他', condition: '九成新', price: 12.5, free: false, images: [],
          status: 'onsale', hidden: false, hiddenReason: '', reportCount: 2, createdAt: now, updatedAt: now,
        },
      })
      const itemB = await db.collection('items').add({
        data: {
          openid: PEER, title: '[E2E] 测试物品·已卖出', desc: 'E2E fixture',
          category: '其他', condition: '八成新', price: 30, free: false, images: [],
          status: 'sold', hidden: false, hiddenReason: '', reportCount: 0, createdAt: now, updatedAt: now,
        },
      })
      // 两条来自假想举报人的 pending 举报 → 调用者再真实举报 1 次即触发 ≥3 自动屏蔽
      for (const rid of ['e2e-reporter-1', 'e2e-reporter-2']) {
        await db.collection('reports').add({
          data: {
            targetType: 'item', itemId: itemA._id,
            itemSnapshot: { title: '[E2E] 测试物品·聊天', image: '', hidden: false, status: 'onsale' },
            reporterOpenid: rid, reporterNickname: 'E2E举报人', reason: '虚假信息',
            status: 'pending', action: '', createdAt: now, handledAt: null,
          },
        })
      }
      const chat = await db.collection('chats').add({
        data: {
          itemId: itemA._id, itemTitle: '[E2E] 测试物品·聊天', itemPrice: 12.5, itemFree: false, itemImage: '',
          participants: [OPENID, PEER],
          buyer: { openid: OPENID, nickname: 'E2E买家', avatarUrl: '' },
          seller: { openid: PEER, nickname: 'E2E测试卖家', avatarUrl: '' },
          unread: { [OPENID]: 0, [PEER]: 1 },
          lastMsg: { text: '', at: now },
          createdAt: now, updatedAt: now,
        },
      })
      // 不种任何 message：聊天页空态是 E2E 断言点，首条消息由 E2E 真实发送
      await db.collection('users').add({
        data: { openid: PEER, nickname: 'E2E测试卖家', avatarUrl: '', status: 'active', createdAt: now },
      })

      // 面交响应态走查（§5 状态表）：两个会话各种一条 PEER 发出的 pending 邀约，
      // E2E 分别走真实 meetRespond 确认（→confirmed 绿条）与婉拒（→declined 灰条）
      const meetSeed = async (place, time) => {
        const c = await db.collection('chats').add({
          data: {
            itemId: itemA._id, itemTitle: '[E2E] 测试物品·聊天', itemPrice: 12.5, itemFree: false, itemImage: '',
            participants: [OPENID, PEER],
            buyer: { openid: OPENID, nickname: 'E2E买家', avatarUrl: '' },
            seller: { openid: PEER, nickname: 'E2E测试卖家', avatarUrl: '' },
            unread: { [OPENID]: 1, [PEER]: 0 },
            lastMsg: { type: 'meet', text: '约定面交：' + place + ' ' + time, at: now },
            meetStatus: 'pending',
            createdAt: now, updatedAt: now,
          },
        })
        await db.collection('messages').add({
          data: {
            chatId: c._id, from: PEER, type: 'meet', text: '', imageFileID: '',
            meet: { place, time, note: 'E2E 面交邀请', status: 'pending' },
            createdAt: now,
          },
        })
        return c._id
      }
      const chatMeetId = await meetSeed('小区南门岗亭', '周日 10:00')
      const chatDeclineId = await meetSeed('小区北门', '周一 09:30')
      return ok({ chatId: chat._id, itemAId: itemA._id, itemBId: itemB._id, chatMeetId, chatDeclineId })
    }

    // ---------- 测试辅助：清理 E2E fixture ----------
    if (action === 'cleanupE2E') {
      const PEER = 'e2e-peer-openid'
      const oldItems = await db.collection('items').where({ openid: PEER }).get()
      for (const it of oldItems.data) {
        await db.collection('reports').where({ itemId: it._id }).remove()
        await db.collection('items').doc(it._id).remove()
      }
      const buyerChats = (await db.collection('chats').where({ 'buyer.openid': PEER }).get()).data
      const oldChats = buyerChats.concat((await db.collection('chats').where({ 'seller.openid': PEER }).get()).data)
      for (const c of oldChats) {
        await db.collection('messages').where({ chatId: c._id }).remove()
        await db.collection('chats').doc(c._id).remove()
      }
      await db.collection('users').where({ openid: PEER }).remove()
      return ok(null, 'E2E fixture 已清理')
    }

    return fail('未知操作: ' + action)
  } catch (err) {
    console.error('admin error', action, err)
    return fail(err.errMsg || err.message || '服务异常')
  }
}
