function maskPhone(phone = '') {
  const value = String(phone);

  if (value.length < 7) {
    return value;
  }

  return `${value.slice(0, 3)}****${value.slice(-4)}`;
}

function getSignType(otherId) {
  if (otherId === '0') {
    return 'normal';
  }

  if (otherId === '2') {
    return 'qrCode';
  }

  if (otherId === '3') {
    return 'gesture';
  }

  if (otherId === '4') {
    return 'location';
  }

  if (otherId === '5') {
    return 'signCode';
  }

  return 'unsupported';
}

function buildActivityBadge(activity = {}, now = Date.now()) {
  const signType = getSignType(activity.otherId);
  const isSupported = signType !== 'unsupported';

  if (!isSupported) {
    return {
      statusText: '暂不支持',
      canSign: false,
      isSupported: false,
      signType,
    };
  }

  // 注意：超星活动列表 API 的 userStatus 不代表"是否已签到"，
  // 所有可见活动都返回 userStatus=1。真正的签到状态由
  // 签到提交结果或 getSignMeta 接口判断。
  const startTime = Number(activity.startTime || 0);
  const endTime = Number(activity.endTime || 0);
  const hasStarted = !startTime || startTime <= now;
  const hasEnded = endTime ? endTime < now : false;

  if (!hasStarted) {
    return {
      statusText: '未开始',
      canSign: false,
      isSupported: true,
      signType,
    };
  }

  if (Number(activity.status) !== 1 || hasEnded) {
    return {
      statusText: '已结束',
      canSign: false,
      isSupported: true,
      signType,
    };
  }

  return {
    statusText: '可签到',
    canSign: true,
    isSupported: true,
    signType,
  };
}

module.exports = {
  maskPhone,
  getSignType,
  buildActivityBadge,
};
