// cloudfunctions/item/index.js — 物品域：发布/列表(含搜索)/详情/我的发布/标记卖出/收藏
// 统一返回 {ok, msg, data}；M2 内容安全审核在客户端 utils/moderation 预检，服务端 msgSecCheck M3 接入
const cloud = require('wx-server-sdk')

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
      const where = { status: 'onsale', hidden: false }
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
      const items = res.data.map((it) => Object.assign(decorate(it), { favorited: favIds.includes(it._id) }))
      await attachSellers(items)
      return ok({ items, hasMore: res.data.length >= PAGE_SIZE })
    }

    // ---------- 详情 ----------
    if (action === 'detail') {
      const itemId = String(event.itemId || '')
      const res = await db.collection('items').doc(itemId).get()
      const item = res.data
      if (!item) return fail('物品不存在或已删除')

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
      return ok({ item: Object.assign(decorate(item), { favorited }), sellerOnSale })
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
      if (!found.data || found.data.openid !== OPENID) return fail('只能操作自己的物品')
      await db.collection('items').doc(itemId).update({
        data: { status: sold ? 'sold' : 'onsale', updatedAt: Date.now() },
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

    return fail('未知操作: ' + action)
  } catch (err) {
    console.error('item error', action, err)
    return fail(err.errMsg || err.message || '服务异常')
  }
}
