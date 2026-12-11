// components/empty/index.ts — 空态组件（§3.6）
Component({
  properties: {
    icon: { type: String, value: '📦' },
    text: { type: String, value: '' },
    btnText: { type: String, value: '' },
  },
  methods: {
    onBtn() {
      this.triggerEvent('btn')
    },
  },
})
