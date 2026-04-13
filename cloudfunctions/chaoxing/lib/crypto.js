const crypto = require('crypto');

function getKey() {
  const key = process.env.CHAOXING_AES_KEY;
  if (!key) {
    throw new Error('CHAOXING_AES_KEY is not set');
  }

  // 支持 32 位 hex 编码(16 字节) 或 16 字符原始字符串
  const isHexString = key.length === 32 && /^[0-9a-f]+$/i.test(key);
  const buf = Buffer.from(key, isHexString ? 'hex' : 'utf8');

  if (buf.length !== 16) {
    throw new Error('CHAOXING_AES_KEY must decode to 16 bytes (set a 32-char hex string or 16-char ascii string)');
  }

  return buf;
}

/**
 * 云端存储用的可逆加密。
 * 这里保持确定性输出，便于按加密后的手机号做账号查找。
 * 超星登录接口专用加密已拆分到 chaoxingCrypto.js。
 */
function encryptText(value) {
  const key = getKey();
  const cipher = crypto.createCipheriv('aes-128-cbc', key, key);
  return Buffer.concat([
    cipher.update(String(value), 'utf8'),
    cipher.final(),
  ]).toString('base64');
}

/**
 * 云端存储用的解密。
 */
function decryptText(value) {
  const key = getKey();
  // 使用相同的 key 作为 IV
  const decipher = crypto.createDecipheriv('aes-128-cbc', key, key);
  return Buffer.concat([
    decipher.update(String(value), 'base64'),
    decipher.final(),
  ]).toString('utf8');
}

module.exports = {
  encryptText,
  decryptText,
};
