// utils/cloud.ts — 云开发初始化与云函数调用薄封装
import { CLOUD_ENV_ID } from './config'

let cloudInited = false

/** app onLaunch 时调用一次；重复调用安全 */
export function initCloud(): void {
  if (cloudInited) return
  if (!wx.cloud) {
    console.error('当前基础库不支持云开发，请将调试基础库升至 2.2.3+')
    return
  }
  wx.cloud.init({
    // env 为 undefined 时使用默认环境
    env: CLOUD_ENV_ID || undefined,
    traceUser: true,
  })
  cloudInited = true
}

/** 调用云函数并返回结果对象；错误抛出给调用方处理 */
export async function callCloud<T = Record<string, unknown>>(
  name: string,
  data: Record<string, unknown> = {},
): Promise<T> {
  initCloud()
  const res = await wx.cloud.callFunction({ name, data })
  return res.result as T
}

/** 把云函数/网络错误转成可读文案（SETUP 自检与登录页提示用） */
export function cloudErrorMessage(err: unknown): string {
  const e = err as { errMsg?: string; errCode?: number }
  const msg = e?.errMsg || String(err)
  if (msg.includes('FUNCTION_NOT_FOUND') || msg.includes('404011')) {
    return '云函数未部署：请在微信开发者工具上传 cloudfunctions 下 4 个云函数（见 SETUP.md 第 3 步）'
  }
  if (msg.includes('-404011') || msg.includes('env') && msg.includes('not exist')) {
    return '云开发环境未开通：请在微信开发者工具「云开发」按钮开通免费体验版（见 SETUP.md 第 1 步）'
  }
  if (msg.includes('-502005') || msg.includes('collection not exists')) {
    return '数据库集合未创建：请在云开发控制台创建 5 个集合（见 SETUP.md 第 2 步）'
  }
  return `云调用失败：${msg}`
}
