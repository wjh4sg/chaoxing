const { AppError } = require('../lib/errors');
const { requestJson } = require('../lib/http');
const { buildCookieHeader } = require('../lib/cookie');
const { USER_AGENT } = require('./chaoxingApi');

const URL_COURSE_LIST = 'https://mooc1-api.chaoxing.com/mycourse/backclazzdata?view=json&rss=1';
const DEFAULT_COURSE_IMAGE = 'https://p.ananas.chaoxing.com/star3/default.jpg';

function normalizeCourses(payload = {}) {
  const channelList = Array.isArray(payload.channelList) ? payload.channelList : [];

  return channelList
    .filter((item) => item && item.content && item.content.course && Array.isArray(item.content.course.data))
    .map((item) => {
      const course = item.content.course.data[0] || {};

      return {
        courseId: course.id,
        classId: item.content.id,
        courseName: course.name || '',
        className: item.cataName || '',
        teacherName: course.teacherfactor || '',
        imageUrl: course.imageurl || DEFAULT_COURSE_IMAGE,
        schoolName: course.schools || '',
      };
    })
    .filter((course) => course.courseId && course.classId);
}

async function fetchCourses(account) {
  const response = await requestJson(URL_COURSE_LIST, {
    method: 'GET',
    headers: {
      'User-Agent': USER_AGENT,
      Cookie: buildCookieHeader(account.cookieJar || []),
    },
  });
  const payload = JSON.parse(response.body || '{}');

  if (!Array.isArray(payload.channelList)) {
    throw new AppError('AUTH_EXPIRED', '课程列表获取失败，登录状态可能已过期');
  }

  return normalizeCourses(payload);
}

module.exports = {
  URL_COURSE_LIST,
  DEFAULT_COURSE_IMAGE,
  normalizeCourses,
  fetchCourses,
};
