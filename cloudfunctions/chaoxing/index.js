const cloud = require('wx-server-sdk');
const { AppError } = require('./lib/errors');
const { ok, fail } = require('./lib/result');
const accountRepository = require('./repositories/accountRepository');
const logRepository = require('./repositories/logRepository');
const { createAuthService } = require('./services/authService');
const { fetchCourses } = require('./services/courseService');
const { fetchActivities } = require('./services/activityService');
const signService = require('./services/signService');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV,
});

const authService = createAuthService();

async function ping() {
  return {
    pong: true,
  };
}

async function writeOperationLogSafe(entry) {
  try {
    await logRepository.writeOperationLog({
      meta: {},
      ...entry,
    });
  } catch (error) {
    console.error('writeOperationLog failed', error);
  }
}

async function requireAccount(wxContext, accountId) {
  const account = await accountRepository.ensureAccountId(
    wxContext.OPENID,
    accountId || '',
  );

  if (!account) {
    throw new AppError('ACCOUNT_NOT_FOUND', '未找到可用账号');
  }

  return account;
}

async function withSessionRetry(account, run) {
  const activeAccount = await authService.ensureSession(account);

  try {
    return await run(activeAccount);
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== 'AUTH_EXPIRED') {
      throw error;
    }

    const refreshedAccount = await authService.refreshSession(activeAccount);
    return run(refreshedAccount);
  }
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

const handlers = {
  ping,
  async login({ wxContext, payload }) {
    if (
      typeof payload.phone !== 'string'
      || typeof payload.password !== 'string'
      || !payload.phone.trim()
      || !payload.password.trim()
    ) {
      throw new AppError('VALIDATION_ERROR', '手机号和密码不能为空');
    }

    return authService.login({
      openid: wxContext.OPENID,
      phone: payload.phone.trim(),
      password: payload.password,
    });
  },
  async listAccounts({ wxContext }) {
    const rows = await accountRepository.listAccountsByOpenId(wxContext.OPENID);
    return rows.map(accountRepository.sanitizeAccountForClient);
  },
  async getCurrentAccount({ wxContext, payload }) {
    const account = await requireAccount(wxContext, payload.accountId);

    const activeAccount = await authService.ensureSession(account);
    return accountRepository.sanitizeAccountForClient(activeAccount);
  },
  async setDefaultAccount({ wxContext, payload }) {
    const updated = await accountRepository.setDefaultAccount(wxContext.OPENID, payload.accountId);

    if (!updated) {
      throw new AppError('ACCOUNT_NOT_FOUND', '未找到可用账号');
    }

    return { accountId: payload.accountId };
  },
  async deleteAccount({ wxContext, payload }) {
    const deleted = await accountRepository.deleteAccount(wxContext.OPENID, payload.accountId);
    return { deleted };
  },
  async getCourses({ wxContext, payload }) {
    const account = await requireAccount(wxContext, payload.accountId);
    return withSessionRetry(account, (activeAccount) => fetchCourses(activeAccount));
  },
  async getActivities({ wxContext, payload }) {
    if (!payload.courseId || !payload.classId) {
      throw new AppError('VALIDATION_ERROR', '课程参数不能为空');
    }

    const account = await requireAccount(wxContext, payload.accountId);
    return withSessionRetry(
      account,
      (activeAccount) => fetchActivities(activeAccount, payload.courseId, payload.classId),
    );
  },
  async getSignMeta({ wxContext, payload }) {
    if (!isNonEmptyString(payload.activeId)) {
      throw new AppError('VALIDATION_ERROR', '活动参数不能为空');
    }

    const account = await requireAccount(wxContext, payload.accountId);
    return withSessionRetry(
      account,
      (activeAccount) => signService.getSignMeta(activeAccount, payload.activeId.trim()),
    );
  },
  async preSignStatus({ wxContext, payload }) {
    if (
      !isNonEmptyString(payload.activeId)
      || !isNonEmptyString(payload.courseId)
      || !isNonEmptyString(payload.classId)
    ) {
      throw new AppError('VALIDATION_ERROR', '签到校验参数不能为空');
    }

    const account = await requireAccount(wxContext, payload.accountId);
    return withSessionRetry(
      account,
      (activeAccount) => signService.preSignStatus(activeAccount, {
        ...payload,
        activeId: payload.activeId.trim(),
        courseId: payload.courseId.trim(),
        classId: payload.classId.trim(),
        ext: isNonEmptyString(payload.ext) ? payload.ext : '',
        signType: isNonEmptyString(payload.signType) ? payload.signType.trim() : '',
      }),
    );
  },
  async signByNormal({ wxContext, payload }) {
    if (!isNonEmptyString(payload.activeId)) {
      throw new AppError('VALIDATION_ERROR', '普通签到参数不能为空');
    }

    const account = await requireAccount(wxContext, payload.accountId);
    return withSessionRetry(
      account,
      (activeAccount) => signService.signByNormal(activeAccount, {
        ...payload,
        activeId: payload.activeId.trim(),
        photoFileId: isNonEmptyString(payload.photoFileId) ? payload.photoFileId.trim() : '',
        objectId: isNonEmptyString(payload.objectId) ? payload.objectId.trim() : '',
        validate: isNonEmptyString(payload.validate) ? payload.validate.trim() : '',
      }),
    );
  },
  async signByLocation({ wxContext, payload }) {
    if (
      !isNonEmptyString(payload.activeId)
      || !isNonEmptyString(payload.latitude)
      || !isNonEmptyString(payload.longitude)
      || !isNonEmptyString(payload.address)
    ) {
      throw new AppError('VALIDATION_ERROR', '位置签到参数不能为空');
    }

    const account = await requireAccount(wxContext, payload.accountId);
    return withSessionRetry(
      account,
      (activeAccount) => signService.signByLocation(activeAccount, {
        ...payload,
        activeId: payload.activeId.trim(),
        latitude: payload.latitude.trim(),
        longitude: payload.longitude.trim(),
        address: payload.address.trim(),
        validate: isNonEmptyString(payload.validate) ? payload.validate.trim() : '',
      }),
    );
  },
  async signByQrCode({ wxContext, payload }) {
    if (!isNonEmptyString(payload.activeId) || !isNonEmptyString(payload.enc)) {
      throw new AppError('VALIDATION_ERROR', '二维码签到参数不能为空');
    }

    const account = await requireAccount(wxContext, payload.accountId);
    return withSessionRetry(
      account,
      (activeAccount) => signService.signByQrCode(activeAccount, {
        ...payload,
        activeId: payload.activeId.trim(),
        enc: payload.enc.trim(),
        latitude: isNonEmptyString(payload.latitude) ? payload.latitude.trim() : '',
        longitude: isNonEmptyString(payload.longitude) ? payload.longitude.trim() : '',
        address: isNonEmptyString(payload.address) ? payload.address.trim() : '',
        validate: isNonEmptyString(payload.validate) ? payload.validate.trim() : '',
      }),
    );
  },
  async signByCode({ wxContext, payload }) {
    if (!isNonEmptyString(payload.activeId) || !isNonEmptyString(payload.signCode)) {
      throw new AppError('VALIDATION_ERROR', '签到码参数不能为空');
    }

    const account = await requireAccount(wxContext, payload.accountId);
    return withSessionRetry(
      account,
      (activeAccount) => signService.signByCode(activeAccount, {
        ...payload,
        activeId: payload.activeId.trim(),
        signCode: payload.signCode.trim(),
        validate: isNonEmptyString(payload.validate) ? payload.validate.trim() : '',
      }),
    );
  },
  async signByGesture({ wxContext, payload }) {
    if (!isNonEmptyString(payload.activeId) || !isNonEmptyString(payload.gestureCode)) {
      throw new AppError('VALIDATION_ERROR', '手势签到参数不能为空');
    }

    const account = await requireAccount(wxContext, payload.accountId);
    return withSessionRetry(
      account,
      (activeAccount) => signService.signByGesture(activeAccount, {
        ...payload,
        activeId: payload.activeId.trim(),
        gestureCode: payload.gestureCode.trim(),
        validate: isNonEmptyString(payload.validate) ? payload.validate.trim() : '',
      }),
    );
  },
  async getCaptchaChallenge({ wxContext, payload }) {
    if (
      !isNonEmptyString(payload.activeId)
      || !isNonEmptyString(payload.courseId)
      || !isNonEmptyString(payload.classId)
    ) {
      throw new AppError('VALIDATION_ERROR', '验证码参数不能为空');
    }

    const account = await requireAccount(wxContext, payload.accountId);
    return withSessionRetry(
      account,
      (activeAccount) => signService.getCaptchaChallenge(activeAccount, {
        accountId: payload.accountId,
        activeId: payload.activeId.trim(),
        classId: payload.classId.trim(),
        courseId: payload.courseId.trim(),
      }),
    );
  },
  async checkCaptchaResult({ wxContext, payload }) {
    if (
      !isNonEmptyString(payload.activeId)
      || !isNonEmptyString(payload.courseId)
      || !isNonEmptyString(payload.classId)
      || !payload.captchaData
    ) {
      throw new AppError('VALIDATION_ERROR', '验证码校验参数不能为空');
    }

    const account = await requireAccount(wxContext, payload.accountId);
    return withSessionRetry(
      account,
      (activeAccount) => signService.checkCaptchaResult(activeAccount, {
        activeId: payload.activeId.trim(),
        classId: payload.classId.trim(),
        courseId: payload.courseId.trim(),
        captchaData: payload.captchaData,
        xPosition: payload.xPosition,
      }),
    );
  },
  async getCaptchaChallenge({ wxContext, payload }) {
    if (
      !isNonEmptyString(payload.activeId)
      || !isNonEmptyString(payload.courseId)
      || !isNonEmptyString(payload.classId)
    ) {
      throw new AppError('VALIDATION_ERROR', '验证码参数不能为空');
    }

    const account = await requireAccount(wxContext, payload.accountId);
    return withSessionRetry(
      account,
      (activeAccount) => signService.getCaptchaChallenge(activeAccount, {
        accountId: payload.accountId,
        activeId: payload.activeId.trim(),
        classId: payload.classId.trim(),
        courseId: payload.courseId.trim(),
      }),
    );
  },
  async checkCaptchaResult({ wxContext, payload }) {
    if (
      !isNonEmptyString(payload.activeId)
      || !isNonEmptyString(payload.courseId)
      || !isNonEmptyString(payload.classId)
      || !payload.captchaData
    ) {
      throw new AppError('VALIDATION_ERROR', '验证码校验参数不能为空');
    }

    const account = await requireAccount(wxContext, payload.accountId);
    return withSessionRetry(
      account,
      (activeAccount) => signService.checkCaptchaResult(activeAccount, {
        activeId: payload.activeId.trim(),
        classId: payload.classId.trim(),
        courseId: payload.courseId.trim(),
        captchaData: payload.captchaData,
        xPosition: payload.xPosition,
      }),
    );
  },
};

exports.ping = ping;
exports.handlers = handlers;
exports.writeOperationLogSafe = writeOperationLogSafe;
exports.login = handlers.login;
exports.listAccounts = handlers.listAccounts;
exports.getCurrentAccount = handlers.getCurrentAccount;
exports.setDefaultAccount = handlers.setDefaultAccount;
exports.deleteAccount = handlers.deleteAccount;
exports.getCourses = handlers.getCourses;
exports.getActivities = handlers.getActivities;
exports.getSignMeta = handlers.getSignMeta;
exports.preSignStatus = handlers.preSignStatus;
exports.signByNormal = handlers.signByNormal;
exports.signByLocation = handlers.signByLocation;
exports.signByQrCode = handlers.signByQrCode;
exports.signByCode = handlers.signByCode;
exports.signByGesture = handlers.signByGesture;
exports.getCaptchaChallenge = handlers.getCaptchaChallenge;
exports.checkCaptchaResult = handlers.checkCaptchaResult;

exports.main = async (event = {}) => {
  const action = event.action;
  const payload = event.payload || {};
  const wxContext = cloud.getWXContext();

  try {
    const handler = handlers[action];

    if (!handler) {
      throw new AppError('VALIDATION_ERROR', `unknown action: ${action}`);
    }

    const data = await handler({
      payload,
      wxContext,
      cloud,
    });

    await writeOperationLogSafe({
      openid: wxContext.OPENID,
      accountId: data && data.accountId ? data.accountId : payload.accountId || '',
      action,
      success: true,
      code: 'OK',
      message: 'ok',
    });

    return ok(data);
  } catch (error) {
    const code = error instanceof AppError ? error.code : 'INTERNAL_ERROR';
    const message = error instanceof AppError ? error.message : (error.message || 'unexpected error');

    await writeOperationLogSafe({
      openid: wxContext.OPENID,
      accountId: payload.accountId || '',
      action,
      success: false,
      code,
      message,
    });

    if (error instanceof AppError) {
      return fail(error.code, error.message);
    }

    return fail('INTERNAL_ERROR', error.message || 'unexpected error');
  }
};
