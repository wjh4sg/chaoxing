function validateLoginForm({ phone, password }) {
  if (!phone) {
    return { ok: false, message: '请输入手机号' };
  }

  if (!/^1\d{10}$/.test(phone)) {
    return { ok: false, message: '手机号格式不正确' };
  }

  if (!password) {
    return { ok: false, message: '请输入密码' };
  }

  return { ok: true, message: '' };
}

module.exports = {
  validateLoginForm,
};
