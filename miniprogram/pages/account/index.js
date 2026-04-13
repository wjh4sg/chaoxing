const { callChaoxing } = require('../../services/chaoxing');
const {
  setCurrentAccountId,
  getCurrentAccountId,
  clearCurrentAccountId,
} = require('../../utils/storage');

Page({
  data: {
    loading: true,
    mutating: false,
    accounts: [],
    accountsError: '',
    currentAccountId: '',
  },

  _refreshPromise: null,

  onShow() {
    this.setData({
      currentAccountId: getCurrentAccountId(),
    });
    this.refreshAccounts();
  },

  async refreshAccounts() {
    if (this._refreshPromise) {
      return this._refreshPromise;
    }

    this.setData({ loading: true });

    this._refreshPromise = (async () => {
      try {
        const accounts = await callChaoxing('listAccounts');
        this.setData({
          accounts,
          accountsError: '',
        });
      } catch (error) {
        this.setData({
          accounts: [],
          accountsError: error.message || '账号列表加载失败',
        });
        wx.showToast({ title: error.message || '加载账号失败', icon: 'none' });
      } finally {
        this.setData({ loading: false });
        this._refreshPromise = null;
      }
    })();

    return this._refreshPromise;
  },

  async onPullDownRefresh() {
    try {
      await this.refreshAccounts();
    } finally {
      wx.stopPullDownRefresh();
    }
  },

  async onSetDefault(event) {
    if (this.data.mutating) {
      return;
    }

    const { accountId } = event.currentTarget.dataset;
    this.setData({ mutating: true });

    try {
      await callChaoxing('setDefaultAccount', { accountId });
      wx.showToast({ title: '默认账号已更新', icon: 'none' });
      await this.refreshAccounts();
    } catch (error) {
      wx.showToast({ title: error.message || '设置默认账号失败', icon: 'none' });
    } finally {
      this.setData({ mutating: false });
    }
  },

  onSwitch(event) {
    if (this.data.mutating || this.data.loading) {
      return;
    }

    const { accountId } = event.currentTarget.dataset;
    setCurrentAccountId(accountId);
    this.setData({ currentAccountId: accountId });
    wx.reLaunch({ url: '/pages/courses/index' });
  },

  goToAddAccount() {
    if (this.data.mutating) {
      return;
    }

    wx.navigateTo({ url: '/pages/login/index?mode=add' });
  },

  async onDelete(event) {
    if (this.data.mutating) {
      return;
    }

    const { accountId } = event.currentTarget.dataset;
    this.setData({ mutating: true });

    try {
      const result = await callChaoxing('deleteAccount', { accountId });
      if (!result.deleted) {
        wx.showToast({ title: '账号不存在或已删除', icon: 'none' });
        await this.refreshAccounts();
        return;
      }

      if (this.data.currentAccountId === accountId) {
        clearCurrentAccountId();
      }
      wx.showToast({ title: '账号已删除', icon: 'none' });
      await this.refreshAccounts();
    } catch (error) {
      wx.showToast({ title: error.message || '删除账号失败', icon: 'none' });
    } finally {
      this.setData({ mutating: false });
    }
  },
});
