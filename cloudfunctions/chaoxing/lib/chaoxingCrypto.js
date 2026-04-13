const crypto = require('crypto');

const CHAOXING_LOGIN_KEY = 'u2oh6Vu^HWe4_AES';

function encryptForLogin(value) {
  const key = Buffer.from(CHAOXING_LOGIN_KEY, 'utf8');
  const cipher = crypto.createCipheriv('aes-128-cbc', key, key);

  return Buffer.concat([
    cipher.update(String(value), 'utf8'),
    cipher.final(),
  ]).toString('base64');
}

module.exports = {
  CHAOXING_LOGIN_KEY,
  encryptForLogin,
};
