const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV,
});

const db = cloud.database();

function collection() {
  return db.collection('cx_accounts');
}

function buildAccountRecord(input) {
  const now = Date.now();

  return {
    openid: input.openid,
    accountId: input.accountId,
    phoneMasked: input.phoneMasked,
    phoneEncrypted: input.phoneEncrypted,
    passwordEncrypted: input.passwordEncrypted,
    cookieJar: input.cookieJar || [],
    userInfo: input.userInfo,
    isDefault: Boolean(input.isDefault),
    sessionStatus: input.sessionStatus || 'active',
    lastLoginAt: input.lastLoginAt || now,
    lastActiveAt: input.lastActiveAt || now,
    createdAt: input.createdAt || now,
    updatedAt: now,
  };
}

function sanitizeAccountForClient(record) {
  if (!record) {
    return null;
  }

  return {
    accountId: record.accountId,
    phoneMasked: record.phoneMasked,
    userInfo: record.userInfo,
    isDefault: record.isDefault,
    sessionStatus: record.sessionStatus,
    lastLoginAt: record.lastLoginAt,
    lastActiveAt: record.lastActiveAt,
  };
}

async function listAccountsByOpenId(openid) {
  const res = await collection().where({ openid }).get();
  return res.data || [];
}

async function getAccountById(openid, accountId) {
  const res = await collection().where({ openid, accountId }).limit(1).get();
  return res.data && res.data[0] ? res.data[0] : null;
}

async function findAccountByPhoneEncrypted(openid, phoneEncrypted) {
  const res = await collection().where({ openid, phoneEncrypted }).limit(1).get();
  return res.data && res.data[0] ? res.data[0] : null;
}

async function saveAccount(record) {
  const existing = await getAccountById(record.openid, record.accountId);

  if (existing) {
    const { _id, ...recordFields } = record;

    await collection().doc(existing._id).update({
      data: recordFields,
    });

    return {
      ...existing,
      ...recordFields,
    };
  }

  await collection().add({
    data: record,
  });

  return record;
}

async function setDefaultAccount(openid, accountId) {
  const targetAccount = await getAccountById(openid, accountId);

  if (!targetAccount) {
    return false;
  }

  const accounts = await listAccountsByOpenId(openid);
  const now = Date.now();

  await Promise.all(
    accounts.map((item) => collection().doc(item._id).update({
      data: {
        isDefault: item.accountId === accountId,
        updatedAt: now,
      },
    })),
  );

  return true;
}

async function deleteAccount(openid, accountId) {
  return db.runTransaction(async (transaction) => {
    const accounts = transaction.collection('cx_accounts');
    const res = await accounts.where({ openid, accountId }).limit(1).get();
    const existing = res.data && res.data[0] ? res.data[0] : null;

    if (!existing) {
      return false;
    }

    await accounts.doc(existing._id).remove();

    if (existing.isDefault) {
      const remainingRes = await accounts.where({ openid }).get();
      const remainingAccounts = remainingRes.data || [];

      if (remainingAccounts.length > 0) {
        const newDefaultAccountId = remainingAccounts[0].accountId;
        const now = Date.now();

        await Promise.all(
          remainingAccounts.map((item) => accounts.doc(item._id).update({
            data: {
              isDefault: item.accountId === newDefaultAccountId,
              updatedAt: now,
            },
          })),
        );
      }
    }

    return true;
  });
}

async function ensureAccountId(openid, preferredAccountId) {
  if (preferredAccountId) {
    return getAccountById(openid, preferredAccountId);
  }

  const accounts = await listAccountsByOpenId(openid);
  return accounts.find((item) => item.isDefault) || accounts[0] || null;
}

module.exports = {
  buildAccountRecord,
  sanitizeAccountForClient,
  listAccountsByOpenId,
  getAccountById,
  findAccountByPhoneEncrypted,
  saveAccount,
  setDefaultAccount,
  deleteAccount,
  ensureAccountId,
};
