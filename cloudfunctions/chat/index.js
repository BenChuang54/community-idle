// cloudfunctions/chat/index.js — 私信域：会话列表/打开会话/消息增量拉取/发文本/发图/面交邀请与确认/已读
// 实时性：客户端 3 秒轮询 msgs(after=lastCreatedAt)，不依赖 watch（个人版实时连接数限制）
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

// 校验调用者是会话参与者，返回会话文档
async function requireParticipant(chatId, openid) {
  const res = await db.collection('chats').doc(chatId).get()
  const chat = res.data
  if (!chat) throw new Error('会话不存在')
  if (!(chat.participants || []).includes(openid)) throw new Error('无权访问该会话')
  return chat
}

// 列表/详情返回前补展示字段：peer（对方）、unreadMine、lastText
function decorateChat(chat, openid) {
  const isBuyer = chat.buyer && chat.buyer.openid === openid
  const peer = isBuyer ? chat.seller : chat.buyer
  return Object.assign({}, chat, {
    peer: peer || { openid: '', nickname: '', avatarUrl: '' },
    unreadMine: (chat.unread && chat.unread[openid]) || 0,
    lastText: chat.lastMsg ? chat.lastMsg.text : '',
  })
}

// 对端用户档案兜底查询：昵称头像回填 + 封禁状态（§5 提示条）
async function fetchPeerProfile(peerOpenid) {
  if (!peerOpenid) return { banned: false, profile: null }
  try {
    const u = await db.collection('users').where({ openid: peerOpenid }).limit(1).get()
    const doc = u.data[0]
    return { banned: !!(doc && doc.status === 'banned'), profile: doc || null }
  } catch (e) {
    return { banned: false, profile: null }
  }
}

// 退回项①：发送/邀请类写操作前校验「自己」封禁状态（此前只拦对方被封，自己被封仍可直调云函数写入）
async function assertNotSelfBanned(openid) {
  try {
    const u = await db.collection('users').where({ openid }).limit(1).get()
    const doc = u.data[0]
    return !!(doc && doc.status === 'banned')
  } catch (e) {
    return false
  }
}

// E2E 身份注入钩子（与 item 云函数同款，回归基建长期保留）：仅当调用方无 openid（云函数间直调）
// 且 event.__e2eKey 与云端 config/e2e 密钥一致、__asOpenid 带 e2e- 前缀时生效；真实客户端调用恒有真实 openid。
async function resolveOpenid(event) {
  let openid = cloud.getWXContext().OPENID
  if (!openid && event && event.__e2eKey && event.__asOpenid) {
    const as = String(event.__asOpenid)
    if (/^e2e-[a-zA-Z0-9_-]{1,60}$/.test(as)) {
      try {
        const cfg = (await db.collection('config').doc('e2e').get()).data
        if (cfg && cfg.key && cfg.key === String(event.__e2eKey)) openid = as
      } catch (e) { /* config 无 e2e 文档则注入关闭 */ }
    }
  }
  return openid
}

exports.main = async (event) => {
  const OPENID = await resolveOpenid(event)
  if (!OPENID) return fail('获取 openid 失败')
  const action = event.action

  try {
    // ---------- 我的会话列表 ----------
    if (action === 'list') {
      const res = await db
        .collection('chats')
        .where({ participants: OPENID })
        .orderBy('updatedAt', 'desc')
        .limit(50)
        .get()
      const chats = res.data.map((c) => decorateChat(c, OPENID))
      return ok({ chats })
    }

    // ---------- 打开会话（没有则创建），返回 chatId ----------
    if (action === 'open') {
      const itemId = String(event.itemId || '')
      const itemRes = await db.collection('items').doc(itemId).get()
      const item = itemRes.data
      if (!item) return fail('物品不存在或已删除')
      if (item.openid === OPENID) return fail('不能和自己聊天')

      const found = await db
        .collection('chats')
        .where({ itemId, participants: OPENID })
        .limit(1)
        .get()
      if (found.data.length > 0) {
        const chat = found.data[0]
        await db.collection('chats').doc(chat._id).update({ data: { ['unread.' + OPENID]: 0 } })
        return ok({ chatId: chat._id, chat: decorateChat(chat, OPENID) })
      }

      const now = Date.now()
      const addRes = await db.collection('chats').add({
        data: {
          itemId,
          itemTitle: item.title,
          itemImage: (item.images && item.images[0]) || '',
          itemPrice: item.price,
          itemFree: !!item.free,
          buyer: { openid: OPENID, nickname: '', avatarUrl: '' },
          seller: { openid: item.openid, nickname: item.nickname || '', avatarUrl: item.avatarUrl || '' },
          participants: [OPENID, item.openid],
          lastMsg: { type: 'text', text: '', at: now },
          unread: {},
          meetStatus: 'none',
          createdAt: now,
          updatedAt: now,
        },
      })
      return ok({ chatId: addRes._id }, '会话已创建')
    }

    // ---------- 消息增量拉取（3 秒轮询用：after=最后一条 createdAt） ----------
    if (action === 'msgs') {
      const chatId = String(event.chatId || '')
      const chat = await requireParticipant(chatId, OPENID)
      const after = Number(event.after) || 0
      let query = db.collection('messages').where({ chatId })
      if (after > 0) query = query.where({ chatId, createdAt: _.gt(after) })
      const res = await query.orderBy('createdAt', 'asc').limit(100).get()
      const messages = res.data.map((m) => Object.assign({}, m, { mine: m.from === OPENID }))
      // 对端昵称头像回填：buyer/seller 冗余字段可能为空（老会话），从 users 兜底查一次；顺带回传封禁状态（§5 提示条）
      const peerInfo = decorateChat(chat, OPENID).peer
      const profile = await fetchPeerProfile(peerInfo && peerInfo.openid)
      let peer = peerInfo
      if (profile.profile) {
        peer = Object.assign({}, peerInfo, {
          nickname: peerInfo.nickname || profile.profile.nickname || '',
          avatarUrl: peerInfo.avatarUrl || profile.profile.avatarUrl || '',
        })
      }
      return ok({
        messages,
        chat: decorateChat(chat, OPENID),
        peerBanned: profile.banned,
        peer,
      })
    }

    // ---------- 标记已读 ----------
    if (action === 'read') {
      const chatId = String(event.chatId || '')
      await requireParticipant(chatId, OPENID)
      await db.collection('chats').doc(chatId).update({ data: { ['unread.' + OPENID]: 0 } })
      return ok()
    }

    // ---------- 发文本 ----------
    if (action === 'sendText') {
      const chatId = String(event.chatId || '')
      const text = String(event.text || '').trim()
      if (!text) return fail('消息不能为空')
      if (text.length > 500) return fail('消息最多 500 字')
      const chat = await requireParticipant(chatId, OPENID)
      const now = Date.now()
      const other = (chat.participants || []).find((o) => o !== OPENID)
      // 服务端兜底：双方封禁校验——先自己（退回项①）、后对方（§5 提示条的服务端对偶）
      if (await assertNotSelfBanned(OPENID)) return fail('账号已被封禁，无法发送消息，如有疑问请联系管理员')
      const peerState = await fetchPeerProfile(other)
      if (peerState.banned) return fail('对方账号已被封禁，无法继续对话')
      await db.collection('messages').add({
        data: { chatId, from: OPENID, type: 'text', text, imageFileID: '', meet: null, createdAt: now },
      })
      await db.collection('chats').doc(chatId).update({
        data: {
          lastMsg: { type: 'text', text, at: now },
          ['unread.' + other]: _.inc(1),
          updatedAt: now,
        },
      })
      return ok({ at: now })
    }

    // ---------- 发图片 ----------
    if (action === 'sendImage') {
      const chatId = String(event.chatId || '')
      const fileID = String(event.fileID || '')
      if (!fileID.startsWith('cloud://')) return fail('图片 fileID 无效')
      const chat = await requireParticipant(chatId, OPENID)
      const now = Date.now()
      const other = (chat.participants || []).find((o) => o !== OPENID)
      // 退回项①②：补齐与 sendText 同构的双方封禁校验（sendImage 此前两道都缺，先自己、后对方）
      if (await assertNotSelfBanned(OPENID)) return fail('账号已被封禁，无法发送消息，如有疑问请联系管理员')
      const peerState = await fetchPeerProfile(other)
      if (peerState.banned) return fail('对方账号已被封禁，无法继续对话')
      await db.collection('messages').add({
        data: { chatId, from: OPENID, type: 'image', text: '[图片]', imageFileID: fileID, meet: null, createdAt: now },
      })
      await db.collection('chats').doc(chatId).update({
        data: {
          lastMsg: { type: 'image', text: '[图片]', at: now },
          ['unread.' + other]: _.inc(1),
          updatedAt: now,
        },
      })
      return ok({ at: now })
    }

    // ---------- 面交邀请（快捷卡片） ----------
    if (action === 'meetInvite') {
      const chatId = String(event.chatId || '')
      const place = String(event.place || '').trim()
      const time = String(event.time || '').trim()
      const note = String(event.note || '').trim()
      if (!place || place.length > 30) return fail('请选择或输入地点（30 字内）')
      if (!time || time.length > 30) return fail('请选择或输入时间（30 字内）')
      if (note.length > 50) return fail('备注最多 50 字')
      const chat = await requireParticipant(chatId, OPENID)
      const now = Date.now()
      const other = (chat.participants || []).find((o) => o !== OPENID)
      // 退回项①：自己被封禁不得再发面交邀请（与 sendText/sendImage 的自我校验对齐）
      if (await assertNotSelfBanned(OPENID)) return fail('账号已被封禁，无法发起面交邀请，如有疑问请联系管理员')
      await db.collection('messages').add({
        data: {
          chatId,
          from: OPENID,
          type: 'meet',
          text: '',
          imageFileID: '',
          meet: { place, time, note, status: 'pending' },
          createdAt: now,
        },
      })
      await db.collection('chats').doc(chatId).update({
        data: {
          lastMsg: { type: 'meet', text: '约定面交：' + place + ' ' + time, at: now },
          meetStatus: 'pending',
          ['unread.' + other]: _.inc(1),
          updatedAt: now,
        },
      })
      return ok({ at: now })
    }

    // ---------- 面交确认 / 婉拒（仅对方可操作） ----------
    if (action === 'meetRespond') {
      const chatId = String(event.chatId || '')
      const msgId = String(event.msgId || '')
      const accept = event.accept === true
      const chat = await requireParticipant(chatId, OPENID)
      const msgRes = await db.collection('messages').doc(msgId).get()
      const msg = msgRes.data
      if (!msg || msg.chatId !== chatId || msg.type !== 'meet') return fail('面交卡片不存在')
      if (msg.from === OPENID) return fail('只能响应对方发出的邀请')
      if (msg.meet.status !== 'pending') return fail('该邀请已处理')
      const status = accept ? 'confirmed' : 'declined'
      await db.collection('messages').doc(msgId).update({
        data: { ['meet.status']: status, updatedAt: Date.now() },
      })
      await db.collection('chats').doc(chatId).update({
        data: { meetStatus: status, updatedAt: Date.now() },
      })
      return ok({ status }, accept ? '已确认面交' : '已婉拒')
    }

    return fail('未知操作: ' + action)
  } catch (err) {
    console.error('chat error', action, err)
    return fail(err.errMsg || err.message || '服务异常')
  }
}
