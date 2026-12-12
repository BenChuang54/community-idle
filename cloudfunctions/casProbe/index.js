// casProbe — 预留幂等回归探针已完成使命，交付环境收口为 no-op（CTO 2026-12-12 复核要求）。
// 完整探针（13 组场景 / 119 断言）见 93ac3f3；本轮临时 fixture 动作版本见 c3eaa2f 上一提交。
// 复用方式：取回对应版本重新部署，同时恢复 item/chat 的 E2E 身份注入钩子（见更早历史版本），
// 客户端驱动脚本在 perf-measure/。
exports.main = async () => ({ ok: false, msg: 'disabled' })
