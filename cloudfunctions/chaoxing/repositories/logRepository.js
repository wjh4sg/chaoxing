const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV,
});

const db = cloud.database();

async function writeOperationLog(entry) {
  await db.collection('cx_operation_logs').add({
    data: {
      openid: entry.openid,
      accountId: entry.accountId || '',
      action: entry.action,
      success: entry.success,
      code: entry.code,
      message: entry.message,
      meta: entry.meta || {},
      createdAt: Date.now(),
    },
  });
}

module.exports = {
  writeOperationLog,
};
