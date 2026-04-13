const { callChaoxing } = require('../../services/chaoxing');
const { validateLoginForm } = require('../../utils/validators');
const { getCurrentAccountId, setCurrentAccountId } = require('../../utils/storage');

Page({
  data: {
    phone: '',
    password: '',
    loading: false,
    accounts: [],
    accountsError: '',
    manualEntry: false,
    reauthMode: false,
    showAccountList: false,
    debugInfo: '',
  },

  onLoad(options = {}) {
    console.log('[login] onLoad, options=', JSON.stringify(options));
    this.setData({
      manualEntry: options.mode === 'add',
      reauthMode: options.mode === 'reauth',
    });
  },

  onShow() {
    const currentAccountId = getCurrentAccountId();
    console.log('[login] onShow, currentAccountId=', currentAccountId || '(empty)');

    if (this.data.reauthMode) {
      return this.refreshAccounts();
    }

    if (!this.data.manualEntry && currentAccountId) {
      console.log('[login] 已有登录态，跳转到课程页');
      wx.reLaunch({ url: '/pages/courses/index' });
      return;
    }

    if (!this.data.manualEntry) {
      return this.restoreSavedAccount();
    }
  },

  onHide() {},

  async refreshAccounts() {
    if (this._loading) return;
    this._loading = true;

    try {
      console.log('[login] refreshAccounts -> 调用 listAccounts...');
      const accounts = await callChaoxing('listAccounts');
      console.log('[login] refreshAccounts <- 收到', accounts.length, '个账号');

      this.setData({
        accounts,
        accountsError: '',
        showAccountList: accounts.length > 0,
      });
      return accounts;
    } catch (error) {
      console.error('[login] refreshAccounts 失败:', error.message);
      this.setData({
        accountsError: error.message || '加载失败',
      });
      return [];
    } finally {
      this._loading = false;
    }
  },

  async restoreSavedAccount() {
    const accounts = await this.refreshAccounts();
    const restoredAccount = accounts.find((item) => item.isDefault) || accounts[0] || null;

    if (!restoredAccount || !restoredAccount.accountId) {
      console.log('[login] 未发现可恢复的已保存账号');
      return;
    }

    console.log('[login] 恢复已保存账号, accountId=', restoredAccount.accountId);
    setCurrentAccountId(restoredAccount.accountId);
    wx.reLaunch({ url: '/pages/courses/index' });
  },

  onPhoneInput(event) {
    this.setData({ phone: event.detail.value });
  },

  onPasswordInput(event) {
    this.setData({ password: event.detail.value });
  },

  async onSubmit() {
    console.log('[login] ====== 开始登录 ======');

    // Step 1: 校验输入
    const validation = validateLoginForm({
      phone: this.data.phone,
      password: this.data.password,
    });

    console.log('[login] Step1 校验结果:', validation.ok ? '通过' : validation.message);

    if (!validation.ok) {
      wx.showToast({ title: validation.message, icon: 'none' });
      return;
    }

    // Step 2: 显示 loading
    this.setData({ loading: true, debugInfo: '正在调用云函数...' });
    console.log('[login] Step2 调用云函数 chaoxing/login...');

    try {
      // Step 3: 调用登录接口
      console.time('[login] 云函数耗时');
      const account = await callChaoxing('login', {
        phone: this.data.phone,
        password: this.data.password,
      });
      console.timeEnd('[login] 云函数耗时');

      // Step 4: 处理成功返回
      console.log('[login] Step4 登录成功! 返回数据:', JSON.stringify(account).slice(0, 300));

      setCurrentAccountId(account.accountId);
      this.setData({ debugInfo: '登录成功! 正在跳转...' });

      wx.showToast({ title: '登录成功', icon: 'success' });
      setTimeout(() => {
        console.log('[login] Step5 跳转到课程页');
        wx.reLaunch({ url: '/pages/courses/index' });
      }, 500);
    } catch (error) {
      // 处理失败
      console.error('[login] 登录失败!', error.message, error.code || '');
      this.setData({
        debugInfo: `错误: ${error.message}`,
      });
      wx.showToast({ title: error.message || '登录失败', icon: 'none', duration: 3000 });
    } finally {
      this.setData({ loading: false });
    }
  },

  onSelectAccount(e) {
    const { accountId } = e.currentTarget.dataset;
    console.log('[login] 选择账号, accountId=', accountId);
    setCurrentAccountId(accountId);
    wx.showToast({ title: '切换成功', icon: 'success' });
    setTimeout(() => {
      wx.reLaunch({ url: '/pages/courses/index' });
    }, 500);
  },

  async goToAccountPage() {
    wx.navigateTo({ url: '/pages/account/index' });
  },
});
