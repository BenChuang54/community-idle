// cloudfunctions/report/index.js — 举报域：详情页/聊天页一键举报 → 管理员处理
// 自动屏蔽：同一物品有效举报累计 ≥3 次 → 自动 hidden('auto_reports')，管理员可在后台恢复
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const REPORT_REASONS = ['虚假信息', '违禁品', '描述与实物不符', '已卖出未标记', '其他']
const AUTO_HIDE_THRESHOLD = 3

function fail(msg) {
  return { ok: false, msg, data: null }
}
function ok(data, msg) {
  return { ok: true, msg: msg || 'ok', data: data === undefined ? null : data }
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return fail('获取 openid 失败')
  const action = event.action

  try {
    // ---------- 创建举报 ----------
    if (action === 'create') {
      const itemId = String(event.itemId || '')
      const reason = String(event.reason || '').trim()
      if (!REPORT_REASONS.includes(reason)) return fail('请选择举报原因')
      if (!itemId) return fail('缺少物品')

      const itemRes = await db.collection('items').doc(itemId).get()
      const item = itemRes.data
      if (!item) return fail('物品不存在或已删除')
      if (item.openid === OPENID) return fail('不能举报自己发布的物品')

      // 防重复：同一人对同一物品存在未处理举报时不重复记
      const dup = await db
        .collection('reports')
        .where({ itemId, reporterOpenid: OPENID, status: 'pending' })
        .count()
      if (dup.total > 0) return ok(null, '已提交过该举报，等待管理员处理')

      const me = await db.collection('users').where({ openid: OPENID }).limit(1).get()
      const nickname = (me.data[0] && me.data[0].nickname) || ''

      await db.collection('reports').add({
        data: {
          targetType: 'item',
          itemId,
          itemSnapshot: {
            title: item.title,
            image: (item.images && item.images[0]) || '',
            hidden: !!item.hidden,
            status: item.status,
          },
          reporterOpenid: OPENID,
          reporterNickname: nickname,
          reason,
          status: 'pending',
          action: '',
          createdAt: Date.now(),
          handledAt: null,
        },
      })

      const incRes = await db
        .collection('items')
        .doc(itemId)
        .update({ data: { reportCount: _.inc(1), updatedAt: Date.now() } })

      // 阈值自动屏蔽（读回最新计数，防止并发下阈值判断偏松）
      let autoHidden = false
      const cur = await db.collection('items').doc(itemId).get()
      if (cur.data && cur.data.reportCount >= AUTO_HIDE_THRESHOLD && !cur.data.hidden) {
        await db.collection('items').doc(itemId).update({
          data: { hidden: true, hiddenReason: 'auto_reports', updatedAt: Date.now() },
        })
        autoHidden = true
      }
      return ok({ autoHidden }, '举报已提交')
    }

    // ---------- 我的举报记录 ----------
    if (action === 'mine') {
      const res = await db
        .collection('reports')
        .where({ reporterOpenid: OPENID })
        .orderBy('createdAt', 'desc')
        .limit(50)
        .get()
      return ok({ reports: res.data })
    }

    return fail('未知操作: ' + action)
  } catch (err) {
    console.error('report error', action, err)
    return fail(err.errMsg || err.message || '服务异常')
  }
}
