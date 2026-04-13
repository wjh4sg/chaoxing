const { callChaoxing } = require('../../services/chaoxing');
const { getCurrentAccountId, setCurrentAccountId } = require('../../utils/storage');

function getReauthLoginUrl() {
  return '/pages/login/index?mode=reauth';
}

Page({
  data: {
    loading: false,
    courses: [],
    account: null,
  },

  async onShow() {
    return this.loadCourses();
  },

  async onPullDownRefresh() {
    try {
      await this.loadCourses();
    } finally {
      wx.stopPullDownRefresh();
    }
  },

  _loadingLock: false,

  async loadCourses() {
    if (this._loadingLock) return;
    this._loadingLock = true;
    this.setData({ loading: true });

    try {
      const currentAccountId = getCurrentAccountId();

      const account = await callChaoxing('getCurrentAccount', { accountId: currentAccountId });
      setCurrentAccountId(account.accountId);
      this.setData({ account });

      // 短暂间隔后再请求课程
      await new Promise((r) => setTimeout(r, 200));

      const courses = await callChaoxing('getCourses', {
        accountId: account.accountId,
      });

      this.setData({ courses });
    } catch (error) {
      console.error('[courses] 加载失败:', error.message);
      this.setData({
        account: null,
        courses: [],
      });
      wx.showToast({ title: error.message || '加载课程失败', icon: 'none' });
      if (error.code === 'ACCOUNT_NOT_FOUND' || error.code === 'AUTH_EXPIRED') {
        wx.reLaunch({ url: getReauthLoginUrl() });
      }
    } finally {
      this.setData({ loading: false });
      this._loadingLock = false;
    }
  },

  openActivities(event) {
    const { courseId, classId, courseName } = event.currentTarget.dataset;
    wx.navigateTo({
      url: `/pages/activities/index?courseId=${courseId}&classId=${classId}&courseName=${encodeURIComponent(courseName)}`,
    });
  },

  goToAccounts() {
    wx.navigateTo({ url: '/pages/account/index' });
  },
});
