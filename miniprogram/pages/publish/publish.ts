// pages/publish/publish.ts — 发布页（TONG-54 §4.2）
// 图片≤3 + 标题/描述 + 分类/新旧 picker + 价格(免费送) → item.publish
import { publishItem, uploadItemImage } from '../../services/item'

const CATEGORIES = ['数码', '家电家具', '母婴玩具', '图书文具', '服饰鞋包', '运动户外', '厨房用品', '日用杂货', '其他']
const CONDITIONS: ICondition[] = ['全新', '九成新', '八成新', '明显使用']

Page({
  data: {
    images: [] as string[], // 本地临时路径
    maxImages: 3,
    title: '',
    desc: '',
    categories: CATEGORIES,
    conditions: CONDITIONS,
    catIndex: -1,
    condIndex: 0,
    priceText: '',
    free: false,
    submitting: false,
    uploading: false,
  },

  openid: '' as string,

  onLoad() {
    const app = getApp<{ globalData: { session: ISession | null } }>()
    this.openid = app.globalData.session ? app.globalData.session.openid : ''
  },

  // ---------- 图片 ----------
  onAddImage() {
    const left = this.data.maxImages - this.data.images.length
    if (left <= 0) return
    wx.chooseMedia({
      count: left,
      mediaType: ['image'],
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success: (res) => {
        const add = res.tempFiles.map((f) => f.tempFilePath)
        this.setData({ images: this.data.images.concat(add).slice(0, this.data.maxImages) })
      },
    })
  },

  onRemoveImage(e: WechatMiniprogram.TouchEvent) {
    const idx = e.currentTarget.dataset.index as number
    const images = this.data.images.slice()
    images.splice(idx, 1)
    this.setData({ images })
  },

  onPreviewImage(e: WechatMiniprogram.TouchEvent) {
    const idx = e.currentTarget.dataset.index as number
    wx.previewImage({ current: this.data.images[idx], urls: this.data.images })
  },

  // ---------- 表单 ----------
  onTitle(e: WechatMiniprogram.Input) {
    this.setData({ title: e.detail.value })
  },
  onDesc(e: WechatMiniprogram.Input) {
    this.setData({ desc: e.detail.value })
  },
  onCatChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ catIndex: Number(e.detail.value) })
  },
  onCondChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ condIndex: Number(e.detail.value) })
  },
  onPrice(e: WechatMiniprogram.Input) {
    this.setData({ priceText: e.detail.value })
  },
  onFreeToggle(e: WechatMiniprogram.CheckboxGroupChange) {
    this.setData({ free: e.detail.value.length > 0 })
  },

  /** 校验 + 上传图片 + 提交；错误按 §3.7 统一 showModal */
  async onSubmit() {
    if (this.data.submitting) return
    const { images, title, desc, catIndex, condIndex, priceText, free } = this.data

    if (images.length === 0) {
      wx.showModal({ title: '提示', content: '至少上传 1 张实拍图', showCancel: false })
      return
    }
    if (!title.trim()) {
      wx.showModal({ title: '提示', content: '请填写标题', showCancel: false })
      return
    }
    if (catIndex < 0) {
      wx.showModal({ title: '提示', content: '请选择分类', showCancel: false })
      return
    }
    const price = free ? 0 : Math.round(Number(priceText || '') * 100) / 100
    if (!free) {
      if (!(price > 0)) {
        wx.showModal({ title: '提示', content: '请填写有效价格，或勾选免费送', showCancel: false })
        return
      }
      if (price > 999999) {
        wx.showModal({ title: '提示', content: '价格超出范围（最大 999999 元）', showCancel: false })
        return
      }
    }

    this.setData({ submitting: true, uploading: true })
    try {
      // 上传图片（串行保序，封面 = images[0]）
      const fileIDs: string[] = []
      for (let i = 0; i < images.length; i++) {
        const fileID = await uploadItemImage(images[i], this.openid, i)
        fileIDs.push(fileID)
      }
      this.setData({ uploading: false })

      const res = await publishItem({
        title: title.trim(),
        desc: desc.trim(),
        images: fileIDs,
        category: CATEGORIES[catIndex],
        condition: CONDITIONS[condIndex],
        price,
        free,
      })
      if (!res.ok) {
        this.setData({ submitting: false })
        wx.showModal({ title: '发布失败', content: res.msg, showCancel: false })
        return
      }
      wx.showToast({ title: '发布成功', icon: 'success' })
      setTimeout(() => wx.switchTab({ url: '/pages/index/index' }), 600)
    } catch (err) {
      this.setData({ submitting: false, uploading: false })
      wx.showModal({ title: '发布失败', content: String(err), showCancel: false })
    }
  },
})
