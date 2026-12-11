// components/item-row/index.ts — 横向大卡（我的发布 / 收藏列表，§4.6）
import { splitPrice } from '../../utils/format'

Component({
  properties: {
    item: { type: Object },
    /** 操作按钮文案：空串不显示；「标记卖出」/「重新上架」 */
    actionLabel: { type: String, value: '' },
  },
  data: {
    priceInt: '',
    priceDec: '',
    stateText: '',
  },
  observers: {
    item(it: IItem | null) {
      if (!it) return
      const { int, dec } = splitPrice(it.price)
      let stateText = '在售'
      if (it.status === 'sold') stateText = '已卖出'
      if (it.hidden) stateText = '已下架'
      this.setData({ priceInt: int, priceDec: dec, stateText })
    },
  },
  methods: {
    onTap() {
      const it = this.data.item as IItem | null
      if (!it) return
      wx.navigateTo({ url: '/pages/item/detail?id=' + it._id })
    },
    onAction() {
      const it = this.data.item as IItem | null
      if (!it) return
      this.triggerEvent('rowaction', { itemId: it._id })
    },
  },
})
