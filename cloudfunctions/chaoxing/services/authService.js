const { randomUUID } = require('node:crypto');
const { AppError } = require('../lib/errors');
const { encryptText, decryptText } = require('../lib/crypto');
const { encryptForLogin } = require('../lib/chaoxingCrypto');
const chaoxingApi = require('./chaoxingApi');
const accountRepository = require('../repositories/accountRepository');
const logRepository = require('../repositories/logRepository');

function defaultDeps() {
  return {
    api: chaoxingApi,
    accountRepository,
    logRepository,
    crypto: {
      encryptText,
      decryptText,
    },
    chaoxingCrypto: {
      encryptText: encryptForLogin,
    },
    now: () => Date.now(),
    createAccountId: () => `acc_${randomUUID()}`,
  };
}

function buildPhoneMasked(phone = '') {
  if (phone.length < 7) {
    return phone;
  }

  return `${phone.slice(0, 3)}****${phone.slice(-4)}`;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function hasValidUserIdentity(userInfo = {}) {
  if (!userInfo || typeof userInfo !== 'object') {
    return false;
  }

  const hasName = isNonEmptyString(userInfo.name);
  const hasPrimaryId = userInfo.uid !== undefined && userInfo.uid !== null;
  const hasPuid = userInfo.puid !== undefined && userInfo.puid !== null;
  const hasUname = isNonEmptyString(userInfo.uname);

  return hasName && (hasPrimaryId || hasPuid || hasUname);
}

function normalizeUserInfoResult(result, fallbackCookieJar) {
  const normalized = result && result.userInfo
    ? {
      userInfo: result.userInfo,
      cookieJar: result.cookieJar || fallbackCookieJar,
    }
    : {
      userInfo: result || {},
      cookieJar: fallbackCookieJar,
    };

  if (!hasValidUserIdentity(normalized.userInfo)) {
    throw new AppError('AUTH_EXPIRED', '登录状态可能已过期');
  }

  return normalized;
}

function sanitizeUserInfo(userInfo = {}) {
  return {
    uid: userInfo.uid,
    fid: userInfo.fid,
    name: userInfo.name,
    schoolname: userInfo.schoolname,
    uname: userInfo.uname,
    pic: String(userInfo.pic || '').replace('http://', 'https://'),
    puid: userInfo.puid,
  };
}

async function writeReloginLog(logWriter, entry) {
  if (!logWriter || !logWriter.writeOperationLog) {
    return;
  }

  try {
    await logWriter.writeOperationLog({
      meta: {},
      ...entry,
    });
  } catch (error) {
    console.error('write relogin log failed', error);
  }
}

function createAuthService(overrides = {}) {
  const baseDeps = defaultDeps();
  const deps = {
    ...baseDeps,
    ...overrides,
    crypto: {
      ...baseDeps.crypto,
      ...(overrides.crypto || {}),
    },
    chaoxingCrypto: {
      ...baseDeps.chaoxingCrypto,
      ...(overrides.chaoxingCrypto || {}),
    },
  };

  async function reloginAccount(account) {
    const now = deps.now();

    try {
      const phone = deps.crypto.decryptText(account.phoneEncrypted);
      const password = deps.crypto.decryptText(account.passwordEncrypted);
      const loginResult = await deps.api.login({
        encryptedPhone: deps.chaoxingCrypto.encryptText(phone),
        encryptedPassword: deps.chaoxingCrypto.encryptText(password),
      });

      if (!loginResult.payload || !loginResult.payload.status) {
        throw new AppError('AUTH_EXPIRED', '登录信息已过期，请重新登录');
      }

      const sessionResult = normalizeUserInfoResult(
        await deps.api.getUserInfo(loginResult.cookieJar),
        loginResult.cookieJar,
      );
      const refreshedAccount = await deps.accountRepository.saveAccount({
        ...account,
        cookieJar: sessionResult.cookieJar,
        userInfo: {
          ...account.userInfo,
          ...sanitizeUserInfo(sessionResult.userInfo),
        },
        sessionStatus: 'active',
        lastLoginAt: now,
        lastActiveAt: now,
        updatedAt: now,
      });

      await writeReloginLog(deps.logRepository, {
        openid: account.openid,
        accountId: account.accountId,
        action: 'relogin',
        success: true,
        code: 'OK',
        message: 'ok',
      });

      return refreshedAccount;
    } catch (reloginError) {
      await writeReloginLog(deps.logRepository, {
        openid: account.openid,
        accountId: account.accountId,
        action: 'relogin',
        success: false,
        code: reloginError instanceof AppError ? reloginError.code : 'INTERNAL_ERROR',
        message: reloginError.message || 'unexpected error',
      });

      throw reloginError;
    }
  }

  return {
    async login({ openid, phone, password }) {
      console.log('[authService] ====== LOGIN START ======');
      console.log('[authService] 收到登录请求，开始处理账号鉴权');

      // Step 1: 加密
      console.log('[authService] Step1 开始加密...');
      const encryptedPhone = deps.crypto.encryptText(phone);
      const encryptedPassword = deps.crypto.encryptText(password);
      const loginEncryptedPhone = deps.chaoxingCrypto.encryptText(phone);
      const loginEncryptedPassword = deps.chaoxingCrypto.encryptText(password);
      console.log('[authService] Step1 加密完成');

      // 并行查询已有账号和全部账号列表
      const [existingAccount, allAccounts] = await Promise.all([
        deps.accountRepository.findAccountByPhoneEncrypted(openid, encryptedPhone).catch((e) => {
          console.warn('[authService] findAccountByPhoneEncrypted 异常:', e.message);
          return null;
        }),
        deps.accountRepository.listAccountsByOpenId(openid).catch((e) => {
          console.warn('[authService] listAccountsByOpenId 异常:', e.message);
          return [];
        }),
      ]);

      console.log('[authService] 已有账号:', existingAccount ? existingAccount.accountId : '无');
      console.log('[authService] 全部账号数:', allAccounts.length);

      // Step 2: 调用超星登录接口
      console.log('[authService] Step2 调用 chaoxingApi.login...');
      let loginResult;
      try {
        loginResult = await deps.api.login({
          encryptedPhone: loginEncryptedPhone,
          encryptedPassword: loginEncryptedPassword,
        });
      } catch (apiError) {
        console.error('[authService] Step2 超星API调用异常:', apiError.message);
        throw apiError;
      }

      console.log('[authService] Step2 收到响应');
      console.log('[authService]   payload.status:', loginResult.payload && loginResult.payload.status);
      console.log('[authService]   payload.msg:', (loginResult.payload && loginResult.payload.msg) || '(无)');
      console.log('[authService]   payload.msg2:', (loginResult.payload && loginResult.payload.msg2) || '(无)');
      console.log('[authService]   cookieJar 数量:', loginResult.cookieJar ? loginResult.cookieJar.length : 0);

      if (!loginResult.payload || !loginResult.payload.status) {
        const errMsg = loginResult.payload && (loginResult.payload.msg2 || loginResult.payload.msg)
          ? loginResult.payload.msg2 || loginResult.payload.msg
          : '账号或密码错误';

        console.error('[authService] 登录失败:', errMsg);

        const httpInfo = loginResult._debug
          ? ` [HTTP ${loginResult._debug.statusCode}${loginResult._debug.contentType ? ` ${loginResult._debug.contentType}` : ''}]`
          : '';
        throw new AppError('AUTH_INVALID', `${errMsg}${httpInfo}`);
      }

      // Step 3: 获取用户信息
      console.log('[authService] Step3 调用 getUserInfo...');
      let userInfoResult;
      try {
        userInfoResult = normalizeUserInfoResult(
          await deps.api.getUserInfo(loginResult.cookieJar),
          loginResult.cookieJar,
        );
      } catch (infoError) {
        console.error('[authService] Step3 getUserInfo 失败:', infoError.message);
        throw new AppError('AUTH_INFO_FAILED', '获取用户信息失败: ' + infoError.message);
      }

      console.log('[authService] Step3 用户信息获取成功, name=', userInfoResult.userInfo.name);

      // Step 4: 保存账号
      const now = deps.now();

      let shouldBeDefault;
      if (existingAccount) {
        shouldBeDefault = existingAccount.isDefault === true;
      } else {
        shouldBeDefault = allAccounts.length === 0 || !allAccounts.some((item) => item.isDefault);
      }

      console.log('[authService] Step4 保存账号, isDefault=', shouldBeDefault);

      const savedAccount = await deps.accountRepository.saveAccount(
        deps.accountRepository.buildAccountRecord({
          openid,
          accountId: existingAccount ? existingAccount.accountId : deps.createAccountId(),
          phoneMasked: buildPhoneMasked(phone),
          phoneEncrypted: encryptedPhone,
          passwordEncrypted: encryptedPassword,
          cookieJar: userInfoResult.cookieJar,
          userInfo: sanitizeUserInfo(userInfoResult.userInfo),
          isDefault: shouldBeDefault,
          sessionStatus: 'active',
          lastLoginAt: now,
          lastActiveAt: now,
          createdAt: existingAccount ? existingAccount.createdAt : now,
        }),
      );

      console.log('[authService] ====== LOGIN SUCCESS ======');
      console.log('[authService]  accountId:', savedAccount.accountId);

      return deps.accountRepository.sanitizeAccountForClient(savedAccount);
    },

    async ensureSession(account) {
      const now = deps.now();

      try {
        const sessionResult = normalizeUserInfoResult(
          await deps.api.getUserInfo(account.cookieJar || []),
          account.cookieJar || [],
        );

        return deps.accountRepository.saveAccount({
          ...account,
          cookieJar: sessionResult.cookieJar,
          userInfo: {
            ...account.userInfo,
            ...sanitizeUserInfo(sessionResult.userInfo),
          },
          sessionStatus: 'active',
          lastActiveAt: now,
          updatedAt: now,
        });
      } catch (sessionError) {
        return reloginAccount(account);
      }
    },
    async refreshSession(account) {
      return reloginAccount(account);
    },
  };
}

module.exports = {
  createAuthService,
  buildPhoneMasked,
  sanitizeUserInfo,
  hasValidUserIdentity,
};
