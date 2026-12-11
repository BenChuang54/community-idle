// components/item-card/index.ts — 瀑布流卡片（规范 §3.1）
import { fmtRelative } from '../../utils/time'
import { splitPrice } from '../../utils/format'

Component({
  properties: {
    item: { type: Object },
  },
  data: {
    timeText: '',
    priceInt: '',
    priceDec: '',
  },
  observers: {
    item(it: IItem | null) {
      if (!it) return
      const { int, dec } = splitPrice(it.price)
      this.setData({ timeText: fmtRelative(it.createdAt), priceInt: int, priceDec: dec })
    },
  },
  methods: {
    onTap() {
      const it = this.data.item as IItem | null
      if (!it) return
      wx.navigateTo({ url: '/pages/item/detail?id=' + it._id })
    },
  },
})
