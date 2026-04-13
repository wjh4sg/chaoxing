const { requestJson } = require('../lib/http');
const { parseSetCookie, buildCookieHeader } = require('../lib/cookie');

const USER_AGENT =
  'Dalvik/2.1.0 (Linux; U; Android 12; SM-N9006 Build/8aba9e4.0) (schild:ce31140dfcdc2fcd113ccdd86f89a9aa) (device:SM-N9006) Language/zh_CN com.chaoxing.mobile/ChaoXingStudy_3_6.5.1_android_phone_10837_265 (@Kalimdor)_68f184fd763546c1a04ab3a09b3deebb';
const URL_LOGIN = 'https://passport2.chaoxing.com/fanyalogin';
const URL_USER_INFO = 'https://sso.chaoxing.com/apis/login/userLogin4Uname.do';

function buildLoginBody({ encryptedPhone, encryptedPassword }) {
  const params = new URLSearchParams({
    fid: '-1',
    uname: String(encryptedPhone || '').replace(/ /g, '+'),
    password: String(encryptedPassword || '').replace(/ /g, '+'),
    refer: 'https://i.chaoxing.com',
    t: 'true',
    forbidotherlogin: '0',
    validate: '',
    doubleFactorLogin: '0',
    independentId: '0',
    independentNameId: '0',
  });

  return params.toString();
}

function mergeCookieJar(existingCookies = [], nextCookies = []) {
  const nextCookieMap = new Map(nextCookies.map((cookie) => [cookie.name, cookie]));
  const keptCookies = existingCookies.filter((cookie) => !nextCookieMap.has(cookie.name));
  return [...keptCookies, ...nextCookies];
}

async function login({ encryptedPhone, encryptedPassword }) {
  const body = buildLoginBody({ encryptedPhone, encryptedPassword });
  
  console.log('[chaoxingApi] ====== LOGIN REQUEST ======');
  console.log('[chaoxingApi] URL:', URL_LOGIN);
  console.log('[chaoxingApi] body 长度:', body.length);

  const response = await requestJson(URL_LOGIN, {
    method: 'POST',
    timeout: 20000,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': USER_AGENT,
    },
    body,
  });

  const bodyText = response.body || '';
  const trimmedBody = bodyText.trim();
  
  console.log('[chaoxingApi] ====== LOGIN RESPONSE ======');
  console.log('[chaoxingApi] statusCode:', response.statusCode);
  console.log('[chaoxingApi] content-type:', response.headers['content-type'] || '(无)');
  console.log('[chaoxingApi] body 长度:', bodyText.length);

  let payload;
  // 尝试解析 JSON
  const looksLikeJson = trimmedBody.startsWith('{') || trimmedBody.startsWith('[');

  if (looksLikeJson) {
    try {
      payload = JSON.parse(trimmedBody);
      console.log('[chaoxingApi] JSON解析成功, status:', payload.status, ', msg:', (payload.msg || ''), ', msg2:', (payload.msg2 || ''));
    } catch (error) {
      payload = { status: false, msg: 'JSON解析失败', msg2: error.message, _rawBody: trimmedBody.slice(0, 1000) };
      console.error('[chaoxingApi] JSON解析失败:', error.message);
    }
  } else {
    payload = {
      status: false,
      msg: '非JSON响应（可能是验证码页面）',
      msg2: trimmedBody.slice(0, 300),
      _rawContentType: response.headers['content-type'] || '',
      _rawStatusCode: response.statusCode,
      _rawBodyLength: bodyText.length,
      _rawBodyPreview: trimmedBody.slice(0, 1000),
    };
    console.error('[chaoxingApi] 返回了非JSON内容，请检查超星接口状态或验证码拦截');
  }

  // 始终把原始响应用于调试用途
  const result = {
    payload,
    cookieJar: parseSetCookie(response.headers['set-cookie'] || []),
    // 调试字段：始终包含原始响应
    _debug: {
      statusCode: response.statusCode,
      contentType: response.headers['content-type'] || '',
      bodyLength: bodyText.length,
      bodyPreview: bodyText.slice(0, 1000),  // 完整的原始响应前1000字符
    },
  };

  return result;
}

async function getUserInfo(cookieJar = []) {
  const response = await requestJson(URL_USER_INFO, {
    method: 'GET',
    timeout: 15000,
    headers: {
      'User-Agent': USER_AGENT,
      Cookie: buildCookieHeader(cookieJar),
    },
  });
  let payload;

  try {
    payload = JSON.parse(response.body || '{}');
  } catch (error) {
    throw new Error(`getUserInfo 解析失败: ${response.body ? response.body.substring(0, 200) : 'empty body'}`);
  }
  const nextCookies = parseSetCookie(response.headers['set-cookie'] || []);

  return {
    userInfo: payload.msg || {},
    cookieJar: mergeCookieJar(cookieJar, nextCookies),
  };
}

module.exports = {
  USER_AGENT,
  URL_LOGIN,
  URL_USER_INFO,
  buildLoginBody,
  mergeCookieJar,
  login,
  getUserInfo,
};
