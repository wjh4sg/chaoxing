const { envList } = require('./envList');

App({
  onLaunch() {
    const envId = envList[0] ? envList[0].envId : '';

    this.globalData = {
      envId,
    };

    if (!wx.cloud) {
      console.error('请使用 2.2.3 或以上的基础库以使用云能力');
      return;
    }

    wx.cloud.init({
      env: envId || undefined,
      traceUser: true,
    });
  },
});
