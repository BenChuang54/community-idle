// typings/index.d.ts — 全局类型声明（M1）
/// <reference types="miniprogram-api-typings" />

/** 登录会话：由云函数 login 返回并缓存到本地 */
interface ISession {
  openid: string
  /** 是否已通过邀请码准入 */
  admitted: boolean
  /** 是否已设置昵称与头像 */
  hasProfile: boolean
  nickname: string
  avatarUrl: string
  role: 'user' | 'admin'
}

/** 云函数统一返回包装 */
interface ICloudResult<T> {
  ok?: boolean
  msg?: string
  data?: T
}
