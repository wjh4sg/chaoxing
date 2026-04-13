const { callChaoxing } = require('../../services/chaoxing');
const { getCurrentAccountId } = require('../../utils/storage');
const { buildActivityBadge } = require('../../utils/format');
const OTHER_USER_SIGN_DELAY_MS = 200;

function safeDecodeURIComponent(value = '') {
  try {
    return decodeURIComponent(value);
  } catch (error) {
    return value;
  }
}

function getActionTitle(signType) {
  if (signType === 'normal') return '普通签到';
  if (signType === 'qrCode') return '二维码签到';
  if (signType === 'gesture') return '手势签到';
  if (signType === 'location') return '位置签到';
  if (signType === 'signCode') return '签到码签到';
  return '签到';
}

function getActionEmoji(signType) {
  if (signType === 'normal') return '✅';
  if (signType === 'qrCode') return '📷';
  if (signType === 'gesture') return '✋';
  if (signType === 'location') return '📍';
  if (signType === 'signCode') return '🔢';
  return '📝';
}

function formatResultMessage(code, successMessage) {
  if (code === 'OK') return successMessage;
  if (code === 'SIGN_ALREADY_DONE') return '已签到';
  if (code === 'SIGN_ENDED') return '签到已结束';
  if (code === 'SIGN_LOCATION_INVALID') return '位置不在签到范围内';
  if (code === 'SIGN_CODE_INVALID') return '签到码错误';
  if (code === 'SIGN_GESTURE_INVALID') return '手势码错误';
  if (code === 'SIGN_QRCODE_INVALID') return '二维码信息无效';
  if (code === 'SIGN_CAPTCHA_REQUIRED') return '该签到需要完成验证码';
  if (code === 'SIGN_IMAGE_UPLOAD_FAILED') return '签到图片上传失败';
  return code || '签到失败';
}

function extractQrEnc(rawValue = '') {
  const value = String(rawValue || '').trim();
  if (!value) {
    return '';
  }

  const encMatch = value.match(/[?&]enc=([^&#]+)/i);
  if (encMatch && encMatch[1]) {
    return safeDecodeURIComponent(encMatch[1]);
  }

  return value;
}

function callWxApi(method, options = {}) {
  return new Promise((resolve, reject) => {
    method({
      ...options,
      success: resolve,
      fail: reject,
    });
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getReauthLoginUrl() {
  return '/pages/login/index?mode=reauth';
}

function getAccountDisplayName(account = {}) {
  return account.userInfo && account.userInfo.name
    ? account.userInfo.name
    : account.phoneMasked || account.accountId || '未命名账号';
}

function buildActionAccounts(accounts = [], currentAccountId = '') {
  const seen = new Set();
  const normalized = [];

  const pushAccount = (account = {}) => {
    const accountId = String(account.accountId || '');
    if (!accountId || seen.has(accountId)) {
      return;
    }

    seen.add(accountId);
    normalized.push({
      accountId,
      checked: accountId === currentAccountId,
      displayName: getAccountDisplayName(account),
      isCurrent: accountId === currentAccountId,
      isDefault: Boolean(account.isDefault),
      phoneMasked: account.phoneMasked || '',
      status: 'idle',
      statusText: '待签到',
    });
  };

  accounts.forEach(pushAccount);

  if (currentAccountId && !seen.has(currentAccountId)) {
    pushAccount({
      accountId: currentAccountId,
      phoneMasked: '',
      userInfo: {
        name: '当前账号',
      },
      isDefault: true,
    });
  }

  normalized.sort((left, right) => {
    if (left.isCurrent && !right.isCurrent) return -1;
    if (!left.isCurrent && right.isCurrent) return 1;
    if (left.isDefault && !right.isDefault) return -1;
    if (!left.isDefault && right.isDefault) return 1;
    return left.displayName.localeCompare(right.displayName, 'zh-CN');
  });

  if (!normalized.some((item) => item.checked) && normalized[0]) {
    normalized[0].checked = true;
  }

  return normalized;
}

function getBatchStatusFromCode(code, successMessage) {
  if (code === 'OK') {
    return {
      status: 'success',
      statusText: successMessage,
      success: true,
    };
  }

  if (code === 'SIGN_ALREADY_DONE') {
    return {
      status: 'done',
      statusText: '已签到',
      success: true,
    };
  }

  if (code === 'AUTH_EXPIRED') {
    return {
      status: 'auth',
      statusText: '需重登',
      success: false,
    };
  }

  return {
    status: 'error',
    statusText: formatResultMessage(code, successMessage),
    success: false,
  };
}

Page({
  data: {
    loading: false,
    mutating: false,
    accountId: '',
    courseId: '',
    classId: '',
    courseName: '',
    activities: [],
    activeActionId: '',
    activeActionType: '',
    activeActionTitle: '',
    activeSignMeta: null,
    signMetaLoading: false,
    actionAccounts: [],
    selectedActionAccountCount: 0,
    latitude: '',
    longitude: '',
    address: '',
    signCode: '',
    gestureCode: '',
    enc: '',
    normalPhotoFileId: '',
    normalPhotoName: '',
    normalPhotoUploading: false,
    captchaVisible: false,
    captchaLoading: false,
    captchaSubmitting: false,
    captchaError: '',
    captchaChallenge: null,
    captchaSliderValue: 0,
    pendingCaptchaTask: null,
    // 自动定位相关
    locationLoading: false,
    hasLocationPermission: true,
  },

  // 持久化存储的签到记录（跨会话保留）
  // 超星活动列表 API 签到后 status 字段不会变化，
  // 所以需要客户端自行追踪签到成功的状态
  _signedIds: null,

  /** 持久化存储 key：按课程+班级+账号隔离，避免换账号读到旧记录 */
  _storageKey() {
    return `signed_ids_${this.data.courseId}_${this.data.classId}_${this.data.accountId || getCurrentAccountId() || ''}`;
  },

  /** 从本地存储恢复签到记录 */
  _restoreSignedIds() {
    try {
      const raw = wx.getStorageSync(this._storageKey());
      if (Array.isArray(raw)) {
        this._signedIds = new Set(raw);
        return;
      }
    } catch (e) {
      // ignore
    }
    this._signedIds = new Set();
  },

  /** 将签到记录写入本地存储 */
  _persistSignedIds() {
    try {
      if (this._signedIds && this._signedIds.size > 0) {
        wx.setStorageSync(this._storageKey(), [...this._signedIds]);
      }
    } catch (e) {
      // ignore
    }
  },

  getSignedIds() {
    if (!this._signedIds) {
      this._restoreSignedIds();
    }
    return this._signedIds;
  },

  /** 标记活动为已签到并持久化 */
  markAsSigned(activeId) {
    this.getSignedIds().add(String(activeId));
    this._persistSignedIds();
  },

  findActivityById(activeId) {
    return (this.data.activities || []).find((item) => String(item.id) === String(activeId)) || null;
  },

  getSelectedActionAccounts() {
    return (this.data.actionAccounts || []).filter((item) => item.checked);
  },

  setActionAccounts(actionAccounts = []) {
    this.setData({
      actionAccounts,
      selectedActionAccountCount: actionAccounts.filter((item) => item.checked).length,
    });
  },

  updateActionAccountStatus(accountId, status, statusText) {
    const actionAccounts = (this.data.actionAccounts || []).map((item) => {
      if (String(item.accountId) !== String(accountId)) {
        return item;
      }

      return {
        ...item,
        status,
        statusText,
      };
    });

    this.setActionAccounts(actionAccounts);
  },

  async loadActionAccounts(currentAccountId) {
    try {
      const accounts = await callChaoxing('listAccounts');
      const actionAccounts = buildActionAccounts(accounts, currentAccountId);
      this.setActionAccounts(actionAccounts);
      return actionAccounts;
    } catch (error) {
      const fallbackAccounts = buildActionAccounts([{
        accountId: currentAccountId,
        userInfo: { name: '当前账号' },
        phoneMasked: '',
        isDefault: true,
      }], currentAccountId);
      this.setActionAccounts(fallbackAccounts);
      return fallbackAccounts;
    }
  },

  updateActivityAsSigned(activeId) {
    const activities = (this.data.activities || []).map((item) => {
      if (String(item.id) !== String(activeId)) {
        return item;
      }

      return {
        ...item,
        statusText: '已签到',
        canSign: false,
      };
    });

    this.setData({ activities });
  },

  onLoad(options) {
    this.setData({
      courseId: options.courseId,
      classId: options.classId,
      courseName: safeDecodeURIComponent(options.courseName || ''),
    });
  },

  async onShow() {
    if (this._initialLoaded || !this.data.courseId || !this.data.classId) {
      return;
    }

    this._initialLoaded = true;
    await this.loadActivities();
  },

  onHide() {
    // 不在 onHide 时强制关闭面板。
    // 系统能力如 chooseImage / scanCode 会让页面短暂 hide，
    // 如果这里清空动作面板，用户返回后会丢失当前签到上下文。
  },

  async onPullDownRefresh() {
    try {
      await this.loadActivities();
    } finally {
      wx.stopPullDownRefresh();
    }
  },

  resetActionState() {
    this.setData({
      activeActionId: '',
      activeActionType: '',
      activeActionTitle: '',
      activeSignMeta: null,
      signMetaLoading: false,
      actionAccounts: [],
      selectedActionAccountCount: 0,
      latitude: '',
      longitude: '',
      address: '',
      signCode: '',
      gestureCode: '',
      enc: '',
      normalPhotoFileId: '',
      normalPhotoName: '',
      normalPhotoUploading: false,
    });
    this.resetCaptchaState();
  },

  resetCaptchaState() {
    this.setData({
      captchaVisible: false,
      captchaLoading: false,
      captchaSubmitting: false,
      captchaError: '',
      captchaChallenge: null,
      captchaSliderValue: 0,
      pendingCaptchaTask: null,
    });
  },

  promptReauth(content) {
    wx.showModal({
      title: '登录已过期',
      content,
      confirmText: '去登录',
      success: (res) => {
        if (res.confirm) {
          wx.navigateTo({ url: getReauthLoginUrl() });
        }
      },
    });
  },

  handleCaptchaAuthExpired(error, task, fallbackMessage) {
    if (!error || error.code !== 'AUTH_EXPIRED') {
      return false;
    }

    if (task && task.isBatch) {
      this.updateActionAccountStatus(task.accountId, 'auth', '需重登');
      this.abortBatchSignQueue();
    }

    this.resetCaptchaState();
    this.promptReauth(error.message || fallbackMessage || '验证码流程已过期，请重新登录');
    return true;
  },

  settleBatchQueue(state, error) {
    if (!state || state.settled) {
      return;
    }

    state.settled = true;
    if (this._batchQueue === state) {
      this._batchQueue = null;
    }

    if (error) {
      state.reject(error);
      return;
    }

    state.resolve({
      aborted: false,
      completedCount: state.completedCount,
      totalCount: state.queue.length,
    });
  },

  getCurrentPreSignPayload() {
    const selectedActivity = this.findActivityById(this.data.activeActionId);

    return {
      activeId: this.data.activeActionId,
      classId: this.data.classId,
      courseId: this.data.courseId,
      ext: selectedActivity && selectedActivity.ext ? selectedActivity.ext : '',
      signType: (this.data.activeSignMeta && this.data.activeSignMeta.signType)
        || this.data.activeActionType
        || (selectedActivity && selectedActivity.signType)
        || '',
    };
  },

  buildActionPayload(payload = {}) {
    return {
      activeId: this.data.activeActionId,
      classId: this.data.classId,
      courseId: this.data.courseId,
      ...payload,
    };
  },

  async openCaptchaChallenge(task) {
    const requestId = (this._captchaRequestId || 0) + 1;
    const pendingTask = {
      ...task,
      captchaRequestId: requestId,
    };
    this._captchaRequestId = requestId;

    this.setData({
      captchaVisible: true,
      captchaLoading: true,
      captchaSubmitting: false,
      captchaError: '',
      captchaChallenge: null,
      captchaSliderValue: 0,
      pendingCaptchaTask: pendingTask,
    });

    try {
      const captchaChallenge = await callChaoxing('getCaptchaChallenge', {
        accountId: pendingTask.accountId,
        activeId: pendingTask.payload.activeId,
        classId: pendingTask.payload.classId,
        courseId: pendingTask.payload.courseId,
      });

      const latestTask = this.data.pendingCaptchaTask;
      if (!latestTask || latestTask.captchaRequestId !== requestId) {
        return 'cancelled';
      }

      this.setData({
        captchaVisible: true,
        captchaLoading: false,
        captchaSubmitting: false,
        captchaChallenge,
      });
      return 'paused';
    } catch (error) {
      const latestTask = this.data.pendingCaptchaTask;
      if (!latestTask || latestTask.captchaRequestId !== requestId) {
        return 'cancelled';
      }

      if (this.handleCaptchaAuthExpired(error, pendingTask, '验证码加载失败，请重新登录')) {
        return 'aborted';
      }

      if (pendingTask.isBatch) {
        this.updateActionAccountStatus(pendingTask.accountId, 'error', error.message || '验证码加载失败');
        this.resetCaptchaState();
        return 'failed';
      }

      this.setData({
        captchaVisible: true,
        captchaLoading: false,
        captchaSubmitting: false,
        captchaError: error.message || '验证码加载失败',
      });
      return 'failed';
    }
  },

  async refreshCaptchaChallenge() {
    const task = this.data.pendingCaptchaTask;

    if (!task || this.data.captchaLoading || this.data.captchaSubmitting) {
      return;
    }

    await this.openCaptchaChallenge(task);
  },

  cancelCaptcha() {
    if (this.data.captchaSubmitting) {
      return;
    }

    const task = this.data.pendingCaptchaTask;
    if (task && task.isBatch) {
      this.updateActionAccountStatus(task.accountId, 'error', '验证码已取消');
      const shouldResumeImmediately = !this.data.captchaLoading;
      this.resetCaptchaState();

      if (this._batchQueue && shouldResumeImmediately) {
        this._batchQueue.currentIndex = task.queueIndex + 1;
        return this.resumeBatchSignQueue();
      }

      return;
    }

    this.resetCaptchaState();
  },

  async submitCaptcha(event) {
    const xPosition = Number(event.detail.value);
    const task = this.data.pendingCaptchaTask;

    if (!task || !this.data.captchaChallenge) {
      return;
    }

    this.setData({ captchaSubmitting: true, captchaError: '' });

    try {
      const result = await callChaoxing('checkCaptchaResult', {
        accountId: task.accountId,
        activeId: task.payload.activeId,
        classId: task.payload.classId,
        courseId: task.payload.courseId,
        captchaData: this.data.captchaChallenge,
        xPosition,
      });

      await this.resumePendingCaptchaTask(result.validate);
    } catch (error) {
      if (this.handleCaptchaAuthExpired(error, task, '滑块验证失败，请重新登录')) {
        return;
      }

      this.setData({
        captchaSubmitting: false,
        captchaError: error.message || '滑块验证失败',
      });
    }
  },

  onCaptchaSliding(event) {
    this.setData({
      captchaSliderValue: Number(event.detail.value || 0),
    });
  },

  async resumePendingCaptchaTask(validate) {
    const task = this.data.pendingCaptchaTask;

    if (!task) {
      this.setData({ captchaSubmitting: false });
      return;
    }

    let result;
    try {
      result = await callChaoxing(task.action, {
        accountId: task.accountId,
        ...task.payload,
        validate,
      });
    } catch (error) {
      if (this.handleCaptchaAuthExpired(error, task, task.fallbackMessage || '签到失败，请重新登录')) {
        return;
      }

      throw error;
    }

    if (result.code === 'SIGN_CAPTCHA_REQUIRED') {
      this.setData({ captchaSubmitting: false });
      await this.openCaptchaChallenge(task);
      return;
    }

    if (task.isBatch) {
      const batchStatus = getBatchStatusFromCode(result.code, task.successMessage);
      this.updateActionAccountStatus(task.accountId, batchStatus.status, batchStatus.statusText);

      const state = this._batchQueue;
      this.resetCaptchaState();

      if (state) {
        if (batchStatus.success) {
          state.completedCount += 1;
          if (task.accountId === getCurrentAccountId()) {
            state.currentAccountSigned = true;
          }
        }

        state.currentIndex = task.queueIndex + 1;
        await this.resumeBatchSignQueue();
      }
      return;
    }

    this.resetCaptchaState();
    await this.finishSingleCaptchaRetry(result, task);
  },

  async runBatchSignQueue(queue, action, payload, successMessage, fallbackMessage) {
    const state = {
      queue,
      action,
      payload,
      successMessage,
      fallbackMessage,
      currentIndex: 0,
      completedCount: 0,
      currentAccountSigned: false,
      running: false,
      settled: false,
      resolve: null,
      reject: null,
      completionPromise: null,
    };

    state.completionPromise = new Promise((resolve, reject) => {
      state.resolve = resolve;
      state.reject = reject;
    });
    this._batchQueue = state;

    await this.resumeBatchSignQueue();
    return state.completionPromise;
  },

  abortBatchSignQueue() {
    this.settleBatchQueue(this._batchQueue);
  },

  async resumeBatchSignQueue() {
    const state = this._batchQueue;

    if (!state) {
      return 'aborted';
    }

    if (state.running) {
      return 'running';
    }

    state.running = true;

    try {
      while (this._batchQueue === state && state.currentIndex < state.queue.length) {
        const account = state.queue[state.currentIndex];
        const outcome = await this.runSingleBatchAttempt(account, state);

        if (outcome === 'paused' || outcome === 'aborted') {
          return outcome;
        }

        state.currentIndex += 1;
      }

      if (this._batchQueue === state) {
        await this.finishBatchSignQueue();
      }
    } catch (error) {
      this.settleBatchQueue(state, error);
      throw error;
    } finally {
      if (this._batchQueue === state) {
        state.running = false;
      }
    }

    return 'done';
  },

  async runSingleBatchAttempt(account, state) {
    const accountId = account.accountId;
    this.updateActionAccountStatus(accountId, 'processing', '签到中...');

    if (state.currentIndex > 0) {
      await delay(OTHER_USER_SIGN_DELAY_MS);
    }

    try {
      const preSign = await callChaoxing('preSignStatus', {
        accountId,
        ...this.getCurrentPreSignPayload(),
      });

      if (preSign && preSign.alreadySigned) {
        state.completedCount += 1;
        if (accountId === getCurrentAccountId()) {
          state.currentAccountSigned = true;
        }
        this.updateActionAccountStatus(accountId, 'done', '已签到');
        return 'done';
      }

      const actionPayload = this.buildActionPayload(state.payload);
      const result = await callChaoxing(state.action, {
        accountId,
        ...actionPayload,
      });

      if (result.code === 'SIGN_CAPTCHA_REQUIRED') {
        const captchaState = await this.openCaptchaChallenge({
          accountId,
          action: state.action,
          payload: actionPayload,
          successMessage: state.successMessage,
          fallbackMessage: state.fallbackMessage,
          isBatch: true,
          queueIndex: state.currentIndex,
        });
        if (captchaState === 'paused') {
          return 'paused';
        }
        if (captchaState === 'aborted') {
          return 'aborted';
        }
        return 'done';
      }

      const batchStatus = getBatchStatusFromCode(result.code, state.successMessage);
      if (batchStatus.success) {
        state.completedCount += 1;
        if (accountId === getCurrentAccountId()) {
          state.currentAccountSigned = true;
        }
      }

      this.updateActionAccountStatus(accountId, batchStatus.status, batchStatus.statusText);
      return 'done';
    } catch (error) {
      const batchStatus = getBatchStatusFromCode(error.code, error.message || state.fallbackMessage);
      this.updateActionAccountStatus(accountId, batchStatus.status, batchStatus.statusText);
      return 'done';
    }
  },

  async finishBatchSignQueue() {
    const state = this._batchQueue;
    if (!state) {
      return;
    }

    if (state.currentAccountSigned) {
      this.markAsSigned(this.data.activeActionId);
      this.updateActivityAsSigned(this.data.activeActionId);
    }

    await this.loadActivities();
    wx.showToast({
      title: `已完成 ${state.completedCount}/${state.queue.length} 个账号`,
      icon: 'none',
    });
    this.settleBatchQueue(state);
  },

  async finishSingleCaptchaRetry(result, task) {
    const uploadedPhotoId = this.data.normalPhotoFileId;

    if (result.code === 'OK') {
      this.markAsSigned(task.payload.activeId);
      this.updateActivityAsSigned(task.payload.activeId);
    }

    this.resetActionState();
    if (uploadedPhotoId) {
      await this.cleanupUploadedPhoto(uploadedPhotoId);
    }

    wx.showToast({
      title: formatResultMessage(result.code, task.successMessage),
      icon: 'none',
    });
    await this.loadActivities();
  },

  async cleanupUploadedPhoto(fileId) {
    if (!fileId || !wx.cloud || typeof wx.cloud.deleteFile !== 'function') {
      return;
    }

    try {
      await callWxApi(wx.cloud.deleteFile.bind(wx.cloud), {
        fileList: [fileId],
      });
    } catch (error) {
      console.warn('删除临时签到图片失败', error);
    }
  },

  async loadActivities() {
    if (this._loading) return;
    this._loading = true;

    const accountId = getCurrentAccountId();
    this.setData({ loading: true });

    try {
      this.setData({ accountId });
      const raw = await callChaoxing('getActivities', {
        accountId,
        courseId: this.data.courseId,
        classId: this.data.classId,
      });

      const activities = raw.map((item) => ({
        ...item,
        ...buildActivityBadge(item),
      }));

      // 用本地签到记录覆盖状态：如果该活动本次会话已签到成功，强制标记为已签到
      const signedIds = this.getSignedIds();
      if (signedIds.size > 0) {
        for (const act of activities) {
          if (signedIds.has(String(act.id))) {
            act.statusText = '已签到';
            act.canSign = false;
          }
        }
      }

      this.setData({ activities });
    } catch (error) {
      this.setData({ activities: [] });
      if (error.code === 'AUTH_EXPIRED') {
        wx.showModal({
          title: '登录已过期',
          content: '活动列表加载失败，请重新登录',
          confirmText: '去登录',
          success: (res) => {
            if (res.confirm) {
              wx.navigateTo({ url: getReauthLoginUrl() });
            }
          },
        });
      } else {
        wx.showToast({ title: error.message || '加载活动失败', icon: 'none' });
      }
    } finally {
      this.setData({ loading: false });
      this._loading = false;
    }
  },

  async openAction(event) {
    const activityId = String(event.currentTarget.dataset.activityId || '');
    const actionType = String(event.currentTarget.dataset.actionType || '');
    const accountId = getCurrentAccountId();
    const selectedActivity = this.findActivityById(activityId);

    if (selectedActivity && selectedActivity.signType && selectedActivity.signType !== 'unsupported') {
      try {
        const preSign = await callChaoxing('preSignStatus', {
          accountId,
          activeId: activityId,
          courseId: String(this.data.courseId || ''),
          classId: String(this.data.classId || ''),
          ext: selectedActivity.ext || '',
          signType: selectedActivity.signType || actionType,
        });

        if (preSign && preSign.alreadySigned) {
          this.markAsSigned(activityId);
          this.updateActivityAsSigned(activityId);
          wx.showToast({ title: '该活动已签到', icon: 'none' });
          return;
        }
      } catch (error) {
        if (error.code === 'AUTH_EXPIRED') {
          wx.showModal({
            title: '登录已过期',
            content: '签到状态校验失败，请重新登录',
            confirmText: '去登录',
            success: (res) => {
              if (res.confirm) {
                wx.navigateTo({ url: getReauthLoginUrl() });
              }
            },
          });
        } else {
          wx.showToast({ title: error.message || '签到状态校验失败', icon: 'none' });
        }
        return;
      }
    }

    this.resetActionState();
    this.setData({
      accountId,
      activeActionId: activityId,
      activeActionType: actionType,
      activeActionTitle: `${getActionEmoji(actionType)} ${getActionTitle(actionType)}`,
      signMetaLoading: true,
    });

    try {
      const activeSignMeta = await callChaoxing('getSignMeta', {
        accountId,
        activeId: activityId,
      });
      await this.loadActionAccounts(accountId);
      const nextActionType = activeSignMeta.signType || actionType;

      this.setData({
        activeActionType: nextActionType,
        activeActionTitle: `${getActionEmoji(nextActionType)} ${getActionTitle(nextActionType)}`,
        activeSignMeta,
        signMetaLoading: false,
      });
    } catch (error) {
      this.setData({ signMetaLoading: false });
      wx.showToast({ title: error.message || '加载签到信息失败', icon: 'none' });
    }
  },

  closeAction() {
    const fileId = this.data.normalPhotoFileId;
    this.resetActionState();
    if (fileId) {
      this.cleanupUploadedPhoto(fileId);
    }
  },

  onInput(event) {
    const { field } = event.currentTarget.dataset;
    this.setData({ [field]: event.detail.value });
  },

  onActionAccountsChange(event) {
    const selectedIds = new Set((event.detail && event.detail.value) || []);
    const actionAccounts = (this.data.actionAccounts || []).map((item) => ({
      ...item,
      checked: selectedIds.has(item.accountId),
    }));
    this.setActionAccounts(actionAccounts);
  },

  selectAllActionAccounts() {
    if (this.data.mutating) {
      return;
    }

    this.setActionAccounts((this.data.actionAccounts || []).map((item) => ({
      ...item,
      checked: true,
    })));
  },

  selectCurrentActionAccountOnly() {
    if (this.data.mutating) {
      return;
    }

    const currentAccountId = getCurrentAccountId();
    this.setActionAccounts((this.data.actionAccounts || []).map((item) => ({
      ...item,
      checked: item.accountId === currentAccountId,
    })));
  },

  async chooseNormalPhoto() {
    if (this.data.normalPhotoUploading) {
      return;
    }

    this.setData({ normalPhotoUploading: true });

    try {
      const chooseResult = await callWxApi(wx.chooseImage, {
        count: 1,
        sizeType: ['compressed'],
        sourceType: ['album', 'camera'],
      });
      const filePath = (chooseResult.tempFilePaths || [])[0];

      if (!filePath) {
        throw new Error('未选择图片');
      }

      if (!wx.cloud || typeof wx.cloud.uploadFile !== 'function') {
        throw new Error('当前环境不支持图片上传');
      }

      const previousFileId = this.data.normalPhotoFileId;
      const uploadResult = await callWxApi(wx.cloud.uploadFile.bind(wx.cloud), {
        cloudPath: `sign-photos/${Date.now()}-${Math.random().toString(16).slice(2)}.jpg`,
        filePath,
      });

      if (previousFileId) {
        this.cleanupUploadedPhoto(previousFileId);
      }

      this.setData({
        normalPhotoFileId: uploadResult.fileID,
        normalPhotoName: filePath.split(/[\\/]/).pop() || '已选择图片',
        normalPhotoUploading: false,
      });
      wx.showToast({ title: '图片已准备', icon: 'success' });
    } catch (error) {
      this.setData({ normalPhotoUploading: false });
      wx.showToast({ title: error.message || '选择图片失败', icon: 'none' });
    }
  },

  async scanQrCode() {
    try {
      const result = await callWxApi(wx.scanCode, {
        scanType: ['qrCode'],
        onlyFromCamera: false,
      });
      const enc = extractQrEnc(result.result);

      if (!enc) {
        wx.showToast({ title: '二维码中未识别到 enc', icon: 'none' });
        return;
      }

      this.setData({ enc });
    } catch (error) {
      wx.showToast({ title: error.message || '扫码失败', icon: 'none' });
    }
  },

  // ====== 自动获取定位 ======
  async fetchLocation() {
    if (this.data.locationLoading) {
      return;
    }

    this.setData({ locationLoading: true });

    try {
      const authRes = await callWxApi(wx.getSetting);

      if (!authRes.authSetting['scope.userLocation']) {
        const authorizeRes = await new Promise((resolve) => {
          wx.authorize({
            scope: 'scope.userLocation',
            success: () => resolve(true),
            fail: () => resolve(false),
          });
        });

        if (!authorizeRes) {
          this.setData({ hasLocationPermission: false, locationLoading: false });
          wx.showModal({
            title: '需要定位权限',
            content: '请在设置中开启定位权限后重试',
            confirmText: '去设置',
            success: (res) => {
              if (res.confirm) {
                wx.openSetting({});
              }
            },
          });
          return;
        }
      }

      const locRes = await callWxApi(wx.getLocation, {
        type: 'gcj02',
      });

      let address = '';
      try {
        const geoRes = await new Promise((resolve) => {
          wx.request({
            url: 'https://apis.map.qq.com/ws/geocoder/v1/',
            data: {
              location: `${locRes.latitude},${locRes.longitude}`,
              key: '',
              get_poi: 0,
            },
            success(res) { resolve(res); },
            fail() { resolve(null); },
          });
        });

        if (geoRes && geoRes.data && geoRes.data.result && geoRes.data.result.address) {
          const addr = geoRes.data.result.address;
          address = [addr.province || '', addr.city || '', addr.district || '', addr.street || '', addr.street_number || ''].filter(Boolean).join('');
        }
      } catch (error) {
        console.warn('逆地理编码失败:', error);
        address = `${locRes.latitude.toFixed(6)}, ${locRes.longitude.toFixed(6)}`;
      }

      this.setData({
        latitude: String(locRes.latitude),
        longitude: String(locRes.longitude),
        address: address || `纬度 ${locRes.latitude.toFixed(6)}, 经度 ${locRes.longitude.toFixed(6)}`,
        hasLocationPermission: true,
        locationLoading: false,
      });

      wx.showToast({ title: '定位成功', icon: 'success' });
    } catch (error) {
      console.error('获取定位失败:', error);
      this.setData({ locationLoading: false, hasLocationPermission: false });
      wx.showToast({ title: '定位失败，请手动输入', icon: 'none' });
    }
  },

  async submitSignAction(action, payload, successMessage, fallbackMessage) {
    if (this._submitLock) {
      return;
    }

    const currentAccountId = getCurrentAccountId();
    const selectedAccounts = this.getSelectedActionAccounts().length
      ? this.getSelectedActionAccounts()
      : [{
        accountId: currentAccountId,
        checked: true,
        isCurrent: true,
      }];

    if (!selectedAccounts.length) {
      wx.showToast({ title: '请先选择至少一个账号', icon: 'none' });
      return;
    }

    const isCurrentOnlySelection = selectedAccounts.length === 1
      && selectedAccounts[0].accountId === currentAccountId;

    if (isCurrentOnlySelection) {
      this._submitLock = true;
      this.setData({ mutating: true });

      try {
        const actionPayload = this.buildActionPayload(payload);
        const result = await callChaoxing(action, {
          accountId: currentAccountId,
          ...actionPayload,
        });

        if (result.code === 'SIGN_CAPTCHA_REQUIRED') {
          await this.openCaptchaChallenge({
            accountId: currentAccountId,
            action,
            payload: actionPayload,
            successMessage,
            fallbackMessage,
            isBatch: false,
          });
          return;
        }

        if (result.code === 'OK') {
          this.markAsSigned(this.data.activeActionId);
          this.updateActivityAsSigned(this.data.activeActionId);
        }

        const uploadedPhotoId = this.data.normalPhotoFileId;
        this.resetActionState();
        if (uploadedPhotoId) {
          await this.cleanupUploadedPhoto(uploadedPhotoId);
        }

        wx.showToast({
          title: formatResultMessage(result.code, successMessage),
          icon: 'none',
        });
        await this.loadActivities();
      } catch (error) {
        const isAuthExpired = error.code === 'AUTH_EXPIRED';
        if (isAuthExpired) {
          wx.showModal({
            title: '登录已过期',
            content: error.message || '签到失败，请重新登录后再试',
            confirmText: '去登录',
            success: (res) => {
              if (res.confirm) {
                wx.navigateTo({ url: getReauthLoginUrl() });
              }
            },
          });
        } else {
          wx.showToast({ title: error.message || fallbackMessage, icon: 'none' });
        }
      } finally {
        this._submitLock = false;
        this.setData({ mutating: false });
      }
      return;
    }

    this._submitLock = true;
    this.setData({ mutating: true });

    try {
      await this.runBatchSignQueue(
        selectedAccounts,
        action,
        payload,
        successMessage,
        fallbackMessage,
      );
    } catch (error) {
      wx.showToast({ title: error.message || fallbackMessage, icon: 'none' });
    } finally {
      this._submitLock = false;
      this.setData({ mutating: false });
    }
  },

  async submitNormalSign() {
    const requiresPhoto = !!(this.data.activeSignMeta && this.data.activeSignMeta.requiresPhoto);

    if (requiresPhoto && !this.data.normalPhotoFileId) {
      wx.showToast({ title: '请先选择签到图片', icon: 'none' });
      return;
    }

    await this.submitSignAction(
      'signByNormal',
      this.data.normalPhotoFileId
        ? { photoFileId: this.data.normalPhotoFileId }
        : {},
      '签到成功',
      '普通签到失败',
    );
  },

  async submitLocationSign() {
    if (!this.data.latitude || !this.data.longitude || !this.data.address) {
      wx.showToast({ title: '请填写完整位置参数', icon: 'none' });
      return;
    }

    await this.submitSignAction(
      'signByLocation',
      {
        latitude: this.data.latitude,
        longitude: this.data.longitude,
        address: this.data.address,
      },
      '签到成功',
      '位置签到失败',
    );
  },

  async submitQrCodeSign() {
    if (!this.data.enc) {
      wx.showToast({ title: '请先扫码或填写 enc', icon: 'none' });
      return;
    }

    if (this.data.activeSignMeta && this.data.activeSignMeta.requiresLocation) {
      if (!this.data.latitude || !this.data.longitude || !this.data.address) {
        wx.showToast({ title: '二维码签到需要填写位置', icon: 'none' });
        return;
      }
    }

    await this.submitSignAction(
      'signByQrCode',
      {
        enc: this.data.enc,
        latitude: this.data.latitude,
        longitude: this.data.longitude,
        address: this.data.address,
      },
      '签到成功',
      '二维码签到失败',
    );
  },

  async submitSignCode() {
    if (!this.data.signCode) {
      wx.showToast({ title: '请输入签到码', icon: 'none' });
      return;
    }

    await this.submitSignAction(
      'signByCode',
      {
        signCode: this.data.signCode,
      },
      '签到成功',
      '签到码签到失败',
    );
  },

  async submitGestureSign() {
    if (!this.data.gestureCode) {
      wx.showToast({ title: '请输入手势码', icon: 'none' });
      return;
    }

    await this.submitSignAction(
      'signByGesture',
      {
        gestureCode: this.data.gestureCode,
      },
      '签到成功',
      '手势签到失败',
    );
  },
});
