const CURRENT_ACCOUNT_KEY = 'currentAccountId';

function getCurrentAccountId() {
  return wx.getStorageSync(CURRENT_ACCOUNT_KEY) || '';
}

function setCurrentAccountId(accountId = '') {
  if (accountId) {
    wx.setStorageSync(CURRENT_ACCOUNT_KEY, accountId);
    return;
  }

  wx.removeStorageSync(CURRENT_ACCOUNT_KEY);
}

function clearCurrentAccountId() {
  wx.removeStorageSync(CURRENT_ACCOUNT_KEY);
}

module.exports = {
  getCurrentAccountId,
  setCurrentAccountId,
  clearCurrentAccountId,
};
