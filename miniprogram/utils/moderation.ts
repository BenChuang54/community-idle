// 内容安全调用位（集中封装，M3 接入 msgSecCheck/mediaCheckAsync）
// M2 阶段：直接放行；接入时只需把此处换成云函数安全检查调用，
// 发布（publish 页）与发消息（chat 页文本/图片）两个入口都必须先过这里。

export interface IModerationResult {
  pass: boolean
  msg: string
}

export async function preTextCheck(text: string): Promise<IModerationResult> {
  // M3 TODO: 调 securityCheck 云函数 → security.msgSecCheck（openid 必传，服务端调用）
  void text
  return { pass: true, msg: '' }
}

export async function preImageCheck(_fileIDs: string[]): Promise<IModerationResult> {
  // M3 TODO: 调 securityCheck 云函数 → security.mediaCheckAsync（异步回调，需消息队列承接）
  return { pass: true, msg: '' }
}
