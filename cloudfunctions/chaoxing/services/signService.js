const cloud = require('wx-server-sdk');
const { createHash, randomUUID } = require('node:crypto');
const { requestJson } = require('../lib/http');
const { buildCookieHeader } = require('../lib/cookie');
const { AppError } = require('../lib/errors');
const { USER_AGENT } = require('./chaoxingApi');

const URL_SIGN_INFO = 'https://mobilelearn.chaoxing.com/v2/apis/active/getPPTActiveInfo';
const URL_SIGN = 'https://mobilelearn.chaoxing.com/pptSign/stuSignajax?&clientip=&appType=15&ifTiJiao=1&vpProbability=-1&vpStrategy=';
const URL_PRESIGN = 'https://mobilelearn.chaoxing.com/newsign/preSign?&general=1&sys=1&ls=1&appType=15&isTeacherViewOpen=0';
const URL_CAPTCHA_CONF = 'https://captcha.chaoxing.com/captcha/get/conf?callback=cx_captcha_function';
const URL_CAPTCHA_RESULT = 'https://captcha.chaoxing.com/captcha/check/verification/result?callback=cx_captcha_function';
const URL_CAPTCHA_IMAGE = 'https://captcha.chaoxing.com/captcha/get/verification/image?callback=cx_captcha_function';
const URL_CLOUD_TOKEN = 'https://pan-yz.chaoxing.com/api/token/uservalid';
const URL_CLOUD_UPLOAD = 'https://pan-yz.chaoxing.com/upload?_from=mobilelearn&_token=';
const CAPTCHA_ID = 'Qt9FIw9o4pwRjOyqM6yizZBh682qN2TU';
const CAPTCHA_VERSION = '1.1.20';
const SIGN_INFO_EXPIRED_MESSAGE = '签到信息获取失败，登录状态可能已过期';
const SIGN_REQUEST_EXPIRED_MESSAGE = '签到失败，登录状态可能已过期';
const SIGN_IMAGE_UPLOAD_FAILED_MESSAGE = '签到图片上传失败';

function generateDeviceCode() {
  const seed = `${randomUUID().replace(/-/g, '')}${randomUUID().replace(/-/g, '')}`;
  const raw = createHash('sha256').update(seed).digest();
  return Buffer.concat([raw, raw]).toString('base64');
}

function md5(value) {
  return createHash('md5').update(String(value)).digest('hex');
}

function parseCaptchaBody(body = '') {
  const raw = String(body || '').trim();

  if (!raw || raw.startsWith('<') || /login/i.test(raw)) {
    throw new AppError('AUTH_EXPIRED', SIGN_INFO_EXPIRED_MESSAGE);
  }

  try {
    return JSON.parse(raw.replace(/^cx_captcha_function\(/, '').replace(/\)$/, ''));
  } catch (error) {
    throw new AppError('AUTH_EXPIRED', SIGN_INFO_EXPIRED_MESSAGE);
  }
}

function parseCaptchaExtraData(extraData = '') {
  try {
    return JSON.parse(String(extraData || '').replace(/\\"/g, '"'));
  } catch (error) {
    throw new AppError('AUTH_EXPIRED', SIGN_INFO_EXPIRED_MESSAGE);
  }
}

function buildCaptchaReferer(account, payload) {
  return `${URL_PRESIGN}&courseId=${encodeURIComponent(payload.courseId)}&classId=${encodeURIComponent(payload.classId)}&activePrimaryId=${encodeURIComponent(payload.activeId)}&uid=${encodeURIComponent(String(account.userInfo.puid))}`;
}

function mapRawSignResult(raw) {
  // 记录签到接口原始响应，用于排查未知结果
  console.log('[signService] ====== 签到原始响应 ======');
  console.log('[signService] raw body (type=%s, len=%d): %s', typeof raw, String(raw || '').length, String(raw || '').slice(0, 500));

  if (raw === 'success') return { success: true, code: 'OK' };
  if (raw === 'success2') return { success: false, code: 'SIGN_ENDED' };
  if (raw === '您已签到过了') return { success: false, code: 'SIGN_ALREADY_DONE' };
  if (raw === 'validate') return { success: false, code: 'SIGN_CAPTCHA_REQUIRED' };
  if (raw === 'errorLocation2') return { success: false, code: 'SIGN_LOCATION_INVALID' };
  if (raw === '同一设备不允许重复签到') return { success: false, code: 'SIGN_ALREADY_DONE' };

  // 未知的签到响应，记录完整内容
  console.error('[signService] ⚠️ 未识别的签到响应，前300字符:', String(raw || '').slice(0, 300));
  return { success: false, code: 'INTERNAL_ERROR', _rawBody: String(raw || '').slice(0, 200) };
}

function getSignType(otherId) {
  const normalized = otherId === undefined || otherId === null
    ? ''
    : String(otherId);

  if (normalized === '0') return 'normal';
  if (normalized === '2') return 'qrCode';
  if (normalized === '3') return 'gesture';
  if (normalized === '4') return 'location';
  if (normalized === '5') return 'signCode';
  return 'unsupported';
}

function normalizeSignMeta(signInfo = {}, activeId) {
  const otherId = signInfo.otherId === undefined || signInfo.otherId === null
    ? ''
    : String(signInfo.otherId);
  const signType = getSignType(otherId);

  return {
    activeId: String(activeId || signInfo.activeId || ''),
    otherId,
    signType,
    requiresPhoto: Number(signInfo.ifphoto) === 1,
    requiresLocation: signType === 'location' || Number(signInfo.ifopenAddress) === 1,
    canRefreshQrCode: Number(signInfo.ifrefreshewm) === 1,
    requiresCaptcha: Number(signInfo.ifNeedVCode) === 1,
  };
}

async function getSignInfo(account, activeId) {
  const response = await requestJson(`${URL_SIGN_INFO}?activeId=${encodeURIComponent(activeId)}`, {
    method: 'GET',
    headers: {
      'User-Agent': USER_AGENT,
      Cookie: buildCookieHeader(account.cookieJar || []),
    },
  });
  let payload;

  try {
    payload = JSON.parse(response.body || '{}');
  } catch (error) {
    throw new AppError('AUTH_EXPIRED', SIGN_INFO_EXPIRED_MESSAGE);
  }

  const signInfo = payload && payload.data ? payload.data : null;
  if (!signInfo || signInfo.otherId === undefined || signInfo.otherId === null || signInfo.otherId === '') {
    throw new AppError('AUTH_EXPIRED', SIGN_INFO_EXPIRED_MESSAGE);
  }

  return signInfo;
}

async function getSignMeta(account, activeId) {
  const signInfo = await getSignInfo(account, activeId);
  return normalizeSignMeta(signInfo, activeId);
}

function buildCommonSignParams(account, payload) {
  const params = {
    activeId: payload.activeId,
    uid: account.userInfo.puid,
    name: account.userInfo.name,
    fid: account.userInfo.fid,
    deviceCode: payload.deviceCode || generateDeviceCode(),
  };

  if (isNonEmptyString(payload.validate)) {
    params.validate = payload.validate.trim();
  }

  return params;
}

function resolveSignResult(raw, fallbackCode) {
  const body = String(raw || '').trim();

  if (!body || body.startsWith('<') || /login/i.test(body)) {
    throw new AppError('AUTH_EXPIRED', SIGN_REQUEST_EXPIRED_MESSAGE);
  }

  const result = mapRawSignResult(body);
  if (result.code === 'INTERNAL_ERROR' && fallbackCode) {
    return {
      success: false,
      code: fallbackCode,
    };
  }

  return result;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function hasLocationPayload(payload = {}) {
  return isNonEmptyString(payload.latitude)
    && isNonEmptyString(payload.longitude)
    && isNonEmptyString(payload.address);
}

function normalizeCoordinate(value) {
  const numeric = Number(value);

  if (Number.isFinite(numeric)) {
    return numeric.toFixed(6);
  }

  return String(value || '');
}

function buildLocationJson(payload = {}) {
  return JSON.stringify({
    result: 1,
    latitude: normalizeCoordinate(payload.latitude),
    longitude: normalizeCoordinate(payload.longitude),
    address: String(payload.address || ''),
    mockData: '{"strategy":0,"probability":-1}',
  });
}

function isAlreadySignedFromPreSign(signType, responseBody) {
  const body = String(responseBody || '');

  if (signType === 'location') {
    return !body.includes('恭喜你已完成签');
  }

  if (signType === 'signCode') {
    return !body.includes('输入发起者设置的签到码完成签到');
  }

  if (signType === 'qrCode') {
    return !body.includes('扫一扫');
  }

  if (signType === 'gesture') {
    return !body.includes('传达的手势图案');
  }

  if (signType === 'normal') {
    return !body.includes('请先拍照')
      && !body.includes('<div class="zactives-btn" onclick="send()">');
  }

  return false;
}

async function preSignStatus(account, payload) {
  const signType = String(payload.signType || '');

  if (!signType || signType === 'unsupported') {
    throw new AppError('UNSUPPORTED_SIGN_TYPE', '当前活动类型暂不支持签到校验');
  }

  const params = new URLSearchParams({
    courseId: String(payload.courseId || ''),
    classId: String(payload.classId || ''),
    activePrimaryId: String(payload.activeId || ''),
    uid: String(account.userInfo.puid),
  });
  const body = new URLSearchParams({
    ext: String(payload.ext || ''),
  }).toString();
  const response = await requestJson(`${URL_PRESIGN}&${params.toString()}`, {
    method: 'POST',
    followRedirects: false,
    headers: {
      'User-Agent': USER_AGENT,
      Cookie: buildCookieHeader(account.cookieJar || []),
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': String(Buffer.byteLength(body)),
    },
    body,
  });

  const rawBody = String(response.body || '');
  if (response.statusCode === 302) {
    throw new AppError('AUTH_EXPIRED', SIGN_REQUEST_EXPIRED_MESSAGE);
  }

  if (rawBody.includes('校验失败，未查询到活动数据')) {
    throw new AppError('SIGN_ACTIVITY_NO_PERMISSION', '当前账号不在该班级中');
  }

  if (!rawBody) {
    throw new AppError('AUTH_EXPIRED', SIGN_REQUEST_EXPIRED_MESSAGE);
  }

  return {
    alreadySigned: isAlreadySignedFromPreSign(signType, rawBody),
    signType,
  };
}

async function requestSign(account, params, fallbackCode) {
  const response = await requestJson(`${URL_SIGN}&${params.toString()}`, {
    method: 'GET',
    headers: {
      'User-Agent': USER_AGENT,
      Cookie: buildCookieHeader(account.cookieJar || []),
    },
  });

  return resolveSignResult(response.body, fallbackCode);
}

async function getCloudUploadToken(account) {
  const response = await requestJson(URL_CLOUD_TOKEN, {
    method: 'GET',
    headers: {
      'User-Agent': USER_AGENT,
      Cookie: buildCookieHeader(account.cookieJar || []),
    },
  });
  let payload;

  try {
    payload = JSON.parse(response.body || '{}');
  } catch (error) {
    throw new AppError('AUTH_EXPIRED', SIGN_INFO_EXPIRED_MESSAGE);
  }

  if (!payload || !payload._token) {
    throw new AppError('AUTH_EXPIRED', SIGN_INFO_EXPIRED_MESSAGE);
  }

  return payload._token;
}

function buildMultipartBody(fields, file) {
  const boundary = `----chaoxing-sign-${Date.now().toString(16)}`;
  const chunks = [];

  Object.entries(fields).forEach(([name, value]) => {
    chunks.push(Buffer.from(`--${boundary}\r\n`));
    chunks.push(
      Buffer.from(`Content-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`),
    );
  });

  chunks.push(Buffer.from(`--${boundary}\r\n`));
  chunks.push(
    Buffer.from(
      `Content-Disposition: form-data; name="${file.fieldName}"; filename="${file.filename}"\r\n`,
    ),
  );
  chunks.push(Buffer.from(`Content-Type: ${file.contentType}\r\n\r\n`));
  chunks.push(file.buffer);
  chunks.push(Buffer.from('\r\n'));
  chunks.push(Buffer.from(`--${boundary}--\r\n`));

  return {
    boundary,
    body: Buffer.concat(chunks),
  };
}

async function uploadSignImage(account, photoFileId, cloudSdk = cloud) {
  let downloaded;

  try {
    downloaded = await cloudSdk.downloadFile({
      fileID: photoFileId,
    });
  } catch (error) {
    throw new AppError('SIGN_IMAGE_UPLOAD_FAILED', SIGN_IMAGE_UPLOAD_FAILED_MESSAGE);
  }

  const fileBuffer = Buffer.isBuffer(downloaded.fileContent)
    ? downloaded.fileContent
    : Buffer.from(downloaded.fileContent || '');

  if (!fileBuffer.length) {
    throw new AppError('SIGN_IMAGE_UPLOAD_FAILED', SIGN_IMAGE_UPLOAD_FAILED_MESSAGE);
  }

  const token = await getCloudUploadToken(account);
  const multipart = buildMultipartBody(
    {
      puid: String(account.userInfo.puid),
    },
    {
      fieldName: 'file',
      filename: `${Date.now()}.jpg`,
      contentType: 'image/jpeg',
      buffer: fileBuffer,
    },
  );

  const response = await requestJson(`${URL_CLOUD_UPLOAD}${token}`, {
    method: 'POST',
    headers: {
      'User-Agent': USER_AGENT,
      Cookie: buildCookieHeader(account.cookieJar || []),
      'Content-Type': `multipart/form-data; boundary=${multipart.boundary}`,
      'Content-Length': String(multipart.body.length),
    },
    body: multipart.body,
    timeout: 30000,
  });

  let payload;

  try {
    payload = JSON.parse(response.body || '{}');
  } catch (error) {
    throw new AppError('SIGN_IMAGE_UPLOAD_FAILED', SIGN_IMAGE_UPLOAD_FAILED_MESSAGE);
  }

  if (!payload || !payload.objectId) {
    throw new AppError('SIGN_IMAGE_UPLOAD_FAILED', SIGN_IMAGE_UPLOAD_FAILED_MESSAGE);
  }

  return payload.objectId;
}

async function signByLocation(account, payload) {
  const signMeta = await getSignMeta(account, payload.activeId);

  if (signMeta.signType !== 'location') {
    throw new AppError('UNSUPPORTED_SIGN_TYPE', '当前活动不是位置签到');
  }

  const params = new URLSearchParams({
    ...buildCommonSignParams(account, payload),
    latitude: String(payload.latitude || ''),
    longitude: String(payload.longitude || ''),
    address: String(payload.address || ''),
  });

  return requestSign(account, params);
}

async function signByNormal(account, payload) {
  const signMeta = await getSignMeta(account, payload.activeId);

  if (signMeta.signType !== 'normal') {
    throw new AppError('UNSUPPORTED_SIGN_TYPE', '当前活动不是普通签到');
  }

  let objectId = isNonEmptyString(payload.objectId) ? payload.objectId.trim() : '';
  if (signMeta.requiresPhoto && !objectId) {
    if (!isNonEmptyString(payload.photoFileId)) {
      throw new AppError('VALIDATION_ERROR', '图片签到需要上传照片');
    }

    objectId = await uploadSignImage(account, payload.photoFileId.trim());
  }

  const params = new URLSearchParams({
    ...buildCommonSignParams(account, payload),
  });

  if (objectId) {
    params.set('objectId', objectId);
  }

  return requestSign(account, params);
}

async function signByCode(account, payload) {
  const signMeta = await getSignMeta(account, payload.activeId);

  if (signMeta.signType !== 'signCode') {
    throw new AppError('UNSUPPORTED_SIGN_TYPE', '当前活动不是签到码签到');
  }

  const params = new URLSearchParams({
    ...buildCommonSignParams(account, payload),
    latitude: '',
    longitude: '',
    signCode: String(payload.signCode || ''),
  });

  return requestSign(account, params, 'SIGN_CODE_INVALID');
}

async function signByGesture(account, payload) {
  const signMeta = await getSignMeta(account, payload.activeId);

  if (signMeta.signType !== 'gesture') {
    throw new AppError('UNSUPPORTED_SIGN_TYPE', '当前活动不是手势签到');
  }

  const params = new URLSearchParams({
    ...buildCommonSignParams(account, payload),
    latitude: '',
    longitude: '',
    signCode: String(payload.gestureCode || ''),
  });

  return requestSign(account, params, 'SIGN_GESTURE_INVALID');
}

async function signByQrCode(account, payload) {
  const signMeta = await getSignMeta(account, payload.activeId);

  if (signMeta.signType !== 'qrCode') {
    throw new AppError('UNSUPPORTED_SIGN_TYPE', '当前活动不是二维码签到');
  }

  if (signMeta.requiresLocation && !hasLocationPayload(payload)) {
    throw new AppError('VALIDATION_ERROR', '二维码签到位置参数不能为空');
  }

  const params = new URLSearchParams({
    ...buildCommonSignParams(account, payload),
    enc: String(payload.enc || ''),
    latitude: '-1',
    longitude: '-1',
  });

  if (hasLocationPayload(payload)) {
    params.set('location', buildLocationJson(payload));
  }

  return requestSign(account, params, 'SIGN_QRCODE_INVALID');
}

async function getCaptchaConf() {
  const response = await requestJson(`${URL_CAPTCHA_CONF}&captchaId=${encodeURIComponent(CAPTCHA_ID)}&_=${Date.now()}`, {
    method: 'GET',
    headers: {
      'User-Agent': USER_AGENT,
    },
  });

  return Number(parseCaptchaBody(response.body || '').t || 0);
}

async function getCaptchaChallenge(account, payload) {
  const captchaTimestamp = await getCaptchaConf();
  const type = 'slide';
  const captchaKey = md5(`${captchaTimestamp}${randomUUID()}`);
  const iv = md5(`${CAPTCHA_ID}${type}${Date.now()}${randomUUID()}`);
  const token = `${md5(`${captchaTimestamp}${CAPTCHA_ID}${type}${captchaKey}`)}:${captchaTimestamp + 300000}`;
  const referer = buildCaptchaReferer(account, payload);

  const response = await requestJson(
    `${URL_CAPTCHA_IMAGE}&captchaId=${encodeURIComponent(CAPTCHA_ID)}&type=${type}&version=${CAPTCHA_VERSION}&captchaKey=${encodeURIComponent(captchaKey)}&token=${encodeURIComponent(token)}&referer=${encodeURIComponent(referer)}&iv=${encodeURIComponent(iv)}&_=${Date.now()}`,
    {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Cookie: buildCookieHeader(account.cookieJar || []),
      },
    },
  );

  const json = parseCaptchaBody(response.body || '');

  return {
    captchaId: CAPTCHA_ID,
    type,
    version: CAPTCHA_VERSION,
    token: json.token,
    captchaKey,
    iv,
    shadeImageUrl: json.imageVerificationVo.shadeImage,
    cutoutImageUrl: json.imageVerificationVo.cutoutImage,
  };
}

async function checkCaptchaResult(account, payload) {
  const captchaData = payload.captchaData || {};
  const referer = buildCaptchaReferer(account, payload);
  const response = await requestJson(
    `${URL_CAPTCHA_RESULT}&captchaId=${encodeURIComponent(captchaData.captchaId)}&type=${encodeURIComponent(captchaData.type)}&token=${encodeURIComponent(captchaData.token)}&textClickArr=${encodeURIComponent(`[{"x":${Math.trunc(Number(payload.xPosition || 0))}}]`)}&coordinate=%5B%5D&runEnv=10&version=${encodeURIComponent(captchaData.version)}&t=a&iv=${encodeURIComponent(captchaData.iv)}&_=${Date.now()}`,
    {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Cookie: buildCookieHeader(account.cookieJar || []),
        Referer: referer,
      },
    },
  );

  const json = parseCaptchaBody(response.body || '');
  if (json.error === 1) {
    throw new AppError('CAPTCHA_CHECK_FAILED', json.msg || '滑块验证失败');
  }
  if (!json.result) {
    throw new AppError('CAPTCHA_CHECK_FAILED', '滑块验证失败');
  }

  const extraData = parseCaptchaExtraData(json.extraData);
  const validate = String(extraData.validate || '').trim();
  if (!validate) {
    throw new AppError('CAPTCHA_CHECK_FAILED', '滑块验证失败');
  }

  return {
    validate,
  };
}

module.exports = {
  URL_SIGN_INFO,
  URL_SIGN,
  URL_PRESIGN,
  URL_CAPTCHA_CONF,
  URL_CAPTCHA_RESULT,
  URL_CAPTCHA_IMAGE,
  URL_CLOUD_TOKEN,
  URL_CLOUD_UPLOAD,
  CAPTCHA_ID,
  CAPTCHA_VERSION,
  SIGN_INFO_EXPIRED_MESSAGE,
  SIGN_REQUEST_EXPIRED_MESSAGE,
  mapRawSignResult,
  getSignType,
  normalizeSignMeta,
  getSignInfo,
  getSignMeta,
  preSignStatus,
  resolveSignResult,
  generateDeviceCode,
  signByLocation,
  signByNormal,
  signByCode,
  signByGesture,
  signByQrCode,
  getCaptchaConf,
  getCaptchaChallenge,
  checkCaptchaResult,
  uploadSignImage,
};
