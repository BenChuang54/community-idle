// casProbe — 临时取证通道（交付验证轮专用，用后即恢复 no-op；完整版见 93ac3f3）
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

exports.main = async (event) => {
  // fixture 物品插入（卖家为 e2e-seller-s，配合 E2E 身份钩子/业务流验证）
  if (event.action === 'insertFixtureItem') {
    const now = Date.now()
    const add = await db.collection('items').add({
      data: {
        openid: 'e2e-seller-s', title: '[E2E] 预留卡验证物品', desc: 'e2e fixture', category: '其他', condition: '九成新',
        price: 88, free: false, images: ['cloud://e2e-fake.jpg'], status: 'onsale',
        hidden: false, hiddenReason: '', reportCount: 0, createdAt: now, updatedAt: now,
      },
    })
    return { ok: true, itemId: add._id }
  }
  // fixture 级联清理：item + reservations + chats + messages
  if (event.action === 'removeFixtureItem' && event.itemId) {
    const iid = event.itemId
    await db.collection('items').where({ _id: iid }).remove()
    await db.collection('reservations').where({ itemId: iid }).remove()
    const chats = await db.collection('chats').where({ itemId: iid }).get()
    const cids = chats.data.map((c) => c._id)
    if (cids.length) {
      await db.collection('messages').where({ chatId: _.in(cids) }).remove()
      await db.collection('chats').where({ _id: _.in(cids) }).remove()
    }
    return { ok: true }
  }
  return { ok: false, msg: 'disabled' }
}
