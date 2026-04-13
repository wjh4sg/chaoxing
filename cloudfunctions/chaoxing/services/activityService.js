const { AppError } = require('../lib/errors');
const { requestJson } = require('../lib/http');
const { buildCookieHeader } = require('../lib/cookie');
const { USER_AGENT } = require('./chaoxingApi');

const URL_ACTIVITY_LIST =
  'https://mobilelearn.chaoxing.com/v2/apis/active/student/activelist?fid=0&showNotStartedActive=0';

function getSignType(otherId) {
  const normalized = String(otherId || '');

  if (normalized === '0') return 'normal';
  if (normalized === '2') return 'qrCode';
  if (normalized === '3') return 'gesture';
  if (normalized === '4') return 'location';
  if (normalized === '5') return 'signCode';
  return 'unsupported';
}

function normalizeExt(ext) {
  if (ext === undefined || ext === null || ext === '') {
    return '';
  }

  if (typeof ext === 'string') {
    return ext;
  }

  try {
    return JSON.stringify(ext);
  } catch (error) {
    return String(ext);
  }
}

function normalizeActivities(payload = {}, now = Date.now(), context = {}) {
  const activeList = payload
    && payload.data
    && Array.isArray(payload.data.activeList)
    ? payload.data.activeList
    : [];

  return activeList
    .filter((item) => Number(item.type) === 2 || Number(item.type) === 74)
    .map((item) => {
      const status = Number(item.status);
      // 注意：超星活动列表的 userStatus 不代表"是否已签到"，
      // 它通常对所有可见活动都返回 1。真正的签到状态应通过
      // getSignMeta（getPPTActiveInfo）接口或签到提交结果来判断。
      const otherId = String(item.otherId);
      const signType = getSignType(otherId);
      const isSupported = signType !== 'unsupported';
      let statusText = '已结束';
      let canSign = false;

      if (!isSupported) {
        statusText = '暂不支持';
      } else if (item.startTime && Number(item.startTime) > now) {
        statusText = '未开始';
      } else if (status === 1 && (!item.endTime || Number(item.endTime) >= now)) {
        statusText = '可签到';
        canSign = true;
      } else {
        statusText = '已结束';
      }

      return {
        id: item.id,
        courseId: context.courseId,
        classId: context.classId,
        name: item.nameOne || '',
        startTime: item.startTime,
        endTime: item.endTime || null,
        status,
        statusText,
        otherId,
        signType,
        ext: normalizeExt(item.ext),
        canSign,
        isSupported,
      };
    });
}

async function fetchActivities(account, courseId, classId) {
  const params = new URLSearchParams({
    fid: '0',
    showNotStartedActive: '0',
    courseId: String(courseId),
    classId: String(classId),
  });
  const response = await requestJson(
    `https://mobilelearn.chaoxing.com/v2/apis/active/student/activelist?${params.toString()}`,
    {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Cookie: buildCookieHeader(account.cookieJar || []),
      },
    },
  );
  const payload = JSON.parse(response.body || '{}');

  if (!payload.data || !Array.isArray(payload.data.activeList)) {
    throw new AppError('AUTH_EXPIRED', '活动列表获取失败，登录状态可能已过期');
  }

  return normalizeActivities(payload, Date.now(), {
    courseId,
    classId,
  });
}

module.exports = {
  URL_ACTIVITY_LIST,
  getSignType,
  normalizeActivities,
  fetchActivities,
};
