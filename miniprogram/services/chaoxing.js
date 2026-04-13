// v2: 带超时保护 + 防重复 + finally清理
// 如果控制台看到这行说明新代码已生效
let callIndex = 0;
const CALL_TIMEOUT_MS = 30000;

async function callChaoxing(action, payload = {}) {
  const callId = ++callIndex;
  let timeoutId = null;
  console.log(`[chaoxing #${callId}] >>> 调用 action=${action}`);

  try {
    console.log(`[chaoxing #${callId}] 发起 wx.cloud.callFunction...`);
    const response = await Promise.race([
      wx.cloud.callFunction({
        name: 'chaoxing',
        data: { action, payload },
      }),
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          console.warn(`[chaoxing #${callId}] !!! 兜底超时触发 (${CALL_TIMEOUT_MS / 1000}s)`);
          reject(new Error('网络请求超时，请检查网络连接后重试'));
        }, CALL_TIMEOUT_MS);
      }),
    ]);

    console.log(`[chaoxing #${callId}] <<< 收到响应`);

    const result = response && response.result ? response.result : {};

    if (result.success !== true) {
      const error = new Error(result.message || '操作失败');
      error.code = result.code || 'INTERNAL_ERROR';
      throw error;
    }

    console.log(`[chaoxing #${callId}] ✓✓✓ 成功! data=`, JSON.stringify(result.data).slice(0, 200));
    return result.data;
  } catch (error) {
    console.error(`[chaoxing #${callId}] ✗✗✗ 失败:`, error.message);
    throw error;
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      console.log(`[chaoxing #${callId}] --- 清理定时器完成`);
    }
  }
}

module.exports = {
  callChaoxing,
};
